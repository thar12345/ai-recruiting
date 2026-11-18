begin;

select plan(165);

-- Fixture ids: 274xx. Auth users 01-03, Members 11-13 (A owns the chats, B is a
-- second Member, R is revoked), Companies 21-23, Roles 31 and 33, prompt 41.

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

create function pg_temp.au(m uuid) returns uuid language sql immutable as $$
  select case m
    when '00000000-0000-4000-8000-000000027411'::uuid then '00000000-0000-4000-8000-000000027401'::uuid
    when '00000000-0000-4000-8000-000000027412'::uuid then '00000000-0000-4000-8000-000000027402'::uuid
    else '00000000-0000-4000-8000-000000027403'::uuid
  end
$$;
create function pg_temp.lv(c uuid) returns bigint language sql security definer as $$
  select conversation.lock_version from app.agent_conversations as conversation where conversation.id = c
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

-- Requests a turn as Member m and records the full result under a label.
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
  label text, idx integer, txt text, final boolean default true,
  nocost boolean default false, display jsonb default null,
  pstate jsonb default null, token uuid default null
) returns text language sql as $$
  select outcome from private.record_agent_turn_step(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    coalesce($8, pg_temp.tok($1)), $2, $3, $6, $7, 100, 50,
    case when $5 then null else 25000 end, $4)
$$;
create function pg_temp.tool(
  label text, id uuid, provider_call text default 'call-1',
  input jsonb default '{"q": 1}', token uuid default null
) returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    coalesce($5, pg_temp.tok($1)), $2, $3, 'find_people', 1, 'read', 'candidate', $4)
$$;
create function pg_temp.settle(
  label text, id uuid, status text default 'ok',
  result jsonb default '{"rows": []}', model jsonb default '{"n": 0}',
  subjects uuid[] default null, token uuid default null
) returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    coalesce($7, pg_temp.tok($1)), $2, $3, null, 'people_list', $4, $5, $6)
$$;
create function pg_temp.fin(label text, token uuid default null)
returns text language sql as $$
  select outcome from private.complete_agent_turn(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    coalesce($2, pg_temp.tok($1)))
$$;
create function pg_temp.bad(label text, code text default 'provider_timeout', token uuid default null)
returns text language sql as $$
  select outcome from private.fail_agent_turn(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    coalesce($3, pg_temp.tok($1)), $2)
$$;
create function pg_temp.ctl(label text, token uuid default null)
returns text language sql as $$
  select outcome from private.load_agent_turn_control(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    coalesce($2, pg_temp.tok($1)))
$$;
create function pg_temp.stp(label text)
returns text language sql as $$
  select outcome from private.stop_agent_turn(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_catalog.gen_random_uuid())
$$;
create function pg_temp.listed(m uuid, view text, q text default null)
returns uuid[] language sql as $$
  select coalesce(pg_catalog.array_agg((item.value ->> 'id')::uuid order by item.ordinality), '{}'::uuid[])
  from private.list_agent_conversations(m, pg_temp.au(m), $2, $3, null, null, 50) as listing
  cross join lateral pg_catalog.jsonb_array_elements(listing.conversations_json -> 'items')
    with ordinality as item(value, ordinality)
$$;
create function pg_temp.flag(m uuid, conv uuid, field text) returns boolean language sql as $$
  select (item.value ->> $3)::boolean
  from private.list_agent_conversations(m, pg_temp.au(m), 'recent', null, null, null, 50) as listing
  cross join lateral pg_catalog.jsonb_array_elements(listing.conversations_json -> 'items') as item(value)
  where (item.value ->> 'id')::uuid = $2
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230000'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous runtime floor: additive tables and doors nothing calls yet');

select has_function('private', 'request_agent_turn',
  array['uuid','uuid','uuid','text','uuid','uuid','uuid','uuid','uuid'], 'request_agent_turn exists');
select has_function('private', 'record_agent_turn_step',
  array['uuid','uuid','uuid','uuid','integer','text','jsonb','jsonb','integer','integer','bigint','boolean'],
  'record_agent_turn_step exists');
select has_function('private', 'begin_agent_tool_call',
  array['uuid','uuid','uuid','uuid','uuid','text','text','integer','text','text','jsonb'],
  'begin_agent_tool_call exists');
select has_function('private', 'settle_agent_tool_call',
  array['uuid','uuid','uuid','uuid','uuid','text','text','text','jsonb','jsonb','uuid[]'],
  'settle_agent_tool_call exists');
select has_function('private', 'complete_agent_turn',
  array['uuid','uuid','uuid','uuid'], 'complete_agent_turn exists');
select has_function('private', 'fail_agent_turn',
  array['uuid','uuid','uuid','uuid','text'], 'fail_agent_turn exists');
select has_function('private', 'stop_agent_turn',
  array['uuid','uuid','uuid','uuid'], 'stop_agent_turn exists');
select has_function('private', 'load_agent_turn_control',
  array['uuid','uuid','uuid','uuid'], 'load_agent_turn_control exists');
select has_function('private', 'load_agent_conversation',
  array['uuid','uuid','uuid','integer','integer'], 'load_agent_conversation exists');
select has_function('private', 'list_agent_conversations',
  array['uuid','uuid','text','text','timestamp with time zone','uuid','integer'],
  'list_agent_conversations exists');
select has_function('private', 'rename_agent_conversation',
  array['uuid','uuid','uuid','bigint','text','text','uuid'], 'rename_agent_conversation exists');
select has_function('private', 'archive_agent_conversation',
  array['uuid','uuid','uuid','bigint','uuid'], 'archive_agent_conversation exists');
select has_function('private', 'restore_agent_conversation',
  array['uuid','uuid','uuid','bigint','uuid'], 'restore_agent_conversation exists');
select has_function('private', 'set_agent_conversation_focus',
  array['uuid','uuid','uuid','bigint','uuid','uuid','text','uuid'], 'set_agent_conversation_focus exists');
select has_function('private', 'mark_agent_conversation_viewed',
  array['uuid','uuid','uuid'], 'mark_agent_conversation_viewed exists');
