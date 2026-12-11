-- PRO-829: the hourly Calendly catch-up resumes where the last run stopped and
-- repairs a subscription Calendly stopped delivering to. The catch-up position
-- is stored as the connection's sync token, and the worker gains a door that
-- stores a re-created subscription and its new signing secret under the
-- catch-up claim; the worker builds the subscription's callback URL from the
-- connection public id the sync context already names.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.booking_accounts') is null
    or pg_catalog.to_regprocedure('private.finish_booking_sync(uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.booking_identifier_is_valid(text,text,text)') is null
    or pg_catalog.to_regprocedure('private.calcom_envelope_is_valid(text)') is null
    or not exists (select 1 from pg_catalog.pg_constraint
      where conrelid = 'app.booking_accounts'::pg_catalog.regclass
        and conname = 'booking_accounts_google_subscription_check') then
    raise exception 'Calendly catch-up repair prerequisites are missing';
  end if;
end
$check$;

-- The sync token was Google's alone. Calendly's catch-up position
-- (calendly.v1.<email index>.<event offset>, numbers only) is stored there too,
-- so the sync token gets its own check and the Google check keeps the rest.
alter table app.booking_accounts drop constraint booking_accounts_google_subscription_check;
alter table app.booking_accounts
  add constraint booking_accounts_google_subscription_check check (
    (subscription_resource_id is null or (provider = 'google_calendar' and (subscription_resource_id ~ '^[[:graph:]]+$' and pg_catalog.length(subscription_resource_id) <= 512)))
    and (subscription_expires_at is null or provider = 'google_calendar')),
  add constraint booking_accounts_sync_token_check check (sync_token is null
    or (provider = 'google_calendar' and sync_token ~ '^[[:graph:]]+$' and pg_catalog.length(sync_token) <= 2048)
    or (provider = 'calendly' and sync_token ~ '^calendly[.]v1[.][0-9]{1,6}[.][0-9]{1,9}$'));

comment on column app.booking_accounts.sync_token is
  'The catch-up''s own position: Google''s opaque incremental sync token, or where Calendly''s paced catch-up stopped (calendly.v1.<email index>.<event offset>, numbers only). Not a secret.';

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
  subscription_lost boolean;
begin
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.reconcile_claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'booking sync error code is invalid';
  end if;
  if p_result ? 'subscriptionConfirmed' and (p_result->>'outcome' is distinct from 'reconciled'
    or pg_catalog.jsonb_typeof(p_result->'subscriptionConfirmed') <> 'boolean') then
    raise exception 'booking sync result is malformed';
  end if;
  -- A failed run carries a position too when its catch-up finished before a
  -- later step (the subscription repair) failed, so the next run moves on.
  if p_result->>'syncToken' is not null and not (
    (account.provider = 'google_calendar'
      and p_result->>'syncToken' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'syncToken') <= 2048)
    or (account.provider = 'calendly' and p_result->>'syncToken' ~ '^calendly[.]v1[.][0-9]{1,6}[.][0-9]{1,9}$')) then
    raise exception 'booking sync token is malformed';
  end if;
  if p_result->>'outcome' = 'reconciled' then
    -- Reading bookings says nothing of the subscription: one marked lost keeps
    -- the connection degraded with its error until a setup or repair replaces
    -- it, or this run's check read the stored subscription active.
    subscription_lost := account.subscription_lost_at is not null
      and not coalesce((p_result->>'subscriptionConfirmed')::boolean, false);
    update app.booking_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
      reconciled_at = now_value,
      booking_cursor = greatest(booking_cursor, (p_result->>'cursor')::timestamptz),
      sync_token = coalesce(p_result->>'syncToken', sync_token),
      subscription_lost_at = case when subscription_lost then subscription_lost_at else null end,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set
      status = case when subscription_lost then status else 'connected'::app.connection_status end,
      last_health_check_at = now_value,
      last_error_code = case when subscription_lost then last_error_code else null end,
      updated_at = now_value
    where id = p_connection_id and status in ('connected', 'degraded');
    return 'settled';
  end if;
  -- A run whose subscription check the provider refused for rate never
  -- verified the subscription: it keeps its position and is due again next
  -- hour, but leaves the connection's status, error code and any open
  -- unhealthy task as they were, whatever its catch-up read.
  if p_result->>'outcome' = 'deferred' then
    update app.booking_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
      reconciled_at = now_value,
      booking_cursor = greatest(booking_cursor, (p_result->>'cursor')::timestamptz),
      sync_token = coalesce(p_result->>'syncToken', sync_token),
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;
  update app.booking_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
    reconciled_at = now_value, sync_token = coalesce(p_result->>'syncToken', sync_token), updated_at = now_value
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
  'Worker door. Fenced on the catch-up claim: advances the cursor and the provider''s sync position (a Google sync token or a Calendly catch-up position) and marks the connection healthy unless its subscription is marked lost and the run did not read it active (which clears the mark), or marks it degraded or revoked, keeping any position the failed run still reached; a deferred run, whose subscription check was refused for rate, stores its position and leaves the connection''s status and error code as they were. Tokens are saved only through store_booking_tokens. Returns settled or claim_lost. Worker only.';

