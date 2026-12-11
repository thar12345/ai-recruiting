-- Google Calendar channel renewal: a daily claim on channels expiring within
-- 72 hours, the new channel staged beside the live one before the watch call,
-- pings accepted on either channel while it is staged, and the live channel
-- replaced only when the watched channel settles.
begin;
select plan(98);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;

-- 1. Revision, columns, doors and grants.
select ok(exists(select 1 from app.schema_revisions where revision = '20261211022400'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the channel renewal revision keeps the runtime floor');
select has_column('app', 'booking_accounts', 'renewal_claim_token', 'a booking account holds a renewal claim token');
select has_column('app', 'booking_accounts', 'renewal_claimed_at', 'a booking account records when the renewal was claimed');
select has_column('app', 'booking_accounts', 'pending_subscription_id', 'a booking account stages a renewed channel');
select has_column('app', 'booking_accounts', 'pending_webhook_secret_envelope',
  'a booking account stages the renewed channel token');
select ok(pg_catalog.to_regprocedure('private.claim_google_calendar_renewals(uuid,integer)') is not null
  and pg_catalog.to_regprocedure('private.store_google_calendar_channel(uuid,uuid,text,text)') is not null
  and pg_catalog.to_regprocedure('private.settle_google_calendar_channel(uuid,uuid,text,text,timestamptz)') is not null
  and pg_catalog.to_regprocedure('private.discard_google_calendar_channel(uuid,uuid,text)') is not null
  and pg_catalog.to_regprocedure('private.load_google_calendar_channel_token(uuid,text)') is not null
  and pg_catalog.to_regprocedure('private.flag_google_calendar_channel_at_risk(uuid,uuid,boolean,text)') is not null,
  'the six renewal doors exist');
create temporary table worker_doors(signature text) on commit drop;
insert into worker_doors values
  ('private.claim_google_calendar_renewals(uuid,integer)'),
  ('private.store_google_calendar_channel(uuid,uuid,text,text)'),
  ('private.settle_google_calendar_channel(uuid,uuid,text,text,timestamptz)'),
  ('private.discard_google_calendar_channel(uuid,uuid,text)'),
  ('private.load_google_calendar_channel_token(uuid,text)'),
  ('private.flag_google_calendar_channel_at_risk(uuid,uuid,boolean,text)'),
  ('private.request_booking_sync(uuid,text)');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')) from worker_doors)
  and not exists(select 1 from worker_doors d
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
      ('provena_release_operator'), ('provena_backup'), ('provena_web')) r(name)
    where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'every renewal door, the channel token door and the replaced ping door are callable by the worker only');

-- Fixtures. 41 expires tomorrow; 42 in five days; 43 is revoked; 44 is
-- retired; 45 has a setup pending; 46 holds a channel with no known expiry;
-- 47 is already claimed; 48 is cal.com; 49 expires in 71 hours; 50 in 73.
grant provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
create temporary table ids(name text primary key, id uuid) on commit drop;
grant select on ids to provena_worker;
create function pg_temp.id(p_name text) returns uuid language sql stable as $fn$
  select id from pg_temp.ids where name = p_name;
$fn$;
grant execute on function pg_temp.id(text) to provena_worker;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'renewal-member@example.test', 'Renewal Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Renewal Co', 'renewal-co', 'UTC', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, revoked_at, created_by_member_id)
select pg_temp.u(v.n), v.provider, 'company', pg_temp.u(21)::text || ':hm' || v.n::text || '@example.test',
  pg_temp.u(21), case v.provider when 'calcom' then 'cal.com' else 'Google Calendar' end,
  v.status::app.connection_status, '{}', '{}', case when v.status = 'connected' then now() - interval '1 day' end,
  case when v.status = 'revoked' then now() end, pg_temp.u(11)
from (values (41, 'google_calendar', 'connected'), (42, 'google_calendar', 'connected'),
  (43, 'google_calendar', 'revoked'), (44, 'google_calendar', 'connected'), (45, 'google_calendar', 'connected'),
  (46, 'google_calendar', 'connected'), (47, 'google_calendar', 'connected'), (48, 'calcom', 'connected'),
  (49, 'google_calendar', 'connected'), (50, 'google_calendar', 'connected')
) v(n, provider, status);
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope, subscription_resource_id, subscription_expires_at,
  retired_at, work_operation, work_status, next_attempt_at, renewal_claim_token, renewal_claimed_at)
