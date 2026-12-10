-- Booking sync runs on a provider-neutral core: one live connection per
-- Company and hiring manager, a token refresh lease, one booking door for every
-- provider, and cal.com wrappers that keep the deployed build's contract.
begin;
select plan(172);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.calendly_uid(tag text) returns text language sql immutable as $fn$
  select 'https://api.calendly.com/scheduled_events/EV' || tag || '/invitees/IN' || tag;
$fn$;
-- The common booking shape the neutral door reads.
create function pg_temp.booking(uid text, emails text[], status text default 'accepted',
  updated text default '2026-11-25T10:00:00Z') returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', status,
    'startAt', '2026-12-01T15:00:00Z', 'endAt', '2026-12-01T15:30:00Z',
    'eventTypeRef', 'https://api.calendly.com/event_types/ETSYNTH',
    'attendeeEmails', pg_catalog.to_jsonb(emails), 'provenaRef', null, 'providerUpdatedAt', updated);
$fn$;
-- The shape the deployed cal.com worker still sends.
create function pg_temp.calcom_booking(uid text, emails text[], status text default 'accepted',
  updated text default '2026-11-25T10:00:00Z') returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', status,
    'startAt', '2026-12-01T15:00:00Z', 'endAt', '2026-12-01T15:30:00Z', 'eventTypeId', 7,
    'attendeeEmails', pg_catalog.to_jsonb(emails), 'provenaRef', null, 'providerUpdatedAt', updated);
$fn$;
create function pg_temp.keys(value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(value) k;
$fn$;

-- 1. The revision row.
select ok(exists(select 1 from app.schema_revisions where revision = '20261210044021'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the booking sync core revision records its runtime floor');

-- 2. Grants.
create temporary table web_doors(signature text) on commit drop;
insert into web_doors values
  ('private.create_booking_connect_invitation(uuid,uuid,uuid,text,text,uuid,uuid)'),
  ('private.load_booking_connections(uuid,uuid,uuid)'),
  ('private.load_booking_connect_invitation(text)'),
  ('private.begin_booking_oauth(text,text,text,text)'),
  ('private.complete_booking_oauth(text,text,text)'),
  ('private.disconnect_booking_connection(uuid,uuid,uuid,uuid)'),
  ('private.disconnect_booking_connection_by_invitation(text)'),
  ('private.load_role_meeting_bookings(uuid,uuid,uuid)'),
  ('private.load_ambiguous_meeting_bookings(uuid,uuid,uuid)'),
  ('private.resolve_meeting_booking(uuid,uuid,uuid,text,uuid,uuid)');
create temporary table worker_doors(signature text) on commit drop;
insert into worker_doors values
  ('private.claim_booking_connection_work(text,uuid,uuid)'),
  ('private.settle_booking_connection_work(uuid,uuid,jsonb)'),
  ('private.take_booking_token_lease(uuid,uuid,integer)'),
  ('private.store_booking_tokens(uuid,uuid,text,text,text,timestamptz)'),
  ('private.release_booking_token_lease(uuid,uuid)'),
  ('private.load_booking_webhook_secret(text,uuid)'),
  ('private.accept_booking_webhook(text,uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)'),
  ('private.process_booking_webhook(uuid,uuid,timestamptz)'),
  ('private.claim_booking_sync(text,uuid,integer)'),
  ('private.load_booking_sync_claim(uuid,uuid)'),
  ('private.apply_meeting_booking(uuid,jsonb,uuid)'),
  ('private.finish_booking_sync(uuid,uuid,jsonb)'),
  ('private.claim_meeting_booking_alert(uuid,uuid,text)'),
  ('private.settle_meeting_booking_alert(uuid,uuid,jsonb)'),
  ('private.redact_dismissed_meeting_bookings()');
create temporary table legacy_web_doors(signature text) on commit drop;
insert into legacy_web_doors values
  ('private.create_calcom_connect_invitation(uuid,uuid,uuid,text,text,uuid,uuid)'),
  ('private.load_calcom_connections(uuid,uuid,uuid)'),
  ('private.load_calcom_connect_invitation(text)'),
  ('private.submit_calcom_api_key(text,text)'),
  ('private.begin_calcom_oauth(text,text,text)'),
  ('private.complete_calcom_oauth(text,text)'),
  ('private.disconnect_calcom_connection(uuid,uuid,uuid,uuid)'),
  ('private.disconnect_calcom_connection_by_invitation(text)'),
  ('private.load_role_calcom_bookings(uuid,uuid,uuid)'),
  ('private.load_calcom_ambiguous_bookings(uuid,uuid,uuid)'),
  ('private.resolve_calcom_booking(uuid,uuid,uuid,text,uuid,uuid)');
create temporary table legacy_worker_doors(signature text) on commit drop;
insert into legacy_worker_doors values
  ('private.claim_calcom_connection_work(uuid,uuid)'),
  ('private.settle_calcom_connection_work(uuid,uuid,jsonb)'),
  ('private.claim_calcom_reconcile(uuid,integer)'),
  ('private.load_calcom_reconcile_claim(uuid,uuid)'),
  ('private.finish_calcom_reconcile(uuid,uuid,jsonb)'),
  ('private.load_calcom_webhook_secret(uuid)'),
  ('private.accept_calcom_webhook(uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)'),
  ('private.apply_calcom_booking(uuid,jsonb,uuid)'),
  ('private.process_calcom_webhook(uuid,uuid,timestamptz)'),
  ('private.claim_calcom_booking_alert(uuid,uuid,text)'),
  ('private.settle_calcom_booking_alert(uuid,uuid,jsonb)'),
  ('private.redact_dismissed_calcom_bookings()');
create temporary table other_roles(name text) on commit drop;
insert into other_roles values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
  ('supabase_auth_admin'), ('provena_release_operator'), ('provena_backup');

select ok((select bool_and(pg_catalog.has_function_privilege('provena_web', signature, 'EXECUTE')) from web_doors)
  and not exists(select 1 from web_doors d cross join (select name from other_roles union all select 'provena_worker') r
    where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'every neutral web door is callable by the web runtime only');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')) from worker_doors)
  and not exists(select 1 from worker_doors d cross join (select name from other_roles union all select 'provena_web') r
    where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'every neutral worker door is callable by the worker only');
select ok(not exists(
  select 1 from (values ('private.booking_identifier_is_valid(text,text,text)'),
    ('private.scheduling_link_tool(text)'),
    ('private.booking_pair_is_held_by_other_provider(uuid,text,text)'),
    ('private.meeting_booking_candidates(uuid)'),
    ('private.role_has_connected_booking_provider(uuid)'),
    ('private.schedule_candidacy_from_booking(uuid,uuid,app.actor_kind,uuid,uuid,text,uuid)'),
    ('private.request_meeting_booking_alert(uuid,text,uuid)'),
    ('private.request_booking_connection_setup(uuid,text,text,text,text)'),
    ('private.request_booking_teardown(uuid,uuid)'),
    ('private.legacy_calcom_booking_result(jsonb)'),
    ('private.meeting_booking_follow_up()'),
    ('private.booking_connection_health_follow_up()')) helper(signature)
  cross join (select name from other_roles union all select 'provena_web' union all select 'provena_worker') r
  where pg_catalog.has_function_privilege(r.name, helper.signature, 'EXECUTE')),
  'the internal booking helpers have no runtime grant');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_web', signature, 'EXECUTE')) from legacy_web_doors)
  and not exists(select 1 from legacy_web_doors d cross join (select name from other_roles union all select 'provena_worker') r
    where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'the cal.com web wrappers keep their web-only grant');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')) from legacy_worker_doors)
  and not exists(select 1 from legacy_worker_doors d cross join (select name from other_roles union all select 'provena_web') r
    where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'the cal.com worker wrappers keep their worker-only grant');
select hasnt_function('private', 'calcom_booking_follow_up', array[]::text[],
  'the cal.com booking trigger function is dropped');
select hasnt_function('private', 'calcom_connection_health_follow_up', array[]::text[],
  'the cal.com health trigger function is dropped');
select hasnt_function('private', 'calcom_booking_candidates', array['uuid'],
  'the cal.com booking candidates helper is dropped');
select hasnt_function('private', 'role_has_connected_calcom', array['uuid'],
  'the cal.com connected-role helper is dropped');
select hasnt_function('private', 'request_calcom_booking_alert', array['uuid', 'text', 'uuid'],
  'the cal.com alert request helper is dropped');
select hasnt_function('private', 'request_calcom_connection_setup', array['uuid', 'text', 'text', 'text'],
  'the cal.com setup request helper is dropped');
select hasnt_function('private', 'request_calcom_teardown', array['uuid', 'uuid'],
  'the cal.com teardown request helper is dropped');

-- 3. Tables.
select ok(pg_catalog.to_regclass('app.booking_connect_invitations') is not null
  and pg_catalog.to_regclass('app.booking_accounts') is not null
  and pg_catalog.to_regclass('app.meeting_bookings') is not null
  and pg_catalog.to_regclass('app.meeting_booking_alerts') is not null,
  'the four booking tables carry their neutral names');
select ok(pg_catalog.to_regclass('app.calcom_connect_invitations') is null
  and pg_catalog.to_regclass('app.calcom_accounts') is null
  and pg_catalog.to_regclass('app.calcom_bookings') is null
  and pg_catalog.to_regclass('app.calcom_booking_alerts') is null,
  'no cal.com table name remains');
create temporary table booking_tables(relation regclass) on commit drop;
insert into booking_tables values ('app.booking_connect_invitations'), ('app.booking_accounts'),
  ('app.meeting_bookings'), ('app.meeting_booking_alerts');
select ok((select bool_and(c.relrowsecurity) from pg_catalog.pg_class c join booking_tables t on t.relation = c.oid),
  'row-level security is on for every booking table');
select is((
  select pg_catalog.count(*)::integer from booking_tables t
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where pg_catalog.has_table_privilege(runtime.role_name, t.relation, privilege.name)),
  0, 'runtime roles hold no table privilege on the booking tables');
select is((select pg_catalog.array_agg(t.relation::text || ':' || p.polname::text order by t.relation::text collate "C")
  from booking_tables t left join pg_catalog.pg_policy p on p.polrelid = t.relation),
  array['app.booking_accounts:backup_select', 'app.booking_connect_invitations:backup_select',
    'app.meeting_booking_alerts:backup_select', 'app.meeting_bookings:backup_select'],
  'each booking table has only the backup read policy');
select ok((select i.indisunique and i.indpred is not null
    and pg_catalog.pg_get_expr(i.indpred, i.indrelid) = '(retired_at IS NULL)'
    and i.indrelid = 'app.booking_accounts'::regclass
  from pg_catalog.pg_index i where i.indexrelid = 'app.booking_accounts_live_key'::regclass),
  'the live key is a partial unique index over unretired connections');
select ok(not exists(select 1 from pg_catalog.pg_constraint where conname::text ~ '^calcom_')
  and not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relname::text ~ '^calcom_')
  and not exists(select 1 from pg_catalog.pg_trigger where tgname::text ~ '^calcom_'),
  'no constraint, index or trigger name starts with calcom_');
select ok(not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('app', 'private', 'public')
    and p.prosrc ~ '\m(calcom_connect_invitations|calcom_accounts|calcom_bookings|calcom_booking_alerts|calcom_invitation_id)\M'),
  'no function body names a renamed table or column');

-- Fixtures. Company A has hiring managers hm and hm2; Company B has hmb on
-- cal.com and hmc on Calendly; Company D holds the uniqueness rows.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
create temporary table ids(name text primary key, id uuid) on commit drop;
grant select on ids to provena_web, provena_worker;
create function pg_temp.id(p_name text) returns uuid language sql stable as $fn$
  select id from pg_temp.ids where name = p_name;
$fn$;
grant execute on function pg_temp.id(text) to provena_web, provena_worker;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'core-member@example.test', 'Core Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Core A Co', 'core-a-co', 'UTC', pg_temp.u(11)),
  (pg_temp.u(22), 'Core B Co', 'core-b-co', 'UTC', pg_temp.u(11)),
  (pg_temp.u(24), 'Core D Co', 'core-d-co', 'UTC', pg_temp.u(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, scheduling_url, created_by_member_id) values
  (pg_temp.u(31), pg_temp.u(21), 'Platform Engineer', 'active', 'UTC', 'hm@example.test', 'https://calendly.com/hm/intro', pg_temp.u(11)),
  (pg_temp.u(32), pg_temp.u(21), 'Data Engineer', 'active', 'UTC', 'hm2@example.test', null, pg_temp.u(11)),
  (pg_temp.u(33), pg_temp.u(22), 'Engineer', 'active', 'UTC', 'hmb@example.test', 'https://cal.com/hmb/intro', pg_temp.u(11)),
  (pg_temp.u(34), pg_temp.u(22), 'Designer', 'active', 'UTC', 'hmc@example.test', 'https://calendly.com/hmc/intro', pg_temp.u(11)),
  (pg_temp.u(35), pg_temp.u(22), 'Analyst', 'active', 'UTC', 'hmb@example.test', 'https://example.test/book', pg_temp.u(11));

-- 4. A Company and hiring manager hold at most one live connection.
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, created_by_member_id) values
  (pg_temp.u(44), 'calcom', 'company', pg_temp.u(24)::text || ':uniq-one', pg_temp.u(24), 'cal.com', 'disconnected', '{}', '{}', pg_temp.u(11)),
  (pg_temp.u(45), 'calcom', 'company', pg_temp.u(24)::text || ':uniq-two', pg_temp.u(24), 'cal.com', 'disconnected', '{}', '{}', pg_temp.u(11)),
  (pg_temp.u(46), 'calcom', 'company', pg_temp.u(24)::text || ':uniq-three', pg_temp.u(24), 'cal.com', 'pending', '{}', '{}', pg_temp.u(11)),
  (pg_temp.u(47), 'calcom', 'company', pg_temp.u(24)::text || ':uniq-four', pg_temp.u(24), 'cal.com', 'pending', '{}', '{}', pg_temp.u(11));
select lives_ok($$insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email,
    auth_kind, retired_at) values
  (pg_temp.u(44), 'calcom', pg_temp.u(24), 'uniq@example.test', 'oauth', now() - interval '2 days'),
  (pg_temp.u(45), 'calcom', pg_temp.u(24), 'uniq@example.test', 'oauth', now() - interval '1 day'),
  (pg_temp.u(46), 'calcom', pg_temp.u(24), 'uniq@example.test', 'oauth', null)$$,
  'two retired connections and one live one can share a Company and hiring manager');
