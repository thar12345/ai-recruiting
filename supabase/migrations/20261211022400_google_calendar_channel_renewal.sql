-- PRO-831: Google Calendar watch channels expire after about seven days, so a
-- daily job opens a new channel for any connection whose channel expires
-- within 72 hours and then stops the old one. The renewal holds its own claim,
-- separate from the sync claim, so an hourly sync and a renewal never fence
-- each other out. The new channel is staged beside the live one before the
-- watch call, because Google's first message on a channel can arrive before
-- the call returns, and replaces the live channel only when the watch
-- settles, so a failed, late or superseded renewal never turns push off.
-- Pings on either channel are accepted while a renewal is pending.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.booking_accounts') is null
    or not exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.booking_accounts'::regclass and attname = 'subscription_expires_at' and not attisdropped)
    or not exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.booking_accounts'::regclass and attname = 'sync_requested_at' and not attisdropped)
    or not exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.booking_accounts'::regclass and attname = 'subscription_lost_at' and not attisdropped)
    or pg_catalog.to_regprocedure('private.booking_identifier_is_valid(text,text,text)') is null
    or pg_catalog.to_regprocedure('private.calcom_envelope_is_valid(text)') is null
    or pg_catalog.to_regprocedure('private.request_booking_sync(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.settle_booking_connection_work(uuid,uuid,jsonb)') is null
    or not exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.booking_accounts'::regclass and attname = 'provider_scheduling_url' and not attisdropped) then
    raise exception 'google calendar channel renewal prerequisites are missing';
  end if;
end
$check$;

alter table app.booking_accounts
  add column renewal_claim_token uuid,
  add column renewal_claimed_at timestamptz,
  add column pending_subscription_id text,
  add column pending_webhook_secret_envelope text,
  add constraint booking_accounts_renewal_claim_check check (
    (renewal_claim_token is null) = (renewal_claimed_at is null)
    and (renewal_claim_token is null or provider = 'google_calendar')),
  add constraint booking_accounts_pending_subscription_check check (
    (pending_subscription_id is null) = (pending_webhook_secret_envelope is null)
    and (pending_subscription_id is null or (provider = 'google_calendar'
      and private.booking_identifier_is_valid('google_calendar', 'subscription', pending_subscription_id)
      and private.calcom_envelope_is_valid(pending_webhook_secret_envelope))));

comment on column app.booking_accounts.renewal_claim_token is
  'Google only: the holder of a watch channel renewal. It holds until a settle or a setup or teardown releases it, or another renewal reclaims it, which is allowed ten minutes after renewal_claimed_at. Separate from the sync claim, so a renewal and a sync never fence each other out.';
comment on column app.booking_accounts.renewal_claimed_at is
  'Google only: when the current channel renewal was claimed.';
comment on column app.booking_accounts.pending_subscription_id is
  'Google only: the channel a renewal staged before its watch call. Pings on it are accepted beside the live subscription_id; it replaces that channel when the watch settles and is cleared when the watch fails or is superseded.';
comment on column app.booking_accounts.pending_webhook_secret_envelope is
  'Google only: envelope of the channel token of pending_subscription_id.';

create function private.claim_google_calendar_renewals(p_claim_token uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  claimed jsonb;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_claim_token is null or p_limit is null or p_limit not between 1 and 50 then
    return '[]'::jsonb;
  end if;
  -- Seventy-two hours before a seven-day expiry leaves two more daily runs
  -- after the first chance. A connection with no channel or no known expiry is
  -- renewed rather than left without pings. A revoked connection holds a dead
  -- token, so nothing could watch with it.
  with due as (
    select a.provider_connection_id from app.booking_accounts a
    join app.provider_connections c on c.id = a.provider_connection_id and c.provider = a.provider
    where a.provider = 'google_calendar'
      and c.status in ('connected', 'degraded') and c.revoked_at is null
      and a.retired_at is null and a.work_operation is null and a.access_token_envelope is not null
      and (a.subscription_id is null or a.subscription_expires_at is null
        or a.subscription_expires_at < now_value + interval '72 hours')
      and (a.renewal_claimed_at is null or a.renewal_claimed_at <= now_value - interval '10 minutes')
    order by a.subscription_expires_at nulls first, a.provider_connection_id
    limit p_limit for update of a skip locked
  ), updated as (
    update app.booking_accounts a set renewal_claim_token = p_claim_token, renewal_claimed_at = now_value
    from due where a.provider_connection_id = due.provider_connection_id
    returning a.provider_connection_id
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('connectionId', u.provider_connection_id,
    'publicId', c.public_id)
    order by u.provider_connection_id), '[]'::jsonb)
  into claimed from updated u join app.provider_connections c on c.id = u.provider_connection_id;
  return claimed;
