-- Calendly catch-up and subscription repair: the catch-up position is stored as
-- a Calendly connection's sync token, the sync context names the connection's
-- public id, and the worker stores a re-created subscription under its
-- catch-up claim.
begin;
select plan(90);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.keys(value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(value) k;
$fn$;
create function pg_temp.replacement(id text, creator text, secret text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('subscriptionId', id, 'subscriptionCreator', creator,
    'webhookSecretEnvelope', secret);
$fn$;

-- 1. The revision row, the door and its grants.
select ok(exists(select 1 from app.schema_revisions where revision = '20261211021505'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the Calendly catch-up repair revision keeps the runtime floor');
select has_function('private', 'replace_booking_subscription', array['uuid', 'uuid', 'jsonb'],
  'the subscription replacement door exists');

create temporary table other_roles(name text) on commit drop;
insert into other_roles values ('provena_web'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
  ('supabase_auth_admin'), ('provena_release_operator'), ('provena_backup');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker', d.signature, 'EXECUTE'))
    from (values ('private.replace_booking_subscription(uuid,uuid,jsonb)'),
      ('private.finish_booking_sync(uuid,uuid,jsonb)'), ('private.load_booking_sync_context(uuid)')) d(signature)),
  'the worker can call the replacement, finish and sync context doors');
select ok(not exists(select 1 from (values ('private.replace_booking_subscription(uuid,uuid,jsonb)'),
      ('private.finish_booking_sync(uuid,uuid,jsonb)'), ('private.load_booking_sync_context(uuid)')) d(signature)
    cross join other_roles r where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'no other role can call them');
select function_privs_are('private', 'replace_booking_subscription', array['uuid', 'uuid', 'jsonb'], 'provena_web',
  array[]::text[], 'the web runtime cannot replace a subscription');
select ok(exists(select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.booking_accounts'::pg_catalog.regclass and conname = 'booking_accounts_sync_token_check')
  and not exists(select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.booking_accounts'::pg_catalog.regclass and conname = 'booking_accounts_google_subscription_check'
      and pg_catalog.pg_get_constraintdef(oid) ~ 'sync_token'),
  'the sync token has its own check and the Google check no longer covers it');

-- Fixtures. One Company: hm on Calendly, hmcal on cal.com, hmg on Google, a
-- retired Calendly connection, and a Calendly connection with a teardown pending.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
create function pg_temp.public_id(p_connection uuid) returns uuid language sql stable security definer as $fn$
  select public_id from app.provider_connections where id = p_connection;
$fn$;
grant execute on function pg_temp.public_id(uuid) to provena_worker;
create function pg_temp.account(p_connection uuid) returns jsonb language sql stable security definer as $fn$
  select pg_catalog.jsonb_build_object('subscriptionId', subscription_id, 'creator', subscription_creator,
    'secret', webhook_secret_envelope, 'syncToken', sync_token, 'claim', reconcile_claim_token)
  from app.booking_accounts where provider_connection_id = p_connection;
$fn$;
grant execute on function pg_temp.account(uuid) to provena_worker;
create function pg_temp.claim(p_connection uuid, p_token uuid, p_age interval default interval '0') returns void
language sql security definer as $fn$
  update app.booking_accounts set reconcile_claim_token = p_token, reconcile_claimed_at = now() - p_age
  where provider_connection_id = p_connection;
$fn$;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'catch-up-member@example.test', 'Catch-up Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Catch-up Co', 'catch-up-co', 'UTC', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, revoked_at, created_by_member_id) values
  (pg_temp.u(41), 'calendly', 'company', pg_temp.u(21)::text || ':hm@example.test', pg_temp.u(21), 'Calendly',
    'connected', '{}', '{}', now(), null, pg_temp.u(11)),
  (pg_temp.u(42), 'calcom', 'company', pg_temp.u(21)::text || ':hmcal@example.test', pg_temp.u(21), 'cal.com',
    'connected', '{}', '{}', now(), null, pg_temp.u(11)),
  (pg_temp.u(43), 'google_calendar', 'company', pg_temp.u(21)::text || ':hmg@example.test', pg_temp.u(21),
    'Google Calendar', 'connected', '{}', '{}', now(), null, pg_temp.u(11)),
  (pg_temp.u(44), 'calendly', 'company', pg_temp.u(21)::text || ':gone@example.test', pg_temp.u(21), 'Calendly',
    'disconnected', '{}', '{}', null, null, pg_temp.u(11)),
  (pg_temp.u(45), 'calendly', 'company', pg_temp.u(21)::text || ':leaving@example.test', pg_temp.u(21), 'Calendly',
    'connected', '{}', '{}', now(), null, pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, refresh_token_envelope, provider_user_id, subscription_id, subscription_creator,
  webhook_secret_envelope, subscription_resource_id, retired_at) values
  (pg_temp.u(41), 'calendly', pg_temp.u(21), 'hm@example.test', 'oauth', pg_temp.envelope('access'),
    pg_temp.envelope('refresh'), 'https://api.calendly.com/users/USERA',
    'https://api.calendly.com/webhook_subscriptions/SUBA', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('secret'), null, null),
  (pg_temp.u(42), 'calcom', pg_temp.u(21), 'hmcal@example.test', 'api_key', pg_temp.envelope('calaccess'),
    null, '42', '42', null, pg_temp.envelope('calsecret'), null, null),
  (pg_temp.u(43), 'google_calendar', pg_temp.u(21), 'hmg@example.test', 'oauth', pg_temp.envelope('gaccess'),
    pg_temp.envelope('grefresh'), '1234567890', 'channel-1', null, pg_temp.envelope('gtoken'), 'resource-1', null),
  (pg_temp.u(44), 'calendly', pg_temp.u(21), 'gone@example.test', 'oauth', pg_temp.envelope('goneaccess'), null,
    'https://api.calendly.com/users/USERG', 'https://api.calendly.com/webhook_subscriptions/SUBG',
    'https://api.calendly.com/users/USERG', pg_temp.envelope('gonesecret'), null, now() - interval '1 hour'),
  (pg_temp.u(45), 'calendly', pg_temp.u(21), 'leaving@example.test', 'oauth', pg_temp.envelope('leaveaccess'), null,
    'https://api.calendly.com/users/USERL', 'https://api.calendly.com/webhook_subscriptions/SUBL',
    'https://api.calendly.com/users/USERL', pg_temp.envelope('leavesecret'), null, null);
update app.booking_accounts set work_operation = 'teardown', work_status = 'pending', next_attempt_at = now()
where provider_connection_id = pg_temp.u(45);
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
select pg_temp.claim(pg_temp.u(42), pg_temp.u(72));
select pg_temp.claim(pg_temp.u(43), pg_temp.u(73));
select pg_temp.claim(pg_temp.u(44), pg_temp.u(74));
select pg_temp.claim(pg_temp.u(45), pg_temp.u(75));

-- 2. The catch-up position is stored as a Calendly sync token.
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"calendly.v1.3.7"}'), 'settled',
  'a Calendly catch-up settles with its position');
select is(pg_temp.account(pg_temp.u(41)) - 'subscriptionId' - 'creator' - 'secret',
  '{"syncToken":"calendly.v1.3.7","claim":null}'::jsonb, 'the position is stored and the claim released');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"calendly.v1.999999.999999999"}'), 'settled',
  'the widest position settles');
