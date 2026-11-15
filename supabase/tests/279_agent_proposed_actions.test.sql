-- PRO-576: proposed actions and human confirmation. The table, the five doors,
-- the settle and close doors that now know about proposals, and every outcome
-- each door can return.
begin;

select plan(233);

-- Fixture ids: 279xx. Auth users 01-04, Members 11-14 (A owns the chats, B is a
-- second active Member, R is revoked, C is a third), Companies 21 and 22, Roles
-- 31 (Company 21) and 32 (Company 22), prompt 41.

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
    when '00000000-0000-4000-8000-000000027911'::uuid then '00000000-0000-4000-8000-000000027901'::uuid
    when '00000000-0000-4000-8000-000000027912'::uuid then '00000000-0000-4000-8000-000000027902'::uuid
    when '00000000-0000-4000-8000-000000027913'::uuid then '00000000-0000-4000-8000-000000027903'::uuid
    else '00000000-0000-4000-8000-000000027904'::uuid
  end
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000027911'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000027912'::uuid $$;
create function pg_temp.r() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000027913'::uuid $$;
create function pg_temp.c() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000027914'::uuid $$;
create function pg_temp.role1() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000027931'::uuid $$;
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
  company uuid default null, role uuid default null
) returns text language sql as $$
  with result as (
    insert into req
    select $1, $2, q.*
    from private.request_agent_turn(
      $2, pg_temp.au($2), $3, $4, $5, $6, pg_catalog.gen_random_uuid(), null,
      pg_catalog.gen_random_uuid()) as q
    returning outcome)
  select outcome from result
$$;
-- The tool call id of call n.
create function pg_temp.cid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002795' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
-- Begins call n of a turn as a tool of the given tier.
create function pg_temp.call(
  label text, n integer, tier text default 'spend', token uuid default null
) returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    (select actor from req where req.label = $1 order by ctid limit 1),
    pg_temp.au((select actor from req where req.label = $1 order by ctid limit 1)),
    pg_temp.trn($1), coalesce($4, pg_temp.tok($1)), pg_temp.cid($2),
    'call-' || $2, 'sourcing_run_search', 1, $3, 'none', '{"roleId": "x"}')
$$;
create function pg_temp.std() returns jsonb language sql immutable as $$
  select '{"roleId": "00000000-0000-4000-8000-000000027931", "strategyId": "x", "n": 1}'::jsonb $$;
-- Proposes for call n.
create function pg_temp.prop(
  label text, n integer, payload jsonb default null, tier text default 'spend',
  display jsonb default '{"title": "Run"}', bindings jsonb default '[]',
  token uuid default null
) returns text language sql as $$
  select outcome from private.create_agent_proposed_action(
    (select actor from req where req.label = $1 order by ctid limit 1),
    pg_temp.au((select actor from req where req.label = $1 order by ctid limit 1)),
    pg_temp.trn($1), coalesce($7, pg_temp.tok($1)), pg_temp.cid($2), $4,
    coalesce($3, pg_temp.std()), $5, $6)
$$;
create function pg_temp.pid(n integer) returns uuid language sql stable security definer as $$
  select proposal.id from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
create function pg_temp.sha(n integer) returns text language sql stable security definer as $$
  select proposal.payload_sha256 from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
create function pg_temp.pst(n integer) returns text language sql stable security definer as $$
  select proposal.status from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
create function pg_temp.plv(n integer) returns bigint language sql stable security definer as $$
  select proposal.lock_version from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
-- A confirm key by number.
create function pg_temp.key(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002796' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
-- Settles call n as proposed, as the runner would after the tool returned.
create function pg_temp.settle_proposed(label text, n integer) returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    (select actor from req where req.label = $1 order by ctid limit 1),
    pg_temp.au((select actor from req where req.label = $1 order by ctid limit 1)),
    pg_temp.trn($1), pg_temp.tok($1), pg_temp.cid($2), 'proposed', null,
    'sourcing_run_proposal',
    pg_catalog.jsonb_build_object('status', 'proposed', 'proposalId', pg_temp.pid($2), 'data', '{}'::jsonb),
    pg_catalog.jsonb_build_object('proposalId', pg_temp.pid($2), 'status', 'proposed'),
    null)
$$;
-- Begins the confirmation of proposal n.
create function pg_temp.beg(
  n integer, k integer default 1, m uuid default null, hash text default null,
  excluded text[] default '{}'
) returns text language sql as $$
  select outcome from private.begin_agent_proposed_action(
    coalesce($3, pg_temp.a()), pg_temp.au(coalesce($3, pg_temp.a())), pg_temp.pid($1),
    coalesce($4, pg_temp.sha($1)), $5, pg_temp.key($2))
$$;
create function pg_temp.fin(
  n integer, k integer default 1, status text default 'executed',
  code text default 'run_requested', result jsonb default '{"runId": "r1"}',
  m uuid default null
) returns text language sql as $$
  select outcome from private.settle_agent_proposed_action(
    coalesce($6, pg_temp.a()), pg_temp.au(coalesce($6, pg_temp.a())), pg_temp.pid($1),
    pg_temp.key($2), $3, $4, $5, pg_catalog.gen_random_uuid())
$$;
create function pg_temp.dis(n integer, lock_version bigint, m uuid default null)
returns text language sql as $$
  select outcome from private.dismiss_agent_proposed_action(
    coalesce($3, pg_temp.a()), pg_temp.au(coalesce($3, pg_temp.a())), pg_temp.pid($1), $2,
    pg_catalog.gen_random_uuid())
$$;
create function pg_temp.ld(n integer, m uuid default null)
returns jsonb language sql as $$
  select loaded.proposal_json
  from private.load_agent_proposed_action(
    coalesce($2, pg_temp.a()), pg_temp.au(coalesce($2, pg_temp.a())), pg_temp.pid($1)) as loaded
$$;
create function pg_temp.lo(n integer, m uuid default null)
returns text language sql as $$
  select loaded.outcome
  from private.load_agent_proposed_action(
    coalesce($2, pg_temp.a()), pg_temp.au(coalesce($2, pg_temp.a())), pg_temp.pid($1)) as loaded
$$;
-- Moves the lease of a confirming proposal into the past, as time would.
create function pg_temp.lapse(n integer) returns text language sql as $$
  update app.agent_proposed_actions as proposal
  set confirming_lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
  where proposal.tool_call_id = pg_temp.cid($1)
  returning 'lapsed'
$$;
-- Moves the whole proposal back by two hours, so it expired an hour ago.
create function pg_temp.age(n integer) returns text language sql as $$
  update app.agent_proposed_actions as proposal
  set created_at = proposal.created_at - interval '2 hours',
    expires_at = proposal.expires_at - interval '2 hours'
  where proposal.tool_call_id = pg_temp.cid($1)
  returning 'aged'
