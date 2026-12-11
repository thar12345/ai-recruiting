-- Calendly link ownership: setup records the connected user's own scheduling
-- page, teardown clears it, and the Company card's second read returns it
-- beside each Role's link while the first read keeps its exact shape.
begin;
select plan(45);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.keys(value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(value) k;
$fn$;
-- A finished Calendly setup, with the scheduling page given or left out.
create function pg_temp.calendly_connected(tag text, scheduling jsonb default null) returns jsonb
language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope(tag || 'access'),
    'refreshTokenEnvelope', pg_temp.envelope(tag || 'refresh'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z',
    'providerUserId', 'https://api.calendly.com/users/USER' || pg_catalog.upper(tag),
    'providerEmail', tag || '@example.test',
    'subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUB' || pg_catalog.upper(tag),
    'subscriptionCreator', 'https://api.calendly.com/users/USER' || pg_catalog.upper(tag),
    'webhookSecretEnvelope', pg_temp.envelope(tag || 'secret'))
    || coalesce(pg_catalog.jsonb_build_object('providerSchedulingUrl', scheduling), '{}'::jsonb);
$fn$;

-- 1. The revision row, the column and the doors.
select ok(exists(select 1 from app.schema_revisions where revision = '20261211021508'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the link ownership revision keeps the runtime floor');
select has_column('app', 'booking_accounts', 'provider_scheduling_url', 'booking accounts hold a scheduling page');
select col_is_null('app', 'booking_accounts', 'provider_scheduling_url', 'the scheduling page is optional');
select col_type_is('app', 'booking_accounts', 'provider_scheduling_url', 'text', 'the scheduling page is text');
select has_function('private', 'load_booking_connections_v2', array['uuid', 'uuid', 'uuid'],
  'the second Company card read exists');
select has_function('private', 'load_booking_connections', array['uuid', 'uuid', 'uuid'],
  'the first Company card read stays for deployed builds');

create temporary table other_roles(name text) on commit drop;
insert into other_roles values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
  ('supabase_auth_admin'), ('provena_release_operator'), ('provena_backup');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.load_booking_connections_v2(uuid,uuid,uuid)', 'EXECUTE')
    and pg_catalog.has_function_privilege('provena_web', 'private.load_booking_connections(uuid,uuid,uuid)', 'EXECUTE'),
  'the web runtime can call both Company card reads');
select ok(not exists(select 1 from (select name from other_roles union all select 'provena_worker') r
    where pg_catalog.has_function_privilege(r.name, 'private.load_booking_connections_v2(uuid,uuid,uuid)', 'EXECUTE')
      or pg_catalog.has_function_privilege(r.name, 'private.load_booking_connections(uuid,uuid,uuid)', 'EXECUTE')),
  'no other role can call them');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.settle_booking_connection_work(uuid,uuid,jsonb)', 'EXECUTE'),
  'the worker can still settle connection work');
select ok(not exists(select 1 from (select name from other_roles union all select 'provena_web') r
    where pg_catalog.has_function_privilege(r.name, 'private.settle_booking_connection_work(uuid,uuid,jsonb)', 'EXECUTE')),
  'no other role can settle connection work');

-- Fixtures: hm connects Calendly and has an own link, a team link, a link on
-- another tool and no link; hm2 is a Calendly setup that keeps no page; hm3
-- is on cal.com.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'link-member@example.test', 'Link Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Link A Co', 'link-a-co', 'UTC', pg_temp.u(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, scheduling_url, created_by_member_id) values
  (pg_temp.u(31), pg_temp.u(21), 'Own Link Role', 'active', 'UTC', 'hm@example.test', 'https://calendly.com/hm-own/intro', pg_temp.u(11)),
  (pg_temp.u(32), pg_temp.u(21), 'Team Link Role', 'active', 'UTC', 'hm@example.test', 'https://calendly.com/acme-team/round-robin', pg_temp.u(11)),
  (pg_temp.u(33), pg_temp.u(21), 'Other Tool Role', 'active', 'UTC', 'hm@example.test', 'https://cal.com/hm/intro', pg_temp.u(11)),
  (pg_temp.u(34), pg_temp.u(21), 'No Link Role', 'active', 'UTC', 'hm@example.test', null, pg_temp.u(11)),
  (pg_temp.u(35), pg_temp.u(21), 'Second Role', 'active', 'UTC', 'hm2@example.test', 'https://calendly.com/hm2/intro', pg_temp.u(11)),
  (pg_temp.u(36), pg_temp.u(21), 'Third Role', 'active', 'UTC', 'hm3@example.test', 'https://cal.com/hm3/intro', pg_temp.u(11));

-- 2. A Calendly setup stores the connected user's own page.
set local role provena_web;
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21), 'hm@example.test',
  pg_temp.hash('t1'), pg_temp.u(91), pg_temp.u(61))->>'outcome', 'accepted', 'a Member invites hm');