select is(pg_temp.account(pg_temp.u(41))->>'syncToken', 'calendly.v1.999999.999999999',
  'and replaces the earlier one');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"calendly.v1.0.0"}'), 'settled',
  'a wrapped cycle settles at the start');
select is(pg_temp.account(pg_temp.u(41))->>'syncToken', 'calendly.v1.0.0', 'and stores the start');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
set local role provena_worker;
select throws_ok($$select private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"calendly.v1.ada@example.test.0"}')$$,
  'P0001', 'booking sync token is malformed', 'a position holding anything but numbers is refused');
select throws_ok($$select private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"calendly.v1.1234567.0"}')$$,
  'P0001', 'booking sync token is malformed', 'an email index beyond six digits is refused');
select throws_ok($$select private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"CAESBgjp"}')$$,
  'P0001', 'booking sync token is malformed', 'a Google-shaped token is refused on Calendly');
select throws_ok($$select private.finish_booking_sync(pg_temp.u(42), pg_temp.u(72),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"calendly.v1.0.0"}')$$,
  'P0001', 'booking sync token is malformed', 'a Calendly-shaped token is refused on cal.com');
select is(pg_temp.account(pg_temp.u(41))->>'claim', pg_temp.u(71)::text, 'a refused position leaves the claim held');
select is(private.finish_booking_sync(pg_temp.u(43), pg_temp.u(73),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"CAESBgjp-x_y"}'), 'settled',
  'a Google sync token still settles');
