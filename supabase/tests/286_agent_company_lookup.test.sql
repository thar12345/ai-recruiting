-- PRO-585: the doors between the shared Exa gate and the search provider for one
-- agent company lookup. The two nullable columns and their checks, the worker
-- grants, the admission door with the ten-lookup cap and every refusal, and the
-- unfenced cost record.
begin;

select plan(49);

-- Fixture ids: 286xx. Auth users 01-02, Members 11-12 (A owns the chats, B owns
-- one and is revoked later), prompt 41.

create temporary table req (
  label text not null,
  actor uuid not null,
  outcome text,
  conversation_id uuid,
  turn_id uuid,
  turn_sequence integer,
  turn_status text,
  runner_token uuid,
  lease_expires_at timestamptz,
  prompt_version_id uuid,
  provider text,
  model text,
  reasoning_effort text,
  prompt_template text
) on commit drop;
grant all on req to provena_web, provena_worker, provena_migrator;

create function pg_temp.au(m uuid) returns uuid language sql immutable as $$
  select case m
    when '00000000-0000-4000-8000-000000028611'::uuid then '00000000-0000-4000-8000-000000028601'::uuid
    else '00000000-0000-4000-8000-000000028602'::uuid
  end
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028611'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028612'::uuid $$;
create function pg_temp.trn(label text) returns uuid language sql stable as $$
  select turn_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.tok(label text) returns uuid language sql stable as $$
  select runner_token from req where req.label = $1 and outcome = 'started' order by ctid limit 1
$$;
create function pg_temp.who(label text) returns uuid language sql stable as $$
  select actor from req where req.label = $1 order by ctid limit 1 $$;
create function pg_temp.cap(label text, m uuid, txt text) returns text language sql as $$
  with result as (
    insert into req
    select $1, $2, q.*
    from private.request_agent_turn(
      $2, pg_temp.au($2), null, $3, null, null, pg_catalog.gen_random_uuid(), null,
      pg_catalog.gen_random_uuid()) as q
    returning outcome)
  select outcome from result
$$;
create function pg_temp.cid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002866' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.call(label text, n integer, tool text default 'company_lookup')
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'call-' || $2, $3, 1, case when $3 = 'company_lookup' then 'ai_work' else 'read' end,
    'none', '{"query": "x"}')
$$;
-- The admission door's outcome and count, as the worker calls it.
create function pg_temp.go(label text, n integer) returns text language sql as $$
  select begun.outcome || ' ' || coalesce(begun.dispatched_count::text, '-')
  from private.begin_agent_company_lookup(pg_temp.trn($1), pg_temp.cid($2)) as begun
$$;
create function pg_temp.cost(n integer, micro bigint) returns text language sql as $$
  select outcome from private.record_agent_company_lookup_cost(pg_temp.cid($1), $2) $$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116100100'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous ledger floor: the worker minimum moves in code, not in the ledger');

select has_function('private', 'begin_agent_company_lookup', array['uuid','uuid'],
  'the admission door exists');
select has_function('private', 'record_agent_company_lookup_cost', array['uuid','bigint'],
  'the cost door exists');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_worker', true), ('provena_web', false),
    ('authenticated', false), ('anon', false), ('service_role', false),
    ('provena_backup', false), ('provena_release_operator', false))
    as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('begin_agent_company_lookup', 'record_agent_company_lookup_cost')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'the two doors are executable by the worker runtime and no other role');

select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    attribute_row.attname, attribute_row.atttypid::pg_catalog.regtype::text,
    attribute_row.attnotnull) order by attribute_row.attname collate pg_catalog."C")
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.agent_tool_calls'::pg_catalog.regclass
    and attribute_row.attname like 'provider\_%'
    and not attribute_row.attisdropped),
  '[["provider_call_id", "text", true], ["provider_cost_micro_usd", "bigint", false], ["provider_dispatched_at", "timestamp with time zone", false]]'::jsonb,
  'the call log gains two nullable columns');
select ok((select pg_catalog.bool_and(constraint_row.convalidated)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.agent_tool_calls'::pg_catalog.regclass
    and constraint_row.conname in ('agent_tool_calls_provider_dispatch_check',
      'agent_tool_calls_provider_cost_check')
  having pg_catalog.count(*) = 2),
  'both checks exist and are validated');

