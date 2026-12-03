begin;
select no_plan();

create function pg_temp.waitlist_id(n integer) returns uuid language sql immutable as $fn$
  select ('41000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

select ok(exists (select 1 from app.schema_revisions
    where revision = '20261203043659' and minimum_runtime_revision = '20261130133859'),
  'older runtimes remain compatible with the waitlist migration');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.claim_landing_search_request(uuid,uuid,text,boolean)', 'execute')
    and not exists (select 1 from pg_catalog.unnest(array['anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_release_operator','provena_backup','provena_dataset_reader']) as runtime
      where pg_catalog.has_function_privilege(runtime, 'private.claim_landing_search_request(uuid,uuid,text,boolean)', 'execute')),
  'the extended claim interface is worker-only');

grant provena_web, provena_worker to postgres with inherit false, set true;
set local role provena_web;
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(1), pg_temp.waitlist_id(9),
    '{"email":"EXAMPLE@waitlist.test"}') ->> 'outcome', 'accepted', 'email alone joins the waitlist');
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(1), pg_temp.waitlist_id(9),
    '{"email":"example@waitlist.test","website":"  "}') ->> 'outcome', 'duplicate',
  'an empty website and an omitted website replay the same signup');
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(1), pg_temp.waitlist_id(9),
    '{"email":"example@waitlist.test","website":"https://example.test"}') ->> 'outcome', 'conflict',
  'adding a website cannot silently change an accepted signup');
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(2), pg_temp.waitlist_id(9),
    '{"name":"  Alex Example  ","email":"website@waitlist.test","website":"https://example.test/about"}') ->> 'outcome', 'accepted',
  'a named signup may include a company website');
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(2), pg_temp.waitlist_id(9),
    '{"name":"Alex Example","email":"website@waitlist.test","website":"https://example.test/about"}') ->> 'outcome',
  'duplicate', 'replaying the trimmed name is idempotent');
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(5), pg_temp.waitlist_id(9),
    '{"name":"Alex Example","email":"named@waitlist.test"}') ->> 'outcome', 'accepted',
  'a named signup can omit the company website');
select is((select pg_catalog.count(*) from (values
    ('{}'::jsonb),
    ('{"email":"invalid"}'),
    ('{"email":null}'),
    ('{"email":"example@waitlist.test","role":"incomplete search request"}'),
    ('{"email":"example@waitlist.test","name":null}'),
    ('{"email":"example@waitlist.test","name":" "}'),
    ('{"email":"example@waitlist.test","name":"\u00a0"}'),
    ('{"email":"example@waitlist.test","name":"Alex\nExample"}'),
    ('{"email":"example@waitlist.test","name":"Alex\u2028Example"}'),
    (pg_catalog.jsonb_build_object('email', 'example@waitlist.test', 'name', pg_catalog.repeat('a', 101))),
    ('{"email":"example@waitlist.test","website":null}'),
    ('{"email":"example@waitlist.test","website":true}'),
    ('{"email":"example@waitlist.test","website":"file:///example"}'),
    ('{"email":"example@waitlist.test","website":"https://"}'),
    ('{"email":"example@waitlist.test","website":"https://user:pass@example.test"}')
  ) as invalid(payload) where private.enqueue_landing_search_request(
    pg_temp.waitlist_id(3), pg_temp.waitlist_id(9), invalid.payload) ->> 'outcome' <> 'invalid'),
  0::bigint, 'invalid names, emails, unexpected fields, and malformed websites fail closed');
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(4), pg_temp.waitlist_id(9),
    '{"name":"Example","email":"example@waitlist.test","company":"Example","website":"","role":"Engineer",
      "stage":"Series A","timing":"As soon as possible","location":"","notes":""}') ->> 'outcome',
  'accepted', 'full requests from an older web client are accepted alongside signups');
select is((select pg_catalog.count(*) from pg_catalog.generate_series(10, 12) as n
    where private.enqueue_landing_search_request(pg_temp.waitlist_id(n), pg_temp.waitlist_id(9),
      '{"email":"example@waitlist.test"}') ->> 'outcome' = 'accepted'),
  3::bigint, 'signups within the per-email limit are accepted');
select is(private.enqueue_landing_search_request(pg_temp.waitlist_id(13), pg_temp.waitlist_id(9),
    '{"email":"example@waitlist.test"}') ->> 'outcome', 'rate_limited',
  'search requests and waitlist signups share the per-email limit');
reset role;

select is((select payload from app.landing_search_requests where id = pg_temp.waitlist_id(1)),
  '{"email":"example@waitlist.test"}'::jsonb, 'only the normalized email is stored');
select is((select payload from app.landing_search_requests where id = pg_temp.waitlist_id(5)),
  '{"name":"Alex Example","email":"named@waitlist.test"}'::jsonb,
  'named signups store only the supplied contact details');
select is((select pg_catalog.count(*) from app.outbox_events where aggregate_id = pg_temp.waitlist_id(1)
    and payload_json ->> 'recordId' = pg_temp.waitlist_id(1)::text and payload_json::text not like '%waitlist.test%'),
  1::bigint, 'a replay enqueues one identifier-only notification');

-- Put the two fixture formats first in the queue regardless of pre-existing data.
set local role provena_migrator;
update app.landing_search_requests set next_attempt_at = '-infinity'::timestamptz
where id in (pg_temp.waitlist_id(1), pg_temp.waitlist_id(2), pg_temp.waitlist_id(4));
set local role provena_worker;
select is(private.claim_landing_search_request(pg_temp.waitlist_id(1), pg_temp.waitlist_id(7), 'C0SYNTHETIC'),
  null::jsonb, 'legacy workers skip email-only signups');
select is(private.claim_landing_search_request(pg_temp.waitlist_id(2), pg_temp.waitlist_id(7), 'C0SYNTHETIC'),
  null::jsonb, 'a name on a waitlist signup does not make it a legacy search brief');
select is(private.claim_landing_search_request(null, pg_temp.waitlist_id(7), 'C0SYNTHETIC') ->> 'requestId',
  pg_temp.waitlist_id(4)::text, 'a legacy sweep skips both signup formats to claim the full request');
select is(private.claim_landing_search_request(pg_temp.waitlist_id(1), pg_temp.waitlist_id(7), null, true),
  null::jsonb, 'email-only signups require a notification destination before claiming');
select is(private.claim_landing_search_request(pg_temp.waitlist_id(1), pg_temp.waitlist_id(7), 'C0SYNTHETIC', true) -> 'request',
  '{"email":"example@waitlist.test"}'::jsonb, 'an updated worker can claim the skipped signup');
select is(private.claim_landing_search_request(pg_temp.waitlist_id(1), pg_temp.waitlist_id(8), 'C0SYNTHETIC', true),
  null::jsonb, 'a competing claim cannot read the same signup');
select is(private.claim_landing_search_request(pg_temp.waitlist_id(2), pg_temp.waitlist_id(7), 'C0SYNTHETIC', true) -> 'request',
  '{"name":"Alex Example","email":"website@waitlist.test","website":"https://example.test/about"}'::jsonb,
  'a waitlist-aware worker receives the trimmed name and supplied website');
reset role;

select * from finish();
rollback;