select is(private.begin_booking_oauth('calendly', pg_temp.hash('t1'), pg_temp.hash('s1'), pg_temp.envelope('verifier'))->>'outcome',
  'accepted', 'hm starts Calendly');
select is(private.complete_booking_oauth('calendly', pg_temp.hash('s1'), pg_temp.envelope('code'))->>'outcome',
  'accepted', 'the Calendly callback requests setup');
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21), 'hm2@example.test',
  pg_temp.hash('t2'), pg_temp.u(92), pg_temp.u(62))->>'outcome', 'accepted', 'a Member invites hm2');
select is(private.begin_booking_oauth('calendly', pg_temp.hash('t2'), pg_temp.hash('s2'), pg_temp.envelope('verifier'))->>'outcome',
  'accepted', 'hm2 starts Calendly');
select is(private.complete_booking_oauth('calendly', pg_temp.hash('s2'), pg_temp.envelope('code'))->>'outcome',
  'accepted', 'hm2''s callback requests setup');
select is(private.create_booking_connect_invitation(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21), 'hm3@example.test',
  pg_temp.hash('t3'), pg_temp.u(93), pg_temp.u(63))->>'outcome', 'accepted', 'a Member invites hm3');
select is(private.submit_calcom_api_key(pg_temp.hash('t3'), pg_temp.envelope('pastedkey'))->>'outcome',
  'accepted', 'hm3 pastes a cal.com key');

set local role provena_migrator;
create temporary table ids(name text primary key, id uuid) on commit drop;
grant select on ids to provena_web, provena_worker;
insert into ids select pg_catalog.split_part(scope_key, ':', 2), id from app.provider_connections
  where company_id = pg_temp.u(21);
create function pg_temp.id(p_name text) returns uuid language sql stable as $fn$
  select id from pg_temp.ids where name = p_name;
$fn$;
grant execute on function pg_temp.id(text) to provena_web, provena_worker;
create temporary table loaded(version integer, manager jsonb) on commit drop;
grant select, insert on loaded to provena_web;

set local role provena_worker;
select is(private.claim_booking_connection_work('calendly', pg_temp.id('hm@example.test'), pg_temp.u(71))->>'operation',
  'setup', 'the worker claims hm''s setup');
select throws_ok(pg_catalog.format('select private.settle_booking_connection_work(%L, %L, %L)',
    pg_temp.id('hm@example.test'), pg_temp.u(71), pg_temp.calendly_connected('hm', '"https://evil.example/hm-own"')),
  'P0001', 'booking settlement is malformed', 'a scheduling page off calendly.com is refused');
select throws_ok(pg_catalog.format('select private.settle_booking_connection_work(%L, %L, %L)',
    pg_temp.id('hm@example.test'), pg_temp.u(71),
    pg_temp.calendly_connected('hm', pg_catalog.to_jsonb('https://calendly.com/' || pg_catalog.repeat('a', 2048)))),
  'P0001', 'booking settlement is malformed', 'a scheduling page over 2048 characters is refused');