select is(pg_temp.account(pg_temp.u(43))->>'syncToken', 'CAESBgjp-x_y', 'and is stored');
select is(private.finish_booking_sync(pg_temp.u(42), pg_temp.u(99),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":null}'), 'claim_lost',
  'another claim token still loses');
select throws_ok($$select private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"failed","errorCode":"calendly_subscription_conflict","revoked":false,"syncToken":"calendly.v1.x.0"}')$$,
  'P0001', 'booking sync token is malformed', 'a failed run is refused a malformed position too');
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"failed","errorCode":"calendly_subscription_conflict","revoked":false,"syncToken":"calendly.v1.5.2"}'),
  'settled', 'a run whose repair failed after its catch-up settles');
select is(pg_temp.account(pg_temp.u(41)) - 'subscriptionId' - 'creator' - 'secret',
  '{"syncToken":"calendly.v1.5.2","claim":null}'::jsonb,
  'and keeps the position its catch-up reached');
set local role provena_migrator;
select is((select status::text from app.provider_connections where id = pg_temp.u(41)), 'degraded',
  'while the connection is marked degraded');
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"failed","errorCode":"calendly_unreachable","revoked":false}'), 'settled',
  'a failed run with no position settles');
select is(pg_temp.account(pg_temp.u(41))->>'syncToken', 'calendly.v1.5.2',
  'and leaves the stored position untouched');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
-- A run whose subscription check was refused for rate defers: it keeps its
-- position but leaves the connection's health, and its open task, alone.
create function pg_temp.deferred(p_position text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('outcome', 'deferred', 'cursor', '2026-12-01T00:00:00Z',
    'syncToken', p_position);
$fn$;
grant execute on function pg_temp.deferred(text) to provena_worker;
create function pg_temp.released_at(p_position text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('syncToken', p_position, 'claim', null);
$fn$;
grant execute on function pg_temp.released_at(text) to provena_worker;
update app.booking_accounts set reconciled_at = now() - interval '2 hours' where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select throws_ok($$select private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71), pg_temp.deferred('calendly.v1.x.0'))$$,
  'P0001', 'booking sync token is malformed', 'a deferred run is refused a malformed position');
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(99), pg_temp.deferred('calendly.v1.6.0')),
  'claim_lost', 'a deferred run with another claim token loses');
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71), pg_temp.deferred('calendly.v1.6.0')),
  'settled', 'a deferred run settles');
select is(pg_temp.account(pg_temp.u(41)) - 'subscriptionId' - 'creator' - 'secret',
  pg_temp.released_at('calendly.v1.6.0'), 'and stores its position, releasing the claim');
set local role provena_migrator;
select ok((select reconciled_at = now() from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'and records when it ran');
select is((select status::text || ':' || last_error_code from app.provider_connections where id = pg_temp.u(41)),
  'degraded:calendly_unreachable', 'a degraded connection stays degraded with its error code');
select is((select t.status from app.operator_tasks t
    where t.type = 'booking_connection_unhealthy' and pg_catalog.strpos(t.dedupe_key, pg_temp.u(41)::text) > 0),
  'open', 'and its unhealthy task stays open');
select pg_temp.claim(pg_temp.u(43), pg_temp.u(73));
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(43), pg_temp.u(73), pg_temp.deferred(null)), 'settled',
  'a connected connection defers too');