$$;
create function pg_temp.lv(c uuid) returns bigint language sql security definer as $$
  select conversation.lock_version from app.agent_conversations as conversation where conversation.id = c
$$;
create function pg_temp.denied(statement text) returns boolean
language plpgsql as $$
begin
  execute statement;
  return false;
exception when insufficient_privilege then
  return true;
end
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230500'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous runtime floor: one table, one column and doors an older build never calls');

select has_function('private', 'create_agent_proposed_action',
  array['uuid','uuid','uuid','uuid','uuid','text','jsonb','jsonb','jsonb'],
  'create_agent_proposed_action exists');
select has_function('private', 'begin_agent_proposed_action',
  array['uuid','uuid','uuid','text','text[]','uuid'], 'begin_agent_proposed_action exists');
select has_function('private', 'settle_agent_proposed_action',
  array['uuid','uuid','uuid','uuid','text','text','jsonb','uuid'],
  'settle_agent_proposed_action exists');
select has_function('private', 'dismiss_agent_proposed_action',
  array['uuid','uuid','uuid','bigint','uuid'], 'dismiss_agent_proposed_action exists');
select has_function('private', 'load_agent_proposed_action',
  array['uuid','uuid','uuid'], 'load_agent_proposed_action exists');
select has_function('private', 'find_requested_sourcing_run',
  array['uuid','uuid','uuid','uuid','text'], 'find_requested_sourcing_run exists');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('provena_backup', false),
    ('provena_release_operator', false)) as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in (
      'create_agent_proposed_action', 'begin_agent_proposed_action',
      'settle_agent_proposed_action', 'dismiss_agent_proposed_action',
      'load_agent_proposed_action', 'find_requested_sourcing_run',
      'settle_agent_tool_call')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'the proposal doors, the run lookup and the recreated settle door are executable by the web runtime and no other role');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('provena_backup')) as runtime_role(role_name)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname = 'close_agent_turn'
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')),
  0, 'the recreated close helper still has no grant');

select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.agent_proposed_actions'::pg_catalog.regclass),
  'row-level security is enabled on the proposals table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_release_operator')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.agent_proposed_actions'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'no runtime or browser role holds a privilege on the proposals table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.agent_proposed_actions', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.agent_proposed_actions', 'update'),
  'the backup role can only read the proposals table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.agent_proposed_actions'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists');
select is((
  select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'agent_proposed_actions_role_fkey'),
  'FOREIGN KEY (company_id, role_id) REFERENCES app.roles(company_id, id) ON DELETE RESTRICT',
  'the scope foreign key uses the existing roles (company_id, id) key');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'agent_proposed_actions_tool_call_key'
    and constraint_row.contype = 'u'
    and constraint_row.conrelid = 'app.agent_proposed_actions'::pg_catalog.regclass),
  'a tool call has at most one proposal');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'agent_tool_calls_proposed_action_fkey'
    and constraint_row.contype = 'f'
    and constraint_row.confrelid = 'app.agent_proposed_actions'::pg_catalog.regclass
    and constraint_row.confdeltype = 'r')
  and exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'agent_tool_calls_proposed_action_key'
    and constraint_row.contype = 'u'),
  'a tool call names its proposal through a unique restricting foreign key');

-- 2. Fixtures ----------------------------------------------------------------

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000027901'),
  ('00000000-0000-4000-8000-000000027902'),
  ('00000000-0000-4000-8000-000000027903'),
  ('00000000-0000-4000-8000-000000027904');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000027911', '00000000-0000-4000-8000-000000027901', 'proposal-a@example.test', 'Proposal A'),
  ('00000000-0000-4000-8000-000000027912', '00000000-0000-4000-8000-000000027902', 'proposal-b@example.test', 'Proposal B'),
  ('00000000-0000-4000-8000-000000027913', '00000000-0000-4000-8000-000000027903', 'proposal-r@example.test', 'Proposal R'),
  ('00000000-0000-4000-8000-000000027914', '00000000-0000-4000-8000-000000027904', 'proposal-c@example.test', 'Proposal C');
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027913';
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027921', 'Proposal Co One', 'proposal-co-one', 'UTC', '00000000-0000-4000-8000-000000027911'),
  ('00000000-0000-4000-8000-000000027922', 'Proposal Co Two', 'proposal-co-two', 'UTC', '00000000-0000-4000-8000-000000027911');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027931', '00000000-0000-4000-8000-000000027921', 'Proposal Role One', 'active', 'UTC', '00000000-0000-4000-8000-000000027911'),
  ('00000000-0000-4000-8000-000000027932', '00000000-0000-4000-8000-000000027922', 'Proposal Role Two', 'active', 'UTC', '00000000-0000-4000-8000-000000027911');
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000027941', 'agent_chat_turn', 139, 'pgtap-provider',
  'pgtap-model', 'pgTAP proposal prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-proposal');
update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027941';

set local role provena_web;
select is(pg_temp.cap('t1', pg_temp.a(), null, 'Run the search',
  '00000000-0000-4000-8000-000000027921', pg_temp.role1()), 'started',
  'A starts a chat focused on Role One');
select is(pg_temp.cap('t2', pg_temp.a(), null, 'A second chat'), 'started',
  'A starts a second chat with no focus');
select is(pg_temp.cap('tb', pg_temp.b(), null, 'B chat'), 'started',
  'B starts a chat of their own');

-- 3. Creating a proposal ---------------------------------------------------------

select is(pg_temp.call('t1', 1), 'begun', 'the spend tool call begins');
select is(pg_temp.call('t1', 2, 'read'), 'begun', 'a read tool call begins');
select is(pg_temp.call('t1', 3), 'begun', 'a second spend tool call begins');

select is(pg_temp.prop('t1', 2, null, 'read'), 'invalid_request',
  'a read tier is not a confirm tier');
select is(pg_temp.prop('t1', 1, null, 'hard_to_undo'), 'invalid_request',
  'the tier must be the tool call''s own tier');
select is(array[
  pg_temp.prop('t1', 1, '[1]'),
  pg_temp.prop('t1', 1, null, 'spend', '[]'),
  pg_temp.prop('t1', 1, null, 'spend', '{}', '{}'),
  pg_temp.prop('t1', 1, pg_catalog.jsonb_build_object('pad', pg_catalog.repeat('a', 70000))),
  pg_temp.prop('t1', 1, null, 'spend', pg_catalog.jsonb_build_object('pad', pg_catalog.repeat('a', 17000))),
  pg_temp.prop('t1', 1, null, 'spend', '{}', (select pg_catalog.jsonb_agg(1) from pg_catalog.generate_series(1, 21))),
  pg_temp.prop('t1', 1, '{"roleId": "not-a-uuid"}'),
  pg_temp.prop('t1', 1, '{"companyId": 5}')],
  pg_catalog.array_fill('invalid_request'::text, array[8]),
  'a payload, display or bindings of the wrong shape or size, or a malformed id, is refused');