select throws_ok(pg_catalog.format('select private.settle_booking_connection_work(%L, %L, %L)',
    pg_temp.id('hm@example.test'), pg_temp.u(71), pg_temp.calendly_connected('hm', '"https://calendly.com/hm own"')),
  'P0001', 'booking settlement is malformed', 'a scheduling page with a space is refused');
select throws_ok(pg_catalog.format('select private.settle_booking_connection_work(%L, %L, %L)',
    pg_temp.id('hm@example.test'), pg_temp.u(71), pg_temp.calendly_connected('hm', '42')),
  'P0001', 'booking settlement is malformed', 'a scheduling page that is not a string is refused');
select is(private.settle_booking_connection_work(pg_temp.id('hm@example.test'), pg_temp.u(71),
    pg_temp.calendly_connected('hm', '"https://calendly.com/hm-own"')),
  'settled', 'the Calendly setup settles with the user''s own page');

-- A worker that predates the page, or a profile that named none, stores none.
select is(private.claim_booking_connection_work('calendly', pg_temp.id('hm2@example.test'), pg_temp.u(72))->>'operation',
  'setup', 'the worker claims hm2''s setup');
select is(private.settle_booking_connection_work(pg_temp.id('hm2@example.test'), pg_temp.u(72),
    pg_temp.calendly_connected('hmtwo')), 'settled', 'a settlement without the page settles');

-- cal.com has no scheduling page to record.
select is(private.claim_booking_connection_work('calcom', pg_temp.id('hm3@example.test'), pg_temp.u(73))->>'operation',
  'setup', 'the worker claims hm3''s cal.com setup');
select throws_ok(pg_catalog.format('select private.settle_booking_connection_work(%L, %L, %L)',
    pg_temp.id('hm3@example.test'), pg_temp.u(73), pg_catalog.jsonb_build_object('outcome', 'connected',
      'accessTokenEnvelope', pg_temp.envelope('caccess'), 'providerUserId', '4242', 'providerEmail', 'hm3@example.test',
      'subscriptionId', '4242', 'webhookSecretEnvelope', pg_temp.envelope('csecret'),
      'providerSchedulingUrl', 'https://calendly.com/hm3')),
  'P0001', 'booking settlement is malformed', 'a cal.com settlement naming a scheduling page is refused');
select is(private.settle_booking_connection_work(pg_temp.id('hm3@example.test'), pg_temp.u(73),
    pg_catalog.jsonb_build_object('outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('caccess'),
      'providerUserId', '4242', 'providerEmail', 'hm3@example.test', 'subscriptionId', '4242',
      'webhookSecretEnvelope', pg_temp.envelope('csecret'), 'providerSchedulingUrl', null)),
  'settled', 'a cal.com settlement with no page settles');

set local role provena_migrator;
select is((select pg_catalog.jsonb_object_agg(hiring_manager_email, provider_scheduling_url)
    from app.booking_accounts where company_id = pg_temp.u(21)),
  '{"hm@example.test": "https://calendly.com/hm-own", "hm2@example.test": null, "hm3@example.test": null}'::jsonb,
  'only the settlement that named a page stored one');
select throws_ok(pg_catalog.format($$update app.booking_accounts set provider_scheduling_url = 'https://calendly.com/hm3'
    where provider_connection_id = %L$$, pg_temp.id('hm3@example.test')),
  '23514', null, 'a cal.com row cannot hold a scheduling page');
select throws_ok(pg_catalog.format($$update app.booking_accounts set provider_scheduling_url = 'https://calendly.com.evil.example/hm'
    where provider_connection_id = %L$$, pg_temp.id('hm2@example.test')),
  '23514', null, 'a Calendly row cannot hold a page off calendly.com');

-- 3. The second read carries both links; the first keeps its exact shape.
set local role provena_web;
insert into loaded select 2, m from pg_catalog.jsonb_array_elements(
  private.load_booking_connections_v2(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21))->'hiringManagers') m;