set local role provena_migrator;
select is((select status::text from app.provider_connections where id = pg_temp.u(43)), 'connected',
  'and stays connected');
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
select throws_ok($$update app.booking_accounts set sync_token = 'calendly.v1.0.0'
  where provider_connection_id = pg_temp.u(42)$$, '23514', null, 'the table refuses a sync token on cal.com');
select throws_ok($$update app.booking_accounts set sync_token = 'calendly.v1.a.0'
  where provider_connection_id = pg_temp.u(41)$$, '23514', null, 'and a malformed Calendly position');
select lives_ok($$update app.booking_accounts set subscription_resource_id = 'resource-2',
  subscription_expires_at = now() + interval '1 day' where provider_connection_id = pg_temp.u(43)$$,
  'a Google channel still keeps its resource id and expiry');
select throws_ok($$update app.booking_accounts set subscription_resource_id = 'resource-2'
  where provider_connection_id = pg_temp.u(41)$$, '23514', null, 'and only Google may');

-- 3. The sync context names the connection's public id.
set local role provena_worker;
select is(pg_temp.keys(private.load_booking_sync_context(pg_temp.u(41))),
  array['candidateEmails', 'connectionPublicId', 'providerUserId', 'subscriptionCreator', 'subscriptionId'],
  'the sync context carries exactly its five keys');
select is(private.load_booking_sync_context(pg_temp.u(41))->>'connectionPublicId',
  pg_temp.public_id(pg_temp.u(41))::text, 'the public id is the connection''s own');
select is(private.load_booking_sync_context(pg_temp.u(44)), null::jsonb, 'a retired connection still has none');

-- 4. A re-created subscription is stored under the catch-up claim.
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
set local role provena_worker;
select is(private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(99),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret'))), 'claim_lost', 'another claim token loses');
select is(private.replace_booking_subscription(pg_temp.u(41), null,
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret'))), 'claim_lost', 'no claim token loses');
select is(private.replace_booking_subscription(pg_temp.u(99), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret'))), 'claim_lost', 'an unknown connection loses');
select is(private.replace_booking_subscription(pg_temp.u(44), pg_temp.u(74),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERG',
    pg_temp.envelope('newsecret'))), 'claim_lost', 'a disconnected connection loses');
select is(private.replace_booking_subscription(pg_temp.u(45), pg_temp.u(75),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERL',
    pg_temp.envelope('newsecret'))), 'claim_lost', 'a connection with a teardown pending loses');
select is(pg_temp.account(pg_temp.u(45))->>'subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUBL',
  'and keeps the subscription its teardown will remove');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71), interval '11 minutes');
set local role provena_worker;
select is(private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret'))), 'claim_lost', 'a claim older than ten minutes loses');
set local role provena_migrator;
update app.provider_connections set status = 'revoked', revoked_at = now() where id = pg_temp.u(41);
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
set local role provena_worker;
select is(private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret'))), 'claim_lost', 'a revoked connection loses');
set local role provena_migrator;
update app.provider_connections set status = 'degraded', revoked_at = null where id = pg_temp.u(41);
set local role provena_worker;
select is(pg_temp.account(pg_temp.u(41)) - 'syncToken' - 'claim',
  pg_catalog.jsonb_build_object('subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUBA',
    'creator', 'https://api.calendly.com/users/USERA', 'secret', pg_temp.envelope('secret')),
  'nothing was written by a lost claim');
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/a/b', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret')))$$, 'P0001', 'booking subscription replacement is malformed',
  'a malformed subscription id is refused');
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://evil.example.test/users/USERA',
    pg_temp.envelope('newsecret')))$$, 'P0001', 'booking subscription replacement is malformed',
  'a malformed creator is refused');
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', null,
    pg_temp.envelope('newsecret')))$$, 'P0001', 'booking subscription replacement is malformed',
  'a Calendly subscription without its creator is refused');
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    'plain-signing-key'))$$, 'P0001', 'booking subscription replacement is malformed',
  'a secret that is not an envelope is refused');
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret')) || '{"accessTokenEnvelope":"x"}')$$, 'P0001',
  'booking subscription replacement is malformed', 'an extra key is refused');
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71), '[]'::jsonb)$$,
  'P0001', 'booking subscription replacement is malformed', 'a replacement that is not an object is refused');