-- 2. Fixtures ----------------------------------------------------------------

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000028601'),
  ('00000000-0000-4000-8000-000000028602');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000028611', '00000000-0000-4000-8000-000000028601', 'lookup-a@example.test', 'Lookup A'),
  ('00000000-0000-4000-8000-000000028612', '00000000-0000-4000-8000-000000028602', 'lookup-b@example.test', 'Lookup B');
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000028641', 'agent_chat_turn', 92, 'pgtap-provider',
  'pgtap-model', 'pgTAP lookup prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-lookup');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028641';

set local role provena_web;
select is(pg_temp.cap('t1', pg_temp.a(), 'The main chat'), 'started', 'A starts the main chat');
select is(pg_temp.cap('t2', pg_temp.a(), 'A chat whose turn will finish'), 'started', 'A starts a second chat');
select is(pg_temp.cap('t3', pg_temp.a(), 'A chat whose lease will lapse'), 'started', 'A starts a third chat');
select is(pg_temp.cap('tb', pg_temp.b(), 'B chat'), 'started', 'B starts a chat of their own');

select is(array[
    pg_temp.call('t1', 1), pg_temp.call('t1', 2), pg_temp.call('t1', 3),
    pg_temp.call('t1', 4), pg_temp.call('t1', 5), pg_temp.call('t1', 6),
    pg_temp.call('t1', 7), pg_temp.call('t1', 8), pg_temp.call('t1', 9),
    pg_temp.call('t1', 10), pg_temp.call('t1', 11), pg_temp.call('t1', 12, 'roles_get'),
    pg_temp.call('t2', 13), pg_temp.call('t3', 14), pg_temp.call('tb', 15)],
  pg_catalog.array_fill('begun'::text, array[15]),
  'eleven lookups and a read begin in the main turn, and one lookup in each other turn');

-- 3. Admission -----------------------------------------------------------------

set local role provena_worker;
select is(pg_temp.go('t1', 1), 'admitted 1', 'the first lookup is admitted and counted');
set local role provena_migrator;
select ok((select call.provider_dispatched_at is not null and call.provider_cost_micro_usd is null
    from app.agent_tool_calls as call where call.id = pg_temp.cid(1)),
  'it is marked as dispatched, with no cost yet');
select ok((select call.provider_dispatched_at is null
    from app.agent_tool_calls as call where call.id = pg_temp.cid(2)),
  'a lookup that was not admitted is not marked');
set local role provena_worker;

select is(pg_temp.go('t1', 1), 'already_dispatched 1', 'the same lookup is never admitted twice');
select is(array[pg_temp.go('t1', 2), pg_temp.go('t1', 3), pg_temp.go('t1', 4),
    pg_temp.go('t1', 5), pg_temp.go('t1', 6), pg_temp.go('t1', 7),
    pg_temp.go('t1', 8), pg_temp.go('t1', 9), pg_temp.go('t1', 10)],
  array['admitted 2', 'admitted 3', 'admitted 4', 'admitted 5', 'admitted 6',
    'admitted 7', 'admitted 8', 'admitted 9', 'admitted 10'],
  'ten lookups are admitted in one turn');
select is(pg_temp.go('t1', 11), 'cap_reached 10', 'the eleventh is refused at the cap');
select is(pg_temp.go('t1', 11), 'cap_reached 10', 'and stays refused');
select is(pg_temp.go('t1', 10), 'already_dispatched 10', 'a dispatched lookup reads as dispatched before the cap');
select is(pg_temp.go('t2', 13), 'admitted 1', 'the cap is per turn');

select is((select begun.outcome from private.begin_agent_company_lookup(pg_temp.trn('t1'), pg_temp.cid(12)) as begun),
  'not_found', 'a call of another tool is not a lookup');
select is((select begun.outcome from private.begin_agent_company_lookup(pg_temp.trn('t1'), pg_temp.cid(13)) as begun),
  'not_found', 'a lookup of another turn is not found under this turn');
select is((select begun.outcome from private.begin_agent_company_lookup(pg_temp.trn('t1'), pg_catalog.gen_random_uuid()) as begun),
  'not_found', 'an unknown call is not found');
select is((select begun.outcome from private.begin_agent_company_lookup(pg_catalog.gen_random_uuid(), pg_temp.cid(1)) as begun),
  'not_found', 'an unknown turn is not found');
select is((select begun.outcome from private.begin_agent_company_lookup(null, pg_temp.cid(1)) as begun),
  'invalid_request', 'a missing turn id is refused');