select c.id, c.provider, c.company_id, 'hm' || v.n::text || '@example.test',
  case c.provider when 'calcom' then 'api_key' else 'oauth' end,
  pg_temp.envelope('access' || v.n::text), v.channel, pg_temp.envelope('secret' || v.n::text), v.resource,
  now() + v.expires_in, case when v.n = 44 then now() - interval '1 hour' end,
  case when v.n = 45 then 'setup' end, case when v.n = 45 then 'pending' else 'idle' end,
  case when v.n = 45 then now() end,
  case when v.n = 47 then pg_temp.u(80) end, case when v.n = 47 then now() - interval '1 minute' end
from (values
  (41, 'chan41', 'res-41', interval '1 day'),
  (42, 'chan42', 'res-42', interval '5 days'),
  (43, 'chan43', 'res-43', interval '1 hour'),
  (44, 'chan44', 'res-44', interval '1 hour'),
  (45, 'chan45', 'res-45', interval '1 hour'),
  (46, 'chan46', null, null),
  (47, 'chan47', 'res-47', interval '1 hour'),
  (48, '48', null, null),
  (49, 'chan49', 'res-49', interval '71 hours'),
  (50, 'chan50', 'res-50', interval '73 hours')
) v(n, channel, resource, expires_in)
join app.provider_connections c on c.id = pg_temp.u(v.n);
insert into ids select 'pub' || v.n, public_id from (values (41), (43), (44), (46), (47), (48), (49), (50)) v(n)
join app.provider_connections on id = pg_temp.u(v.n);

select throws_ok($$update app.booking_accounts set renewal_claim_token = pg_temp.u(90), renewal_claimed_at = now()
  where provider_connection_id = pg_temp.u(48)$$, '23514', null, 'only a Google connection can hold a renewal claim');
select throws_ok($$update app.booking_accounts set pending_subscription_id = '48b',
  pending_webhook_secret_envelope = pg_temp.envelope('pending48') where provider_connection_id = pg_temp.u(48)$$,
  '23514', null, 'only a Google connection can stage a channel');
select throws_ok($$update app.booking_accounts set pending_subscription_id = 'chan42b'
  where provider_connection_id = pg_temp.u(42)$$, '23514', null, 'a staged channel needs its token');
select throws_ok($$update app.booking_accounts set pending_subscription_id = 'not a channel',
  pending_webhook_secret_envelope = pg_temp.envelope('pending42') where provider_connection_id = pg_temp.u(42)$$,
  '23514', null, 'a staged channel id must be a Google channel id');
select throws_ok($$update app.booking_accounts set pending_subscription_id = 'chan42b',
  pending_webhook_secret_envelope = 'plain-token' where provider_connection_id = pg_temp.u(42)$$,
  '23514', null, 'a staged channel token must be an envelope');

-- 2. The claim, and its 72-hour boundary.
set local role provena_worker;
select is(private.claim_google_calendar_renewals(pg_temp.u(81), 50),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('connectionId', pg_temp.u(41), 'publicId', pg_temp.id('pub41')),
    pg_catalog.jsonb_build_object('connectionId', pg_temp.u(46), 'publicId', pg_temp.id('pub46')),
    pg_catalog.jsonb_build_object('connectionId', pg_temp.u(49), 'publicId', pg_temp.id('pub49'))),
  'the renewal claims live Google channels expiring within 72 hours or with no known expiry, and nothing revoked, retired, busy, claimed or further out');
set local role provena_migrator;
select ok((select renewal_claim_token = pg_temp.u(81) from app.booking_accounts
  where provider_connection_id = pg_temp.u(49))
  and (select renewal_claim_token is null from app.booking_accounts where provider_connection_id = pg_temp.u(50)),
  'a channel expiring in 71 hours is claimed and one expiring in 73 hours is not');
set local role provena_worker;
select is(private.claim_google_calendar_renewals(pg_temp.u(82), 50), '[]'::jsonb,
  'claimed channels are not claimed again');

