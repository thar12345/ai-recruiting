begin;

select plan(62);

grant provena_web to postgres with inherit false, set true;

-- Fixture ids: 277xx. Auth users 01-03, Members 11-13 (A owns the chats, B is a
-- second Member, R is revoked), Company 21, Role 31, prompt 41.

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
grant all on req to provena_web, provena_migrator;

create temporary table ctx (
  label text not null,
  outcome text not null,
  context jsonb
) on commit drop;
grant all on ctx to provena_web, provena_migrator;

create function pg_temp.au(m uuid) returns uuid language sql immutable as $$
  select case m
    when '00000000-0000-4000-8000-000000027711'::uuid then '00000000-0000-4000-8000-000000027701'::uuid
    when '00000000-0000-4000-8000-000000027712'::uuid then '00000000-0000-4000-8000-000000027702'::uuid
    else '00000000-0000-4000-8000-000000027703'::uuid
  end
$$;
create function pg_temp.actor(label text) returns uuid language sql stable as $$
  select actor from req where req.label = $1 order by ctid limit 1
$$;
create function pg_temp.trn(label text) returns uuid language sql stable as $$
  select turn_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.cnv(label text) returns uuid language sql stable as $$
  select conversation_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.tok(label text) returns uuid language sql stable as $$
  select runner_token from req where req.label = $1 and outcome = 'started' order by ctid limit 1
$$;

create function pg_temp.cap(
  label text, m uuid, conv uuid, txt text,
  key uuid default pg_catalog.gen_random_uuid(),
  company uuid default null, role uuid default null, retry uuid default null
) returns text language sql as $$
  with result as (
    insert into req
    select $1, $2, q.*
    from private.request_agent_turn(
      $2, pg_temp.au($2), $3, $4, $6, $7, $5, $8, pg_catalog.gen_random_uuid()) as q
    returning outcome)
  select outcome from result
$$;
create function pg_temp.step(
  label text, idx integer, txt text, pstate jsonb default null
) returns text language sql as $$
  select outcome from private.record_agent_turn_step(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), $2, $3, null, $4, 100, 50, 25000, true)
$$;
create function pg_temp.tool(label text, id uuid, provider_call text, input jsonb)
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), $2, $3, 'find_people', 1, 'read', 'candidate', $4)
$$;
create function pg_temp.settle(label text, id uuid, result jsonb, model jsonb)
returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), $2, 'ok', null, 'people_list', $3, $4, null)
$$;
create function pg_temp.fin(label text) returns text language sql as $$
  select outcome from private.complete_agent_turn(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1))
$$;
create function pg_temp.bad(label text) returns text language sql as $$
  select outcome from private.fail_agent_turn(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), 'provider_timeout')
$$;
create function pg_temp.stp(label text) returns text language sql as $$
  select outcome from private.stop_agent_turn(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_catalog.gen_random_uuid())
$$;

-- One finished turn: a Member message, a step with a tool call, a closing step.
create function pg_temp.full_turn(
  label text, m uuid, conv uuid, txt text, n integer, assistant_text text
) returns text language plpgsql as $$
declare
  tool_id uuid := ('00000000-0000-4000-8000-0000000277' || pg_catalog.lpad((50 + n)::text, 2, '0'))::uuid;
begin
  perform pg_temp.cap(label, m, conv, txt);
  perform pg_temp.step(label, 0, assistant_text,
    pg_catalog.jsonb_build_object('reasoning', n));
  perform pg_temp.tool(label, tool_id, 'call-' || n,
    pg_catalog.jsonb_build_object('q', n));
  perform pg_temp.settle(label, tool_id,
    pg_catalog.jsonb_build_object('visible', 'RESULT-' || n),
    pg_catalog.jsonb_build_object('n', n));
  perform pg_temp.step(label, 1, 'Done ' || n,
    pg_catalog.jsonb_build_object('reasoning', n + 100));
  return pg_temp.fin(label);
end
$$;

-- Loads the context as the label's Member and keeps the latest one per label.
create function pg_temp.getctx(
  label text, full_turns integer, max_turns integer
) returns text language plpgsql as $$
declare
  loaded_outcome text;
  loaded_context jsonb;
begin
  select q.outcome, q.context_json into loaded_outcome, loaded_context
  from private.load_agent_turn_context(
    pg_temp.actor(label), pg_temp.au(pg_temp.actor(label)), pg_temp.trn(label),
    pg_temp.tok(label), full_turns, max_turns) as q;
  delete from ctx where ctx.label = getctx.label;
  insert into ctx values (label, loaded_outcome, loaded_context);
  return loaded_outcome;