select throws_ok($$insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email,
    auth_kind) values (pg_temp.u(47), 'calcom', pg_temp.u(24), 'uniq@example.test', 'oauth')$$,
  '23505', null, 'a second live connection for the same hiring manager is refused');

-- 5. Switching provider. A Calendly sign-in starts before cal.com goes live.
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21), 'hm@example.test',
  pg_temp.hash('t1'), pg_temp.u(91), pg_temp.u(61))->>'outcome', 'accepted', 'a Member invites the hiring manager');
select is(private.begin_booking_oauth('calendly', pg_temp.hash('t1'), pg_temp.hash('s1'), pg_temp.envelope('verifier'))->>'outcome',
  'accepted', 'a Calendly sign-in starts while nothing is connected');
set local role provena_migrator;
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(41), 'calcom', 'company', pg_temp.u(21)::text || ':hm@example.test', pg_temp.u(21), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.u(41), 'calcom', pg_temp.u(21), 'hm@example.test', 'api_key', pg_temp.envelope('aaccess'), '41',
    pg_temp.envelope('asecret'));
set local role provena_web;
select is(private.begin_booking_oauth('calendly', pg_temp.hash('t1'), pg_temp.hash('s2'), pg_temp.envelope('verifier'))->>'outcome',
  'already_connected_other_provider', 'a live cal.com connection refuses a Calendly sign-in');
select is(private.complete_booking_oauth('calendly', pg_temp.hash('s1'), pg_temp.envelope('code'))->>'outcome',
  'already_connected_other_provider', 'a Calendly callback that raced the cal.com connection is refused at setup');
set local role provena_migrator;
select is((select pg_catalog.array_agg(provider order by provider) from app.provider_connections
  where company_id = pg_temp.u(21)), array['calcom'], 'the refused setup wrote no Calendly connection');
set local role provena_web;
select is(private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), pg_temp.u(41), pg_temp.u(62))->>'outcome',
  'accepted', 'a Member disconnects cal.com');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', c.status::text, 'retired', a.retired_at is not null)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id where c.id = pg_temp.u(41)),
  '{"status":"disconnected","retired":true}'::jsonb, 'the disconnect retires the cal.com connection');
set local role provena_web;
select is(private.begin_booking_oauth('calendly', pg_temp.hash('t1'), pg_temp.hash('s3'), pg_temp.envelope('verifier'))->>'outcome',
  'accepted', 'after the disconnect a Calendly sign-in starts');
select is(private.complete_booking_oauth('calcom', pg_temp.hash('s3'), pg_temp.envelope('code'))->>'outcome',
  'unavailable', 'a state minted for Calendly cannot complete at the cal.com callback');
select is(private.complete_booking_oauth('calendly', pg_temp.hash('s3'), pg_temp.envelope('code'))->>'outcome',
  'accepted', 'the Calendly callback requests setup');