-- A failed reconnect marked the subscription lost.
set local role provena_migrator;
update app.booking_accounts set subscription_lost_at = now() where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71),
  pg_temp.replacement('https://api.calendly.com/webhook_subscriptions/SUBB', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('newsecret'))), 'replaced', 'a degraded connection''s subscription is replaced');
select is(pg_temp.account(pg_temp.u(41)) - 'syncToken',
  pg_catalog.jsonb_build_object('subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUBB',
    'creator', 'https://api.calendly.com/users/USERA', 'secret', pg_temp.envelope('newsecret'),
    'claim', pg_temp.u(71)),
  'the new subscription, creator and secret are stored and the claim is still held');
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(41))),
  pg_catalog.jsonb_build_object('outcome', 'live', 'connectionId', pg_temp.u(41),
    'secretEnvelope', pg_temp.envelope('newsecret'), 'subscriptionCreator', 'https://api.calendly.com/users/USERA'),
  'deliveries are verified with the new secret and creator');
select is(private.load_booking_sync_context(pg_temp.u(41))->>'subscriptionId',
  'https://api.calendly.com/webhook_subscriptions/SUBB', 'the next catch-up checks the new subscription');
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(71),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":"calendly.v1.1.0"}'), 'settled',
  'the catch-up then settles');
set local role provena_migrator;
select is((select status::text from app.provider_connections where id = pg_temp.u(41)), 'connected',
  'and the connection is healthy again');
select ok((select subscription_lost_at is null from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'because the repair cleared the lost-subscription mark');
select pg_temp.claim(pg_temp.u(42), pg_temp.u(72));
select pg_temp.claim(pg_temp.u(43), pg_temp.u(73));
set local role provena_worker;
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(42), pg_temp.u(72),
  pg_temp.replacement('43', 'https://api.calendly.com/users/USERA', pg_temp.envelope('calnew')))$$, 'P0001',
  'booking subscription replacement is malformed', 'a creator is refused on cal.com');
select is(private.replace_booking_subscription(pg_temp.u(42), pg_temp.u(72),
  pg_temp.replacement('43', null, pg_temp.envelope('calnew'))), 'replaced', 'a cal.com webhook can be replaced');
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(43), pg_temp.u(73),
  pg_temp.replacement('channel-2', null, pg_temp.envelope('gnew')))$$, 'P0001',
  'booking subscription replacement is malformed', 'a Google channel is refused');

-- 4b. Before creating a subscription the worker asks whether its claim is
-- still live, so a disconnect mid-run fails closed.
reset role;
select has_function('private', 'booking_sync_claim_is_live', array['uuid', 'uuid'],
  'the live-claim door exists');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.booking_sync_claim_is_live(uuid,uuid)',
    'EXECUTE'),
  'the worker can ask whether its claim is live');
select ok(not exists(select 1 from other_roles r
    where pg_catalog.has_function_privilege(r.name, 'private.booking_sync_claim_is_live(uuid,uuid)', 'EXECUTE')),
  'no other role can');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
set local role provena_worker;
select ok(private.booking_sync_claim_is_live(pg_temp.u(41), pg_temp.u(71)),
  'a fresh claim on a live connection is live');
select ok(not private.booking_sync_claim_is_live(pg_temp.u(41), pg_temp.u(99)), 'another claim token is not');
select ok(not private.booking_sync_claim_is_live(pg_temp.u(44), pg_temp.u(74)), 'a retired connection is not');
select ok(not private.booking_sync_claim_is_live(pg_temp.u(45), pg_temp.u(75)),
  'a connection with a teardown pending is not');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71), interval '11 minutes');
set local role provena_worker;
select ok(not private.booking_sync_claim_is_live(pg_temp.u(41), pg_temp.u(71)),
  'a claim older than ten minutes is not');