-- Calendly disables a subscription after a day of failed deliveries, and a
-- reconnect whose create failed leaves none. The catch-up re-creates it with a
-- new signing secret and stores both here. A setup or teardown owns the
-- subscription while it is pending, and a removed connection has none to
-- keep, so either answers claim_lost and the worker deletes what it created.
create function private.replace_booking_subscription(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or p_claim_token is null
    or account.reconcile_claim_token is distinct from p_claim_token
    or account.reconcile_claimed_at <= now_value - interval '10 minutes' then
    return 'claim_lost';
  end if;
  perform 1 from app.provider_connections where id = p_connection_id for update;
  if account.retired_at is not null or account.work_operation is not null
    or not exists (select 1 from app.provider_connections c
      where c.id = p_connection_id and c.provider = account.provider
        and c.status in ('connected', 'degraded') and c.revoked_at is null) then
    return 'claim_lost';
  end if;
  -- Google channels also carry a resource id and expiry, which this door does
  -- not take.
  if p_result is null or pg_catalog.jsonb_typeof(p_result) <> 'object'
    or exists (select 1 from pg_catalog.jsonb_object_keys(p_result) as k(key)
      where k.key not in ('subscriptionId', 'subscriptionCreator', 'webhookSecretEnvelope'))
    or account.provider not in ('calcom', 'calendly')
    or not private.booking_identifier_is_valid(account.provider, 'subscription', p_result->>'subscriptionId')
    or (p_result->>'subscriptionCreator' is not null and (account.provider <> 'calendly'
      or p_result->>'subscriptionCreator' !~ '^https://api[.]calendly[.]com/(users|organizations)/[A-Za-z0-9_-]{1,64}$'))
    or (account.provider = 'calendly' and p_result->>'subscriptionCreator' is null)
    or not private.calcom_envelope_is_valid(p_result->>'webhookSecretEnvelope') then
    raise exception 'booking subscription replacement is malformed';
  end if;
  update app.booking_accounts set subscription_id = p_result->>'subscriptionId',
    webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
    subscription_creator = p_result->>'subscriptionCreator',
    subscription_lost_at = null,
    updated_at = now_value
  where provider_connection_id = p_connection_id;
  return 'replaced';
end
$function$;

comment on column app.booking_accounts.subscription_lost_at is
  'When a reconnect that removes the old subscription before creating its own failed after a delete that may have worked, so the subscription the row names may be gone. While set, a catch-up never reports the connection healthy unless its check read the stored subscription active. A successful setup, a teardown, a subscription repair, or such a check clears it.';

comment on function private.replace_booking_subscription(uuid, uuid, jsonb) is
  'Worker door. Fenced on a catch-up claim no older than ten minutes: stores a re-created cal.com or Calendly subscription id, its creator and the envelope of its new signing secret, and clears any lost-subscription mark, for a live connection with no setup or teardown pending. Returns replaced, or claim_lost for a lost claim or a connection that is no longer live. A malformed replacement raises. Worker only.';

revoke all on function private.replace_booking_subscription(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
grant execute on function private.replace_booking_subscription(uuid, uuid, jsonb) to provena_worker;

-- The worker asks this right before it creates a subscription at the
-- provider, so a hiring manager who disconnected mid-run, or a reconnect that
-- took over, is never handed a subscription the run could neither store nor,
-- once teardown revoked the tokens, delete. Same predicates as
-- private.replace_booking_subscription, without its row locks: the door still
-- decides when the result is stored.
create function private.booking_sync_claim_is_live(p_connection_id uuid, p_claim_token uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_connection_id is not null and p_claim_token is not null and exists (
    select 1 from app.booking_accounts a
    join app.provider_connections c on c.id = a.provider_connection_id and c.provider = a.provider
    where a.provider_connection_id = p_connection_id
      and a.reconcile_claim_token = p_claim_token
      and a.reconcile_claimed_at > pg_catalog.transaction_timestamp() - interval '10 minutes'
      and a.retired_at is null and a.work_operation is null
      and c.status in ('connected', 'degraded') and c.revoked_at is null)
$function$;

comment on function private.booking_sync_claim_is_live(uuid, uuid) is
  'Worker door. True while a catch-up claim no older than ten minutes is held on a connected or degraded, unrevoked, unretired connection with no setup or teardown pending: the test private.replace_booking_subscription applies, asked before a subscription is created at the provider. Worker only.';

revoke all on function private.booking_sync_claim_is_live(uuid, uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
grant execute on function private.booking_sync_claim_is_live(uuid, uuid) to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261211021505', '20261130133859', null);

reset search_path;
reset role;
commit;