-- 3. Stage first; the live channel is untouched.
select is(private.store_google_calendar_channel(pg_temp.u(41), pg_temp.u(82), 'chan41b', pg_temp.envelope('token41b')),
  '{"outcome":"claim_lost"}'::jsonb, 'storing without the claim is refused');
select is(private.store_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'not a channel', pg_temp.envelope('token41b')),
  '{"outcome":"invalid_request"}'::jsonb, 'a malformed channel id is refused');
select is(private.store_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'chan41b', 'plain-token'),
  '{"outcome":"invalid_request"}'::jsonb, 'a plaintext channel token is refused');
select is(private.store_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'chan41b', pg_temp.envelope('token41b')),
  '{"outcome":"stored"}'::jsonb, 'the new channel is staged');
set local role provena_migrator;
select ok((select subscription_id = 'chan41' and webhook_secret_envelope = pg_temp.envelope('secret41')
    and subscription_resource_id = 'res-41' and subscription_expires_at = now() + interval '1 day'
    and pending_subscription_id = 'chan41b' and pending_webhook_secret_envelope = pg_temp.envelope('token41b')
    and renewal_claim_token = pg_temp.u(81)
  from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'the staged channel sits beside the live one, which keeps its token, resource id and expiry, and the claim is still held');
set local role provena_worker;
select is(private.load_google_calendar_channel_token(pg_temp.id('pub41'), 'chan41'), pg_temp.envelope('secret41'),
  'the live channel''s token is loaded while a renewal is pending');
select is(private.load_google_calendar_channel_token(pg_temp.id('pub41'), 'chan41b'), pg_temp.envelope('token41b'),
  'the staged channel''s token is loaded while a renewal is pending');
select is(private.load_google_calendar_channel_token(pg_temp.id('pub41'), 'chan99'), null,
  'no token is loaded for a channel the connection does not hold');
select is(private.load_google_calendar_channel_token(pg_temp.id('pub41'), null), null,
  'no token is loaded without a channel id');
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan41'), 'requested',
  'a ping on the live channel requests a sync while a renewal is pending');
set local role provena_migrator;
update app.booking_accounts set sync_requested_at = null where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan41b'), 'requested',
  'a ping on the staged channel requests a sync');
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan99'), 'unknown',
  'a ping on any other channel is ignored');
select is(private.store_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'chan41b', pg_temp.envelope('token41b')),
  '{"outcome":"stored"}'::jsonb, 'a retried store stages the same channel again');

-- 4. A failed watch discards the staged channel and keeps the live one.
select is(private.store_google_calendar_channel(pg_temp.u(49), pg_temp.u(81), 'chan49b', pg_temp.envelope('token49b')),
  '{"outcome":"stored"}'::jsonb, 'a second claimed connection stages its channel');
select is(private.discard_google_calendar_channel(pg_temp.u(49), pg_temp.u(82), 'chan49b'), 'claim_lost',
  'discarding without the claim is refused');
set local role provena_migrator;
select ok((select pending_subscription_id = 'chan49b' and renewal_claim_token = pg_temp.u(81)
  from app.booking_accounts where provider_connection_id = pg_temp.u(49)),
  'a refused discard changes nothing');
set local role provena_worker;
select is(private.discard_google_calendar_channel(pg_temp.u(49), pg_temp.u(81), 'chan49b'), 'discarded',
  'the renewal discards its staged channel after a failed watch');
set local role provena_migrator;
select ok((select subscription_id = 'chan49' and webhook_secret_envelope = pg_temp.envelope('secret49')
    and subscription_resource_id = 'res-49' and subscription_expires_at = now() + interval '71 hours'
    and pending_subscription_id is null and pending_webhook_secret_envelope is null
    and renewal_claim_token = pg_temp.u(81)
  from app.booking_accounts where provider_connection_id = pg_temp.u(49)),
  'the discard clears the staged channel, keeps the claim for a retry, and leaves the live channel intact');
set local role provena_worker;
select is(private.load_google_calendar_channel_token(pg_temp.id('pub49'), 'chan49'), pg_temp.envelope('secret49'),
  'the live channel''s token still loads after a failed watch');
