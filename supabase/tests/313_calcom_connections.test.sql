-- A hiring manager connects cal.com through a private link; secrets stay ciphertext.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('31300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261126213800'
  and minimum_runtime_revision = '20261117030958' and release_sha is null),
  'the cal.com connection revision keeps the runtime floor');

-- Grants: web doors for web only, worker doors for the worker only.
select ok(not exists(
  select 1 from (values
    ('private.create_calcom_connect_invitation(uuid,uuid,uuid,text,text,uuid,uuid)'),
    ('private.load_calcom_connections(uuid,uuid,uuid)'),
    ('private.load_calcom_connect_invitation(text)'),
    ('private.submit_calcom_api_key(text,text)'),
    ('private.begin_calcom_oauth(text,text,text)'),
    ('private.complete_calcom_oauth(text,text)'),
    ('private.disconnect_calcom_connection(uuid,uuid,uuid,uuid)'),
    ('private.disconnect_calcom_connection_by_invitation(text)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE'))
  and pg_catalog.has_function_privilege('provena_web', 'private.submit_calcom_api_key(text,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.create_calcom_connect_invitation(uuid,uuid,uuid,text,text,uuid,uuid)', 'EXECUTE'),
  'only the web runtime can call the cal.com connect doors');
select ok(not exists(
  select 1 from (values ('private.claim_calcom_connection_work(uuid,uuid)'),
    ('private.settle_calcom_connection_work(uuid,uuid,jsonb)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE'))
  and pg_catalog.has_function_privilege('provena_worker', 'private.claim_calcom_connection_work(uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.settle_calcom_connection_work(uuid,uuid,jsonb)', 'EXECUTE'),
  'only the worker can claim and settle cal.com work');
select ok(not exists(
  select 1 from (values ('private.request_booking_connection_setup(uuid,text,text,text,text)'),
    ('private.request_booking_teardown(uuid,uuid)'), ('private.calcom_envelope_is_valid(text)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('provena_web'), ('provena_worker'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'internal cal.com helpers have no grant');

select ok((select bool_and(relrowsecurity) from pg_catalog.pg_class
  where oid in ('app.booking_connect_invitations'::regclass, 'app.booking_accounts'::regclass)),
  'row-level security is on for both cal.com tables');
select is((
  select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid in ('app.booking_connect_invitations'::regclass, 'app.booking_accounts'::regclass)
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no table privilege on the cal.com tables');
select is((select pg_catalog.array_agg(polname::text order by polname) from pg_catalog.pg_policy
  where polrelid = 'app.booking_accounts'::regclass), array['backup_select'],
  'only the backup read policy exists on cal.com accounts');

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'calcom-member@example.test', 'Cal Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Cal Company', 'cal-company', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Other Company', 'cal-other-company', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.c(31), pg_temp.c(21), 'Engineer', 'active', 'UTC', 'Manager@Example.test', pg_temp.c(11)),
  (pg_temp.c(32), pg_temp.c(22), 'Designer', 'active', 'UTC', 'other@example.test', pg_temp.c(11));

set local role provena_web;
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(2), pg_temp.c(21),
  'manager@example.test', pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'actor_forbidden', 'a wrong auth user is forbidden');
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21),
  'stranger@example.test', pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'not_found', 'only a hiring manager named on a live Role can be invited');
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21),
  'other@example.test', pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'not_found', 'another Company''s hiring manager cannot be invited here');
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21),
  'manager@example.test', 'not-a-hash', pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a malformed token hash is refused');
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21),
  ' Manager@example.test ', pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'accepted', 'a Member creates a link for the Role''s hiring manager');
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21),
  'manager@example.test', pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'accepted', 'the same request replays its receipt');
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21),
  'manager@example.test', pg_temp.hash('t2'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'idempotency_conflict', 'a different request under the same key conflicts');

select is(private.load_calcom_connect_invitation(pg_temp.hash('t1'))->>'status', 'pending',
  'the private link loads its pending invitation');
select is(private.load_calcom_connect_invitation(pg_temp.hash('unknown'))->>'outcome', 'unavailable',
  'an unknown link is unavailable');