insert into loaded select 1, m from pg_catalog.jsonb_array_elements(
  private.load_booking_connections(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21))->'hiringManagers') m;
select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(r->>'title', r->>'linkTool', r->>'schedulingUrl')
      order by r->>'title')
    from loaded, pg_catalog.jsonb_array_elements(manager->'roles') r
    where version = 2 and manager->>'email' = 'hm@example.test'),
  '[["No Link Role", null, null],
    ["Other Tool Role", "calcom", "https://cal.com/hm/intro"],
    ["Own Link Role", "calendly", "https://calendly.com/hm-own/intro"],
    ["Team Link Role", "calendly", "https://calendly.com/acme-team/round-robin"]]'::jsonb,
  'each Role carries its booking link');
select is((select pg_catalog.jsonb_object_agg(manager->>'email', manager->'connection'->'schedulingUrl')
    from loaded where version = 2),
  '{"hm@example.test": "https://calendly.com/hm-own", "hm2@example.test": null, "hm3@example.test": null}'::jsonb,
  'each connection carries its recorded page');
select is((select pg_catalog.array_agg(distinct pg_catalog.array_to_string(pg_temp.keys(r), ','))
    from loaded, pg_catalog.jsonb_array_elements(manager->'roles') r where version = 2),
  array['linkTool,roleId,schedulingUrl,title'], 'a Role in the second read has exactly its four keys');
select is((select pg_catalog.array_agg(distinct pg_catalog.array_to_string(pg_temp.keys(manager->'connection'), ','))
    from loaded where version = 2),
  array['connectedAt,emailMismatch,id,lastErrorCode,provider,schedulingUrl,status,workOperation'],
  'a connection in the second read has exactly its eight keys');
select is((select pg_catalog.array_agg(distinct pg_catalog.array_to_string(pg_temp.keys(r), ','))
    from loaded, pg_catalog.jsonb_array_elements(manager->'roles') r where version = 1),
  array['linkTool,roleId,title'], 'a Role in the first read keeps its three keys');
select is((select pg_catalog.array_agg(distinct pg_catalog.array_to_string(pg_temp.keys(manager->'connection'), ','))
    from loaded where version = 1),
  array['connectedAt,emailMismatch,id,lastErrorCode,provider,status,workOperation'],
  'a connection in the first read keeps its seven keys');
select is((select pg_catalog.array_agg(distinct pg_catalog.array_to_string(pg_temp.keys(manager), ','))
    from loaded),
  array['connection,email,invitation,roleTitles,roles'], 'both reads list a hiring manager with the same keys');
select is(private.load_booking_connections_v2(pg_temp.u(11), pg_temp.u(2), pg_temp.u(21)),
  '{"outcome": "actor_forbidden"}'::jsonb, 'the second read refuses a Member whose sign-in does not match');
select is(private.load_booking_connections_v2(pg_temp.u(11), pg_temp.u(1), pg_temp.u(29)),
  '{"outcome": "not_found"}'::jsonb, 'the second read finds no unknown Company');

-- 4. A finished teardown clears the page with the rest of the subscription.
select is(private.disconnect_booking_connection(pg_temp.u(11), pg_temp.u(1), pg_temp.id('hm@example.test'), pg_temp.u(64))->>'outcome',
  'accepted', 'a Member disconnects hm');
set local role provena_worker;
select is(private.claim_booking_connection_work('calendly', pg_temp.id('hm@example.test'), pg_temp.u(74))->>'operation',
  'teardown', 'the worker claims the teardown');
select is(private.settle_booking_connection_work(pg_temp.id('hm@example.test'), pg_temp.u(74), '{"outcome":"torn_down"}'),
  'settled', 'the teardown finishes');
set local role provena_web;
select is((select m->'connection'->'schedulingUrl' from pg_catalog.jsonb_array_elements(
      private.load_booking_connections_v2(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21))->'hiringManagers') m
    where m->>'email' = 'hm@example.test'),
  'null'::jsonb, 'the retired connection carries no page');

select * from finish();
rollback;