set local role provena_migrator;
select is((select pg_catalog.array_agg(provider order by provider) from app.provider_connections
  where company_id = pg_temp.u(21) and scope_key = pg_temp.u(21)::text || ':hm@example.test'),
  array['calcom', 'calendly'], 'the Calendly setup made a second connection for the hiring manager');
insert into ids select 'calendly_a', id from app.provider_connections
  where provider = 'calendly' and scope_key = pg_temp.u(21)::text || ':hm@example.test';

set local role provena_worker;
select is(private.claim_calcom_connection_work(pg_temp.id('calendly_a'), pg_temp.u(71)), null,
  'the cal.com claim wrapper never claims a Calendly connection');
select is(private.claim_booking_connection_work('calendly', pg_temp.id('calendly_a'), pg_temp.u(72))
    - 'connectionId' - 'publicId' - 'verifierEnvelope' - 'credentialEnvelope',
  pg_catalog.jsonb_build_object('provider', 'calendly', 'operation', 'setup', 'authKind', 'oauth', 'attempt', 1,
    'accessTokenEnvelope', null, 'refreshTokenEnvelope', null, 'accessTokenExpiresAt', null,
    'subscriptionId', null, 'subscriptionCreator', null, 'subscriptionResourceId', null),
  'the neutral claim takes the Calendly setup');
select is(private.settle_calcom_connection_work(pg_temp.id('calendly_a'), pg_temp.u(72), '{"outcome":"torn_down"}'),
  'claim_lost', 'the cal.com settle wrapper refuses a Calendly connection even with its claim token');
select is(private.settle_booking_connection_work(pg_temp.id('calendly_a'), pg_temp.u(72), pg_catalog.jsonb_build_object(
    'outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('claccess'),
    'refreshTokenEnvelope', pg_temp.envelope('clrefresh'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z',
    'providerUserId', 'https://api.calendly.com/users/USERA', 'providerEmail', 'hm@example.test',
    'subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUBA',
    'subscriptionCreator', 'https://api.calendly.com/users/USERA',
    'webhookSecretEnvelope', pg_temp.envelope('clsecret'))),
  'settled', 'the Calendly setup settles connected');

-- Calendly is now live, so cal.com is refused in turn.
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21), 'hm@example.test',
  pg_temp.hash('t4'), pg_temp.u(92), pg_temp.u(63))->>'outcome', 'accepted', 'a fresh link is created for the hiring manager');
select is(private.begin_booking_oauth('calcom', pg_temp.hash('t4'), pg_temp.hash('s6'), pg_temp.envelope('verifier'))->>'outcome',
  'already_connected_other_provider', 'a live Calendly connection refuses a cal.com sign-in');
select is(private.begin_calcom_oauth(pg_temp.hash('t4'), pg_temp.hash('s7'), pg_temp.envelope('verifier'))->>'outcome',
  'unavailable', 'the cal.com wrapper maps that refusal to unavailable');
select is(private.submit_calcom_api_key(pg_temp.hash('t4'), pg_temp.envelope('pastedkey'))->>'outcome',
  'unavailable', 'a pasted cal.com key answers unavailable while Calendly is live');
select is(private.load_booking_connect_invitation(pg_temp.hash('t4'))->>'liveProvider', 'calendly',
  'the neutral link read names the live provider');
select ok((select w->>'outcome' = 'loaded' and not (w ? 'provider') and not (w ? 'liveProvider')
  from (select private.load_calcom_connect_invitation(pg_temp.hash('t4')) as w) loaded),
  'the cal.com link read carries no provider keys');

-- A failed first setup leaves the hiring manager free to try another provider.
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21), 'hm2@example.test',
  pg_temp.hash('t2'), pg_temp.u(93), pg_temp.u(64))->>'outcome', 'accepted', 'a Member invites the second hiring manager');
select is(private.begin_booking_oauth('calendly', pg_temp.hash('t2'), pg_temp.hash('s4'), pg_temp.envelope('verifier'))->>'outcome',
  'accepted', 'the second hiring manager starts Calendly');
select is(private.complete_booking_oauth('calendly', pg_temp.hash('s4'), pg_temp.envelope('code'))->>'outcome',
  'accepted', 'and requests setup');
set local role provena_migrator;
insert into ids select 'calendly_a2', id from app.provider_connections
  where provider = 'calendly' and scope_key = pg_temp.u(21)::text || ':hm2@example.test';
set local role provena_worker;
select is(private.claim_booking_connection_work('calendly', pg_temp.id('calendly_a2'), pg_temp.u(73))->>'operation',
  'setup', 'the worker claims the second setup');
select is(private.settle_booking_connection_work(pg_temp.id('calendly_a2'), pg_temp.u(73),
  '{"outcome":"failed","errorCode":"calendly_denied","retryable":false}'), 'settled', 'the setup fails for good');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('retired', a.retired_at is not null, 'work', a.work_status,
    'invite', v.status)
  from app.booking_accounts a join app.booking_connect_invitations v on v.provider_connection_id = a.provider_connection_id
  where a.provider_connection_id = pg_temp.id('calendly_a2')),
  '{"retired":true,"work":"idle","invite":"failed"}'::jsonb, 'a never-connected connection that fails is retired');
set local role provena_web;
select is(private.begin_booking_oauth('calcom', pg_temp.hash('t2'), pg_temp.hash('s5'), pg_temp.envelope('verifier'))->>'outcome',
  'accepted', 'the hiring manager can then start cal.com');
select is(private.complete_calcom_oauth(pg_temp.hash('s5'), pg_temp.envelope('code'))->>'outcome', 'accepted',
  'and the cal.com callback requests setup');
set local role provena_migrator;
insert into ids select 'calcom_a2', id from app.provider_connections
  where provider = 'calcom' and scope_key = pg_temp.u(21)::text || ':hm2@example.test';
set local role provena_worker;
select is(pg_temp.keys(private.claim_calcom_connection_work(pg_temp.id('calcom_a2'), pg_temp.u(74))),
  array['accessTokenEnvelope', 'accessTokenExpiresAt', 'attempt', 'authKind', 'connectionId', 'credentialEnvelope',
    'operation', 'publicId', 'refreshTokenEnvelope', 'verifierEnvelope', 'webhookId'],
  'the cal.com claim wrapper returns exactly its eleven keys');
select is(private.settle_calcom_connection_work(pg_temp.id('calcom_a2'), pg_temp.u(74), pg_catalog.jsonb_build_object(
    'outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('c2access'), 'refreshTokenEnvelope', null,
    'accessTokenExpiresAt', null, 'calcomUserId', 42, 'calcomEmail', 'HM2.Own@Example.test', 'webhookId', '99',
    'webhookSecretEnvelope', pg_temp.envelope('c2secret'))),
  'settled', 'the cal.com settle wrapper settles a cal.com setup');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('user', provider_user_id, 'email', provider_email,
    'subscription', subscription_id, 'retired', retired_at is not null)
  from app.booking_accounts where provider_connection_id = pg_temp.id('calcom_a2')),
  '{"user":"42","email":"hm2.own@example.test","subscription":"99","retired":false}'::jsonb,
  'the wrapper maps the cal.com user, email and webhook onto the neutral columns');

-- 6. The token refresh lease.
set local role provena_worker;
select is(private.take_booking_token_lease(pg_temp.id('calendly_a'), pg_temp.u(81), 60)
    - 'connectionId' - 'leaseExpiresAt' - 'accessTokenExpiresAt',
  pg_catalog.jsonb_build_object('outcome', 'taken', 'provider', 'calendly', 'authKind', 'oauth',
    'accessTokenEnvelope', pg_temp.envelope('claccess'), 'refreshTokenEnvelope', pg_temp.envelope('clrefresh')),
  'the lease is taken with the current envelopes');
select is(private.take_booking_token_lease(pg_temp.id('calendly_a'), pg_temp.u(82), 60)->>'outcome', 'busy',
  'another holder finds the lease busy');
select is(private.store_booking_tokens(pg_temp.id('calendly_a'), pg_temp.u(81), pg_temp.envelope('stale'),
  pg_temp.envelope('claccess2'), pg_temp.envelope('clrefresh2'), '2027-01-01T00:00:00Z')->>'outcome', 'refresh_changed',
  'a refresh from a stale refresh token is not saved');
select is(private.store_booking_tokens(pg_temp.id('calendly_a'), pg_temp.u(81), pg_temp.envelope('clrefresh'),
  pg_temp.envelope('claccess2'), pg_temp.envelope('clrefresh2'), '2027-01-01T00:00:00Z')->>'outcome', 'stored',
  'the holder saves the rotated tokens');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('access', access_token_envelope = pg_temp.envelope('claccess2'),
    'refresh', refresh_token_envelope = pg_temp.envelope('clrefresh2'),
    'expires', access_token_expires_at = '2027-01-01T00:00:00Z'::timestamptz)
  from app.booking_accounts where provider_connection_id = pg_temp.id('calendly_a')),
  '{"access":true,"refresh":true,"expires":true}'::jsonb, 'the rotated envelopes are stored');