end
$function$;

comment on function private.claim_google_calendar_renewals(uuid, integer) is
  'Worker door. Claims up to p_limit live Google Calendar connections whose watch channel expires within 72 hours (or that hold no channel or no known expiry) for a renewal that another run may reclaim after ten minutes, and returns [{connectionId, publicId}]; the channel to stop comes back from settle_google_calendar_channel. Worker only.';

create function private.store_google_calendar_channel(
  p_connection_id uuid, p_claim_token uuid, p_channel_id text, p_token_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_connection_id is null or p_claim_token is null
    or not private.booking_identifier_is_valid('google_calendar', 'subscription', p_channel_id)
    or not private.calcom_envelope_is_valid(p_token_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  -- Only another renewal's claim fences this one out. A claim past its ten
  -- minutes that nothing reclaimed is still this run's, so a retry that
  -- arrives late still renews rather than leaving the channel to lapse.
  if account.provider_connection_id is null or account.provider <> 'google_calendar'
    or account.renewal_claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('outcome', 'claim_lost');
  end if;
  -- A setup or teardown owns the subscription while it runs, and a retired or
  -- revoked connection must not gain a channel.
  if account.retired_at is not null or account.work_operation is not null
    or account.access_token_envelope is null
    or not exists (select 1 from app.provider_connections where id = p_connection_id
      and status in ('connected', 'degraded') and revoked_at is null) then
    update app.booking_accounts set renewal_claim_token = null, renewal_claimed_at = null
    where provider_connection_id = p_connection_id;
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  -- Only the staged channel changes: the live channel keeps its pings until
  -- the watch settles.
  update app.booking_accounts set pending_subscription_id = p_channel_id,
    pending_webhook_secret_envelope = p_token_envelope, updated_at = now_value
  where provider_connection_id = p_connection_id;
  return pg_catalog.jsonb_build_object('outcome', 'stored');
end
$function$;

comment on function private.store_google_calendar_channel(uuid, uuid, text, text) is
  'Worker door. Fenced on the renewal claim token, even past its ten minutes: stages a new channel id and the envelope of its channel token before the watch call, beside the live channel, which keeps its id, token, resource id and expiry. Outcomes: stored, unavailable (releases the claim), claim_lost, invalid_request. Worker only.';

create function private.settle_google_calendar_channel(
  p_connection_id uuid, p_claim_token uuid, p_channel_id text, p_resource_id text, p_expires_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_connection_id is null or p_claim_token is null
    or not private.booking_identifier_is_valid('google_calendar', 'subscription', p_channel_id)
    or p_resource_id is null or not (p_resource_id ~ '^[[:graph:]]+$' and pg_catalog.length(p_resource_id) <= 512)
    or p_expires_at is null or p_expires_at <= now_value then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  -- Only another renewal's claim fences this one out. A claim that merely
  -- outlived its ten minutes still owns the channel it staged, and settling it
  -- keeps that watched channel rather than leaving it unrecorded.
  if account.provider_connection_id is null or account.provider <> 'google_calendar'
    or account.renewal_claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('outcome', 'claim_lost');
  end if;
  -- A setup or teardown that holds the connection, or a connection no longer
  -- live, wins; so does a staged channel that is no longer this one. The live
  -- channel stays, and the worker stops the channel it watched.
  if account.pending_subscription_id is distinct from p_channel_id
    or account.retired_at is not null or account.work_operation is not null
    or not exists (select 1 from app.provider_connections where id = p_connection_id
      and status in ('connected', 'degraded') and revoked_at is null) then
    update app.booking_accounts set pending_subscription_id = null, pending_webhook_secret_envelope = null,
      renewal_claim_token = null, renewal_claimed_at = null, updated_at = now_value
    where provider_connection_id = p_connection_id;
    return pg_catalog.jsonb_build_object('outcome', 'superseded');
  end if;
  update app.booking_accounts set subscription_id = account.pending_subscription_id,
    webhook_secret_envelope = account.pending_webhook_secret_envelope,
    subscription_resource_id = p_resource_id, subscription_expires_at = p_expires_at,
    pending_subscription_id = null, pending_webhook_secret_envelope = null,
    subscription_lost_at = null,
    renewal_claim_token = null, renewal_claimed_at = null, updated_at = now_value
  where provider_connection_id = p_connection_id;
  return pg_catalog.jsonb_build_object('outcome', 'settled',
    'previousChannelId', account.subscription_id,
    'previousResourceId', account.subscription_resource_id);
end
$function$;

comment on function private.settle_google_calendar_channel(uuid, uuid, text, text, timestamptz) is
  'Worker door. Fenced on the renewal claim token, even past its ten minutes: while p_channel_id is still the staged channel and no setup or teardown holds a live connection, makes it the live channel with the watched resource id and expiry, releases the claim and returns the channel it replaced for the worker to stop. Otherwise clears the staged channel and releases the claim. Outcomes: settled (with nullable previousChannelId and previousResourceId), superseded, claim_lost, invalid_request. Worker only.';

create function private.discard_google_calendar_channel(
  p_connection_id uuid, p_claim_token uuid, p_channel_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
begin
  if p_connection_id is null or p_claim_token is null then
    return 'claim_lost';
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.provider <> 'google_calendar'
    or account.renewal_claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  update app.booking_accounts set
    pending_subscription_id = case when pending_subscription_id = p_channel_id then null
      else pending_subscription_id end,
    pending_webhook_secret_envelope = case when pending_subscription_id = p_channel_id then null
      else pending_webhook_secret_envelope end,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_connection_id = p_connection_id;
  return 'discarded';
end
$function$;

comment on function private.discard_google_calendar_channel(uuid, uuid, text) is
  'Worker door. Fenced on the renewal claim token: after a failed watch, clears the staged channel while it is still p_channel_id and keeps the claim, so a retry can stage again, leaving the live channel untouched. Returns discarded or claim_lost. Worker only.';

-- A renewal that cannot open a channel leaves push to lapse at expiry. It marks
-- the subscription lost (the shared booking_accounts.subscription_lost_at) and
-- degrades the connection, so the unhealthy-connection task opens and a
-- successful sync cannot clear it; only a successful renewal, setup or
-- teardown does.
create function private.flag_google_calendar_channel_at_risk(
  p_connection_id uuid, p_claim_token uuid, p_permanent boolean, p_error_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_connection_id is null or p_claim_token is null or p_permanent is null
    or p_error_code is null or p_error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    return 'invalid_request';
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.provider <> 'google_calendar'
    or account.renewal_claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  -- A transient failure with more than a day left is retried by the next run.
  if not p_permanent and account.subscription_expires_at is not null
    and account.subscription_expires_at > now_value + interval '24 hours' then
    return 'not_due';
  end if;
  update app.booking_accounts set subscription_lost_at = coalesce(subscription_lost_at, now_value),
    updated_at = now_value
  where provider_connection_id = p_connection_id;
  update app.provider_connections set status = 'degraded', last_error_code = p_error_code,
    last_health_check_at = now_value, updated_at = now_value
  where id = p_connection_id and status in ('connected', 'degraded') and revoked_at is null;
  return 'flagged';
end
$function$;

comment on function private.flag_google_calendar_channel_at_risk(uuid, uuid, boolean, text) is
  'Worker door. Fenced on the renewal claim token: after a renewal failed permanently, or failed with a day or less of the live channel left, marks the subscription lost and the connection degraded with the error code. Returns flagged, not_due, claim_lost or invalid_request. Worker only.';

-- The body of 20261211021508_calendly_link_ownership.sql with one change: a
-- setup that connects, or a teardown, clears the channel a Google renewal
-- staged and releases its claim. A renewal that staged its channel under the
-- replaced credential would otherwise make that channel live and stop the
-- reconnect's own channel, and a retired row would keep a usable channel token.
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
      or not private.booking_identifier_is_valid(account.provider, 'user', p_result->>'providerUserId')
      or (p_result->>'providerSchedulingUrl' is not null and (account.provider <> 'calendly'
        or pg_catalog.length(p_result->>'providerSchedulingUrl') > 2048
        or p_result->>'providerSchedulingUrl' !~ '^https://calendly[.]com/[!-~]+$')) then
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
      provider_scheduling_url = p_result->>'providerSchedulingUrl',
      subscription_id = p_result->>'subscriptionId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      subscription_creator = p_result->>'subscriptionCreator',
      subscription_resource_id = p_result->>'subscriptionResourceId',
      subscription_expires_at = (p_result->>'subscriptionExpiresAt')::timestamptz,
      sync_token = p_result->>'syncToken', subscription_lost_at = null,
      -- A catch-up still running holds the replaced credential, so it loses its
      -- claim rather than writing that credential over this one.
      reconcile_claim_token = null, reconcile_claimed_at = null,
      -- A channel renewal running meanwhile staged its channel under the
      -- replaced credential, so it loses its claim and stops only that channel.
      pending_subscription_id = null, pending_webhook_secret_envelope = null,
      renewal_claim_token = null, renewal_claimed_at = null,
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
      -- A channel renewal running meanwhile staged its channel under the
      -- replaced credential, so it loses its claim and stops only that channel.
      pending_subscription_id = null, pending_webhook_secret_envelope = null,
      renewal_claim_token = null, renewal_claimed_at = null,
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
      provider_scheduling_url = null,
      subscription_lost_at = null, token_lease_token = null, token_lease_expires_at = null,
      -- A catch-up still running loses its claim, so it cannot write a token
      -- back once the secrets are gone.
      reconcile_claim_token = null, reconcile_claimed_at = null,
      -- A staged channel and its token go too, and a renewal still running
      -- loses its claim.
      pending_subscription_id = null, pending_webhook_secret_envelope = null,
      renewal_claim_token = null, renewal_claimed_at = null, updated_at = now_value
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
  'Worker door. Fenced on the claim token: records a finished setup (tokens, provider user, email and Calendly scheduling page, subscription and its provider-specific detail), a teardown, or a failure; a failed reconnect that may have removed the live subscription leaves the connection degraded and marks the subscription lost, and a successful setup or a teardown clears that mark. A successful setup or a finished teardown also clears a Google channel a renewal staged and releases that renewal''s claim. Returns settled or claim_lost. Worker only.';

create function private.load_google_calendar_channel_token(p_connection_public_id uuid, p_channel_id text)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case p_channel_id
    when a.subscription_id then a.webhook_secret_envelope
    when a.pending_subscription_id then a.pending_webhook_secret_envelope end
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  where c.public_id = p_connection_public_id and c.provider = 'google_calendar'
    and c.status in ('connected', 'degraded') and c.revoked_at is null
    and a.retired_at is null
$function$;

comment on function private.load_google_calendar_channel_token(uuid, text) is
  'Worker door. The channel token envelope of whichever of the live or staged channel is p_channel_id, for a live connected or degraded Google Calendar connection by its public id, or null. Worker only.';

-- The body of 20261211022300_google_calendar_booking_sync.sql with one change:
-- a ping on the channel a pending renewal staged counts too.
create or replace function private.request_booking_sync(p_connection_public_id uuid, p_channel_id text)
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
  -- a 5xx, so the route still answers it with 200. While a renewal is
  -- pending, its staged channel is held too.
  if account.provider_connection_id is null or account.retired_at is not null
    or (account.subscription_id is distinct from p_channel_id
      and account.pending_subscription_id is distinct from p_channel_id)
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
  'Worker door. Records that an authenticated Google Calendar ping on the connection''s live channel, or the channel a pending renewal staged, asked for a sync, and writes provena/booking.sync.requested.v1 only when no request is already pending, so a busy calendar writes one outbox row. Outcomes: requested, already_pending, unknown (no live Google connection on that channel). Worker only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.claim_google_calendar_renewals(uuid,integer)',
    'private.store_google_calendar_channel(uuid,uuid,text,text)',
    'private.settle_google_calendar_channel(uuid,uuid,text,text,timestamptz)',
    'private.discard_google_calendar_channel(uuid,uuid,text)',
    'private.flag_google_calendar_channel_at_risk(uuid,uuid,boolean,text)',
    'private.load_google_calendar_channel_token(uuid,text)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.claim_google_calendar_renewals(uuid, integer),
  private.store_google_calendar_channel(uuid, uuid, text, text),
  private.settle_google_calendar_channel(uuid, uuid, text, text, timestamptz),
  private.discard_google_calendar_channel(uuid, uuid, text),
  private.flag_google_calendar_channel_at_risk(uuid, uuid, boolean, text),
  private.load_google_calendar_channel_token(uuid, text)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261211022400', '20261130133859', null);

reset search_path;
reset role;

commit;