select is(array[
  pg_temp.prop('t1', 1, '{"items": {}}'),
  pg_temp.prop('t1', 1, '{"items": []}'),
  pg_temp.prop('t1', 1, '{"items": [{"key": "a"}, {"key": "a"}]}'),
  pg_temp.prop('t1', 1, '{"items": [{"key": "Bad Key"}]}'),
  pg_temp.prop('t1', 1, '{"items": [{"label": "no key"}]}'),
  pg_temp.prop('t1', 1, '{"items": [1]}')],
  pg_catalog.array_fill('invalid_request'::text, array[6]),
  'batch items need unique keys of lowercase letters, digits, hyphens and underscores');
select is(pg_temp.prop('t1', 1, '{"roleId": "00000000-0000-4000-8000-0000000279ff"}'),
  'invalid_request', 'a Role that does not exist is refused');
select is(pg_temp.prop('t1', 1, '{"roleId": "00000000-0000-4000-8000-000000027931", "companyId": "00000000-0000-4000-8000-000000027922"}'),
  'invalid_request', 'a Company that is not the Role''s is refused');
select is(pg_temp.prop('t1', 1, null, 'spend', '{"title": "Run"}', '[]', pg_catalog.gen_random_uuid()),
  'stale', 'a wrong runner token is stale');
select is((select outcome from private.create_agent_proposed_action(
    pg_temp.b(), pg_temp.au(pg_temp.b()), pg_temp.trn('t1'), pg_temp.tok('t1'),
    pg_temp.cid(1), 'spend', pg_temp.std(), '{}', '[]')),
  'not_found', 'another Member cannot propose in a turn that is not theirs');
select is((select outcome from private.create_agent_proposed_action(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'),
    pg_catalog.gen_random_uuid(), 'spend', pg_temp.std(), '{}', '[]')),
  'not_found', 'a tool call that does not exist is not found');
select is((select outcome from private.create_agent_proposed_action(
    pg_temp.r(), pg_temp.au(pg_temp.r()), pg_temp.trn('t1'), pg_temp.tok('t1'),
    pg_temp.cid(1), 'spend', pg_temp.std(), '{}', '[]')),
  'actor_forbidden', 'a Member who is not active cannot propose');

select is(pg_temp.prop('t1', 1), 'created', 'the owner''s turn creates the proposal');
select is(pg_temp.prop('t1', 1), 'replayed', 'the same call and payload replays');
select is(pg_temp.prop('t1', 1, '{"roleId": "00000000-0000-4000-8000-000000027931", "n": 2}'),
  'idempotency_conflict', 'the same call with another payload is refused');

set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(proposal.status, proposal.owner_member_id,
    proposal.company_id, proposal.role_id, proposal.tool_name, proposal.tool_version,
    proposal.tier, proposal.expires_at = proposal.created_at + interval '30 minutes',
    proposal.created_at = pg_catalog.transaction_timestamp(), proposal.lock_version,
    proposal.confirm_idempotency_key is null, proposal.settled_at is null)
  from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid(1)),
  pg_catalog.jsonb_build_array('pending', pg_temp.a(),
    '00000000-0000-4000-8000-000000027921'::uuid, pg_temp.role1(),
    'sourcing_run_search', 1, 'spend', true, true, 0, true, true),
  'the proposal is pending for 30 minutes, owned by A, scoped by the Role the payload names and copied from the tool call');
select is((
  select proposal.payload_sha256 from app.agent_proposed_actions as proposal
  where proposal.tool_call_id = pg_temp.cid(1)),
  pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    '{"n": 1, "roleId": "00000000-0000-4000-8000-000000027931", "strategyId": "x"}'::text, 'UTF8'),
    'sha256'), 'hex'),
  'the hash is the SHA-256 of the canonical jsonb text, whatever the key order of the request');
select is((
  select tool_row.proposed_action_id from app.agent_tool_calls as tool_row
  where tool_row.id = pg_temp.cid(1)), pg_temp.pid(1),
  'the tool call names its proposal');

set local role provena_web;
select is(pg_temp.beg(1), 'not_found',
  'a proposal whose tool call has not settled yet cannot be confirmed');

select is(pg_temp.prop('t1', 3, '{"n": 3}'), 'created',
  'a payload that names no Role takes the conversation focus');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(proposal.company_id, proposal.role_id)
  from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid(3)),
  pg_catalog.jsonb_build_array('00000000-0000-4000-8000-000000027921'::uuid, pg_temp.role1()),
  'the scope is the conversation focus');
set local role provena_web;

-- 4. The settle door for a tool call -------------------------------------------

select is(pg_temp.call('t1', 4), 'begun', 'a call that proposes nothing begins');
select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'),
    pg_temp.cid(4), 'proposed', null, 'sourcing_run_proposal',
    '{"status": "proposed", "proposalId": "00000000-0000-4000-8000-0000000279aa"}',
    '{"status": "proposed"}', null)),
  'invalid_request', 'a call cannot settle as proposed without a proposal');
select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'),
    pg_temp.cid(1), 'proposed', null, 'sourcing_run_proposal',
    '{"status": "proposed", "proposalId": "00000000-0000-4000-8000-0000000279aa"}',
    '{"status": "proposed"}', null)),
  'invalid_request', 'nor with another proposal''s id');
select is(pg_temp.settle_proposed('t1', 1), 'settled', 'the call settles as proposed with its own proposal');
select is(pg_temp.settle_proposed('t1', 3), 'settled', 'the second call settles as proposed');
select is(pg_temp.prop('t1', 1, '{"n": 9}'), 'idempotency_conflict',
  'a settled call''s proposal still refuses another payload');
select is(pg_temp.prop('t1', 1), 'replayed', 'and still replays the same one');
select is(pg_temp.prop('t1', 4, null, 'spend'), 'created',
  'a proposal is made for the call that will not settle as proposed');
select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'),
    pg_temp.cid(4), 'refused', 'state_conflict', null, null, null, null)),
  'settled', 'the call settles as refused');
select is(pg_temp.pst(4), 'cancelled', 'a call that settles any other way withdraws its pending proposal');
select is(pg_temp.beg(4), 'already_settled', 'a withdrawn proposal cannot be confirmed');
set local role provena_migrator;
select is((select proposal.outcome_code from app.agent_proposed_actions as proposal
  where proposal.tool_call_id = pg_temp.cid(4)), 'tool_not_proposed',
  'the withdrawal is recorded with its reason');
set local role provena_web;
select is(pg_temp.prop('t1', 4), 'replayed', 'a withdrawn proposal still replays for its call');