set local role provena_worker;
select is(private.store_booking_tokens(pg_temp.id('calendly_a'), pg_temp.u(82), pg_temp.envelope('clrefresh2'),
  pg_temp.envelope('claccess3'), pg_temp.envelope('clrefresh3'), null)->>'outcome', 'lease_lost',
  'a caller without the lease saves nothing');
select is(private.release_booking_token_lease(pg_temp.id('calendly_a'), pg_temp.u(82))->>'outcome', 'not_held',
  'a caller without the lease cannot release it');
select is(private.release_booking_token_lease(pg_temp.id('calendly_a'), pg_temp.u(81))->>'outcome', 'released',
  'the holder releases the lease');
select is(private.take_booking_token_lease(pg_temp.id('calendly_a'), pg_temp.u(81), 60)->>'outcome', 'taken',
  'the lease is taken again');
set local role provena_migrator;
update app.booking_accounts set token_lease_expires_at = pg_catalog.clock_timestamp() - interval '1 minute'
where provider_connection_id = pg_temp.id('calendly_a');
set local role provena_worker;
select is(private.take_booking_token_lease(pg_temp.id('calendly_a'), pg_temp.u(82), 60)->>'outcome', 'taken',
  'an expired lease passes to another holder');
select is(private.take_booking_token_lease(pg_temp.id('calendly_a'), pg_temp.u(83), 5)->>'outcome', 'invalid_request',
  'a lease shorter than ten seconds is refused');
select is(private.take_booking_token_lease(pg_temp.u(41), pg_temp.u(83), 60)->>'outcome', 'taken',
  'a disconnected connection still being torn down can take the lease');
set local role provena_migrator;
update app.booking_accounts set work_operation = null, work_status = 'idle', next_attempt_at = null,
  token_lease_token = null, token_lease_expires_at = null
where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.take_booking_token_lease(pg_temp.u(41), pg_temp.u(84), 60)->>'outcome', 'unavailable',
  'a retired connection whose teardown is over has no lease');

-- 7. One booking door for every provider. Company B: hmb on cal.com, hmc on
-- Calendly. Ada, Bo, Di and Ed are introduced on the Calendly Role; Cy and Fay
-- on the cal.com Role; Gus on both; Ivy on Company A's Calendly Role.
set local role provena_migrator;
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(42), 'calcom', 'company', pg_temp.u(22)::text || ':hmb@example.test', pg_temp.u(22), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11)),
  (pg_temp.u(43), 'calendly', 'company', pg_temp.u(22)::text || ':hmc@example.test', pg_temp.u(22), 'Calendly',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, refresh_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.u(42), 'calcom', pg_temp.u(22), 'hmb@example.test', 'api_key', pg_temp.envelope('baccess'), null, '42',
    pg_temp.envelope('bsecret')),
  (pg_temp.u(43), 'calendly', pg_temp.u(22), 'hmc@example.test', 'oauth', pg_temp.envelope('caccess'),
    pg_temp.envelope('crefresh'), 'https://api.calendly.com/webhook_subscriptions/SUBC', pg_temp.envelope('csecret'));
insert into app.people(id, full_name) values
  (pg_temp.u(51), 'Ada Synthetic'), (pg_temp.u(52), 'Bo Synthetic'), (pg_temp.u(53), 'Cy Synthetic'),
  (pg_temp.u(54), 'Di Synthetic'), (pg_temp.u(55), 'Ed Synthetic'), (pg_temp.u(56), 'Fay Synthetic'),
  (pg_temp.u(57), 'Gus Synthetic'), (pg_temp.u(58), 'Ivy Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at)
  select v.person_id, 'personal', v.email, v.email, now(), now()
  from (values (pg_temp.u(51), 'ada@example.test'), (pg_temp.u(52), 'bo@example.test'),
    (pg_temp.u(53), 'cy@example.test'), (pg_temp.u(54), 'di@example.test'), (pg_temp.u(55), 'ed@example.test'),
    (pg_temp.u(56), 'fay@example.test'), (pg_temp.u(57), 'gus@example.test'),
    (pg_temp.u(58), 'ivy@example.test')) v(person_id, email);
insert into ids
  select v.name, (private.open_candidacy(v.role_id, v.person_id, 'system', null, null, null, null, 'core_fixture',
    null, now(), null, null)).candidacy_id
  from (values ('ada', pg_temp.u(34), pg_temp.u(51)), ('bo', pg_temp.u(34), pg_temp.u(52)),
    ('cy', pg_temp.u(33), pg_temp.u(53)), ('di', pg_temp.u(34), pg_temp.u(54)), ('ed', pg_temp.u(34), pg_temp.u(55)),
    ('fay', pg_temp.u(33), pg_temp.u(56)), ('gus_engineer', pg_temp.u(33), pg_temp.u(57)),
    ('gus_designer', pg_temp.u(34), pg_temp.u(57)), ('ivy', pg_temp.u(31), pg_temp.u(58))) v(name, role_id, person_id);
update app.candidacies c set current_pipeline_state = 'introduced' from ids i
  where i.id = c.id and i.name in ('ada', 'bo', 'cy', 'di', 'ed', 'fay', 'gus_engineer', 'gus_designer', 'ivy');

set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('ADA'), array['ada@example.test']),
    pg_temp.u(65)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('ada'), 'matchState', 'matched',
    'transitioned', true),
  'an accepted Calendly booking for an introduced candidate is stored and moves them');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('state', c.current_pipeline_state::text, 'source', e.source_type,
    'booking', e.source_id = b.id, 'provider', b.provider)
  from app.candidacies c join app.candidate_state_events e on e.id = c.current_state_event_id
  join app.meeting_bookings b on b.candidacy_id = c.id where c.id = pg_temp.id('ada')),
  '{"state":"scheduled","source":"meeting_booking","booking":true,"provider":"calendly"}'::jsonb,
  'the move is scheduled with the booking as its meeting_booking source');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('ADA'), array['ada@example.test'],
    'accepted', '2026-11-25T11:00:00Z'), pg_temp.u(65))->>'transitioned', 'false',
  'the same accepted booking again does not move the candidate');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.candidate_state_events
  where candidacy_id = pg_temp.id('ada') and to_state = 'scheduled'), 1, 'only one scheduled event is recorded');

set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('BO'), array['bo@example.test'],
  'pending'), pg_temp.u(66))->>'transitioned', 'false', 'a pending booking is stored without a move');
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('BO'), array['bo@example.test'],
    'accepted', '2026-11-25T11:00:00Z'), pg_temp.u(66)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'updated', 'candidacyId', pg_temp.id('bo'), 'matchState', 'matched',
    'transitioned', true),
  'the booking turning accepted moves the candidate');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id = pg_temp.id('bo')), 'scheduled',
  'Bo is scheduled');

-- A candidate the earlier cal.com code already moved counts as moved.
set local role provena_worker;
select is(pg_temp.keys(private.apply_calcom_booking(pg_temp.u(42),
    pg_temp.calcom_booking('cyone', array['cy@example.test'], 'pending'), pg_temp.u(67))),
  array['bookingId', 'candidacyId', 'matchState', 'outcome', 'transitioned'],
  'the cal.com booking wrapper returns its insert keys');
set local role provena_migrator;
insert into ids select 'cy_booking', id from app.meeting_bookings where booking_uid = 'cyone';
select is((select (private.transition_candidate(pg_temp.id('cy'), 'scheduled', 'provider', null, null, null,
    pg_temp.u(42), 'calcom_booking', pg_temp.id('cy_booking'), null, null, now(), pg_temp.u(67), null, '{}')).outcome),
  'transitioned', 'the earlier code moved Cy under the calcom_booking source');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(42), pg_temp.booking('cyone', array['cy@example.test'], 'accepted',
  '2026-11-25T11:00:00Z') - 'eventTypeRef', pg_temp.u(67))->>'transitioned', 'true',
  'the legacy move counts as already applied');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.candidate_state_events
  where candidacy_id = pg_temp.id('cy') and to_state = 'scheduled'), 1, 'and no second scheduled event is written');

-- Tombstones.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('DI'), array['di@example.test']),
  pg_temp.u(68))->>'outcome', 'matched', 'Di books');