select has_function('private', 'set_agent_conversation_visibility',
  array['uuid','uuid','uuid','bigint','text','uuid'], 'set_agent_conversation_visibility exists');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('provena_backup', false)) as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in (
      'request_agent_turn', 'record_agent_turn_step', 'begin_agent_tool_call',
      'settle_agent_tool_call', 'complete_agent_turn', 'fail_agent_turn',
      'stop_agent_turn', 'load_agent_turn_control', 'load_agent_conversation',
      'list_agent_conversations', 'rename_agent_conversation',
      'archive_agent_conversation', 'restore_agent_conversation',
      'set_agent_conversation_focus', 'mark_agent_conversation_viewed',
      'set_agent_conversation_visibility')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'all sixteen doors are executable by the web runtime and by no other role');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('provena_backup')) as runtime_role(role_name)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('close_agent_turn', 'interrupt_expired_agent_turns')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')),
  0, 'the two internal helpers have no grant');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  where relation.oid in ('app.agent_conversations'::pg_catalog.regclass,
    'app.agent_turns'::pg_catalog.regclass, 'app.agent_messages'::pg_catalog.regclass,
    'app.agent_tool_calls'::pg_catalog.regclass)
    and relation.relrowsecurity),
  4, 'row-level security is enabled on all four tables');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid in ('app.agent_conversations'::pg_catalog.regclass,
    'app.agent_turns'::pg_catalog.regclass, 'app.agent_messages'::pg_catalog.regclass,
    'app.agent_tool_calls'::pg_catalog.regclass)
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'runtime roles hold no privilege on the four tables');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid in ('app.agent_conversations'::pg_catalog.regclass,
    'app.agent_turns'::pg_catalog.regclass, 'app.agent_messages'::pg_catalog.regclass,
    'app.agent_tool_calls'::pg_catalog.regclass)),
  array['backup_select', 'backup_select', 'backup_select', 'backup_select'],
  'only the backup read policy exists, once per table');

select ok(exists (
  select 1 from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.agent_turns_one_running_key'::pg_catalog.regclass
    and index_row.indisunique
    and index_row.indpred is null),
  'one running turn per conversation is a plain unique index on the generated column');
select is((
  select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'agent_conversations_role_fkey'),
  'FOREIGN KEY (company_id, role_id) REFERENCES app.roles(company_id, id) ON DELETE RESTRICT',
  'the focus foreign key uses the existing roles (company_id, id) key');
select ok((
  select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%agent_chat_turn%16%'
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'ai_runs_tool_call_count_check'),
  'the ai_runs tool-call check allows 16 calls for agent_chat_turn');

-- 2. Fixtures ----------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000027401'),
  ('00000000-0000-4000-8000-000000027402'),
  ('00000000-0000-4000-8000-000000027403');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', 'agent-a@example.test', 'Agent A'),
  ('00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402', 'agent-b@example.test', 'Agent B'),
  ('00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403', 'agent-r@example.test', 'Agent R');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027421', 'Agent Co One', 'agent-co-one', 'UTC', '00000000-0000-4000-8000-000000027411'),
  ('00000000-0000-4000-8000-000000027423', 'Agent Co Three', 'agent-co-three', 'UTC', '00000000-0000-4000-8000-000000027411');
insert into app.companies (id, name, slug, time_zone, status, archived_at, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027422', 'Agent Co Two', 'agent-co-two', 'UTC', 'archived', pg_catalog.transaction_timestamp(), '00000000-0000-4000-8000-000000027411');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027431', '00000000-0000-4000-8000-000000027421', 'Agent Role One', 'active', 'UTC', '00000000-0000-4000-8000-000000027411'),
  ('00000000-0000-4000-8000-000000027433', '00000000-0000-4000-8000-000000027423', 'Agent Role Three', 'active', 'UTC', '00000000-0000-4000-8000-000000027411');

-- 3. Prompt pin ----------------------------------------------------------------

update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

set local role provena_web;
select is(pg_temp.cap('noprompt', '00000000-0000-4000-8000-000000027411', null, 'Hello'),
  'prompt_unavailable', 'with no active agent_chat_turn prompt a request is refused');

-- Version 2: the agent turn runtime migration already seeds version 1, inactive.
set local role provena_migrator;
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000027441', 'agent_chat_turn', 134, 'pgtap-provider',
  'pgtap-model', 'pgTAP agent prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-agent');
update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027441';
select is((select pg_catalog.count(*)::integer from app.agent_conversations), 0,
  'the prompt refusal created no conversation');

-- 4. Happy path ----------------------------------------------------------------

set local role provena_web;
select is(pg_temp.cap('c1', '00000000-0000-4000-8000-000000027411', null,
  E'  Find me\tengineers  ', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000027421', '00000000-0000-4000-8000-000000027431'),
  'started', 'a new conversation with a focus starts a turn');

select is((select prompt_template from req where label = 'c1'), 'pgTAP agent prompt',
  'the pinned prompt template is returned to the runner');
select is((select lease_expires_at from req where label = 'c1'),
  pg_catalog.transaction_timestamp() + interval '330 seconds',
  'the lease is a fixed 330 seconds');
select isnt((select runner_token from req where label = 'c1'), null::uuid,
  'the runner receives a token');

set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(conversation.owner_member_id, conversation.company_id,
    conversation.role_id, conversation.focus_source, conversation.visibility, conversation.last_ordinal)
  from app.agent_conversations as conversation where conversation.id = pg_temp.cnv('c1')),
  pg_catalog.jsonb_build_array('00000000-0000-4000-8000-000000027411'::uuid,
    '00000000-0000-4000-8000-000000027421'::uuid, '00000000-0000-4000-8000-000000027431'::uuid,
    'member', 'private', 1),
  'the conversation is private, owned by the requester and carries the focus');
select is((
  select pg_catalog.jsonb_build_array(message.ordinal, message.author, message.text, message.status,
    message.step_index, message.turn_id = pg_temp.trn('c1'))
  from app.agent_messages as message where message.conversation_id = pg_temp.cnv('c1')),
  pg_catalog.jsonb_build_array(1, 'member', E'Find me\tengineers', 'complete', null, true),
  'the Member message is trimmed and sits at ordinal 1');
select is((
  select pg_catalog.jsonb_build_array(run.status::text, run.capability, run.prompt_version_id,
    run.idempotency_key = pg_temp.trn('c1')::text, run.started_at is not null,
    run.completed_at is null)
  from app.agent_turns as turn_row
  join app.ai_runs as run on run.id = turn_row.ai_run_id
  where turn_row.id = pg_temp.trn('c1')),
  pg_catalog.jsonb_build_array('processing', 'agent_chat_turn',
    '00000000-0000-4000-8000-000000027441'::uuid, true, true, true),
  'the ai_runs row is processing and pinned to the active prompt');
select is((
  select pg_catalog.jsonb_build_array(turn_row.status, turn_row.sequence, turn_row.step_count,
    turn_row.cost_micro_usd, turn_row.error_code is null)
  from app.agent_turns as turn_row where turn_row.id = pg_temp.trn('c1')),
  pg_catalog.jsonb_build_array('running', 1, 0, 0, true),
  'the turn is running at sequence 1 with no usage yet');
select is((
  select pg_catalog.count(*)::integer
  from app.audit_events as audit
  where audit.action = 'agent.turn_requested'
    and audit.resource_id = pg_temp.trn('c1')
    and audit.member_id = '00000000-0000-4000-8000-000000027411'
    and audit.after_json::text not like '%engineers%'
    and audit.after_json ->> 'conversationId' = pg_temp.cnv('c1')::text),
  1, 'one audit row records ids and flags without the message text');

-- 5. One running turn per conversation, three per Member -----------------------