select is((select begun.outcome from private.begin_agent_company_lookup(pg_temp.trn('t1'), null) as begun),
  'invalid_request', 'a missing call id is refused');

-- A lease that lapsed, a settled call, a finished turn and a revoked Member all end it.
set local role provena_migrator;
update app.agent_turns set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 minute'
where id = pg_temp.trn('t3');
set local role provena_worker;
select is(pg_temp.go('t3', 14), 'stale -', 'a lapsed lease ends the lookup');
set local role provena_migrator;
select ok((select call.provider_dispatched_at is null
    from app.agent_tool_calls as call where call.id = pg_temp.cid(14)),
  'and nothing is marked');
set local role provena_web;

select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t2'), pg_temp.tok('t2'), pg_temp.cid(13),
    'cancelled', 'tool_failed', null, null, null, null)),
  'settled', 'the second turn''s lookup settles');
select is((select outcome from private.complete_agent_turn(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t2'), pg_temp.tok('t2'))),
  'completed', 'the second turn completes');
set local role provena_worker;
select is(pg_temp.go('t2', 13), 'stale -', 'a finished turn ends the lookup');

set local role provena_migrator;
update app.members set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = pg_temp.b();
set local role provena_worker;
select is(pg_temp.go('tb', 15), 'stale -', 'a Member who is no longer active ends the lookup');

-- 4. Cost ------------------------------------------------------------------------

select is(pg_temp.cost(1, 7000), 'recorded', 'the cost of a dispatched lookup is recorded');
select is(pg_temp.cost(1, 9000), 'unchanged', 'and recorded once');
select is(pg_temp.cost(2, 0), 'recorded', 'a free call records zero');
select is(pg_temp.cost(11, 7000), 'not_found', 'a lookup that was never dispatched has no cost');
select is(pg_temp.cost(12, 7000), 'not_found', 'another tool''s call has no cost');
select is((select outcome from private.record_agent_company_lookup_cost(pg_catalog.gen_random_uuid(), 7000)),
  'not_found', 'an unknown call has no cost');
select is(pg_temp.cost(3, -1), 'invalid_request', 'a negative cost is refused');
select is(pg_temp.cost(3, 1000000001), 'invalid_request', 'a cost over a thousand dollars is refused');
select is((select outcome from private.record_agent_company_lookup_cost(null, 7000)),
  'invalid_request', 'a missing call id is refused');
select is((select outcome from private.record_agent_company_lookup_cost(pg_temp.cid(3), null)),
  'invalid_request', 'a missing cost is refused');
select is(pg_temp.cost(13, 5000), 'recorded', 'the cost of a call whose turn already finished is still recorded');
select is(pg_temp.cost(15, 5000), 'not_found', 'and a call that never reached the provider records none');

set local role provena_migrator;
select is((
  select pg_catalog.jsonb_agg(call.provider_cost_micro_usd order by call.id)
  from app.agent_tool_calls as call
  where call.id in (pg_temp.cid(1), pg_temp.cid(2), pg_temp.cid(13))),
  '[7000, 0, 5000]'::jsonb, 'the recorded costs are the ones the doors returned recorded for');

-- 5. The table guards itself -------------------------------------------------------

select throws_ok(pg_catalog.format(
  'update app.agent_tool_calls set provider_dispatched_at = pg_catalog.now() where id = %L', pg_temp.cid(12)),
  '23514', 'new row for relation "agent_tool_calls" violates check constraint "agent_tool_calls_provider_dispatch_check"',
  'only a company_lookup call can be dispatched');
select throws_ok(pg_catalog.format(
  'update app.agent_tool_calls set provider_cost_micro_usd = 5 where id = %L', pg_temp.cid(11)),
  '23514', 'new row for relation "agent_tool_calls" violates check constraint "agent_tool_calls_provider_cost_check"',
  'a cost needs a dispatch');
select throws_ok(pg_catalog.format(
  'update app.agent_tool_calls set provider_cost_micro_usd = 1000000001 where id = %L', pg_temp.cid(1)),
  '23514', 'new row for relation "agent_tool_calls" violates check constraint "agent_tool_calls_provider_cost_check"',
  'a cost is at most a thousand dollars');
select throws_ok(pg_catalog.format(
  'update app.agent_tool_calls set provider_cost_micro_usd = -1 where id = %L', pg_temp.cid(1)),
  '23514', 'new row for relation "agent_tool_calls" violates check constraint "agent_tool_calls_provider_cost_check"',
  'and never negative');

select * from finish();
rollback;
