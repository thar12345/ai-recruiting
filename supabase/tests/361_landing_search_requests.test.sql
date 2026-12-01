begin;
select no_plan();

create function pg_temp.landing_id(n integer) returns uuid language sql immutable as $fn$
  select ('36100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.landing_request() returns jsonb language sql immutable as $fn$
  select '{"name":"Alex Synthetic","email":"landing-361@example.test","company":"Synthetic Company","website":"","role":"Engineer","stage":"Series A","timing":"As soon as possible","location":"","notes":""}'::jsonb;
$fn$;

select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'app.landing_search_requests'::regclass),
  'request table enables RLS');
select ok(not pg_catalog.has_table_privilege('provena_web', 'app.landing_search_requests', 'select')
  and not pg_catalog.has_table_privilege('provena_worker', 'app.landing_search_requests', 'select'),
  'runtimes cannot bypass request doors');
select ok(not pg_catalog.has_function_privilege('anon', 'private.enqueue_landing_search_request(uuid,uuid,jsonb)', 'execute')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.enqueue_landing_search_request(uuid,uuid,jsonb)', 'execute')
  and not pg_catalog.has_function_privilege('provena_web', 'private.claim_landing_search_request(uuid,uuid,text)', 'execute'),
  'intake and delivery doors are separate');

grant provena_web, provena_worker to postgres with inherit false, set true;
set local role provena_web;
select is(private.enqueue_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(9), '[]'::jsonb) ->> 'outcome',
  'invalid', 'invalid request fails closed');
select is(private.enqueue_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(9), pg_temp.landing_request()) ->> 'outcome',
  'accepted', 'public web role can enqueue a validated request');
select is(private.enqueue_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(9), pg_temp.landing_request()) ->> 'outcome',
  'duplicate', 'same submission is idempotent');
select is(private.enqueue_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(9), pg_temp.landing_request() || '{"role":"Other"}') ->> 'outcome',
  'conflict', 'same identifier with different data is refused');
select is((select pg_catalog.count(*) from pg_catalog.generate_series(2,5) as n
    where private.enqueue_landing_search_request(pg_temp.landing_id(n), pg_temp.landing_id(9), pg_temp.landing_request()) ->> 'outcome' = 'accepted'),
  4::bigint, 'additional requests within the same email limit can enter');
select is(private.enqueue_landing_search_request(pg_temp.landing_id(6), pg_temp.landing_id(9), pg_temp.landing_request()) ->> 'outcome',
  'rate_limited', 'a sender cannot enqueue an unbounded number of requests');
reset role;

select is((select pg_catalog.count(*) from app.outbox_events where aggregate_id = pg_temp.landing_id(1)
    and event_type = 'provena/landing-search.notify.requested.v1'),
  1::bigint, 'only one notification event is written');
select ok((select not (payload_json::text like '%example.test%') and payload_json ->> 'recordId' = pg_temp.landing_id(1)::text
    from app.outbox_events where aggregate_id = pg_temp.landing_id(1)),
  'notification event carries the request id and no form fields');

set local role provena_worker;
select is(private.claim_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(7), null), null::jsonb,
  'no destination means no claim');
select is(private.claim_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(7), 'C0SYNTHETIC') -> 'request',
  pg_temp.landing_request(), 'the worker receives fields only under a claim');
select is(private.claim_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(8), 'C0SYNTHETIC'), null::jsonb,
  'a second worker cannot claim the same request');
select is(private.settle_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(8), 'posted', '1234.05', null),
  'claim_lost', 'a different claim cannot settle delivery');
select is(private.settle_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(7), 'posted', '1234.05', null),
  'settled', 'worker can record the Slack receipt');
select is(private.claim_landing_search_request(pg_temp.landing_id(1), pg_temp.landing_id(8), 'C0SYNTHETIC'), null::jsonb,
  'posted requests cannot be resent');
reset role;

select is((select status from app.landing_search_requests where id = pg_temp.landing_id(1)),
  'posted', 'settled request records its terminal delivery status');

select * from finish();
rollback;