end
$$;
-- The outcome only, with any token.
create function pg_temp.ctxo(
  label text, token uuid default null, full_turns integer default 2,
  max_turns integer default 4
) returns text language sql as $$
  select outcome from private.load_agent_turn_context(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    coalesce($2, pg_temp.tok($1)), $3, $4)
$$;
create function pg_temp.hist(label text, field text) returns text[] language sql as $$
  select coalesce(pg_catalog.array_agg(turn_entry.value ->> $2 order by turn_entry.ordinality), '{}'::text[])
  from ctx
  cross join lateral pg_catalog.jsonb_array_elements(ctx.context -> 'history')
    with ordinality as turn_entry(value, ordinality)
  where ctx.label = $1
$$;
create function pg_temp.kinds(label text, idx integer) returns text[] language sql as $$
  select pg_catalog.array_agg(item.value ->> 'kind' order by item.ordinality)
  from ctx
  cross join lateral pg_catalog.jsonb_array_elements(ctx.context -> 'history' -> $2 -> 'items')
    with ordinality as item(value, ordinality)
  where ctx.label = $1
$$;
create function pg_temp.item(label text, idx integer, pos integer) returns jsonb language sql as $$
  select ctx.context -> 'history' -> $2 -> 'items' -> $3 from ctx where ctx.label = $1
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230300'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the ledger runtime floor: a web-only door and an inactive prompt');

select has_function('private', 'load_agent_turn_context',
  array['uuid','uuid','uuid','uuid','integer','integer'],
  'load_agent_turn_context exists');

select is((
  select pg_catalog.string_agg(
    role_row.role_name || ':' || pg_catalog.has_function_privilege(
      role_row.role_name,
      'private.load_agent_turn_context(uuid,uuid,uuid,uuid,integer,integer)', 'EXECUTE')::text,
    ',' order by role_row.ordinal)
  from (values
    (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
    (4, 'provena_release_operator'), (5, 'service_role'), (6, 'anon'),
    (7, 'authenticated'), (8, 'public')
  ) as role_row(ordinal, role_name)),
  'provena_web:true,provena_worker:false,provena_backup:false,provena_release_operator:false,service_role:false,anon:false,authenticated:false,public:false',
  'only the web runtime executes the context door');

select is((
  select pg_catalog.jsonb_build_array(function_row.prosecdef, function_row.provolatile::text,
    function_row.proconfig = array['search_path=""'])
  from pg_catalog.pg_proc as function_row
  where function_row.oid = 'private.load_agent_turn_context(uuid,uuid,uuid,uuid,integer,integer)'::pg_catalog.regprocedure),
  pg_catalog.jsonb_build_array(true, 's', true),
  'the door is a stable security definer with an empty search path');

-- 2. The v1 prompt row --------------------------------------------------------

set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(prompt_row.id, prompt_row.version_number,
    prompt_row.provider, prompt_row.model_default, prompt_row.reasoning_effort,
    prompt_row.activated_at is null, prompt_row.retired_at is null,
    prompt_row.output_schema_json)
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'agent_chat_turn' and prompt_row.version_number = 1),
  pg_catalog.jsonb_build_array('d1000000-0000-4000-8000-000000000001'::uuid, 1, 'openai',
    'gpt-6-sol', 'low', true, true, '{"type": "string", "maxLength": 20000}'::jsonb),
  'prompt v1 is seeded inactive with the reviewed model, effort and text schema');
select is((
  select pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'd1000000-0000-4000-8000-000000000001'),
  '1c95ccb3880cbf790323352fbc7c0430a7d604d66f30c58f36dfd7c92873fe2c',
  'the stored template is the reviewed one');
select is((
  select prompt_row.schema_hash = pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
    and prompt_row.schema_hash = 'd1874b41b9a5a78e546eb77941bd40a9d6d6bf8b99afa5e3a7f52b1ab5fbefff'
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'd1000000-0000-4000-8000-000000000001'),
  true, 'the stored schema hash is the SHA-256 of the stored schema');

-- 3. Fixtures ----------------------------------------------------------------