select is(pg_temp.call('t1', 6), 'begun', 'a sixth call begins');
select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'),
    pg_temp.cid(6), 'ok', null, 'sourcing_run_proposal', '{"status": "ok"}', '{"status": "ok"}', null)),
  'settled', 'a call settles ok without a proposal');
select is(pg_temp.prop('t1', 6), 'invalid_request',
  'a proposal cannot be created for a call that already settled');

-- 5. Begin: who, what and in which order ---------------------------------------

select is(pg_temp.beg(1, 1, pg_temp.b()), 'actor_forbidden',
  'an active Member who is not the owner cannot confirm');
select is(pg_temp.beg(1, 1, pg_temp.r()), 'actor_forbidden', 'a revoked Member cannot confirm');
select is(pg_temp.beg(1, 1, pg_temp.a(), 'not-a-hash'), 'invalid_request', 'a malformed hash is refused');
select is((select outcome from private.begin_agent_proposed_action(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_catalog.gen_random_uuid(), pg_temp.sha(1),
    '{}', pg_temp.key(1))),
  'not_found', 'an unknown proposal is not found');
select is(pg_temp.beg(1, 1, pg_temp.a(), pg_catalog.repeat('0', 64)), 'stale',
  'a hash other than the one the card showed is stale');
select is(pg_temp.pst(1), 'pending', 'and leaves the proposal pending');
select is(pg_temp.beg(1, 1, pg_temp.a(), pg_temp.sha(1), '{"x"}'), 'invalid_request',
  'excluded keys on a single action are refused');

select is((
  select pg_catalog.jsonb_build_array(begun.outcome, begun.proposal_status,
    begun.proposal_tool_name, begun.proposal_tool_version,
    begun.confirmed_payload_json = pg_temp.std(),
    begun.proposal_confirmed_at = pg_catalog.transaction_timestamp())
  from private.begin_agent_proposed_action(pg_temp.a(), pg_temp.au(pg_temp.a()),
    pg_temp.pid(1), pg_temp.sha(1), '{}', pg_temp.key(1)) as begun),
  pg_catalog.jsonb_build_array('begun', 'confirming', 'sourcing_run_search', 1, true, true),
  'the owner''s click begins: the proposal is confirming and returns what to execute');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(proposal.status, proposal.confirm_idempotency_key,
    proposal.confirmed_by_member_id,
    proposal.confirming_lease_expires_at = pg_catalog.transaction_timestamp() + interval '60 seconds',
    proposal.lock_version, proposal.settled_at is null)
  from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid(1)),
  pg_catalog.jsonb_build_array('confirming', pg_temp.key(1), pg_temp.a(), true, 1, true),
  'the click''s key, the Member and a 60 second lease are stored');
set local role provena_web;

select is(array[pg_temp.beg(1, 1), pg_temp.beg(1, 2)], array['in_progress', 'in_progress'],
  'while the lease is live a second click, with the same key or another, is in progress');
select is(pg_temp.dis(1, pg_temp.plv(1)), 'in_progress', 'a proposal being confirmed cannot be dismissed');
select is((pg_temp.ld(1) ->> 'status') || (pg_temp.ld(1) ->> 'canConfirm'), 'confirmingfalse',
  'the card reads confirming and cannot confirm again');
select is(pg_temp.fin(1, 2), 'stale', 'a click that never held the proposal cannot settle it');
select is(pg_temp.fin(1, 1, 'pending'), 'invalid_request', 'only an end state can be settled');
select is(pg_temp.fin(1, 1, 'executed', 'Bad Code'), 'invalid_request', 'an outcome code is a lowercase token');
select is(pg_temp.fin(1, 1, 'executed', 'run_requested', '[1]'), 'invalid_request', 'a result is an object');
select is(pg_temp.fin(1, 1, 'executed', 'run_requested', pg_catalog.jsonb_build_object('pad', pg_catalog.repeat('a', 9000))),
  'invalid_request', 'a result is at most 8 KiB');
select is(pg_temp.fin(1, 1, 'executed', 'run_requested', '{"runId": "r1"}', pg_temp.b()),
  'actor_forbidden', 'only the owner settles');
select is((select outcome from private.settle_agent_proposed_action(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_catalog.gen_random_uuid(), pg_temp.key(1),
    'executed', 'run_requested', null, pg_catalog.gen_random_uuid())),
  'not_found', 'an unknown proposal is not found when settling');

select is(pg_temp.fin(1, 1), 'settled', 'the click that holds the proposal settles it');
select is(pg_temp.beg(1, 1), 'replayed', 'the same key again replays the settled result');
select is((
  select pg_catalog.jsonb_build_array(begun.outcome, begun.proposal_status,
    begun.proposal_outcome_code, begun.proposal_result_json)
  from private.begin_agent_proposed_action(pg_temp.a(), pg_temp.au(pg_temp.a()),
    pg_temp.pid(1), pg_temp.sha(1), '{}', pg_temp.key(1)) as begun),
  pg_catalog.jsonb_build_array('replayed', 'executed', 'run_requested', '{"runId": "r1"}'::jsonb),
  'the replay carries the stored status, outcome and result');
select is(pg_temp.beg(1, 2), 'already_settled', 'another key on a settled proposal is already settled');
select is(pg_temp.fin(1, 1), 'stale', 'a settled proposal cannot be settled again');
select is(pg_temp.dis(1, pg_temp.plv(1)), 'already_settled', 'a settled proposal cannot be dismissed');
select is(pg_temp.pst(1), 'executed', 'the proposal is executed');

set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_object('action', audit.action, 'member', audit.member_id,
    'proposal', audit.agent_proposed_action_id, 'turn', audit.agent_turn_id,
    'after', audit.after_json)
  from app.audit_events as audit
  where audit.resource_type = 'agent_proposed_action' and audit.resource_id = pg_temp.pid(1)),
  pg_catalog.jsonb_build_object('action', 'agent.proposed_action_settled', 'member', pg_temp.a(),
    'proposal', pg_temp.pid(1), 'turn', null,
    'after', pg_catalog.jsonb_build_object(
      'conversationId', pg_temp.cnv('t1'), 'toolCallId', pg_temp.cid(1),
      'toolName', 'sourcing_run_search', 'status', 'executed', 'outcomeCode', 'run_requested')),
  'settling is audited with ids and tokens only, and names the proposal it settled');
select is((
  select pg_catalog.jsonb_build_array(message.author, message.text, message.status,
    message.turn_id = pg_temp.trn('t1'))
  from app.agent_messages as message
  where message.conversation_id = pg_temp.cnv('t1') and message.author = 'system'),
  pg_catalog.jsonb_build_array('system',
    'Proposed action ' || pg_temp.pid(1)::text || ' (sourcing_run_search) settled: executed.',
    'complete', true),
  'a token-only system note says how the proposal ended');