select is(private.apply_meeting_booking(pg_temp.u(43),
    pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('DI'), 'status', 'cancelled'), pg_temp.u(68))
    - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'updated', 'candidacyId', pg_temp.id('di'), 'matchState', 'matched',
    'transitioned', false),
  'a tombstone cancels a stored booking');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', b.status, 'cancelledAt', b.cancelled_at is not null,
    'alert', exists(select 1 from app.meeting_booking_alerts a where a.booking_id = b.id and a.kind = 'cancelled'))
  from app.meeting_bookings b where b.candidacy_id = pg_temp.id('di')),
  '{"status":"cancelled","cancelledAt":true,"alert":true}'::jsonb, 'the tombstone records the cancellation and its alert');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(43),
    pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('NOBODY'), 'status', 'cancelled'), pg_temp.u(68))->>'outcome',
  'dropped', 'a tombstone for an unknown booking is dropped');
select is(private.apply_meeting_booking(pg_temp.u(43),
    pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('DI'), 'status', 'cancelled', 'attendeeEmails', '[]'::jsonb),
    pg_temp.u(68))->>'outcome',
  'invalid', 'a tombstone with any other key is invalid');

-- A rescheduled booking is kept, not cancelled.
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('ED'), array['ed@example.test']),
  pg_temp.u(69))->>'outcome', 'matched', 'Ed books');
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('ED'), array['ed@example.test'],
  'rescheduled', '2026-11-25T11:00:00Z'), pg_temp.u(69))->>'outcome', 'updated', 'Ed''s booking turns rescheduled');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', b.status,
    'alert', exists(select 1 from app.meeting_booking_alerts a where a.booking_id = b.id and a.kind = 'cancelled'),
    'task', exists(select 1 from app.operator_tasks t where t.type = 'candidate_meeting_cancelled'
      and t.dedupe_key = 'candidate_meeting_cancelled:' || b.id::text))
  from app.meeting_bookings b where b.candidacy_id = pg_temp.id('ed')),
  '{"status":"rescheduled","alert":false,"task":false}'::jsonb,
  'a rescheduled booking raises no cancelled alert and no cancelled-meeting task');
select ok(private.candidacy_has_kept_booking(pg_temp.id('ed')), 'a rescheduled booking still counts as kept');

-- Each provider's own identifiers.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking('fayone', array['fay@example.test']),
  pg_temp.u(70))->>'outcome', 'invalid', 'a Calendly connection refuses a cal.com style uid');
set local role provena_migrator;
select ok(not exists(select 1 from app.meeting_bookings b join app.booking_accounts a
    on a.provider_connection_id = b.provider_connection_id where b.provider <> a.provider)
  and (select pg_catalog.array_agg(distinct provider order by provider) from app.meeting_bookings
    where company_id = pg_temp.u(22)) = array['calcom', 'calendly'],
  'every booking carries its connection''s provider');

-- 8. The cal.com wrappers keep the deployed contract.
set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.u(42), pg_temp.calcom_booking('fayone', array['fay@example.test']),
  pg_temp.u(71))->>'outcome', 'matched', 'Fay books through cal.com');
select is(pg_temp.keys(private.apply_calcom_booking(pg_temp.u(42),
    pg_temp.calcom_booking('fayone', array['fay@example.test'], 'accepted', '2026-11-25T11:00:00Z'), pg_temp.u(71))),
  array['bookingId', 'candidacyId', 'matchState', 'outcome'],
  'the cal.com booking wrapper returns no transitioned key on an update');
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.booking(pg_temp.calendly_uid('GUS'), array['gus@example.test']),
  pg_temp.u(72))->>'outcome', 'ambiguous', 'Gus books through Calendly and is ambiguous');
select is(private.apply_calcom_booking(pg_temp.u(42), pg_temp.calcom_booking('gusone', array['gus@example.test']),
  pg_temp.u(72))->>'outcome', 'ambiguous', 'and through cal.com');

create temporary table reconcile_claim on commit drop as
  select private.claim_calcom_reconcile(pg_temp.u(75), 50) as value;
create temporary table sync_claim on commit drop as
  select private.claim_booking_sync('calendly', pg_temp.u(76), 50) as value;
select ok((select pg_catalog.jsonb_array_length(value) > 0
    and (select bool_and(pg_temp.keys(item) = array['accessTokenEnvelope', 'accessTokenExpiresAt', 'authKind',
      'connectionId', 'cursor', 'refreshTokenEnvelope'])
      from pg_catalog.jsonb_array_elements(value) item)
  from reconcile_claim),
  'the cal.com reconcile items carry exactly their six keys');
select ok((select not exists(select 1 from pg_catalog.jsonb_array_elements(r.value) item
      where (item->>'connectionId')::uuid in (pg_temp.u(43), pg_temp.id('calendly_a')))
    and exists(select 1 from pg_catalog.jsonb_array_elements(r.value) item where (item->>'connectionId')::uuid = pg_temp.u(42))
  from reconcile_claim r)
  and (select pg_catalog.array_agg((item->>'connectionId')::uuid order by item->>'connectionId')
    from sync_claim s, pg_catalog.jsonb_array_elements(s.value) item)
    = (select pg_catalog.array_agg(x order by x::text) from (values (pg_temp.u(43)), (pg_temp.id('calendly_a'))) v(x)),
  'the cal.com reconcile skips Calendly, which stays claimable by the neutral door');
select is(pg_temp.keys(private.load_calcom_reconcile_claim(pg_temp.u(42), pg_temp.u(75))),
  array['accessTokenEnvelope', 'accessTokenExpiresAt', 'authKind', 'connectionId', 'cursor', 'refreshTokenEnvelope'],
  'the cal.com reconcile claim read keeps exactly its six keys');
select is(private.load_calcom_reconcile_claim(pg_temp.id('calendly_a'), pg_temp.u(76)), null::jsonb,
  'the cal.com reconcile claim read does not see a Calendly claim');
select is(private.finish_calcom_reconcile(pg_temp.id('calendly_a'), pg_temp.u(76),
  '{"outcome":"reconciled","cursor":"2026-11-30T00:00:00Z"}'), 'claim_lost',
  'the cal.com reconcile finish refuses a Calendly claim');