set local role provena_web;
select is(pg_temp.cap('dup', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c1'), 'Second ask'),
  'turn_in_progress', 'a second turn while one is running is refused');
select is(pg_temp.cap('c2', '00000000-0000-4000-8000-000000027411', null, 'Chat two'), 'started',
  'the Member starts a second conversation');
select is(pg_temp.cap('c3', '00000000-0000-4000-8000-000000027411', null, 'Chat three'), 'started',
  'the Member starts a third running turn');
select is(pg_temp.cap('c9', '00000000-0000-4000-8000-000000027411', null, 'Chat nine'),
  'member_turn_limit', 'the fourth running turn is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.agent_conversations
  where owner_member_id = '00000000-0000-4000-8000-000000027411'), 3,
  'the refused request created no conversation');

-- 6. Expired lease --------------------------------------------------------------

update app.agent_turns
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = pg_temp.trn('c1');
set local role provena_web;
select is(pg_temp.cap('c1b', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c1'), 'Next question'),
  'started', 'the next request after the lease expired goes ahead');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(turn_row.status, turn_row.runner_token is null,
    turn_row.lease_expires_at is null, turn_row.completed_at is not null, turn_row.error_code is null,
    run.status::text, run.error_code, run.completed_at is not null,
    conversation.attention_at is not null)
  from app.agent_turns as turn_row
  join app.ai_runs as run on run.id = turn_row.ai_run_id
  join app.agent_conversations as conversation on conversation.id = turn_row.conversation_id
  where turn_row.id = pg_temp.trn('c1')),
  pg_catalog.jsonb_build_array('interrupted', true, true, true, true, 'failed', 'turn_interrupted', true, true),
  'the expired turn became interrupted, its run failed and the conversation needs attention');
select is((select turn_sequence from req where label = 'c1b'), 2, 'the new turn is sequence 2');

update app.agent_turns
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = pg_temp.trn('c2');
set local role provena_web;
select is((select outcome from private.load_agent_conversation(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_temp.cnv('c2'), null, 50)), 'loaded', 'the owner loads the conversation');
set local role provena_migrator;
select is((select status from app.agent_turns where id = pg_temp.trn('c2')), 'interrupted',
  'loading the conversation also interrupts an expired turn');

-- 7. Request rate ---------------------------------------------------------------

insert into app.agent_conversations (id, owner_member_id) values
  ('00000000-0000-4000-8000-000000027451', '00000000-0000-4000-8000-000000027411');
insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
  idempotency_key, input_manifest_json, started_at, completed_at)
select ('00000000-0000-4000-8000-0000000274' || pg_catalog.lpad(index::text, 2, '0'))::uuid,
  'agent_chat_turn', '00000000-0000-4000-8000-000000027441', 'pgtap-provider', 'pgtap-model',
  'succeeded', 'synthetic-' || index, '{}'::jsonb,
  pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(60, 85) as index;
insert into app.agent_turns (id, conversation_id, sequence, requested_by_member_id, idempotency_key,
  request_hash, status, prompt_version_id, provider, model, ai_run_id, correlation_id, completed_at)
select pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000027451', index - 59,
  '00000000-0000-4000-8000-000000027411', pg_catalog.gen_random_uuid(), pg_catalog.repeat('a', 64),
  'succeeded', '00000000-0000-4000-8000-000000027441', 'pgtap-provider', 'pgtap-model',
  ('00000000-0000-4000-8000-0000000274' || pg_catalog.lpad(index::text, 2, '0'))::uuid,
  pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(60, 85) as index;
set local role provena_web;
select is(pg_temp.cap('c10', '00000000-0000-4000-8000-000000027411', null, 'One too many'),
  'member_rate_limited', 'the 31st request within ten minutes is refused');
set local role provena_migrator;
delete from app.agent_turns where conversation_id = '00000000-0000-4000-8000-000000027451';
delete from app.ai_runs where idempotency_key like 'synthetic-%';
delete from app.agent_conversations where id = '00000000-0000-4000-8000-000000027451';

-- 8. Fencing: wrong token, cleared token, expired lease -------------------------
-- Member A now has c1 turn 2 and c3 running.

set local role provena_web;
select is(array[
  pg_temp.step('c3', 0, 'x', token => '00000000-0000-4000-8000-0000000274ff'),
  pg_temp.tool('c3', '00000000-0000-4000-8000-0000000274a1', token => '00000000-0000-4000-8000-0000000274ff'),
  pg_temp.settle('c3', '00000000-0000-4000-8000-0000000274a1', token => '00000000-0000-4000-8000-0000000274ff'),
  pg_temp.fin('c3', '00000000-0000-4000-8000-0000000274ff'),
  pg_temp.bad('c3', token => '00000000-0000-4000-8000-0000000274ff'),
  pg_temp.ctl('c3', '00000000-0000-4000-8000-0000000274ff')],
  array['stale', 'stale', 'stale', 'stale', 'stale', 'stale'],
  'every runner door refuses a wrong token as stale');
select is(pg_temp.ctl('c3'), 'running', 'the right token still reads running');

select is(pg_temp.stp('c3'), 'stopped', 'the owner stops the turn');
select is(array[
  pg_temp.step('c3', 0, 'x'),
  pg_temp.tool('c3', '00000000-0000-4000-8000-0000000274a1'),
  pg_temp.settle('c3', '00000000-0000-4000-8000-0000000274a1'),
  pg_temp.fin('c3'),
  pg_temp.bad('c3'),
  pg_temp.ctl('c3')],
  array['stale', 'stale', 'stale', 'stale', 'stale', 'stopped'],
  'after Stop the old token is stale everywhere and control reports stopped');

select is(pg_temp.cap('c3b', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c3'), 'Again please'),
  'started', 'Stop freed the slot');
set local role provena_migrator;
update app.agent_turns
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = pg_temp.trn('c3b');
set local role provena_web;
select is(array[
  pg_temp.ctl('c3b'),
  pg_temp.step('c3b', 0, 'x'),
  pg_temp.tool('c3b', '00000000-0000-4000-8000-0000000274a2'),
  pg_temp.settle('c3b', '00000000-0000-4000-8000-0000000274a2'),
  pg_temp.fin('c3b'),
  pg_temp.bad('c3b')],
  array['stale', 'stale', 'stale', 'stale', 'stale', 'stale'],
  'every runner door refuses an expired lease as stale');
select is(pg_temp.stp('c3b'), 'already_settled', 'an interrupted turn cannot be stopped');

-- 9. Stop keeps the partial text ------------------------------------------------

select is(pg_temp.cap('c4', '00000000-0000-4000-8000-000000027411', null, 'Stop me'), 'started',
  'a conversation to stop');
select is(pg_temp.step('c4', 0, 'partial text', false, false, '{"card": "partial"}',
  '{"secret": "PROVIDER-STATE-SECRET"}'), 'recorded', 'a streaming checkpoint is written');
select is(pg_temp.tool('c4', '00000000-0000-4000-8000-0000000274b1', 'call-1',
  '{"secret": "INPUT-SECRET"}'), 'begun', 'a tool call begins');
select is(pg_temp.stp('c4'), 'stopped', 'Stop succeeds while a step and a tool call are open');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(turn_row.status, turn_row.runner_token is null,
    turn_row.lease_expires_at is null, turn_row.stop_requested_at is not null,
    turn_row.completed_at is not null, run.status::text, run.error_code is null)
  from app.agent_turns as turn_row join app.ai_runs as run on run.id = turn_row.ai_run_id
  where turn_row.id = pg_temp.trn('c4')),
  pg_catalog.jsonb_build_array('cancelled', true, true, true, true, 'cancelled', true),
  'Stop cancels the turn, clears the token and cancels the run');