select is((
  select pg_catalog.count(*)::integer from app.outbox_events as event
  where event.payload_json::text like '%' || pg_temp.pid(1)::text || '%'),
  0, 'no outbox event carries the proposal');
select is((
  select conversation.last_ordinal from app.agent_conversations as conversation
  where conversation.id = pg_temp.cnv('t1')),
  (select pg_catalog.max(ordinal) from (
    select message.ordinal from app.agent_messages as message where message.conversation_id = pg_temp.cnv('t1')
    union all
    select tool_row.ordinal from app.agent_tool_calls as tool_row where tool_row.conversation_id = pg_temp.cnv('t1')
  ) as ordinals),
  'the note takes the next ordinal of the conversation');
set local role provena_web;

-- 6. Takeover after a crash, and expiry ----------------------------------------

select is(pg_temp.call('t1', 7), 'begun', 'call 7 begins');
select is(pg_temp.prop('t1', 7), 'created', 'proposal 7 is created');
select is(pg_temp.settle_proposed('t1', 7), 'settled', 'call 7 settles as proposed');
select is(pg_temp.beg(7, 7), 'begun', 'the first click begins proposal 7');
select is(pg_temp.beg(7, 73), 'in_progress', 'a click in another tab is in progress');
set local role provena_migrator;
select is(pg_temp.lapse(7), 'lapsed', 'the lease of proposal 7 lapses');
select is((select proposal.confirmed_at from app.agent_proposed_actions as proposal
  where proposal.tool_call_id = pg_temp.cid(7)) = pg_catalog.transaction_timestamp(), true,
  'the first confirmation time is the transaction''s');
set local role provena_web;
select is((pg_temp.ld(7) ->> 'status') || (pg_temp.ld(7) ->> 'canConfirm'), 'confirmingtrue',
  'after the lease the card can confirm again');
select is(pg_temp.beg(7, 73), 'begun', 'after the lease another click takes the proposal over');
select is(pg_temp.fin(7, 7), 'stale', 'the click that lost the proposal cannot settle it');
select is(pg_temp.pst(7), 'confirming', 'and the proposal is still held by the new click');
select is(pg_temp.fin(7, 73, 'failed', 'actor_forbidden', null), 'settled',
  'the new click settles it, with no result');
select is(pg_temp.pst(7), 'failed', 'the proposal failed with the code');
select is(pg_temp.beg(7, 7), 'already_settled', 'the first click''s key is no longer the proposal''s key');

select is(pg_temp.call('t1', 8), 'begun', 'call 8 begins');
select is(pg_temp.prop('t1', 8), 'created', 'proposal 8 is created');
select is(pg_temp.settle_proposed('t1', 8), 'settled', 'call 8 settles as proposed');
select is(pg_temp.beg(8, 8), 'begun', 'proposal 8 is confirming');
set local role provena_migrator;
select is(pg_temp.lapse(8), 'lapsed', 'the lease of proposal 8 lapses');
select is(pg_temp.age(8), 'aged', 'proposal 8 is two hours older');
set local role provena_web;
select is(pg_temp.beg(8, 82), 'begun',
  'a confirming proposal past its expiry is still taken over: the person did confirm in time');
select is(pg_temp.fin(8, 82, 'stale', 'not_current_version', null), 'settled', 'the executor can settle stale');
select is(pg_temp.pst(8), 'stale', 'the proposal is stale');

select is(pg_temp.call('t1', 9), 'begun', 'call 9 begins');
select is(pg_temp.prop('t1', 9), 'created', 'proposal 9 is created');
select is(pg_temp.settle_proposed('t1', 9), 'settled', 'call 9 settles as proposed');
set local role provena_migrator;
select is(pg_temp.age(9), 'aged', 'proposal 9 is two hours older');
set local role provena_web;
select is(pg_temp.beg(9, 9, pg_temp.a(), pg_catalog.repeat('0', 64)), 'expired',
  'expiry is checked before the hash');
select is(pg_temp.pst(9), 'expired', 'a pending proposal past its time becomes expired');
select is(array[pg_temp.beg(9, 9), pg_temp.beg(9, 92)], array['expired', 'expired'],
  'and stays expired for every click');
select is(pg_temp.dis(9, pg_temp.plv(9)), 'expired', 'an expired proposal cannot be dismissed');

select is(pg_temp.call('t1', 10), 'begun', 'call 10 begins');
select is(pg_temp.prop('t1', 10), 'created', 'proposal 10 is created');
select is(pg_temp.settle_proposed('t1', 10), 'settled', 'call 10 settles as proposed');
set local role provena_migrator;
select is(pg_temp.age(10), 'aged', 'proposal 10 is two hours older');
set local role provena_web;
select is(pg_temp.lo(10), 'loaded', 'an expired proposal still loads');
select is(pg_temp.ld(10) ->> 'status', 'expired', 'reading a pending proposal past its time ends it');
select is(pg_temp.pst(10), 'expired', 'the read stored the expiry');

select is(pg_temp.call('t1', 11), 'begun', 'call 11 begins');
select is(pg_temp.prop('t1', 11), 'created', 'proposal 11 is created');
select is(pg_temp.settle_proposed('t1', 11), 'settled', 'call 11 settles as proposed');
set local role provena_migrator;
select is(pg_temp.age(11), 'aged', 'proposal 11 is two hours older');
set local role provena_web;
select is(pg_temp.dis(11, pg_temp.plv(11)), 'expired', 'dismissing a pending proposal past its time expires it');
select is(pg_temp.pst(11), 'expired', 'and stores the expiry');

-- 7. Batches: leaving items out ---------------------------------------------------

select is(pg_temp.call('t1', 12), 'begun', 'call 12 begins');
select is(pg_temp.prop('t1', 12,
    '{"items": [{"key": "a", "n": 1}, {"key": "b", "n": 2}, {"key": "c", "n": 3}]}',
    'candidate_decision'), 'invalid_request', 'a candidate decision needs a tool call of that tier');
select is(pg_temp.call('t1', 13, 'candidate_decision'), 'begun', 'a candidate decision call begins');
select is(pg_temp.prop('t1', 13,
    '{"items": [{"key": "a", "n": 1}, {"key": "b", "n": 2}, {"key": "c", "n": 3}]}',
    'candidate_decision'), 'created', 'a batch proposal is created');
select is(pg_temp.settle_proposed('t1', 13), 'settled', 'call 13 settles as proposed');
select is(pg_temp.ld(13) -> 'items', '[{"key": "a"}, {"key": "b"}, {"key": "c"}]'::jsonb,
  'the card reads the item keys, in order');