select is(private.load_google_calendar_channel_token(pg_temp.id('pub49'), 'chan49b'), null,
  'the discarded channel''s token no longer loads');
select is(private.request_booking_sync(pg_temp.id('pub49'), 'chan49'), 'requested',
  'pings on the live channel still request a sync after a failed watch');
select is(private.request_booking_sync(pg_temp.id('pub49'), 'chan49b'), 'unknown',
  'pings on the discarded channel are ignored');

-- 5. A settle swaps the staged channel in and returns the one it replaced.
select is(private.settle_google_calendar_channel(pg_temp.u(41), pg_temp.u(82), 'chan41b', 'res-41b',
  now() + interval '7 days'), '{"outcome":"claim_lost"}'::jsonb, 'settling without the claim is refused');
select is(private.settle_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'chan41b', 'res-41b',
  now() - interval '1 hour'), '{"outcome":"invalid_request"}'::jsonb, 'an expiry in the past is refused');
select is(private.settle_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'chan41b', 'res 41b',
  now() + interval '7 days'), '{"outcome":"invalid_request"}'::jsonb, 'a malformed resource id is refused');
select is(private.settle_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'chan41b', 'res-41b',
  now() + interval '7 days'),
  '{"outcome":"settled","previousChannelId":"chan41","previousResourceId":"res-41"}'::jsonb,
  'the watched channel settles and the replaced channel comes back to be stopped');
set local role provena_migrator;
select ok((select subscription_id = 'chan41b' and webhook_secret_envelope = pg_temp.envelope('token41b')
    and subscription_resource_id = 'res-41b' and subscription_expires_at = now() + interval '7 days'
    and pending_subscription_id is null and pending_webhook_secret_envelope is null
    and renewal_claim_token is null and renewal_claimed_at is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'the staged channel and token become live with their resource id and expiry, and the claim is released');
update app.booking_accounts set sync_requested_at = null where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.load_google_calendar_channel_token(pg_temp.id('pub41'), 'chan41'), null,
  'the replaced channel''s token no longer loads');
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan41'), 'unknown',
  'pings on the replaced channel are ignored');
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan41b'), 'requested',
  'pings on the settled channel request a sync');
select is(private.settle_google_calendar_channel(pg_temp.u(41), pg_temp.u(81), 'chan41b', 'res-41b',
  now() + interval '7 days'), '{"outcome":"claim_lost"}'::jsonb, 'a settlement replayed after release is refused');
select is(private.store_google_calendar_channel(pg_temp.u(46), pg_temp.u(81), 'chan46b', pg_temp.envelope('token46b')),
  '{"outcome":"stored"}'::jsonb, 'a channel with no known expiry is renewed too');
select is(private.settle_google_calendar_channel(pg_temp.u(46), pg_temp.u(81), 'chan46b', 'res-46b',
  now() + interval '7 days'),
  '{"outcome":"settled","previousChannelId":"chan46","previousResourceId":null}'::jsonb,
  'a replaced channel whose resource id was never known comes back without one');

-- 6. A late retry: the claim expired, and then another renewal took it.
set local role provena_migrator;
update app.booking_accounts set renewal_claimed_at = now() - interval '11 minutes'
where provider_connection_id in (pg_temp.u(47), pg_temp.u(49));
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(47), pg_temp.u(80), 'chan47b', pg_temp.envelope('token47b')),
  '{"outcome":"stored"}'::jsonb, 'a store after the claim expired, before anything reclaimed it, still stages');
select is(private.claim_google_calendar_renewals(pg_temp.u(85), 50),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('connectionId', pg_temp.u(47), 'publicId', pg_temp.id('pub47')),
    pg_catalog.jsonb_build_object('connectionId', pg_temp.u(49), 'publicId', pg_temp.id('pub49'))),
  'an expired claim is claimed again, and so is a channel whose renewal failed');
select is(private.store_google_calendar_channel(pg_temp.u(47), pg_temp.u(85), 'chan47c', pg_temp.envelope('token47c')),
  '{"outcome":"stored"}'::jsonb, 'the reclaimed connection stages its new channel');