reset role;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000027701'),
  ('00000000-0000-4000-8000-000000027702'),
  ('00000000-0000-4000-8000-000000027703');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000027711', '00000000-0000-4000-8000-000000027701', 'runtime-a@example.test', 'Runtime A'),
  ('00000000-0000-4000-8000-000000027712', '00000000-0000-4000-8000-000000027702', 'runtime-b@example.test', 'Runtime B'),
  ('00000000-0000-4000-8000-000000027713', '00000000-0000-4000-8000-000000027703', 'runtime-r@example.test', 'Runtime R');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027721', 'Runtime Co One', 'runtime-co-one', 'UTC', '00000000-0000-4000-8000-000000027711');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027731', '00000000-0000-4000-8000-000000027721', 'Runtime Role One', 'active', 'UTC', '00000000-0000-4000-8000-000000027711');

update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

set local role provena_web;
select is(pg_temp.cap('noprompt', '00000000-0000-4000-8000-000000027711', null, 'Hello'),
  'prompt_unavailable', 'with the inactive v1 row a request is still refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.agent_conversations), 0,
  'the prompt refusal created no conversation');

-- The pgTAP prompt becomes the only active one.
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000027741', 'agent_chat_turn', 137, 'pgtap-provider',
  'pgtap-model', 'pgTAP agent prompt', '{"type":"string"}'::jsonb, 'sha256:pgtap-agent');
update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027741';

-- 4. History window ----------------------------------------------------------
-- Six turns in one conversation: five finished, then a sixth that is running.
-- Turn 5 and turn 2 carry 700-character texts to see the 600-character cut.

set local role provena_web;
select is(pg_temp.full_turn('c1t1', '00000000-0000-4000-8000-000000027711', null,
  'Question one', 1, 'Answer 1'), 'completed', 'turn 1 finishes');
select is(pg_temp.full_turn('c1t2', '00000000-0000-4000-8000-000000027711', pg_temp.cnv('c1t1'),
  pg_catalog.repeat('q', 700), 2, pg_catalog.repeat('a', 700)), 'completed', 'turn 2 finishes');
select is(pg_temp.full_turn('c1t3', '00000000-0000-4000-8000-000000027711', pg_temp.cnv('c1t1'),
  'Question three', 3, 'Answer 3'), 'completed', 'turn 3 finishes');
select is(pg_temp.full_turn('c1t4', '00000000-0000-4000-8000-000000027711', pg_temp.cnv('c1t1'),
  'Question four', 4, 'Answer 4'), 'completed', 'turn 4 finishes');
select is(pg_temp.full_turn('c1t5', '00000000-0000-4000-8000-000000027711', pg_temp.cnv('c1t1'),
  pg_catalog.repeat('w', 700), 5, pg_catalog.repeat('z', 700)), 'completed', 'turn 5 finishes');
select is(pg_temp.cap('c1t6', '00000000-0000-4000-8000-000000027711', pg_temp.cnv('c1t1'),
  'Question six'), 'started', 'turn 6 starts and stays running');

select is(pg_temp.getctx('c1t6', 2, 4), 'loaded', 'the running turn loads its context');

select is((select context -> 'conversation' from ctx where label = 'c1t6'),
  pg_catalog.jsonb_build_object('id', pg_temp.cnv('c1t6'), 'companyId', null,
    'companyName', null, 'roleId', null, 'roleTitle', null),
  'a conversation without a focus has no Company or Role');
select is((select context -> 'member' from ctx where label = 'c1t6'),
  pg_catalog.jsonb_build_object('displayName', 'Runtime A'),
  'the Member''s display name is returned');
select is((select context -> 'turn' from ctx where label = 'c1t6'),
  pg_catalog.jsonb_build_object('id', pg_temp.trn('c1t6'), 'sequence', 6,
    'retryOfTurnId', null, 'memberText', 'Question six'),
  'the turn carries its sequence and the Member''s words');
select is(pg_temp.hist('c1t6', 'sequence'), array['5', '4', '3', '2'],
  'the history is the newest four earlier turns, newest first');
select is(pg_temp.hist('c1t6', 'full'), array['true', 'true', 'false', 'false'],
  'the newest two turns are in the full window');
select is(pg_temp.hist('c1t6', 'status'), array['succeeded', 'succeeded', 'succeeded', 'succeeded'],
  'each history turn reports its status');

select is(pg_temp.kinds('c1t6', 0), array['message', 'tool_call', 'message'],
  'a turn''s items run in ordinal order: step, tool call, step');
select is((pg_temp.item('c1t6', 0, 0) - 'ordinal'),
  pg_catalog.jsonb_build_object('kind', 'message',
    'author', 'assistant', 'text', pg_catalog.repeat('z', 700), 'stepIndex', 0,
    'status', 'complete', 'providerState', pg_catalog.jsonb_build_object('reasoning', 5)),
  'a full-window message carries its full text and provider state');