select is(array[
    pg_temp.beg(13, 13, pg_temp.a(), null, '{"z"}'),
    pg_temp.beg(13, 13, pg_temp.a(), null, '{"a", "b", "c"}'),
    pg_temp.beg(13, 13, pg_temp.a(), null, '{"a", "a"}'),
    pg_temp.beg(13, 13, pg_temp.a(), null, '{"A"}')],
  pg_catalog.array_fill('invalid_request'::text, array[4]),
  'an unknown, duplicated or malformed excluded key, or excluding every item, is refused');
select is(pg_temp.pst(13), 'pending', 'a refused click leaves the proposal pending');
select is((
  select pg_catalog.jsonb_build_array(begun.outcome, begun.confirmed_payload_json -> 'items')
  from private.begin_agent_proposed_action(pg_temp.a(), pg_temp.au(pg_temp.a()),
    pg_temp.pid(13), pg_temp.sha(13), '{"b"}', pg_temp.key(13)) as begun),
  pg_catalog.jsonb_build_array('begun', '[{"key": "a", "n": 1}, {"key": "c", "n": 3}]'::jsonb),
  'the payload to execute leaves the excluded item out');
select is(pg_temp.ld(13) -> 'excludedItemKeys', '["b"]'::jsonb, 'the card reads the excluded keys');
set local role provena_migrator;
select is(pg_temp.lapse(13), 'lapsed', 'the lease of proposal 13 lapses');
set local role provena_web;
select is(array[
    pg_temp.beg(13, 131, pg_temp.a(), null, '{}'),
    pg_temp.beg(13, 131, pg_temp.a(), null, '{"c"}'),
    pg_temp.beg(13, 131, pg_temp.a(), null, '{"b", "c"}')],
  pg_catalog.array_fill('invalid_request'::text, array[3]),
  'a takeover cannot change what the first click confirmed');
select is(pg_temp.beg(13, 131, pg_temp.a(), null, '{"b"}'), 'begun',
  'a takeover with the same excluded items finishes it');
select is(pg_temp.fin(13, 131, 'partially_executed', 'items_partly_done', '{"done": 1}'), 'settled',
  'a batch can settle as partially executed');
select is(pg_temp.pst(13), 'partially_executed', 'the proposal is partially executed');

select is(pg_temp.call('t1', 14), 'begun', 'call 14 begins');
select is(pg_temp.prop('t1', 14), 'created', 'proposal 14 is created');
select is(pg_temp.settle_proposed('t1', 14), 'settled', 'call 14 settles as proposed');
select is(pg_temp.beg(14, 14), 'begun', 'proposal 14 is confirmed with key 14');
select is(pg_temp.beg(14, 14), 'in_progress', 'the same key again, while live, is in progress');
select is(pg_temp.fin(14, 14), 'settled', 'proposal 14 settles');
select is(pg_temp.call('t1', 15), 'begun', 'call 15 begins');
select is(pg_temp.prop('t1', 15), 'created', 'proposal 15 is created');
select is(pg_temp.settle_proposed('t1', 15), 'settled', 'call 15 settles as proposed');
select is(pg_temp.beg(15, 1), 'invalid_request',
  'a confirm key that belongs to another proposal is refused');

-- 8. Dismiss ---------------------------------------------------------------------

select is(pg_temp.dis(15, pg_temp.plv(15), pg_temp.b()), 'actor_forbidden', 'only the owner dismisses');
select is(pg_temp.dis(15, pg_temp.plv(15) + 5), 'conflict', 'a stale lock version is a conflict');
select is(pg_temp.dis(15, -1), 'invalid_request', 'a negative lock version is refused');
select is((select outcome from private.dismiss_agent_proposed_action(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_catalog.gen_random_uuid(), 0, pg_catalog.gen_random_uuid())),
  'not_found', 'an unknown proposal is not found when dismissing');
select is(pg_temp.dis(15, pg_temp.plv(15)), 'dismissed', 'the owner dismisses a pending proposal');
select is(pg_temp.dis(15, pg_temp.plv(15)), 'already_settled', 'dismissing twice is already settled');
select is(pg_temp.beg(15, 15), 'already_settled', 'a dismissed proposal cannot be confirmed');
select is(pg_temp.pst(15), 'dismissed', 'the proposal is dismissed');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_object('action', audit.action,
    'proposal', audit.agent_proposed_action_id, 'after', audit.after_json)
  from app.audit_events as audit
  where audit.resource_type = 'agent_proposed_action' and audit.resource_id = pg_temp.pid(15)),
  pg_catalog.jsonb_build_object('action', 'agent.proposed_action_dismissed',
    'proposal', null,
    'after', pg_catalog.jsonb_build_object('conversationId', pg_temp.cnv('t1'),
      'toolCallId', pg_temp.cid(15), 'toolName', 'sourcing_run_search')),
  'dismissing is audited with ids only and leaves the proposal column to resource_id');
set local role provena_web;

-- 9. Reading the card -------------------------------------------------------------

select is(pg_temp.call('t2', 16), 'begun', 'call 16 begins in the second chat');
select is(pg_temp.prop('t2', 16), 'created', 'proposal 16 is created in the second chat');
select is(pg_temp.settle_proposed('t2', 16), 'settled', 'call 16 settles as proposed');
select is(pg_temp.lo(16, pg_temp.b()), 'not_found', 'a private chat''s proposal is not found for another Member');
select is(pg_temp.lo(16, pg_temp.r()), 'actor_forbidden', 'a revoked Member cannot read it');
select is((
  select pg_catalog.array_agg(key order by key)
  from pg_catalog.jsonb_object_keys(pg_temp.ld(16)) as key),
  array['canConfirm', 'conversationId', 'excludedItemKeys', 'expiresAt', 'items', 'lockVersion',
    'outcomeCode', 'payloadSha256', 'proposalId', 'result', 'serverNow', 'status', 'tier',
    'toolCallId', 'toolName', 'toolVersion', 'turnId'],
  'the card state has exactly these keys and never the payload or display');
select is((select pg_catalog.jsonb_build_array(state ->> 'turnId' = pg_temp.trn('t2')::text,
    state ->> 'toolCallId' = pg_temp.cid(16)::text)
  from (select pg_temp.ld(16) as state) as loaded),
  pg_catalog.jsonb_build_array(true, true),
  'the card state names the turn and tool call the proposal row was written under');
select is((
  select pg_catalog.jsonb_build_array(state ->> 'status', state ->> 'canConfirm',
    state ->> 'payloadSha256' = pg_temp.sha(16), state ->> 'lockVersion',
    (state ->> 'expiresAt')::timestamptz - (state ->> 'serverNow')::timestamptz)
  from (select pg_temp.ld(16) as state) as loaded),
  pg_catalog.jsonb_build_array('pending', 'true', true, '0', '00:30:00'::interval),
  'the owner reads a pending proposal with 30 minutes left on the database clock');