select is(private.finish_calcom_reconcile(pg_temp.u(42), pg_temp.u(75), pg_catalog.jsonb_build_object(
    'outcome', 'reconciled', 'cursor', '2026-11-30T00:00:00Z', 'accessTokenEnvelope', pg_temp.envelope('brotated'),
    'refreshTokenEnvelope', pg_temp.envelope('brefreshed'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z')),
  'settled', 'the cal.com reconcile finishes');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('access', access_token_envelope = pg_temp.envelope('brotated'),
    'refresh', refresh_token_envelope = pg_temp.envelope('brefreshed'), 'claim', reconcile_claim_token)
  from app.booking_accounts where provider_connection_id = pg_temp.u(42)),
  '{"access":true,"refresh":true,"claim":null}'::jsonb, 'the cal.com reconcile wrapper still saves its tokens');
update app.booking_accounts set reconcile_claim_token = pg_temp.u(77), reconcile_claimed_at = now()
where provider_connection_id = pg_temp.u(42);
set local role provena_worker;
select throws_ok($$select private.finish_calcom_reconcile(pg_temp.u(42), pg_temp.u(77), '{"outcome":"failed","errorCode":"Not A Code"}')$$,
  'P0001', 'calcom reconcile error code is invalid', 'the cal.com reconcile finish refuses a malformed error code');
select is(private.finish_calcom_reconcile(pg_temp.u(42), pg_temp.u(77), '{"outcome":"failed"}'), 'settled',
  'a failed cal.com reconcile settles');
set local role provena_migrator;
select is((select c.status::text || ':' || c.last_error_code from app.provider_connections c where c.id = pg_temp.u(42)),
  'degraded:calcom_reconcile_failed', 'a failed cal.com reconcile degrades the connection with its old error code');
update app.provider_connections set status = 'connected', last_error_code = null where id = pg_temp.u(42);

set local role provena_web;
select is((select pg_catalog.jsonb_build_object('hmb', pg_temp.keys(m->'connection'), 'hmc', m2->'connection')
  from pg_catalog.jsonb_array_elements(private.load_calcom_connections(pg_temp.u(11), pg_temp.u(1), pg_temp.u(22))
    ->'hiringManagers') m,
  pg_catalog.jsonb_array_elements(private.load_calcom_connections(pg_temp.u(11), pg_temp.u(1), pg_temp.u(22))
    ->'hiringManagers') m2
  where m->>'email' = 'hmb@example.test' and m2->>'email' = 'hmc@example.test'),
  pg_catalog.jsonb_build_object('hmb', array['connectedAt', 'emailMismatch', 'id', 'lastErrorCode', 'status',
    'workOperation'], 'hmc', null),
  'the cal.com connections read keeps its connection keys and hides the Calendly connection');
select ok((select bool_and(pg_temp.keys(m) = array['connection', 'email', 'invitation', 'roleTitles'])
    and pg_catalog.count(*) = 2
  from pg_catalog.jsonb_array_elements(private.load_calcom_connections(pg_temp.u(11), pg_temp.u(1), pg_temp.u(22))
    ->'hiringManagers') m),
  'each hiring manager in the cal.com read carries exactly its four keys');
select ok((select pg_catalog.jsonb_array_length(r->'bookings') > 0
    and pg_temp.keys(r) = array['bookings', 'outcome', 'roleId']
    and (select bool_and(pg_temp.keys(b) = array['candidacyId', 'endAt', 'startAt', 'status'])
      from pg_catalog.jsonb_array_elements(r->'bookings') b)
  from (select private.load_role_calcom_bookings(pg_temp.u(11), pg_temp.u(1), pg_temp.u(33)) as r) loaded),
  'the cal.com Role read keeps exactly its old keys for the result and each booking');
select ok(pg_catalog.jsonb_array_length(private.load_role_calcom_bookings(pg_temp.u(11), pg_temp.u(1), pg_temp.u(34))
    ->'bookings') = 0
  and (select bool_and(b->>'provider' = 'calendly') and pg_catalog.count(*) = 4
    from pg_catalog.jsonb_array_elements(private.load_role_meeting_bookings(pg_temp.u(11), pg_temp.u(1), pg_temp.u(34))
      ->'bookings') b),
  'the cal.com Role read omits Calendly bookings the neutral read lists');
select is((select pg_catalog.jsonb_build_object(
    'wrapper', (select pg_catalog.jsonb_agg(pg_temp.keys(b) || array[b->>'status'])
      from pg_catalog.jsonb_array_elements(private.load_calcom_ambiguous_bookings(pg_temp.u(11), pg_temp.u(1), pg_temp.u(22))
        ->'bookings') b),
    'neutral', (select pg_catalog.jsonb_agg(b->>'provider' order by b->>'provider')
      from pg_catalog.jsonb_array_elements(private.load_ambiguous_meeting_bookings(pg_temp.u(11), pg_temp.u(1), pg_temp.u(22))
        ->'bookings') b))),
  '{"wrapper":[["attendeeEmail","id","options","startAt","status","accepted"]],"neutral":["calcom","calendly"]}'::jsonb,
  'the cal.com ambiguous read omits the Calendly booking and the provider key');

-- 9. Neutral reads.
select is((select pg_catalog.jsonb_object_agg(m->>'email', pg_catalog.jsonb_build_object(
    'tools', pg_catalog.jsonb_path_query_array(m->'roles', '$[*].linkTool'), 'provider', m->'connection'->>'provider'))
  from pg_catalog.jsonb_array_elements(private.load_booking_connections(pg_temp.u(11), pg_temp.u(1), pg_temp.u(22))
    ->'hiringManagers') m),
  '{"hmb@example.test":{"tools":["other","calcom"],"provider":"calcom"},"hmc@example.test":{"tools":["calendly"],"provider":"calendly"}}'::jsonb,
  'the neutral read names each Role''s link tool and each connection''s provider');
set local role provena_migrator;
select is(private.candidacy_scheduling_url(pg_temp.id('ada'), 'https://calendly.com/hmc/intro'),
  'https://calendly.com/hmc/intro?utm_content=' || (select ref from app.candidacy_booking_refs where candidacy_id = pg_temp.id('ada')),
  'a Calendly link with a Calendly connection carries the reference as utm_content');
select is(private.candidacy_scheduling_url(pg_temp.id('fay'), 'https://cal.com/hmb/intro'),
  'https://cal.com/hmb/intro?metadata[provena_ref]=' || (select ref from app.candidacy_booking_refs where candidacy_id = pg_temp.id('fay')),
  'a cal.com link with a cal.com connection keeps the metadata reference');
select is(array[private.candidacy_scheduling_url(pg_temp.id('ada'), 'https://cal.com/hmc/intro'),
    private.candidacy_scheduling_url(pg_temp.id('fay'), 'https://calendly.com/hmb/intro')],
  array['https://cal.com/hmc/intro', 'https://calendly.com/hmb/intro'],
  'a link on another tool than the live connection stays plain');
select is(private.candidacy_scheduling_url(pg_temp.id('ada'), 'https://calendly.com/hmc/intro?month=2026-12'),
  'https://calendly.com/hmc/intro?month=2026-12', 'a link with its own query stays plain');

-- 10. Task kinds.
select is((select pg_catalog.count(*)::integer from app.operator_tasks t join app.meeting_bookings b
    on t.dedupe_key = 'booking_ambiguous:' || b.id::text
  where t.type = 'booking_ambiguous' and t.status = 'open' and b.booking_uid = pg_temp.calendly_uid('GUS')), 1,
  'an ambiguous Calendly booking raises a booking_ambiguous task keyed by the booking');
set local role provena_migrator;
insert into ids select 'gus_calendly', id from app.meeting_bookings where booking_uid = pg_temp.calendly_uid('GUS');
set local role provena_web;
select is(private.resolve_calcom_booking(pg_temp.u(11), pg_temp.u(1), pg_temp.id('gus_calendly'), 'dismiss', null,
  pg_temp.u(78))->>'outcome', 'not_found', 'the cal.com resolve door refuses a Calendly booking');
select is(private.disconnect_calcom_connection_by_invitation(pg_temp.hash('t1'))->>'outcome', 'unavailable',
  'the cal.com link disconnect refuses a link that connected Calendly');
set local role provena_migrator;
select is((select c.status::text || ':' || a.match_state from app.provider_connections c, app.meeting_bookings a
  where c.id = pg_temp.id('calendly_a') and a.id = pg_temp.id('gus_calendly')), 'connected:ambiguous',
  'both refusals leave the Calendly rows as they were');
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(43), pg_temp.u(76),
  '{"outcome":"failed","errorCode":"calendly_unreachable"}'), 'settled', 'a failed Calendly catch-up settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('connection', c.status::text, 'task', t.status, 'type', t.type)
  from app.provider_connections c join app.operator_tasks t on t.dedupe_key = 'booking_connection_unhealthy:' || c.id::text
  where c.id = pg_temp.u(43)),
  '{"connection":"degraded","task":"open","type":"booking_connection_unhealthy"}'::jsonb,
  'a degraded booking connection raises its unhealthy task');
select throws_ok($$update app.operator_tasks set type = 'calcom_booking_ambiguous' where type = 'booking_ambiguous'$$,
  '23514', null, 'the old cal.com task kind is refused');
set local role provena_worker;
select ok((private.raise_unbooked_candidate_tasks(now() + interval '10 days', 100)->>'raisedCount')::integer >= 1,
  'the hasn''t-booked sweep runs');
set local role provena_migrator;
select is((select t.status from app.operator_tasks t where t.dedupe_key = 'candidate_not_booked:' || pg_temp.id('ivy')::text),
  'open', 'a hiring manager connected through Calendly gets the hasn''t-booked task');

-- 10b. A retired connection asks nothing of a Member.
set local role provena_migrator;
update app.provider_connections set status = 'degraded' where id = pg_temp.u(41);
select is((select pg_catalog.count(*)::integer from app.operator_tasks
  where dedupe_key = 'booking_connection_unhealthy:' || pg_temp.u(41)::text and status = 'open'), 0,
  'a retired connection turning degraded raises no unhealthy task');
update app.provider_connections set status = 'disconnected' where id = pg_temp.u(41);
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(321), pg_temp.u(22), 'Researcher', 'active', 'UTC', 'hmg@example.test', pg_temp.u(11));
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(22), 'hmg@example.test',
  pg_temp.hash('t11'), pg_temp.u(322), pg_temp.u(323))->>'outcome', 'accepted', 'a link is sent to a new hiring manager');
select is(private.submit_calcom_api_key(pg_temp.hash('t11'), pg_temp.envelope('gkey'))->>'outcome', 'accepted',
  'they paste a cal.com key that will be refused');
set local role provena_migrator;
insert into ids select 'calcom_g', provider_connection_id from app.booking_accounts where hiring_manager_email = 'hmg@example.test';
set local role provena_worker;
select is(private.claim_booking_connection_work('calcom', pg_temp.id('calcom_g'), pg_temp.u(324))->>'operation',
  'setup', 'the worker claims the first setup');
select is(private.settle_booking_connection_work(pg_temp.id('calcom_g'), pg_temp.u(324),
  '{"outcome":"failed","errorCode":"invalid_credential","retryable":false,"revoked":true}'), 'settled',
  'the provider revokes the credential');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('connection', c.status::text, 'retired', a.retired_at is not null,
    'task', t.status, 'done', private.slack_task_work_is_done(t.id))
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  join app.operator_tasks t on t.dedupe_key = 'booking_connection_unhealthy:' || c.id::text
  where c.id = pg_temp.id('calcom_g')),
  '{"connection":"revoked","retired":true,"task":"completed","done":true}'::jsonb,
  'a revoked first setup is retired and its unhealthy task closes as done');