select is(private.settle_google_calendar_channel(pg_temp.u(47), pg_temp.u(80), 'chan47b', 'res-47b',
  now() + interval '7 days'), '{"outcome":"claim_lost"}'::jsonb, 'the late run''s settle is refused');
select is(private.discard_google_calendar_channel(pg_temp.u(47), pg_temp.u(80), 'chan47b'), 'claim_lost',
  'the late run''s discard is refused');
select is(private.store_google_calendar_channel(pg_temp.u(47), pg_temp.u(80), 'chan47x', pg_temp.envelope('token47x')),
  '{"outcome":"claim_lost"}'::jsonb, 'the late run''s store is refused once another renewal reclaimed it');
set local role provena_migrator;
select ok((select subscription_id = 'chan47' and webhook_secret_envelope = pg_temp.envelope('secret47')
    and pending_subscription_id = 'chan47c' and renewal_claim_token = pg_temp.u(85)
  from app.booking_accounts where provider_connection_id = pg_temp.u(47)),
  'the late run leaves the live channel, the new staged channel and the new claim alone');

-- 7. A claim that lapsed between store and settle still owns its channel.
update app.booking_accounts set renewal_claimed_at = now() - interval '11 minutes'
where provider_connection_id = pg_temp.u(47);
set local role provena_worker;
select is(private.settle_google_calendar_channel(pg_temp.u(47), pg_temp.u(85), 'chan47c', 'res-47c',
  now() + interval '7 days'),
  '{"outcome":"settled","previousChannelId":"chan47","previousResourceId":"res-47"}'::jsonb,
  'a lapsed claim that nothing replaced still settles its own channel');

-- 8. A reconnect between store and settle supersedes the renewal.
set local role provena_migrator;
update app.booking_accounts set renewal_claim_token = pg_temp.u(87), renewal_claimed_at = now()
where provider_connection_id = pg_temp.u(47);
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(47), pg_temp.u(87), 'chan47d', pg_temp.envelope('token47d')),
  '{"outcome":"stored"}'::jsonb, 'the renewal stages its channel before a reconnect is requested');
set local role provena_migrator;
update app.booking_accounts set work_operation = 'setup', work_status = 'pending', next_attempt_at = now()
where provider_connection_id = pg_temp.u(47);
set local role provena_worker;
select is(private.settle_google_calendar_channel(pg_temp.u(47), pg_temp.u(87), 'chan47d', 'res-47d',
  now() + interval '7 days'), '{"outcome":"superseded"}'::jsonb, 'a reconnect that holds the connection wins the settle');
set local role provena_migrator;
select ok((select subscription_id = 'chan47c' and webhook_secret_envelope = pg_temp.envelope('token47c')
    and subscription_resource_id = 'res-47c'
    and pending_subscription_id is null and pending_webhook_secret_envelope is null
    and renewal_claim_token is null and renewal_claimed_at is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(47)),
  'the superseded settle clears the staged channel and the claim and keeps the live channel');
set local role provena_worker;
select is(private.load_google_calendar_channel_token(pg_temp.id('pub47'), 'chan47c'), pg_temp.envelope('token47c'),
  'pings on the live channel still authenticate after a superseded renewal');
select is(private.load_google_calendar_channel_token(pg_temp.id('pub47'), 'chan47d'), null,
  'pings on the superseded channel no longer authenticate');

-- 9. A staged channel that is no longer this run's is superseded too.
set local role provena_migrator;
update app.booking_accounts set work_operation = null, work_status = 'idle', next_attempt_at = null,
  renewal_claim_token = pg_temp.u(88), renewal_claimed_at = now()
where provider_connection_id = pg_temp.u(47);
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(47), pg_temp.u(88), 'chan47e', pg_temp.envelope('token47e')),
  '{"outcome":"stored"}'::jsonb, 'a retried attempt stages a fresh channel');
select is(private.settle_google_calendar_channel(pg_temp.u(47), pg_temp.u(88), 'chan47d', 'res-47d',
  now() + interval '7 days'), '{"outcome":"superseded"}'::jsonb,
  'a channel that is no longer the staged one is not settled');
set local role provena_migrator;
select ok((select subscription_id = 'chan47c' and pending_subscription_id is null and renewal_claim_token is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(47)),
  'the superseded settlement keeps the live channel, clears the staged one and releases the claim');