select is(private.submit_calcom_api_key(pg_temp.hash('t1'), 'cal_live_0123456789abcdef')->>'outcome',
  'unavailable', 'a plaintext key is refused: only ciphertext is stored');
select is(private.submit_calcom_api_key(pg_temp.hash('t1'), pg_temp.envelope('apikey'))->>'outcome',
  'accepted', 'an encrypted key is accepted');
select is(private.submit_calcom_api_key(pg_temp.hash('t1'), pg_temp.envelope('apikey'))->>'outcome',
  'unavailable', 'a link already connecting does not accept a second key');

set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('provider', provider, 'scope', scope_key, 'status', status::text)
  from app.provider_connections where provider = 'calcom'),
  pg_catalog.jsonb_build_object('provider', 'calcom', 'scope', pg_temp.c(21)::text || ':manager@example.test', 'status', 'pending'),
  'one pending connection per hiring manager per Company');
select is((select pg_catalog.jsonb_build_object('type', event_type, 'keys',
    (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(payload_json) k))
  from app.outbox_events where event_type = 'provena/calcom.connection.setup.requested.v1'),
  pg_catalog.jsonb_build_object('type', 'provena/calcom.connection.setup.requested.v1', 'keys',
    array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion']),
  'the setup intent carries identifiers only');
select throws_ok($$update app.booking_accounts set access_token_envelope = 'cal_live_plaintext'$$,
  '23514', null, 'the table itself refuses a readable token');
select throws_ok($$insert into app.provider_connections(provider, scope_type, scope_key, company_id, display_name,
  config_json, capabilities_json, created_by_member_id) values ('calcom', 'company', '313', pg_temp.c(21), 'x', '{}', '{}', pg_temp.c(11))$$,
  '23514', null, 'a cal.com connection key must name its Company and hiring manager');

set local role provena_worker;
select ok(private.claim_calcom_connection_work(null, pg_temp.c(51)) is not null, 'the worker claims the setup');
select is(private.claim_calcom_connection_work(null, pg_temp.c(52)), null, 'claimed work is not claimed twice');
set local role provena_migrator;
create temporary table calcom_ids on commit drop as
  select id as connection_id from app.provider_connections where provider = 'calcom';
grant select on calcom_ids to provena_worker, provena_web;
set local role provena_worker;
select is(private.settle_calcom_connection_work((select connection_id from calcom_ids), pg_temp.c(52),
  '{"outcome":"torn_down"}'), 'claim_lost', 'a wrong claim token settles nothing');
select is(private.settle_calcom_connection_work((select connection_id from calcom_ids), pg_temp.c(51),
  pg_catalog.jsonb_build_object('outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('access'),
    'refreshTokenEnvelope', null, 'accessTokenExpiresAt', null, 'calcomUserId', 42,
    'calcomEmail', 'someone-else@example.test', 'webhookId', '99',
    'webhookSecretEnvelope', pg_temp.envelope('secret'))), 'settled', 'the worker settles a connection');

set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', c.status::text, 'pending', a.pending_credential_envelope,
    'work', a.work_status, 'webhook', a.subscription_id, 'invite', v.status)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  join app.booking_connect_invitations v on v.provider_connection_id = c.id where v.status <> 'revoked'),
  pg_catalog.jsonb_build_object('status', 'connected', 'pending', null, 'work', 'idle', 'webhook', '99', 'invite', 'connected'),
  'the connection is live, the submitted key is cleared and the link shows connected');

set local role provena_web;
select is(((private.load_calcom_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21))
  #> '{hiringManagers,0,connection}') - 'id'::text) - 'connectedAt'::text,
  '{"status":"connected","workOperation":null,"lastErrorCode":null,"emailMismatch":true}'::jsonb,
  'Members see the connection and the email mismatch, never a secret');
select ok(private.load_calcom_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21))::text !~ 'v1\.1\.',
  'the Member read carries no ciphertext');