set local role provena_migrator;
update app.agent_conversations set visibility = 'link' where id = pg_temp.cnv('t2');
set local role provena_web;
select is(pg_temp.lo(16, pg_temp.b()), 'loaded', 'on a link chat any active Member can read it');
select is(pg_temp.ld(16, pg_temp.b()) ->> 'canConfirm', 'false', 'but cannot confirm');
select is((select pg_catalog.jsonb_build_array(
    state ?| array['payload', 'payloadJson', 'display', 'displayJson', 'bindings'],
    state ->> 'turnId' = pg_temp.trn('t2')::text)
  from (select pg_temp.ld(16, pg_temp.b()) as state) as loaded),
  pg_catalog.jsonb_build_array(false, true),
  'a link chat''s reader gets the proposal''s turn and never its payload, display or bindings');
select is(pg_temp.beg(16, 1, pg_temp.b()), 'actor_forbidden', 'and the door refuses their confirm');
select is(pg_temp.dis(16, 0, pg_temp.b()), 'actor_forbidden', 'and their dismiss');
select is(pg_temp.lo(16, pg_temp.r()), 'actor_forbidden', 'a revoked Member still cannot read a link chat');

-- 10. A stopped or interrupted turn, and an archived chat ------------------------------

select is(pg_temp.cap('t3', pg_temp.a(), null, 'A third chat'), 'started', 'A starts a third chat');
select is(pg_temp.call('t3', 17), 'begun', 'call 17 begins');
select is(pg_temp.prop('t3', 17), 'created', 'proposal 17 is created but its call never settles');
select is(pg_temp.call('t3', 18), 'begun', 'call 18 begins');
select is(pg_temp.prop('t3', 18), 'created', 'proposal 18 is created');
select is(pg_temp.settle_proposed('t3', 18), 'settled', 'call 18 settles as proposed before the stop');
select is((select outcome from private.stop_agent_turn(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t3'), pg_catalog.gen_random_uuid())),
  'stopped', 'the owner stops the turn');
select is(pg_temp.pst(17), 'cancelled', 'a proposal whose call never settled is cancelled with the call');
select is(pg_temp.pst(18), 'pending', 'a proposal already shown on a card survives the stop');
set local role provena_migrator;
select is((select proposal.outcome_code from app.agent_proposed_actions as proposal
  where proposal.tool_call_id = pg_temp.cid(17)), 'turn_stopped', 'the cancellation says why');
set local role provena_web;
select is(pg_temp.beg(17, 17), 'already_settled', 'a proposal of a call that was cancelled before it settled is not confirmable');

select is((select outcome from private.archive_agent_conversation(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.cnv('t3'),
    pg_temp.lv(pg_temp.cnv('t3')),
    pg_catalog.gen_random_uuid())),
  'archived', 'the owner archives the third chat');
select is(pg_temp.beg(18, 18), 'conversation_archived', 'a proposal in an archived chat cannot be confirmed');
select is(pg_temp.pst(18), 'pending', 'and stays pending');
select is(pg_temp.ld(18) ->> 'canConfirm', 'false', 'the card cannot confirm in an archived chat');

select is(pg_temp.cap('t4', pg_temp.a(), null, 'A fourth chat'), 'started', 'A starts a fourth chat');
select is(pg_temp.call('t4', 19), 'begun', 'call 19 begins');
select is(pg_temp.prop('t4', 19), 'created', 'proposal 19 is created');
set local role provena_migrator;
update app.agent_turns set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = pg_temp.trn('t4');
set local role provena_web;
select is(pg_temp.cap('t4b', pg_temp.a(), pg_temp.cnv('t4'), 'Another message'), 'started',
  'the next request interrupts the turn whose lease passed');
select is(pg_temp.pst(19), 'cancelled', 'an interruption cancels a proposal whose call never settled');
set local role provena_migrator;
select is((select proposal.outcome_code from app.agent_proposed_actions as proposal
  where proposal.tool_call_id = pg_temp.cid(19)), 'turn_interrupted', 'the cancellation says it was an interruption');
set local role provena_web;

-- 11. Personal data stays out of every record ------------------------------------------

select is(pg_temp.call('tb', 20), 'begun', 'call 20 begins in B''s chat');
select is(pg_temp.prop('tb', 20, '{"roleId": "00000000-0000-4000-8000-000000027931", "note": "CANARY-PAYLOAD"}',
    'spend', '{"title": "CANARY-DISPLAY"}'), 'created', 'a proposal with canary text is created');
select is(pg_temp.settle_proposed('tb', 20), 'settled', 'call 20 settles as proposed');
select is(pg_temp.beg(20, 20, pg_temp.b()), 'begun', 'proposal 20 begins');
select is(pg_temp.fin(20, 20, 'executed', 'run_requested', '{"runId": "r1"}', pg_temp.b()), 'settled', 'proposal 20 settles');
set local role provena_migrator;
select is((
  select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.after_json::text like '%CANARY%' or audit.before_json::text like '%CANARY%'),
  0, 'no audit row holds payload or display text');
select is((
  select pg_catalog.count(*)::integer from app.agent_messages as message
  where message.text like '%CANARY%'),
  0, 'no message holds payload or display text');
select is((
  select pg_catalog.count(*)::integer from app.outbox_events as event
  where event.payload_json::text like '%CANARY%'),
  0, 'no outbox event holds payload or display text');
select ok(exists (
  select 1 from app.agent_proposed_actions as proposal
  where proposal.tool_call_id = pg_temp.cid(20)
    and proposal.payload_json::text like '%CANARY-PAYLOAD%'
    and proposal.display_json::text like '%CANARY-DISPLAY%'),
  'the text lives in the proposal row alone');

-- 12. The table's own checks hold when a migrator writes directly ---------------------

set local role provena_migrator;
select throws_ok($$
  update app.agent_proposed_actions set payload_json = '[1]'
  where tool_call_id = (select id from app.agent_tool_calls where provider_call_id = 'call-16')
$$, '23514', null, 'a payload is an object');
select throws_ok($$
  update app.agent_proposed_actions set tier = 'read'
  where tool_call_id = (select id from app.agent_tool_calls where provider_call_id = 'call-16')
$$, '23514', null, 'a proposal has a confirm tier');
select throws_ok($$
  update app.agent_proposed_actions set status = 'confirming'
  where tool_call_id = (select id from app.agent_tool_calls where provider_call_id = 'call-16')
$$, '23514', null, 'a confirming proposal holds a key, a Member and a lease');
select throws_ok($$
  update app.agent_proposed_actions set status = 'executed', settled_at = pg_catalog.transaction_timestamp()
  where tool_call_id = (select id from app.agent_tool_calls where provider_call_id = 'call-16')
$$, '23514', null, 'an executed proposal needs a confirmation and an outcome code');
select throws_ok($$
  update app.agent_proposed_actions set payload_sha256 = 'abc'
  where tool_call_id = (select id from app.agent_tool_calls where provider_call_id = 'call-16')
$$, '23514', null, 'the hash is 64 hexadecimal characters');
select throws_ok($$
  update app.agent_tool_calls set status = 'proposed', result_kind = 'sourcing_run_proposal',
    result_json = '{}', model_result_json = '{}', completed_at = pg_catalog.transaction_timestamp()
  where provider_call_id = 'call-2'
$$, '23514', null, 'a proposed tool call names its proposal');

-- 13. Direct writes are refused ----------------------------------------------------------

set local role provena_web;
select ok(pg_temp.denied('select * from app.agent_proposed_actions'),
  'the web runtime cannot read the table');
select ok(pg_temp.denied('update app.agent_proposed_actions set status = ''executed'''),
  'the web runtime cannot write the table');
set local role provena_worker;
select ok(pg_temp.denied(pg_catalog.format(
    'select * from private.begin_agent_proposed_action(%L, %L, %L, %L, %L, %L)',
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.pid(20), pg_temp.sha(20), '{}', pg_temp.key(99))),
  'the worker runtime cannot confirm');
set local role provena_backup;
select ok((select pg_catalog.count(*) from app.agent_proposed_actions) > 0,
  'the backup role reads the rows through its policy');
set local role provena_migrator;

-- 14. Finding the search a confirmation already requested ------------------------------

-- Role One gets an approved Role Brain and an approved plan, as a real search
-- needs, and Member A requests an Exa search under a key, as a first confirm
-- would have.
reset role;
create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002798' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.find(
  m uuid, role uuid, strategy uuid, key text
) returns text language sql as $$
  select found.outcome
  from private.find_requested_sourcing_run(m, pg_temp.au(m), $2, $3, $4) as found
$$;

set local role provena_migrator;
insert into app.role_brains (id, role_id) values (pg_temp.fid(1), pg_temp.role1());
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (pg_temp.fid(2), pg_temp.fid(1), 1, 'human_edit'::app.brain_version_source, 1,
  'proposal-find-brain', '{}'::jsonb, pg_temp.a());
update app.role_brains
set current_version_id = pg_temp.fid(2), latest_approved_version_id = pg_temp.fid(2)
where id = pg_temp.fid(1);
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (pg_temp.fid(3), pg_temp.role1(), pg_temp.fid(4), pg_temp.fid(4));
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id,
  prompt_text, query_plan_json
) values (
  pg_temp.fid(4), pg_temp.fid(3), 1, 'human_edit'::app.strategy_version_source,
  pg_temp.fid(2),
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Synthetic proposal find fixture.',
  pg_temp.a(), 'Senior engineers who worked at Acme.',
  '{"schemaVersion":1,"variants":[{"query":"senior engineer formerly at Acme","numResults":10},{"query":"staff engineer Acme alumni","numResults":10}]}'::jsonb);