select is((pg_temp.item('c1t6', 0, 1) - 'ordinal'),
  pg_catalog.jsonb_build_object('kind', 'tool_call', 'providerCallId', 'call-5',
    'toolName', 'find_people', 'status', 'ok', 'outcomeReason', null,
    'resultKind', 'people_list', 'input', pg_catalog.jsonb_build_object('q', 5),
    'modelResult', pg_catalog.jsonb_build_object('n', 5)),
  'a full-window tool call carries its input and model projection');

select is((pg_temp.item('c1t6', 3, 0) - 'ordinal'),
  pg_catalog.jsonb_build_object('kind', 'message', 'author', 'assistant',
    'text', pg_catalog.repeat('a', 600), 'stepIndex', 0, 'status', 'complete',
    'providerState', null),
  'an older message is cut to 600 characters and has no provider state');
select is((pg_temp.item('c1t6', 3, 1) - 'ordinal'),
  pg_catalog.jsonb_build_object('kind', 'tool_call', 'providerCallId', 'call-2',
    'toolName', 'find_people', 'status', 'ok', 'outcomeReason', null,
    'resultKind', 'people_list', 'input', null, 'modelResult', null),
  'an older tool call keeps its name and result kind but no payload');
select is((select pg_catalog.jsonb_build_array(
    pg_catalog.char_length(context -> 'history' -> 0 ->> 'memberText'),
    pg_catalog.char_length(context -> 'history' -> 3 ->> 'memberText'))
  from ctx where label = 'c1t6'),
  pg_catalog.jsonb_build_array(700, 600),
  'the Member''s words are whole in the full window and cut to 600 characters before it');

select is((select context::text like '%RESULT-%' or context::text like '%resultJson%'
    or context::text like '%result_json%' from ctx where label = 'c1t6'),
  false, 'the door never returns a tool call''s full result');
select is((select pg_catalog.count(*)::integer
  from ctx
  cross join lateral pg_catalog.jsonb_array_elements(ctx.context -> 'history') as turn_entry(value)
  cross join lateral pg_catalog.jsonb_array_elements(turn_entry.value -> 'items') as item(value)
  where ctx.label = 'c1t6' and (
    (turn_entry.value ->> 'full')::boolean = false
    and (item.value -> 'providerState' <> 'null'::jsonb
      or item.value -> 'input' <> 'null'::jsonb
      or item.value -> 'modelResult' <> 'null'::jsonb))),
  0, 'only the full window carries provider state, tool input and model projection');

select is(pg_temp.getctx('c1t6', 1, 1), 'loaded', 'a narrower window loads');
select is(pg_temp.hist('c1t6', 'sequence'), array['5'],
  'one turn of history when the limit is one');

-- 5. Fencing -------------------------------------------------------------------

select is(pg_temp.ctxo('c1t6', '00000000-0000-4000-8000-0000000277ff'), 'stale',
  'a wrong runner token is stale');
select is(pg_temp.ctxo('c1t5'), 'stale', 'a settled turn is stale');
select is(array[
  pg_temp.ctxo('c1t6', null, 0, 4), pg_temp.ctxo('c1t6', null, 11, 50),
  pg_temp.ctxo('c1t6', null, 2, 0), pg_temp.ctxo('c1t6', null, 2, 51),
  pg_temp.ctxo('c1t6', null, null, 4), pg_temp.ctxo('c1t6', null, 2, null),
  (select outcome from private.load_agent_turn_context(
    '00000000-0000-4000-8000-000000027711', '00000000-0000-4000-8000-000000027701',
    pg_temp.trn('c1t6'), null, 2, 4))],
  pg_catalog.array_fill('invalid_request'::text, array[7]),
  'bad window sizes and a missing token are invalid_request');
select is(array[
  (select outcome from private.load_agent_turn_context(
    '00000000-0000-4000-8000-000000027712', '00000000-0000-4000-8000-000000027702',
    pg_temp.trn('c1t6'), pg_temp.tok('c1t6'), 2, 4)),
  (select outcome from private.load_agent_turn_context(
    '00000000-0000-4000-8000-000000027711', '00000000-0000-4000-8000-000000027701',
    pg_catalog.gen_random_uuid(), pg_temp.tok('c1t6'), 2, 4))],
  array['not_found', 'not_found'],
  'another Member''s turn and an unknown turn are not_found');