set local role provena_migrator;
select pg_temp.claim(pg_temp.u(41), pg_temp.u(71));
update app.provider_connections set status = 'revoked', revoked_at = now() where id = pg_temp.u(41);
set local role provena_worker;
select ok(not private.booking_sync_claim_is_live(pg_temp.u(41), pg_temp.u(71)), 'a revoked connection is not');
set local role provena_migrator;
update app.provider_connections set status = 'connected', revoked_at = null where id = pg_temp.u(41);
select pg_temp.claim(pg_temp.u(42), pg_temp.u(72));
set local role provena_worker;
select ok(private.booking_sync_claim_is_live(pg_temp.u(42), pg_temp.u(72)), 'a claimed cal.com connection is live');
set local role provena_migrator;
select ok(private.request_booking_teardown(pg_temp.u(42), pg_temp.u(81))->>'outcome' = 'accepted',
  'the hiring manager disconnects mid-run');
set local role provena_worker;
select ok(not private.booking_sync_claim_is_live(pg_temp.u(42), pg_temp.u(72)),
  'and the run''s claim is no longer live, though it still holds the token');
set local role provena_migrator;
select is((select reconcile_claim_token from app.booking_accounts where provider_connection_id = pg_temp.u(42)),
  pg_temp.u(72), 'the disconnect leaves the catch-up claim in place');
set local role provena_web;
select throws_ok($$select private.booking_sync_claim_is_live(pg_temp.u(41), pg_temp.u(71))$$, '42501', null,
  'the web runtime cannot ask');
reset role;

-- 5. Only the worker can replace a subscription.
set local role provena_web;
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71), '{}'::jsonb)$$,
  '42501', null, 'the web runtime is refused');
reset role;
set local role authenticated;
select throws_ok($$select private.replace_booking_subscription(pg_temp.u(41), pg_temp.u(71), '{}'::jsonb)$$,
  '42501', null, 'the browser role is refused');

-- 6. A catch-up whose check read the stored subscription active clears a mark
-- a failed reconnect left; one that did not keeps it.
reset role;
set local role provena_migrator;
update app.booking_accounts set subscription_lost_at = now() where provider_connection_id = pg_temp.u(41);
update app.provider_connections set status = 'degraded', last_error_code = 'calendly_unavailable'
where id = pg_temp.u(41);
select pg_temp.claim(pg_temp.u(41), pg_temp.u(91));
set local role provena_worker;
select throws_ok($$select private.finish_booking_sync(pg_temp.u(41), pg_temp.u(91),
  '{"outcome":"deferred","cursor":"2026-12-01T00:00:00Z","syncToken":null,"subscriptionConfirmed":true}')$$,
  'P0001', 'booking sync result is malformed', 'only a reconciled run may confirm the subscription');
select throws_ok($$select private.finish_booking_sync(pg_temp.u(41), pg_temp.u(91),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":null,"subscriptionConfirmed":"yes"}')$$,
  'P0001', 'booking sync result is malformed', 'and only with a boolean');
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(91),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":null,"subscriptionConfirmed":false}'),
  'settled', 'a run that could not confirm the subscription settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', c.status, 'error', c.last_error_code,
    'lost', a.subscription_lost_at is not null)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  where c.id = pg_temp.u(41)),
  '{"status":"degraded","error":"calendly_unavailable","lost":true}'::jsonb,
  'and keeps the connection degraded with its mark');
select pg_temp.claim(pg_temp.u(41), pg_temp.u(92));
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(92),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":null,"subscriptionConfirmed":true}'),
  'settled', 'a run that read the stored subscription active settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', c.status, 'error', c.last_error_code,
    'lost', a.subscription_lost_at is not null)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  where c.id = pg_temp.u(41)),
  '{"status":"connected","error":null,"lost":false}'::jsonb,
  'and clears the mark and the degraded state');
select ok(not exists(select 1 from app.operator_tasks
    where dedupe_key = 'booking_connection_unhealthy:' || pg_temp.u(41)::text and status = 'open'),
  'which closes the unhealthy task');

select * from finish();
rollback;