-- 10. A busy or dead connection gains no channel, and pings need a live one.
update app.booking_accounts set renewal_claim_token = pg_temp.u(84), renewal_claimed_at = now()
where provider_connection_id = pg_temp.u(45);
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(45), pg_temp.u(84), 'chan45b', pg_temp.envelope('token45b')),
  '{"outcome":"unavailable"}'::jsonb, 'a connection being set up gains no channel');
set local role provena_migrator;
select ok((select subscription_id = 'chan45' and pending_subscription_id is null and renewal_claim_token is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(45)),
  'the refused store stages nothing and releases the claim');
set local role provena_worker;
select ok(private.load_google_calendar_channel_token(pg_temp.id('pub43'), 'chan43') is null
  and private.load_google_calendar_channel_token(pg_temp.id('pub44'), 'chan44') is null
  and private.load_google_calendar_channel_token(pg_temp.id('pub48'), '48') is null
  and private.load_google_calendar_channel_token(pg_temp.u(99), 'chan41b') is null,
  'no channel token loads for a revoked, retired, cal.com or unknown connection');
-- 11. A failed renewal marks the subscription lost until a renewal succeeds.
set local role provena_migrator;
update app.booking_accounts set renewal_claim_token = pg_temp.u(90), renewal_claimed_at = now()
where provider_connection_id = pg_temp.u(42);
set local role provena_worker;
select is(private.flag_google_calendar_channel_at_risk(pg_temp.u(42), pg_temp.u(91), true, 'google_calendar_forbidden'),
  'claim_lost', 'flagging needs the renewal claim');
select is(private.flag_google_calendar_channel_at_risk(pg_temp.u(42), pg_temp.u(90), false, 'google_calendar_unavailable'),
  'not_due', 'a transient failure with days of the channel left is left to the next run');
select is(private.flag_google_calendar_channel_at_risk(pg_temp.u(42), pg_temp.u(90), true, 'google_calendar_forbidden'),
  'flagged', 'a permanent watch refusal is flagged');
set local role provena_migrator;
select ok((select a.subscription_lost_at is not null and c.status = 'degraded'
    and c.last_error_code = 'google_calendar_forbidden'
  from app.booking_accounts a join app.provider_connections c on c.id = a.provider_connection_id
  where a.provider_connection_id = pg_temp.u(42)),
  'the flag marks the subscription lost and degrades the connection');
update app.booking_accounts set reconcile_claim_token = pg_temp.u(92), reconcile_claimed_at = now()
where provider_connection_id = pg_temp.u(42);
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(42), pg_temp.u(92),
  pg_catalog.jsonb_build_object('outcome', 'reconciled', 'cursor', now(), 'syncToken', 'tok-42')), 'settled',
  'a sync finishes while the subscription is lost');
set local role provena_migrator;
select ok((select status = 'degraded' and last_error_code = 'google_calendar_forbidden'
  from app.provider_connections where id = pg_temp.u(42)),
  'a successful sync does not clear a lost subscription');
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(42), pg_temp.u(90), 'chan42b', pg_temp.envelope('token42b')),
  '{"outcome":"stored"}'::jsonb, 'the next renewal stages a channel');
select is(private.settle_google_calendar_channel(pg_temp.u(42), pg_temp.u(90), 'chan42b', 'res-42b',
  now() + interval '7 days')->>'outcome', 'settled', 'the next renewal settles');
set local role provena_migrator;
select ok((select subscription_lost_at is null from app.booking_accounts where provider_connection_id = pg_temp.u(42)),
  'a successful renewal clears the lost subscription');
update app.booking_accounts set reconcile_claim_token = pg_temp.u(93), reconcile_claimed_at = now()
where provider_connection_id = pg_temp.u(42);
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(42), pg_temp.u(93),
  pg_catalog.jsonb_build_object('outcome', 'reconciled', 'cursor', now(), 'syncToken', 'tok-42b')), 'settled',
  'the next sync finishes');
set local role provena_migrator;
select ok((select status = 'connected' and last_error_code is null
  from app.provider_connections where id = pg_temp.u(42)),
  'the next sync after the renewal marks the connection healthy again');