-- 11. A reconnect after a disconnect that fails for good keeps a row that still
-- holds its token live, so it can still be seen and disconnected.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(301), 'Core E Co', 'core-e-co', 'UTC', pg_temp.u(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(302), pg_temp.u(301), 'Engineer', 'active', 'UTC', 'hme@example.test', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(303), 'calcom', 'company', pg_temp.u(301)::text || ':hme@example.test', pg_temp.u(301), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.u(303), 'calcom', pg_temp.u(301), 'hme@example.test', 'api_key', pg_temp.envelope('eaccess'), '303',
    pg_temp.envelope('esecret'));
set local role provena_web;
select is(private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), pg_temp.u(303), pg_temp.u(304))->>'outcome',
  'accepted', 'a Member disconnects the working cal.com connection');
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(301), 'hme@example.test',
  pg_temp.hash('t9'), pg_temp.u(305), pg_temp.u(306))->>'outcome', 'accepted', 'a fresh link is sent');
select is(private.submit_calcom_api_key(pg_temp.hash('t9'), pg_temp.envelope('ekey'))->>'outcome', 'accepted',
  'the hiring manager reconnects cal.com');
set local role provena_worker;
select is(private.claim_booking_connection_work('calcom', pg_temp.u(303), pg_temp.u(307))->>'operation', 'setup',
  'the reconnect is claimed as a setup');
select is(private.settle_booking_connection_work(pg_temp.u(303), pg_temp.u(307),
  '{"outcome":"failed","errorCode":"invalid_credential","retryable":false}'::jsonb), 'settled',
  'the reconnect fails for good');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', c.status::text, 'retired', a.retired_at is not null,
    'token', a.access_token_envelope is not null)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id where c.id = pg_temp.u(303)),
  '{"status":"pending","retired":false,"token":true}'::jsonb,
  'a failed reconnect that still holds the earlier token stays live');
set local role provena_web;
select is(private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), pg_temp.u(303), pg_temp.u(308))->>'outcome',
  'accepted', 'that connection can still be disconnected');

-- 12. A disconnect while the worker holds a first setup turns it into a teardown
-- under the same claim, and a failed teardown with no token is not retried.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(311), pg_temp.u(301), 'Designer', 'active', 'UTC', 'hmf@example.test', pg_temp.u(11));
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(301), 'hmf@example.test',
  pg_temp.hash('t10'), pg_temp.u(312), pg_temp.u(313))->>'outcome', 'accepted', 'a link is sent to another hiring manager');
select is(private.submit_calcom_api_key(pg_temp.hash('t10'), pg_temp.envelope('fkey'))->>'outcome', 'accepted',
  'they paste a cal.com key');
set local role provena_migrator;
create temporary table hmf_connection as select provider_connection_id as id from app.booking_accounts
  where hiring_manager_email = 'hmf@example.test';
grant select on hmf_connection to provena_web, provena_worker;
set local role provena_worker;
select is(private.claim_booking_connection_work('calcom', (select id from hmf_connection), pg_temp.u(314))->>'operation',
  'setup', 'the worker claims the first setup');
set local role provena_web;
select is(private.disconnect_booking_connection_by_invitation(pg_temp.hash('t10'))->>'outcome', 'accepted',
  'the hiring manager disconnects while the setup is in flight');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('work', a.work_status, 'operation', a.work_operation,
    'claimed', a.claim_token = pg_temp.u(314), 'retired', a.retired_at is not null)
  from app.booking_accounts a where a.provider_connection_id = (select id from hmf_connection)),
  '{"work":"claimed","operation":"teardown","claimed":true,"retired":true}'::jsonb,
  'the claimed setup becomes a teardown under the same claim');
set local role provena_worker;
select is(private.settle_booking_connection_work((select id from hmf_connection), pg_temp.u(314),
  '{"outcome":"failed","errorCode":"provider_unavailable","retryable":true}'::jsonb), 'settled',
  'the worker settles its failed attempt');
set local role provena_migrator;
select is((select a.work_status || ':' || coalesce(a.work_operation, 'none')
  from app.booking_accounts a where a.provider_connection_id = (select id from hmf_connection)),
  'idle:none', 'a teardown with no token is not retried');

-- 13. A catch-up that finishes during a disconnect hands its rotated token to
-- the teardown.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(331), pg_temp.u(301), 'Writer', 'active', 'UTC', 'hmh@example.test', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(332), 'calcom', 'company', pg_temp.u(301)::text || ':hmh@example.test', pg_temp.u(301), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope, reconcile_claim_token, reconcile_claimed_at) values
  (pg_temp.u(332), 'calcom', pg_temp.u(301), 'hmh@example.test', 'oauth', pg_temp.envelope('haccess'), '332',
    pg_temp.envelope('hsecret'), pg_temp.u(333), now());
set local role provena_web;
select is(private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), pg_temp.u(332), pg_temp.u(334))->>'outcome',
  'accepted', 'a Member disconnects during a catch-up');
set local role provena_worker;
select is(private.finish_calcom_reconcile(pg_temp.u(332), pg_temp.u(333), pg_catalog.jsonb_build_object(
    'outcome', 'reconciled', 'cursor', '2026-11-30T00:00:00Z', 'accessTokenEnvelope', pg_temp.envelope('hrefreshed'),
    'refreshTokenEnvelope', pg_temp.envelope('hrotated'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z')),
  'settled', 'the catch-up finishes before the teardown runs');
select is(private.claim_booking_connection_work('calcom', pg_temp.u(332), pg_temp.u(335))
    ->>'refreshTokenEnvelope', pg_temp.envelope('hrotated'), 'the teardown claims the rotated refresh token');
select is(private.settle_booking_connection_work(pg_temp.u(332), pg_temp.u(335), '{"outcome":"torn_down"}'),
  'settled', 'the teardown finishes');

-- 13b. A catch-up still holding its claim when the teardown finishes writes
-- nothing back.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(381), pg_temp.u(301), 'Translator', 'active', 'UTC', 'hml@example.test', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(382), 'calcom', 'company', pg_temp.u(301)::text || ':hml@example.test', pg_temp.u(301), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, refresh_token_envelope, subscription_id, webhook_secret_envelope, reconcile_claim_token,
  reconcile_claimed_at) values
  (pg_temp.u(382), 'calcom', pg_temp.u(301), 'hml@example.test', 'oauth', pg_temp.envelope('old382'),
    pg_temp.envelope('oldrefresh382'), '382', pg_temp.envelope('oldsecret382'), pg_temp.u(383), now());
set local role provena_web;
select is(private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), pg_temp.u(382), pg_temp.u(384))->>'outcome',
  'accepted', 'a Member disconnects while a catch-up holds its claim');
set local role provena_worker;
select is(private.claim_booking_connection_work('calcom', pg_temp.u(382), pg_temp.u(385))->>'operation', 'teardown',
  'the teardown is claimed');
select is(private.settle_booking_connection_work(pg_temp.u(382), pg_temp.u(385), '{"outcome":"torn_down"}'),
  'settled', 'the teardown finishes before the catch-up');
select is(private.finish_calcom_reconcile(pg_temp.u(382), pg_temp.u(383), pg_catalog.jsonb_build_object(
    'outcome', 'reconciled', 'cursor', '2026-11-30T00:00:00Z', 'accessTokenEnvelope', pg_temp.envelope('late382'),
    'refreshTokenEnvelope', pg_temp.envelope('laterefresh382'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z')),
  'claim_lost', 'the catch-up finishing after the teardown has lost its claim');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('access', access_token_envelope, 'refresh', refresh_token_envelope,
    'claim', reconcile_claim_token)
  from app.booking_accounts where provider_connection_id = pg_temp.u(382)),
  '{"access":null,"refresh":null,"claim":null}'::jsonb, 'no token is written back after the teardown');

-- 13c. A reconnect that settles connected during a catch-up keeps its new
-- credential.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(391), pg_temp.u(301), 'Planner', 'active', 'UTC', 'hmm@example.test', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(392), 'calcom', 'company', pg_temp.u(301)::text || ':hmm@example.test', pg_temp.u(301), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, refresh_token_envelope, subscription_id, webhook_secret_envelope, reconcile_claim_token,
  reconcile_claimed_at) values
  (pg_temp.u(392), 'calcom', pg_temp.u(301), 'hmm@example.test', 'oauth', pg_temp.envelope('old392'),
    pg_temp.envelope('oldrefresh392'), '392', pg_temp.envelope('oldsecret392'), pg_temp.u(393), now());
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(301), 'hmm@example.test',
  pg_temp.hash('t14'), pg_temp.u(394), pg_temp.u(395))->>'outcome', 'accepted', 'a reconnect link is sent during a catch-up');