select is(private.disconnect_calcom_connection(pg_temp.c(11), pg_temp.c(1), (select connection_id from calcom_ids),
  pg_temp.c(61))->>'outcome', 'accepted', 'a Member disconnects');
select is(private.disconnect_calcom_connection(pg_temp.c(11), pg_temp.c(1), (select connection_id from calcom_ids),
  pg_temp.c(62))->>'outcome', 'already_disconnected', 'a second disconnect is a no-op');
select is(private.load_calcom_connect_invitation(pg_temp.hash('t1'))->>'outcome', 'unavailable',
  'a disconnected link stops working');

set local role provena_worker;
select is(private.claim_calcom_connection_work((select connection_id from calcom_ids), pg_temp.c(53))->>'operation',
  'teardown', 'the worker claims the teardown with the stored token');
select is(private.settle_calcom_connection_work((select connection_id from calcom_ids), pg_temp.c(53),
  '{"outcome":"torn_down"}'), 'settled', 'the teardown settles');
set local role provena_migrator;
select is((select pg_catalog.num_nonnulls(access_token_envelope, refresh_token_envelope, subscription_id,
  webhook_secret_envelope, pending_credential_envelope) from app.booking_accounts), 0,
  'a torn-down connection keeps no secret');

-- OAuth: a hashed state is consumed exactly once.
set local role provena_web;
select is(private.create_calcom_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21),
  'manager@example.test', pg_temp.hash('t3'), pg_temp.c(43), pg_temp.c(44))->>'outcome', 'accepted',
  'a new link can be created after a disconnect');
select is(private.begin_calcom_oauth(pg_temp.hash('t3'), pg_temp.hash('state'), pg_temp.envelope('verifier'))->>'outcome',
  'accepted', 'the link starts OAuth with a hashed state');
select is(private.complete_calcom_oauth(pg_temp.hash('state'), 'plain-code')->>'outcome', 'unavailable',
  'a plaintext code is refused');
select is(private.complete_calcom_oauth(pg_temp.hash('state'), pg_temp.envelope('code'))->>'outcome', 'accepted',
  'the callback stores the encrypted code');
select is(private.complete_calcom_oauth(pg_temp.hash('state'), pg_temp.envelope('code'))->>'outcome', 'unavailable',
  'a replayed state is refused');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('kind', auth_kind, 'work', work_operation,
    'verifier', pending_verifier_envelope is not null) from app.booking_accounts),
  '{"kind":"oauth","work":"setup","verifier":true}'::jsonb, 'the reconnect is queued with its verifier');
select is((select pkce_verifier_ciphertext_or_secret_ref from app.oauth_states where provider = 'calcom'), null,
  'the consumed state no longer holds the verifier');

set local role provena_worker;
select ok(private.claim_calcom_connection_work(null, pg_temp.c(54)) is not null, 'the worker claims the OAuth setup');
select is(private.settle_calcom_connection_work((select connection_id from calcom_ids), pg_temp.c(54),
  '{"outcome":"failed","errorCode":"calcom_oauth_rejected","retryable":true,"revoked":false,"credentialConsumed":true}'),
  'settled', 'a failed exchange settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('work', a.work_status, 'code', a.pending_credential_envelope, 'error', a.last_error_code)
  from app.booking_accounts a), '{"work":"idle","code":null,"error":"calcom_oauth_rejected"}'::jsonb,
  'a spent OAuth code is never retried and is cleared');
select is((select status from app.booking_connect_invitations where token_hash = pg_temp.hash('t3')), 'failed',
  'the link shows the failure');

-- An expired link is unusable.
update app.booking_connect_invitations set created_at = created_at - interval '8 days',
  expires_at = expires_at - interval '8 days' where token_hash = pg_temp.hash('t3');
set local role provena_web;
select is(private.load_calcom_connect_invitation(pg_temp.hash('t3'))->>'outcome', 'unavailable',
  'an expired link is unavailable');
select is(private.submit_calcom_api_key(pg_temp.hash('t3'), pg_temp.envelope('apikey'))->>'outcome', 'unavailable',
  'an expired link accepts no key');

select * from finish();
rollback;