-- 12. A reconnect that finishes between store and settle takes the renewal's
-- claim, so the renewal stops only its own channel and flags nothing.
set local role provena_migrator;
update app.booking_accounts set renewal_claim_token = pg_temp.u(94), renewal_claimed_at = now()
where provider_connection_id = pg_temp.u(50);
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(50), pg_temp.u(94), 'chan50b', pg_temp.envelope('token50b')),
  '{"outcome":"stored"}'::jsonb, 'the renewal stages its channel before the reconnect');
set local role provena_migrator;
update app.booking_accounts set work_operation = 'setup', work_status = 'claimed', claim_token = pg_temp.u(95),
  claimed_at = now(), next_attempt_at = null
where provider_connection_id = pg_temp.u(50);
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(50), pg_temp.u(95), pg_catalog.jsonb_build_object(
    'outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('access50s'),
    'accessTokenExpiresAt', now() + interval '1 hour', 'providerUserId', '5050',
    'providerEmail', 'hm50@example.test', 'subscriptionId', 'chan50s',
    'webhookSecretEnvelope', pg_temp.envelope('token50s'), 'subscriptionResourceId', 'res-50s',
    'subscriptionExpiresAt', now() + interval '7 days')),
  'settled', 'the reconnect settles while the renewal is watching');
select is(private.flag_google_calendar_channel_at_risk(pg_temp.u(50), pg_temp.u(94), true, 'google_calendar_forbidden'),
  'claim_lost', 'a renewal watch that failed under the replaced credential flags nothing');
select is(private.settle_google_calendar_channel(pg_temp.u(50), pg_temp.u(94), 'chan50b', 'res-50b',
  now() + interval '7 days'), '{"outcome":"claim_lost"}'::jsonb,
  'a renewal settle after the reconnect does not replace the reconnect''s channel');
set local role provena_migrator;
select ok((select a.subscription_id = 'chan50s' and a.webhook_secret_envelope = pg_temp.envelope('token50s')
    and a.subscription_resource_id = 'res-50s' and a.subscription_lost_at is null
    and a.pending_subscription_id is null and a.pending_webhook_secret_envelope is null
    and a.renewal_claim_token is null and a.renewal_claimed_at is null and c.status = 'connected'
  from app.booking_accounts a join app.provider_connections c on c.id = a.provider_connection_id
  where a.provider_connection_id = pg_temp.u(50)),
  'the reconnect keeps its channel and clears the staged one and the renewal claim');
set local role provena_worker;
select is(private.load_google_calendar_channel_token(pg_temp.id('pub50'), 'chan50b'), null,
  'pings on the channel the renewal staged no longer authenticate after the reconnect');
select is(private.load_google_calendar_channel_token(pg_temp.id('pub50'), 'chan50s'), pg_temp.envelope('token50s'),
  'pings on the reconnect''s channel authenticate');

-- 13. A finished teardown keeps no staged channel or renewal claim.
set local role provena_migrator;
update app.booking_accounts set renewal_claim_token = pg_temp.u(96), renewal_claimed_at = now()
where provider_connection_id = pg_temp.u(50);
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(50), pg_temp.u(96), 'chan50c', pg_temp.envelope('token50c')),
  '{"outcome":"stored"}'::jsonb, 'a renewal stages a channel before the disconnect');
set local role provena_migrator;
update app.booking_accounts set work_operation = 'teardown', work_status = 'claimed', claim_token = pg_temp.u(97),
  claimed_at = now()
where provider_connection_id = pg_temp.u(50);
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(50), pg_temp.u(97),
  '{"outcome":"torn_down"}'::jsonb), 'settled', 'the teardown finishes');
set local role provena_migrator;
select ok((select pending_subscription_id is null and pending_webhook_secret_envelope is null
    and renewal_claim_token is null and renewal_claimed_at is null
    and subscription_id is null and webhook_secret_envelope is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(50)),
  'the teardown clears the staged channel, its token and the renewal claim');