select is(private.submit_calcom_api_key(pg_temp.hash('t14'), pg_temp.envelope('mkey'))->>'outcome', 'accepted',
  'the hiring manager pastes a new key');
set local role provena_worker;
select is(private.claim_booking_connection_work('calcom', pg_temp.u(392), pg_temp.u(396))->>'operation', 'setup',
  'the reconnect is claimed');
select is(private.settle_booking_connection_work(pg_temp.u(392), pg_temp.u(396), pg_catalog.jsonb_build_object('outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('mnew'),
    'refreshTokenEnvelope', null, 'accessTokenExpiresAt', null, 'webhookSecretEnvelope', pg_temp.envelope('mnewsecret'),
    'subscriptionId', '3929', 'providerUserId', '77', 'providerEmail', null)),
  'settled', 'the reconnect settles connected');
select is(private.finish_calcom_reconcile(pg_temp.u(392), pg_temp.u(393), pg_catalog.jsonb_build_object(
    'outcome', 'reconciled', 'cursor', '2026-11-30T00:00:00Z', 'accessTokenEnvelope', pg_temp.envelope('late392'),
    'refreshTokenEnvelope', pg_temp.envelope('laterefresh392'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z')),
  'claim_lost', 'the catch-up finishing after the reconnect has lost its claim');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('access', access_token_envelope = pg_temp.envelope('mnew'),
    'refresh', refresh_token_envelope, 'claim', reconcile_claim_token)
  from app.booking_accounts where provider_connection_id = pg_temp.u(392)),
  '{"access":true,"refresh":null,"claim":null}'::jsonb, 'the reconnect''s credential is intact');

-- 13d. A reconnect disconnected mid-setup keeps the credential its teardown
-- needs, whatever a catch-up finishes later.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(401), pg_temp.u(301), 'Archivist', 'active', 'UTC', 'hmn@example.test', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(402), 'calcom', 'company', pg_temp.u(301)::text || ':hmn@example.test', pg_temp.u(301), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, refresh_token_envelope, subscription_id, webhook_secret_envelope, reconcile_claim_token,
  reconcile_claimed_at) values
  (pg_temp.u(402), 'calcom', pg_temp.u(301), 'hmn@example.test', 'oauth', pg_temp.envelope('old402'),
    pg_temp.envelope('oldrefresh402'), '402', pg_temp.envelope('oldsecret402'), pg_temp.u(403), now());
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(301), 'hmn@example.test',
  pg_temp.hash('t15'), pg_temp.u(404), pg_temp.u(405))->>'outcome', 'accepted', 'another reconnect link is sent');
select is(private.submit_calcom_api_key(pg_temp.hash('t15'), pg_temp.envelope('nkey'))->>'outcome', 'accepted',
  'the hiring manager pastes a key');
set local role provena_worker;
select is(private.claim_booking_connection_work('calcom', pg_temp.u(402), pg_temp.u(406))->>'operation', 'setup',
  'the worker claims that setup');
set local role provena_web;
select is(private.disconnect_booking_connection_by_invitation(pg_temp.hash('t15'))->>'outcome', 'accepted',
  'the hiring manager disconnects mid-setup');
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(402), pg_temp.u(406), pg_catalog.jsonb_build_object('outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('nnew'),
    'refreshTokenEnvelope', null, 'accessTokenExpiresAt', null, 'webhookSecretEnvelope', pg_temp.envelope('nnewsecret'),
    'subscriptionId', '4029', 'providerUserId', '77', 'providerEmail', null)),
  'settled', 'the setup settles under the teardown');
select is(private.finish_calcom_reconcile(pg_temp.u(402), pg_temp.u(403), pg_catalog.jsonb_build_object(
    'outcome', 'reconciled', 'cursor', '2026-11-30T00:00:00Z', 'accessTokenEnvelope', pg_temp.envelope('late402'),
    'refreshTokenEnvelope', pg_temp.envelope('laterefresh402'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z')),
  'claim_lost', 'the catch-up finishing afterwards has lost its claim');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('access', access_token_envelope = pg_temp.envelope('nnew'),
    'operation', work_operation, 'claim', reconcile_claim_token)
  from app.booking_accounts where provider_connection_id = pg_temp.u(402)),
  '{"access":true,"operation":"teardown","claim":null}'::jsonb, 'the teardown keeps the credential it needs');

-- A catch-up that finishes while a reconnect is pending still saves the token
-- the provider has already rotated.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(341), pg_temp.u(301), 'Editor', 'active', 'UTC', 'hmi@example.test', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(342), 'calcom', 'company', pg_temp.u(301)::text || ':hmi@example.test', pg_temp.u(301), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope, reconcile_claim_token, reconcile_claimed_at) values
  (pg_temp.u(342), 'calcom', pg_temp.u(301), 'hmi@example.test', 'oauth', pg_temp.envelope('iaccess'), '342',
    pg_temp.envelope('isecret'), pg_temp.u(343), now());
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(301), 'hmi@example.test',
  pg_temp.hash('t12'), pg_temp.u(344), pg_temp.u(345))->>'outcome', 'accepted', 'a reconnect link is sent');
select is(private.submit_calcom_api_key(pg_temp.hash('t12'), pg_temp.envelope('ikey'))->>'outcome', 'accepted',
  'the hiring manager starts the reconnect');
set local role provena_worker;
select is(private.finish_calcom_reconcile(pg_temp.u(342), pg_temp.u(343), pg_catalog.jsonb_build_object(
    'outcome', 'reconciled', 'cursor', '2026-11-30T00:00:00Z', 'accessTokenEnvelope', pg_temp.envelope('irefreshed'),
    'refreshTokenEnvelope', pg_temp.envelope('irotated'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z')),
  'settled', 'the catch-up finishes during the pending reconnect');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('access', access_token_envelope = pg_temp.envelope('irefreshed'),
    'refresh', refresh_token_envelope = pg_temp.envelope('irotated'), 'operation', work_operation)
  from app.booking_accounts where provider_connection_id = pg_temp.u(342)),
  '{"access":true,"refresh":true,"operation":"setup"}'::jsonb, 'the rotated tokens are saved');

-- 14. The neutral Member doors fail closed on their own.
set local role provena_web;
select is(array[
    private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(2), pg_temp.u(301), 'hmi@example.test',
      pg_temp.hash('t13'), pg_temp.u(351), pg_temp.u(352))->>'outcome',
    private.load_booking_connections(pg_temp.u(11), pg_temp.u(2), pg_temp.u(301))->>'outcome',
    private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(2), pg_temp.u(342), pg_temp.u(352))->>'outcome',
    private.load_role_meeting_bookings(pg_temp.u(11), pg_temp.u(2), pg_temp.u(331))->>'outcome',
    private.load_ambiguous_meeting_bookings(pg_temp.u(11), pg_temp.u(2), pg_temp.u(301))->>'outcome',
    private.resolve_meeting_booking(pg_temp.u(11), pg_temp.u(2), pg_temp.u(353), 'dismiss', null, pg_temp.u(352))->>'outcome'],
  array_fill('actor_forbidden'::text, array[6]), 'every neutral Member door refuses a mismatched auth user');
select is(array[
    private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), null, 'hmi@example.test',
      pg_temp.hash('t13'), pg_temp.u(351), pg_temp.u(352))->>'outcome',
    private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), null, pg_temp.u(352))->>'outcome',
    private.resolve_meeting_booking(pg_temp.u(11), pg_temp.u(1), pg_temp.u(353), null, null, pg_temp.u(352))->>'outcome',
    private.resolve_meeting_booking(pg_temp.u(11), pg_temp.u(1), pg_temp.u(353), 'link', null, pg_temp.u(352))->>'outcome'],
  array_fill('invalid_request'::text, array[4]), 'the neutral Member doors refuse malformed input');
select is(array[
    private.load_booking_connections(pg_temp.u(11), pg_temp.u(1), pg_temp.u(399))->>'outcome',
    private.load_role_meeting_bookings(pg_temp.u(11), pg_temp.u(1), pg_temp.u(399))->>'outcome',
    private.load_ambiguous_meeting_bookings(pg_temp.u(11), pg_temp.u(1), pg_temp.u(399))->>'outcome',
    private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), pg_temp.u(399), pg_temp.u(352))->>'outcome',
    private.resolve_meeting_booking(pg_temp.u(11), pg_temp.u(1), pg_temp.u(399), 'dismiss', null, pg_temp.u(352))->>'outcome',
    private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(301), 'stranger@example.test',
      pg_temp.hash('t13'), pg_temp.u(351), pg_temp.u(352))->>'outcome'],
  array_fill('not_found'::text, array[6]), 'the neutral Member doors answer not_found for unknown or unnamed targets');

select * from finish();
rollback;