select is((
  select pg_catalog.jsonb_build_array(message.text, message.status)
  from app.agent_messages as message
  where message.turn_id = pg_temp.trn('c4') and message.author = 'assistant'),
  pg_catalog.jsonb_build_array('partial text', 'cancelled'),
  'the partial text is kept, marked cancelled');
select is((
  select pg_catalog.jsonb_build_array(tool.status, tool.outcome_reason, tool.completed_at is not null)
  from app.agent_tool_calls as tool where tool.turn_id = pg_temp.trn('c4')),
  pg_catalog.jsonb_build_array('cancelled', 'turn_stopped', true),
  'the running tool call is cancelled');
select is((
  select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action = 'agent.turn_stopped' and audit.resource_id = pg_temp.trn('c4')),
  1, 'Stop is audited');
set local role provena_web;
select is(pg_temp.stp('c4'), 'already_stopped', 'a repeated Stop reports already_stopped');
select is((select outcome from private.stop_agent_turn(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())),
  'not_found', 'stopping an unknown turn is not_found');
select is(pg_temp.cap('c4b', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c4'), 'Continue'),
  'started', 'the stopped conversation takes a new turn');
select is(pg_temp.step('c4b', 0, 'Answer after stop', true, false, null, '{"secret": "PROVIDER-STATE-SECRET"}'),
  'recorded', 'the new turn records a final step');
select is(pg_temp.tool('c4b', '00000000-0000-4000-8000-0000000274b2', 'call-2',
  '{"secret": "INPUT-SECRET"}'), 'begun', 'and begins a tool call');
select is(pg_temp.settle('c4b', '00000000-0000-4000-8000-0000000274b2', 'ok',
  '{"visible": "RESULT-OK"}', '{"secret": "MODEL-SECRET"}',
  array['00000000-0000-4000-8000-000000027499']::uuid[]), 'settled', 'and settles it');
select is(pg_temp.fin('c4b'), 'completed', 'and completes');

-- 10. Access --------------------------------------------------------------------

select is(pg_temp.cap('r1', '00000000-0000-4000-8000-000000027413', null, 'Revoke me'), 'started',
  'Member R starts a turn before being revoked');
set local role provena_migrator;
update app.agent_conversations
set last_viewed_at = pg_catalog.transaction_timestamp() - interval '1 hour'
where id = pg_temp.cnv('c4');
set local role provena_web;
select is((select outcome from private.load_agent_conversation(
  '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
  pg_temp.cnv('c4'), null, 50)), 'not_found', 'another Member cannot read a private conversation');
select is(array[
  (select outcome from private.rename_agent_conversation(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
    pg_temp.cnv('c4'), 0, 'Mine now', 'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.archive_agent_conversation(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
    pg_temp.cnv('c4'), 0, pg_catalog.gen_random_uuid())),
  (select outcome from private.restore_agent_conversation(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
    pg_temp.cnv('c4'), 0, pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
    pg_temp.cnv('c4'), 0, null, null, null, pg_catalog.gen_random_uuid())),
  (select outcome from private.mark_agent_conversation_viewed(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
    pg_temp.cnv('c4'))),
  (select outcome from private.set_agent_conversation_visibility(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
    pg_temp.cnv('c4'), 0, 'link', pg_catalog.gen_random_uuid())),
  pg_temp.cap('x1', '00000000-0000-4000-8000-000000027412', pg_temp.cnv('c4'), 'Let me in')],
  array['not_found', 'not_found', 'not_found', 'not_found', 'not_found', 'not_found', 'not_found'],
  'another Member cannot change or continue the conversation');
select is((select outcome from private.stop_agent_turn(
  '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
  pg_temp.trn('c4b'), pg_catalog.gen_random_uuid())), 'not_found',
  'another Member cannot stop the turn');
select is(pg_temp.listed('00000000-0000-4000-8000-000000027412', 'recent'), '{}'::uuid[],
  'another Member''s list does not show the conversation');
select is(array[
  (select outcome from private.record_agent_turn_step(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402', pg_temp.trn('c1b'), pg_temp.tok('c1b'), 0, 'x', null, null, 1, 1, 1, true)),
  (select outcome from private.begin_agent_tool_call(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402', pg_temp.trn('c1b'), pg_temp.tok('c1b'), pg_catalog.gen_random_uuid(), 'c',
    'find_people', 1, 'read', 'none', '{}')),
  (select outcome from private.settle_agent_tool_call(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402', pg_temp.trn('c1b'), pg_temp.tok('c1b'), pg_catalog.gen_random_uuid(), 'refused',
    null, null, null, null, null)),
  (select outcome from private.complete_agent_turn(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402', pg_temp.trn('c1b'), pg_temp.tok('c1b'))),
  (select outcome from private.fail_agent_turn(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402', pg_temp.trn('c1b'), pg_temp.tok('c1b'), 'provider_timeout')),
  (select outcome from private.load_agent_turn_control(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402', pg_temp.trn('c1b'), pg_temp.tok('c1b')))],
  pg_catalog.array_fill('not_found'::text, array[6]),
  'another active Member holding the real runner token still gets not_found from every runner door');
select is(pg_temp.ctl('c1b'), 'running', 'the owner''s turn was left untouched');

select is(array[
  (select outcome from private.record_agent_turn_step(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_catalog.gen_random_uuid(), pg_temp.tok('c1b'), 0, 'x', null, null, 1, 1, 1, true)),
  (select outcome from private.begin_agent_tool_call(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_catalog.gen_random_uuid(), pg_temp.tok('c1b'), pg_catalog.gen_random_uuid(), 'c',
    'find_people', 1, 'read', 'none', '{}')),
  (select outcome from private.complete_agent_turn(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_catalog.gen_random_uuid(), pg_temp.tok('c1b'))),
  (select outcome from private.fail_agent_turn(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_catalog.gen_random_uuid(), pg_temp.tok('c1b'), 'provider_timeout')),
  (select outcome from private.load_agent_turn_control(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_catalog.gen_random_uuid(), pg_temp.tok('c1b')))],
  pg_catalog.array_fill('not_found'::text, array[5]),
  'an unknown turn id is not_found on step, begin, complete, fail and control');

select is(array[
  (select outcome from private.begin_agent_tool_call(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.trn('c1b'), pg_temp.tok('c1b'), null, 'c', 'find_people', 1, 'read', 'none', '{}')),
  (select outcome from private.settle_agent_tool_call(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.trn('c1b'), pg_temp.tok('c1b'), pg_catalog.gen_random_uuid(), null,
    null, null, null, null, null)),
  (select outcome from private.complete_agent_turn(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.trn('c1b'), null)),
  (select outcome from private.stop_agent_turn(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.trn('c1b'), null)),
  (select outcome from private.load_agent_turn_control(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.trn('c1b'), null)),
  (select outcome from private.archive_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.cnv('c1'), null, pg_catalog.gen_random_uuid())),
  (select outcome from private.restore_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.cnv('c1'), null, pg_catalog.gen_random_uuid())),
  (select outcome from private.mark_agent_conversation_viewed(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', null))],
  pg_catalog.array_fill('invalid_request'::text, array[8]),
  'begin, settle, complete, stop, control, archive, restore and mark-viewed refuse missing arguments');

select is((select outcome from private.set_agent_conversation_visibility(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_temp.cnv('c4'), pg_temp.lv(pg_temp.cnv('c4')), 'link', pg_catalog.gen_random_uuid())),
  'updated', 'the owner shares the conversation by link');
select is((select outcome from private.load_agent_conversation(
  '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
  pg_temp.cnv('c4'), null, 50)), 'loaded', 'any active Member reads a link conversation');
select is((
  select pg_catalog.jsonb_build_array(
    loaded.conversation_json #>> '{conversation,isOwner}',
    loaded.conversation_json::text like '%RESULT-OK%',
    loaded.conversation_json::text like '%Answer after stop%',
    loaded.conversation_json::text like '%PROVIDER-STATE-SECRET%',
    loaded.conversation_json::text like '%INPUT-SECRET%',
    loaded.conversation_json::text like '%MODEL-SECRET%')
  from private.load_agent_conversation(
    '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
    pg_temp.cnv('c4'), null, 50) as loaded),
  pg_catalog.jsonb_build_array('false', true, true, false, false, false),
  'the link reader sees text and results but never provider state or tool inputs');
select is(pg_temp.cap('x2', '00000000-0000-4000-8000-000000027412', pg_temp.cnv('c4'), 'Still not yours'),
  'not_found', 'a link reader still cannot continue the conversation');
select is((select outcome from private.set_agent_conversation_visibility(
  '00000000-0000-4000-8000-000000027412', '00000000-0000-4000-8000-000000027402',
  pg_temp.cnv('c4'), pg_temp.lv(pg_temp.cnv('c4')), 'private', pg_catalog.gen_random_uuid())),
  'not_found', 'a link reader cannot change the visibility');
set local role provena_migrator;
select is((select last_viewed_at < pg_catalog.transaction_timestamp() from app.agent_conversations
  where id = pg_temp.cnv('c4')), true, 'reading by another Member leaves the owner''s view state alone');

update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027413';
set local role provena_web;
select is(array[
  (select outcome from private.request_agent_turn(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    null, 'Hi', null, null, pg_catalog.gen_random_uuid(), null, pg_catalog.gen_random_uuid())),
  (select outcome from private.record_agent_turn_step(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.trn('r1'), pg_temp.tok('r1'), 0, 'x', null, null, 1, 1, 1, true)),
  (select outcome from private.begin_agent_tool_call(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.trn('r1'), pg_temp.tok('r1'), pg_catalog.gen_random_uuid(), 'c', 'find_people', 1,
    'read', 'none', '{}')),
  (select outcome from private.settle_agent_tool_call(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.trn('r1'), pg_temp.tok('r1'), pg_catalog.gen_random_uuid(), 'ok', null, null, null, null, null)),
  (select outcome from private.complete_agent_turn(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.trn('r1'), pg_temp.tok('r1'))),
  (select outcome from private.fail_agent_turn(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.trn('r1'), pg_temp.tok('r1'), 'provider_timeout')),
  (select outcome from private.stop_agent_turn(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.trn('r1'), pg_catalog.gen_random_uuid())),
  (select outcome from private.load_agent_turn_control(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.trn('r1'), pg_temp.tok('r1'))),
  (select outcome from private.load_agent_conversation(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.cnv('r1'), null, 50)),
  (select outcome from private.list_agent_conversations(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    'recent', null, null, null, 10)),
  (select outcome from private.rename_agent_conversation(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.cnv('r1'), 0, 'T', 'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.archive_agent_conversation(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.cnv('r1'), 0, pg_catalog.gen_random_uuid())),
  (select outcome from private.restore_agent_conversation(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.cnv('r1'), 0, pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.cnv('r1'), 0, null, null, null, pg_catalog.gen_random_uuid())),
  (select outcome from private.mark_agent_conversation_viewed(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.cnv('r1'))),
  (select outcome from private.set_agent_conversation_visibility(
    '00000000-0000-4000-8000-000000027413', '00000000-0000-4000-8000-000000027403',
    pg_temp.cnv('r1'), 0, 'link', pg_catalog.gen_random_uuid()))],
  pg_catalog.array_fill('actor_forbidden'::text, array[16]),
  'a revoked Member gets actor_forbidden from every door');
select is((select outcome from private.request_agent_turn(
  '00000000-0000-4000-8000-000000027411', pg_catalog.gen_random_uuid(),
  null, 'Hi', null, null, pg_catalog.gen_random_uuid(), null, pg_catalog.gen_random_uuid())),
  'actor_forbidden', 'a wrong auth user is forbidden');

-- 11. Idempotency ---------------------------------------------------------------

select is(pg_temp.cap('k1', '00000000-0000-4000-8000-000000027412', null, 'Idem text',
  '00000000-0000-4000-8000-000000027471'), 'started', 'Member B starts a turn with a key');
select is(pg_temp.cap('k1r', '00000000-0000-4000-8000-000000027412', null, 'Idem text',
  '00000000-0000-4000-8000-000000027471'), 'replayed', 'the same key and payload replays');
select is((select pg_catalog.jsonb_build_array(replay.runner_token is null, replay.turn_id = first.turn_id,
    replay.conversation_id = first.conversation_id, replay.turn_status)
  from req as replay join req as first on first.label = 'k1' where replay.label = 'k1r'),
  pg_catalog.jsonb_build_array(true, true, true, 'running'),
  'the replay names the same turn and carries no runner token');
select is(pg_temp.cap('k1c', '00000000-0000-4000-8000-000000027412', null, 'Different text',
  '00000000-0000-4000-8000-000000027471'), 'idempotency_conflict',
  'the same key with another payload is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.agent_turns
  where idempotency_key = '00000000-0000-4000-8000-000000027471'), 1,
  'the key owns exactly one turn');
set local role provena_web;
select is(pg_temp.tool('k1', '00000000-0000-4000-8000-0000000274c1', 'call-a'), 'begun',
  'a tool call begins');
select is(pg_temp.tool('k1', '00000000-0000-4000-8000-0000000274c1', 'call-a'), 'replayed',
  'the same tool call id and payload replays');
select is(array[
  pg_temp.tool('k1', '00000000-0000-4000-8000-0000000274c1', 'call-a', '{"q": 2}'),
  pg_temp.tool('k1', '00000000-0000-4000-8000-0000000274c2', 'call-a')],
  array['idempotency_conflict', 'idempotency_conflict'],
  'another payload under the same id, or another id for the same provider call, is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.agent_tool_calls
  where turn_id = pg_temp.trn('k1')), 1, 'replays and refusals added no tool call');
set local role provena_web;

-- 12. Remaining outcomes --------------------------------------------------------

-- Usage, cost, ordinals, open tool calls.
select is(pg_temp.cap('c5', '00000000-0000-4000-8000-000000027411', null, 'zebra stripes pattern'),
  'started', 'a conversation for search and usage');
select is(pg_temp.tool('c5', '00000000-0000-4000-8000-0000000274d1', 'call-1'), 'begun', 'tool call begins');
select is(pg_temp.step('c5', 0, 'the assistant mentions giraffe', true), 'recorded',
  'a final step is recorded');
select is(pg_temp.fin('c5'), 'tool_call_open', 'a turn cannot complete with a tool call running');
select is(pg_temp.settle('c5', '00000000-0000-4000-8000-0000000274d1', 'ok',
  '{"animal": "okapi"}', '{"n": 1}', array['00000000-0000-4000-8000-000000027499']::uuid[]),
  'settled', 'the tool call settles');
select is(pg_temp.settle('c5', '00000000-0000-4000-8000-0000000274d1'), 'already_settled',
  'settling twice reports already_settled');
select is(pg_temp.settle('c5', pg_catalog.gen_random_uuid()), 'not_found',
  'an unknown tool call is not_found');
select is(pg_temp.step('c5', 0, 'the assistant mentions giraffe', true), 'recorded',
  'a repeated identical final write is accepted without a second count');
select is(pg_temp.step('c5', 0, 'changed after final', true), 'invalid_request',
  'a finished step cannot be rewritten');
select is(pg_temp.step('c5', 8, 'too many steps', true), 'limit_reached',
  'a ninth step is refused');
select is(pg_temp.fin('c5'), 'completed', 'the turn completes');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(run.status::text, run.input_token_count, run.output_token_count,
    run.total_token_count, run.cost_minor, run.cost_calculation_status, run.usage_measurement_status,
    run.tool_call_count, turn_row.step_count, turn_row.cost_micro_usd)
  from app.agent_turns as turn_row join app.ai_runs as run on run.id = turn_row.ai_run_id
  where turn_row.id = pg_temp.trn('c5')),
  pg_catalog.jsonb_build_array('succeeded', 100, 50, 150, 3, 'calculated', 'reported', 1, 1, 25000),
  'the run records usage once, and 25000 micro-dollars round up to 3 cents');
select is((
  select pg_catalog.jsonb_build_array(
    (select pg_catalog.array_agg(ordinal order by ordinal) from (
      select message.ordinal from app.agent_messages as message where message.conversation_id = pg_temp.cnv('c5')
      union all
      select tool.ordinal from app.agent_tool_calls as tool where tool.conversation_id = pg_temp.cnv('c5')) as joined),
    conversation.last_ordinal)
  from app.agent_conversations as conversation where conversation.id = pg_temp.cnv('c5')),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(1, 2, 3), 3),
  'ordinals are gap-free across a message, a tool call and a message');
update app.agent_conversations
set last_viewed_at = pg_catalog.transaction_timestamp() - interval '1 minute'
where id = pg_temp.cnv('c5');
select is((select conversation.attention_at > conversation.last_viewed_at
  from app.agent_conversations as conversation where conversation.id = pg_temp.cnv('c5')),
  true, 'a turn that completed while the owner was away leaves the conversation unread');
select is((select pg_catalog.count(*)::integer from app.agent_tool_calls
  where id = '00000000-0000-4000-8000-0000000274d1'
    and subject_person_ids = array['00000000-0000-4000-8000-000000027499']::uuid[]),
  1, 'the tool call records the people it concerns');
set local role provena_web;

select is(pg_temp.flag('00000000-0000-4000-8000-000000027411', pg_temp.cnv('c5'), 'unread'), true,
  'the list shows the unread chat');
select is((select outcome from private.mark_agent_conversation_viewed(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401', pg_temp.cnv('c5'))),
  'viewed', 'the owner marks it viewed');
select is(pg_temp.flag('00000000-0000-4000-8000-000000027411', pg_temp.cnv('c5'), 'unread'), false,
  'the chat is no longer unread');
select is(pg_temp.listed('00000000-0000-4000-8000-000000027411', 'recent', 'zebra'),
  array[pg_temp.cnv('c5')], 'search finds the Member''s own words');
select is(array[
  pg_temp.listed('00000000-0000-4000-8000-000000027411', 'recent', 'giraffe'),
  pg_temp.listed('00000000-0000-4000-8000-000000027411', 'recent', 'okapi')],
  array['{}'::uuid[], '{}'::uuid[]],
  'search does not match assistant text or tool results');
select is((select outcome from private.rename_agent_conversation(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_temp.cnv('c5'), pg_temp.lv(pg_temp.cnv('c5')), 'Platypus hiring', 'member', pg_catalog.gen_random_uuid())),
  'renamed', 'the owner renames the conversation');
select is(pg_temp.listed('00000000-0000-4000-8000-000000027411', 'recent', 'platypus'),
  array[pg_temp.cnv('c5')], 'search matches the title');

-- Rename, archive, restore, focus, visibility.
select is(pg_temp.cap('c7', '00000000-0000-4000-8000-000000027411', null, 'Housekeeping chat'),
  'started', 'a conversation for the change doors');
select is((select outcome from private.archive_agent_conversation(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_temp.cnv('c7'), 0, pg_catalog.gen_random_uuid())),
  'turn_in_progress', 'a conversation cannot be archived while a turn is running');
select is(pg_temp.stp('c7'), 'stopped', 'the turn is stopped');
select is((select pg_catalog.jsonb_build_array(r.outcome, r.lock_version, r.title, r.title_source)
  from private.rename_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 0, '  Agent title  ', 'agent', pg_catalog.gen_random_uuid()) as r),
  pg_catalog.jsonb_build_array('renamed', 1, 'Agent title', 'agent'), 'an agent title is set and trimmed');
select is((select outcome from private.rename_agent_conversation(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_temp.cnv('c7'), 1, 'Member title', 'member', pg_catalog.gen_random_uuid())),
  'renamed', 'a member rename replaces an agent title');
select is(array[
  (select outcome from private.rename_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 2, 'Agent again', 'agent', pg_catalog.gen_random_uuid())),
  (select outcome from private.rename_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 2, 'Member title', 'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.rename_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 0, 'Stale title', 'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.rename_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 2, '   ', 'member', pg_catalog.gen_random_uuid()))],
  array['title_locked', 'unchanged', 'conflict', 'invalid_request'],
  'an agent cannot overwrite a member title; same title, stale version and empty title are refused');

select is((select pg_catalog.jsonb_build_array(r.outcome, r.lock_version)
  from private.archive_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 0, pg_catalog.gen_random_uuid()) as r),
  pg_catalog.jsonb_build_array('conflict', 2), 'archive checks the lock version');
select is((select outcome from private.archive_agent_conversation(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_temp.cnv('c7'), 2, pg_catalog.gen_random_uuid())), 'archived', 'the owner archives it');
select is((select outcome from private.archive_agent_conversation(
  '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
  pg_temp.cnv('c7'), 3, pg_catalog.gen_random_uuid())), 'already_archived', 'archiving twice reports it');
select is(pg_temp.cap('c7x', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c7'), 'Archived ask'),
  'conversation_archived', 'an archived conversation takes no turn');
select is(array[pg_temp.cnv('c7')] <@ pg_temp.listed('00000000-0000-4000-8000-000000027411', 'archived'),
  true, 'the archived view lists it');
select is(array[pg_temp.cnv('c7')] <@ pg_temp.listed('00000000-0000-4000-8000-000000027411', 'recent'),
  false, 'the recent view does not');
select is(array[
  (select outcome from private.restore_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 0, pg_catalog.gen_random_uuid())),
  (select outcome from private.restore_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 3, pg_catalog.gen_random_uuid())),
  (select outcome from private.restore_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 4, pg_catalog.gen_random_uuid()))],
  array['conflict', 'restored', 'not_archived'], 'restore checks the version and reports repeats');

select is(array[
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 4, '00000000-0000-4000-8000-000000027421',
    '00000000-0000-4000-8000-000000027431', 'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 5, '00000000-0000-4000-8000-000000027421',
    '00000000-0000-4000-8000-000000027431', 'agent', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 5, '00000000-0000-4000-8000-000000027421',
    '00000000-0000-4000-8000-000000027433', 'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 5, '00000000-0000-4000-8000-000000027422', null,
    'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 0, '00000000-0000-4000-8000-000000027423', null,
    'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 5, null, '00000000-0000-4000-8000-000000027431',
    'member', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_focus(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 5, null, null, null, pg_catalog.gen_random_uuid()))],
  array['focused', 'unchanged', 'focus_not_found', 'focus_not_found', 'conflict',
    'invalid_request', 'focused'],
  'focus needs an active Company and one of its Roles, compares the version, and can be cleared');
select is((select pg_catalog.jsonb_build_array(r.outcome, r.lock_version)
  from private.set_agent_conversation_visibility(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 6, 'link', pg_catalog.gen_random_uuid()) as r),
  pg_catalog.jsonb_build_array('updated', 7), 'visibility changes with the version check');
select is(array[
  (select outcome from private.set_agent_conversation_visibility(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 7, 'link', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_visibility(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 0, 'private', pg_catalog.gen_random_uuid())),
  (select outcome from private.set_agent_conversation_visibility(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c7'), 7, 'public', pg_catalog.gen_random_uuid()))],
  array['unchanged', 'conflict', 'invalid_request'], 'visibility refusals');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.audit_events
  where resource_id = pg_temp.cnv('c7') and resource_type = 'agent_conversation'
    and action = 'agent.conversation_renamed'
    and (after_json::text like '%Member title%' or after_json::text like '%Agent title%')), 0,
  'rename audit rows never carry the title');
select is((select pg_catalog.array_agg(action order by action collate pg_catalog."C")
  from (select distinct audit.action from app.audit_events as audit
    where audit.resource_id = pg_temp.cnv('c7') and audit.resource_type = 'agent_conversation') as actions),
  array['agent.conversation_archived', 'agent.conversation_focus_set', 'agent.conversation_renamed',
    'agent.conversation_restored', 'agent.conversation_visibility_set'],
  'every change door writes its own audit action');
select is((select lock_version from app.agent_conversations where id = pg_temp.cnv('c7')), 7::bigint,
  'only real changes moved the lock version');
set local role provena_web;

-- Fail, retry, null cost.
select is(pg_temp.cap('c6', '00000000-0000-4000-8000-000000027411', null, 'Fail me'), 'started',
  'a conversation to fail');
select is(pg_temp.step('c6', 0, 'half an answer', false, true), 'recorded', 'a streaming checkpoint');
select is(pg_temp.bad('c6', 'made_up_code'), 'invalid_request', 'a failure needs a code from the closed list');
select is(pg_temp.bad('c6', 'provider_timeout'), 'failed', 'the runner fails the turn');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(turn_row.status, turn_row.error_code, turn_row.runner_token is null,
    run.status::text, run.error_code, message.status, message.text, run.cost_calculation_status, run.cost_minor)
  from app.agent_turns as turn_row
  join app.ai_runs as run on run.id = turn_row.ai_run_id
  join app.agent_messages as message on message.turn_id = turn_row.id and message.author = 'assistant'
  where turn_row.id = pg_temp.trn('c6')),
  pg_catalog.jsonb_build_array('failed', 'provider_timeout', true, 'failed', 'provider_timeout',
    'cancelled', 'half an answer', 'unknown', 0),
  'a failed turn keeps its partial text as cancelled and fails its run');
set local role provena_web;
select is(pg_temp.cap('c6r', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c6'), null,
  pg_catalog.gen_random_uuid(), null, null, pg_temp.trn('c6')), 'started',
  'the latest failed turn can be retried');
select is(pg_temp.step('c6r', 0, 'second try', true, true), 'recorded', 'the retry records a step with no cost');
select is(pg_temp.step('c6r', 1, '', true, true), 'recorded',
  'a tool-only step with no text and no display data is recorded');
select is(pg_temp.fin('c6r'), 'completed', 'and completes');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(
    (select pg_catalog.count(*)::integer from app.agent_messages as message
      where message.conversation_id = pg_temp.cnv('c6') and message.author = 'member'),
    (select turn_row.retry_of_turn_id = pg_temp.trn('c6') from app.agent_turns as turn_row
      where turn_row.id = pg_temp.trn('c6r')),
    (select turn_row.sequence from app.agent_turns as turn_row where turn_row.id = pg_temp.trn('c6r')),
    (select run.cost_calculation_status || ':' || run.cost_minor::text from app.agent_turns as turn_row
      join app.ai_runs as run on run.id = turn_row.ai_run_id where turn_row.id = pg_temp.trn('c6r')))),
  pg_catalog.jsonb_build_array(1, true, 2, 'unknown:0'),
  'a retry adds no second Member message, and an unknown cost is recorded as unknown');
select is((
  select pg_catalog.jsonb_build_array(turn_row.step_count, message.text, message.status)
  from app.agent_turns as turn_row
  join app.agent_messages as message on message.turn_id = turn_row.id and message.step_index = 1
  where turn_row.id = pg_temp.trn('c6r')),
  pg_catalog.jsonb_build_array(2, '', 'complete'),
  'the empty step counted toward the step count and is stored complete');
set local role provena_web;
select is(array[
  pg_temp.cap('rx1', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c6'), null,
    pg_catalog.gen_random_uuid(), null, null, pg_temp.trn('c6r')),
  pg_temp.cap('rx2', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c6'), null,
    pg_catalog.gen_random_uuid(), null, null, pg_temp.trn('c6')),
  pg_temp.cap('rx3', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c6'), 'both',
    pg_catalog.gen_random_uuid(), null, null, pg_temp.trn('c6r')),
  pg_temp.cap('rx4', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c6'), null),
  pg_temp.cap('rx5', '00000000-0000-4000-8000-000000027411', null, null,
    pg_catalog.gen_random_uuid(), null, null, pg_temp.trn('c6'))],
  array['retry_not_allowed', 'retry_not_allowed', 'invalid_request', 'invalid_request', 'invalid_request'],
  'retry needs the latest turn to be failed, interrupted or cancelled, and exactly one of text or retry');

select is(pg_temp.cap('c11', '00000000-0000-4000-8000-000000027411', null, 'Too much context'),
  'started', 'a conversation whose context is too large');
select is(pg_temp.bad('c11', 'context_too_large'), 'failed',
  'context_too_large is a valid failure code');
set local role provena_migrator;
select is((select error_code from app.agent_turns where id = pg_temp.trn('c11')),
  'context_too_large', 'the turn stores the code');
set local role provena_web;

-- Focus on a new conversation.
select is(array[
  pg_temp.cap('f1', '00000000-0000-4000-8000-000000027411', null, 'Wrong company',
    pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000027421',
    '00000000-0000-4000-8000-000000027433'),
  pg_temp.cap('f2', '00000000-0000-4000-8000-000000027411', null, 'Archived company',
    pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000027422'),
  pg_temp.cap('f3', '00000000-0000-4000-8000-000000027411', null, 'Role without company',
    pg_catalog.gen_random_uuid(), null, '00000000-0000-4000-8000-000000027431'),
  pg_temp.cap('f4', '00000000-0000-4000-8000-000000027411', pg_temp.cnv('c5'), 'Other focus',
    pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000027421')],
  array['focus_not_found', 'focus_not_found', 'invalid_request', 'invalid_request'],
  'a new conversation needs a valid focus and an existing one cannot change it by request');

-- Limits: sixteen tool calls and the widened ai_runs check.
select is(pg_temp.cap('c8', '00000000-0000-4000-8000-000000027411', null, 'Many tools'), 'started',
  'a conversation for the tool limit');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.generate_series(1, 16) as index
  where pg_temp.tool('c8', ('00000000-0000-4000-8000-0000000275' || pg_catalog.lpad(index::text, 2, '0'))::uuid,
    'call-' || index) = 'begun'), 16, 'sixteen tool calls begin');
select is(pg_temp.tool('c8', '00000000-0000-4000-8000-000000027599', 'call-17'), 'limit_reached',
  'the seventeenth tool call is refused');
select is(pg_temp.stp('c8'), 'stopped', 'stopping the turn cancels its sixteen open tool calls');
set local role provena_migrator;
select is((select run.tool_call_count from app.agent_turns as turn_row
  join app.ai_runs as run on run.id = turn_row.ai_run_id where turn_row.id = pg_temp.trn('c8')),
  16, 'the run keeps sixteen tool calls under the widened check');
select throws_ok($$
  update app.ai_runs set tool_call_count = 17
  where idempotency_key = (select turn_id::text from req where label = 'c8')
$$, '23514', null, 'an agent run cannot exceed sixteen tool calls');
select throws_ok($$
  insert into app.ai_runs (capability, prompt_version_id, provider, model, idempotency_key,
    input_manifest_json, tool_call_count)
  values ('pgtap_other', '00000000-0000-4000-8000-000000027441', 'pgtap-provider', 'pgtap-model',
    'pgtap-other', '{}', 5)
$$, '23514', null, 'other capabilities keep the four-call limit');

-- Paging and pagination of the list.
set local role provena_web;
select is((
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_array_length(loaded.conversation_json -> 'items'),
    loaded.conversation_json -> 'hasMore',
    loaded.conversation_json #>> '{items,0,ordinal}',
    loaded.conversation_json #>> '{items,1,ordinal}')
  from private.load_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c4'), null, 2) as loaded),
  pg_catalog.jsonb_build_array(2, true, '5', '6'),
  'the newest page holds the last items in ordinal order and says more exist');
select is((
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_array_length(loaded.conversation_json -> 'items'),
    loaded.conversation_json -> 'hasMore',
    loaded.conversation_json #>> '{items,0,ordinal}',
    loaded.conversation_json #>> '{items,0,kind}')
  from private.load_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c4'), 2, 10) as loaded),
  pg_catalog.jsonb_build_array(1, false, '1', 'message'),
  'an older page returns the items before the ordinal');
select is((
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_array_length(page.conversations_json -> 'items'),
    page.conversations_json -> 'hasMore')
  from private.list_agent_conversations(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    'recent', null, null, null, 1) as page),
  pg_catalog.jsonb_build_array(1, true), 'the list pages one conversation at a time');
select is((
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_array_length(next_page.conversations_json -> 'items') = 1,
    next_page.conversations_json #>> '{items,0,id}' <> first_page.conversations_json #>> '{items,0,id}',
    first_page.conversations_json #>> '{nextCursor,id}' = first_page.conversations_json #>> '{items,0,id}')
  from private.list_agent_conversations(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    'recent', null, null, null, 1) as first_page
  cross join lateral private.list_agent_conversations(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    'recent', null, (first_page.conversations_json #>> '{nextCursor,lastActivityAt}')::timestamptz,
    (first_page.conversations_json #>> '{nextCursor,id}')::uuid, 1) as next_page),
  pg_catalog.jsonb_build_array(true, true, true),
  'the cursor from one page opens the next');
select is(array[
  (select outcome from private.list_agent_conversations(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    'sideways', null, null, null, 10)),
  (select outcome from private.list_agent_conversations(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    'recent', null, null, null, 51)),
  (select outcome from private.list_agent_conversations(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    'recent', null, pg_catalog.transaction_timestamp(), null, 10)),
  (select outcome from private.load_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c4'), 0, 10)),
  (select outcome from private.load_agent_conversation(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    pg_temp.cnv('c4'), null, 201))],
  pg_catalog.array_fill('invalid_request'::text, array[5]),
  'list and load refuse bad views, limits, cursors and ordinals');

select is(array[
  pg_temp.cap('v1', '00000000-0000-4000-8000-000000027411', null, ''),
  pg_temp.cap('v2', '00000000-0000-4000-8000-000000027411', null, pg_catalog.repeat('a', 8001)),
  (select outcome from private.request_agent_turn(
    '00000000-0000-4000-8000-000000027411', '00000000-0000-4000-8000-000000027401',
    null, 'Hi', null, null, null, null, pg_catalog.gen_random_uuid()))],
  pg_catalog.array_fill('invalid_request'::text, array[3]),
  'a request needs text of 1 to 8000 characters and an idempotency key');

select * from finish();
rollback;