select is((select outcome from private.load_agent_turn_context(
    '00000000-0000-4000-8000-000000027711', '00000000-0000-4000-8000-000000027702',
    pg_temp.trn('c1t6'), pg_temp.tok('c1t6'), 2, 4)),
  'actor_forbidden', 'a mismatched auth user is actor_forbidden');

select is(pg_temp.cap('c3', '00000000-0000-4000-8000-000000027711', null, 'Stop me'),
  'started', 'a turn to stop');
select is(pg_temp.ctxo('c3'), 'loaded', 'it loads while running');
select is(pg_temp.stp('c3'), 'stopped', 'the owner stops it');
select is(pg_temp.ctxo('c3'), 'stopped', 'a stopped turn reports stopped');

select is(pg_temp.cap('c4', '00000000-0000-4000-8000-000000027711', null, 'Let me expire'),
  'started', 'a turn whose lease will pass');
set local role provena_migrator;
update app.agent_turns
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = pg_temp.trn('c4');
set local role provena_web;
select is(pg_temp.ctxo('c4'), 'stale', 'an expired lease is stale');
set local role provena_migrator;
select is((select status from app.agent_turns where id = pg_temp.trn('c4')), 'running',
  'the read door does not mark the expired turn interrupted');

set local role provena_web;
select is(pg_temp.cap('r1', '00000000-0000-4000-8000-000000027713', null, 'Revoke me'),
  'started', 'Member R starts a turn');
set local role provena_migrator;
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027713';
set local role provena_web;
select is(pg_temp.ctxo('r1'), 'actor_forbidden', 'a revoked Member is actor_forbidden');

-- 6. A retry answers the first turn's message ----------------------------------

select is(pg_temp.cap('c2t1', '00000000-0000-4000-8000-000000027711', null,
  'Original words'), 'started', 'a conversation whose first turn will fail');
select is(pg_temp.bad('c2t1'), 'failed', 'the first turn fails');
select is(pg_temp.cap('c2t2', '00000000-0000-4000-8000-000000027711', pg_temp.cnv('c2t1'),
  null, pg_catalog.gen_random_uuid(), null, null, pg_temp.trn('c2t1')),
  'started', 'the retry starts');
select is(pg_temp.getctx('c2t2', 2, 4), 'loaded', 'the retry loads its context');
select is((select context -> 'turn' from ctx where label = 'c2t2'),
  pg_catalog.jsonb_build_object('id', pg_temp.trn('c2t2'), 'sequence', 2,
    'retryOfTurnId', pg_temp.trn('c2t1'), 'memberText', 'Original words'),
  'the retry returns the words of the first turn in its chain');
select is(pg_temp.hist('c2t2', 'sequence'), '{}'::text[],
  'the retried turn is not replayed as history');
set local role provena_migrator;
select is((
  select pg_catalog.count(*)::integer from app.agent_messages as message_row
  where message_row.conversation_id = pg_temp.cnv('c2t1') and message_row.author = 'member'),
  1, 'the conversation holds exactly one Member message');
set local role provena_web;
select is(pg_temp.fin('c2t2'), 'completed', 'the retry completes');
select is(pg_temp.cap('c2t3', '00000000-0000-4000-8000-000000027711', pg_temp.cnv('c2t1'),
  'Follow up'), 'started', 'a follow-up turn starts');
select is(pg_temp.getctx('c2t3', 2, 4), 'loaded', 'the follow-up loads its context');
select is(pg_temp.hist('c2t3', 'sequence'), array['2'],
  'only the retry is history, the failed turn it replaced is not');
select is((select context -> 'history' -> 0 ->> 'memberText' from ctx where label = 'c2t3'),
  'Original words', 'the retry replays as the Member''s original words');

-- 7. No personal text outside its tables --------------------------------------

select is(pg_temp.cap('canary', '00000000-0000-4000-8000-000000027712', null,
  'Find Zelda Canary-277 at zz-canary-277@example.test'), 'started',
  'a request with synthetic personal text starts');
set local role provena_migrator;
select is((
  select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where pg_catalog.to_jsonb(event_row)::text like '%Canary-277%'
    or pg_catalog.to_jsonb(event_row)::text like '%zz-canary-277%'),
  0, 'no outbox event carries the Member''s words');
select is((
  select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.after_json::text like '%Canary-277%'
    or audit.after_json::text like '%zz-canary-277%'
    or audit.before_json::text like '%Canary-277%'),
  0, 'no audit row carries the Member''s words');
select is((
  select pg_catalog.count(*)::integer from app.agent_messages as message_row
  where message_row.text like '%Canary-277%'),
  1, 'the words exist only as the one Member message');

select * from finish();
rollback;