set local role provena_web;

select is(pg_temp.find(pg_temp.a(), pg_temp.role1(), pg_temp.fid(3), 'proposal-find-1'),
  'not_found', 'no search is found before one was requested');

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.role1(), pg_temp.fid(4), 0, 100,
  null, 'proposal-find-1', pg_catalog.gen_random_uuid(), 50, null, null,
  current_date, pg_temp.fid(3), 'exa_search', null, null
) \gset first_

select is(:'first_outcome'::text, 'created', 'the first attempt started the search');

select is((
  select pg_catalog.concat_ws(':', found.outcome, (found.run_id = :'first_run_id'::uuid)::text,
    (found.job_id = :'first_job_id'::uuid)::text, found.run_number::text,
    (found.role_id = pg_temp.role1())::text,
    (found.company_id = '00000000-0000-4000-8000-000000027921'::uuid)::text)
  from private.find_requested_sourcing_run(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.role1(), pg_temp.fid(3),
    'proposal-find-1') as found),
  'found:true:true:1:true:true',
  'the takeover finds the run, its job, its number and its Role and Company');

select is(pg_temp.find(pg_temp.b(), pg_temp.role1(), pg_temp.fid(3), 'proposal-find-1'),
  'not_found', 'another Member does not find a search they did not request');
select is(pg_temp.find(pg_temp.a(), '00000000-0000-4000-8000-000000027932', pg_temp.fid(3), 'proposal-find-1'),
  'not_found', 'the search is found for its own Role only');
select is(pg_temp.find(pg_temp.a(), pg_temp.role1(), pg_temp.fid(99), 'proposal-find-1'),
  'not_found', 'the search is found for its own thread only');
select is(pg_temp.find(pg_temp.a(), pg_temp.role1(), pg_temp.fid(3), 'proposal-find-2'),
  'not_found', 'another key finds nothing');
select is(pg_temp.find(pg_temp.r(), pg_temp.role1(), pg_temp.fid(3), 'proposal-find-1'),
  'actor_forbidden', 'a revoked Member is refused');
select is(pg_temp.find(pg_temp.a(), pg_temp.role1(), pg_temp.fid(3), ''),
  'invalid_request', 'an empty key is invalid');
select is(pg_temp.find(pg_temp.a(), pg_temp.role1(), null, 'proposal-find-1'),
  'invalid_request', 'a missing thread is invalid');
select is(pg_temp.find(pg_temp.a(), pg_temp.role1(), pg_temp.fid(3), pg_catalog.repeat('k', 201)),
  'invalid_request', 'a key over 200 characters is invalid');

-- The world moves on after the first attempt: the request door now refuses the
-- same request, and the lookup still answers with the run it made.
set local role provena_migrator;
update app.strategies
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.a()
where id = pg_temp.fid(3);
update app.role_brains set latest_approved_version_id = null
where id = pg_temp.fid(1);
update app.idempotency_records
set started_at = pg_catalog.transaction_timestamp() - interval '25 hours',
  expires_at = pg_catalog.transaction_timestamp() - interval '1 hour'
where scope = 'sourcing_run:' || pg_temp.role1()::text and idempotency_key = 'proposal-find-1';
set local role provena_web;

select is((
  select retried.outcome
  from private.request_sourcing_run(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.role1(), pg_temp.fid(4), 0, 100,
    null, 'proposal-find-1', pg_catalog.gen_random_uuid(), 50, null, null,
    current_date, pg_temp.fid(3), 'exa_search', null, null
  ) as retried),
  'thread_archived', 'the request door refuses the repeat once the thread is archived');
select is(pg_temp.find(pg_temp.a(), pg_temp.role1(), pg_temp.fid(3), 'proposal-find-1'),
  'found', 'the lookup still finds the run after the thread was archived, the brain unapproved and the key expired');
set local role provena_migrator;
select is((
  select pg_catalog.count(*)::integer from app.sourcing_runs
  where role_id = pg_temp.role1()),
  1, 'looking never started another search');

select * from finish();
rollback;