-- 14. A disconnect that arrives while a setup connects keeps the setup's
-- channel for the teardown and clears the renewal's.
update app.booking_accounts set renewal_claim_token = pg_temp.u(98), renewal_claimed_at = now()
where provider_connection_id = pg_temp.u(49);
set local role provena_worker;
select is(private.store_google_calendar_channel(pg_temp.u(49), pg_temp.u(98), 'chan49b', pg_temp.envelope('token49b')),
  '{"outcome":"stored"}'::jsonb, 'a renewal stages a channel before the reconnect and disconnect');
set local role provena_migrator;
update app.booking_accounts set work_operation = 'teardown', work_status = 'claimed', claim_token = pg_temp.u(99),
  claimed_at = now()
where provider_connection_id = pg_temp.u(49);
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(49), pg_temp.u(99), pg_catalog.jsonb_build_object(
    'outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('access49s'),
    'accessTokenExpiresAt', now() + interval '1 hour', 'providerUserId', '4949',
    'subscriptionId', 'chan49s', 'webhookSecretEnvelope', pg_temp.envelope('token49s'),
    'subscriptionResourceId', 'res-49s', 'subscriptionExpiresAt', now() + interval '7 days')),
  'settled', 'the setup that finished under a disconnect settles for the teardown');
set local role provena_migrator;
select ok((select subscription_id = 'chan49s' and work_operation = 'teardown' and work_status = 'pending'
    and pending_subscription_id is null and pending_webhook_secret_envelope is null
    and renewal_claim_token is null and renewal_claimed_at is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(49)),
  'the teardown keeps the setup''s channel to remove and clears the renewal''s staged channel and claim');
set local role provena_worker;
select is(private.settle_google_calendar_channel(pg_temp.u(49), pg_temp.u(98), 'chan49b', 'res-49b',
  now() + interval '7 days'), '{"outcome":"claim_lost"}'::jsonb, 'the late renewal settle answers claim_lost');
select is(private.flag_google_calendar_channel_at_risk(pg_temp.u(49), pg_temp.u(98), true, 'google_calendar_forbidden'),
  'claim_lost', 'the late renewal flag answers claim_lost');

-- 15. The Calendly scheduling page this door records survives the renewal
-- clears: a Calendly setup still stores it and a teardown still clears it.
set local role provena_migrator;
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, created_by_member_id)
values (pg_temp.u(51), 'calendly', 'company', pg_temp.u(21)::text || ':hm51@example.test', pg_temp.u(21), 'Calendly',
  'pending', '{}', '{}', pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  work_operation, work_status, claim_token, claimed_at)
values (pg_temp.u(51), 'calendly', pg_temp.u(21), 'hm51@example.test', 'oauth', 'setup', 'claimed', pg_temp.u(70), now());
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(51), pg_temp.u(70), pg_catalog.jsonb_build_object(
    'outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('access51'),
    'refreshTokenEnvelope', pg_temp.envelope('refresh51'), 'accessTokenExpiresAt', now() + interval '1 hour',
    'providerUserId', 'https://api.calendly.com/users/USER51', 'providerEmail', 'hm51@example.test',
    'subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUB51',
    'subscriptionCreator', 'https://api.calendly.com/users/USER51',
    'webhookSecretEnvelope', pg_temp.envelope('secret51'),
    'providerSchedulingUrl', 'https://calendly.com/hm51-own')),
  'settled', 'a Calendly setup settles through the redefined door');
set local role provena_migrator;
select is((select provider_scheduling_url from app.booking_accounts where provider_connection_id = pg_temp.u(51)),
  'https://calendly.com/hm51-own', 'the Calendly setup still records the scheduling page');
select ok((select pending_subscription_id is null and renewal_claim_token is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(51)),
  'a Calendly connection holds no renewal state');
update app.booking_accounts set work_operation = 'teardown', work_status = 'claimed', claim_token = pg_temp.u(69),
  claimed_at = now()
where provider_connection_id = pg_temp.u(51);
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(51), pg_temp.u(69), '{"outcome":"torn_down"}'::jsonb),
  'settled', 'the Calendly teardown finishes');
set local role provena_migrator;
select ok((select provider_scheduling_url is null and access_token_envelope is null
  from app.booking_accounts where provider_connection_id = pg_temp.u(51)),
  'the Calendly teardown still clears the scheduling page');
set local role provena_worker;
select * from finish();
rollback;
