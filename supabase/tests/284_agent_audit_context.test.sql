-- PRO-580: the agent turn, tool call and proposal on the audit trail. The three
-- columns and their keys, the stamp trigger with every context it accepts or
-- rejects, the settle door that names its proposal, the turn audit read and the
-- decision context version 4 validator.
begin;

select plan(127);

-- Fixture ids: 284xx. Auth users 01-03, Members 11-13 (A owns the chats, B is a
-- second active Member, R is revoked), Company 21, Role 31, prompt 41.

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

-- Proposal ids and hashes by number, copied while running as the table owner.
create temporary table prop_ids (
  n integer not null,
  id uuid not null,
  sha text not null
) on commit drop;
grant all on prop_ids to provena_web, provena_migrator;

create function pg_temp.au(m uuid) returns uuid language sql immutable as $$
  select case m
    when '00000000-0000-4000-8000-000000028411'::uuid then '00000000-0000-4000-8000-000000028401'::uuid
    when '00000000-0000-4000-8000-000000028412'::uuid then '00000000-0000-4000-8000-000000028402'::uuid
    else '00000000-0000-4000-8000-000000028403'::uuid
  end
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028411'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028412'::uuid $$;
create function pg_temp.r() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028413'::uuid $$;
create function pg_temp.role1() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028431'::uuid $$;
create function pg_temp.company1() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028421'::uuid $$;
create function pg_temp.trn(label text) returns uuid language sql stable as $$
  select turn_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.cnv(label text) returns uuid language sql stable as $$
  select conversation_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.tok(label text) returns uuid language sql stable as $$
  select runner_token from req where req.label = $1 and outcome = 'started' order by ctid limit 1
$$;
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
  select ('00000000-0000-4000-8000-0000002845' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.key(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002846' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.pid(n integer) returns uuid language sql stable as $$
  select id from prop_ids where prop_ids.n = $1 $$;
create function pg_temp.sha(n integer) returns text language sql stable as $$
  select sha from prop_ids where prop_ids.n = $1 $$;
-- The actor of a labelled turn.
create function pg_temp.who(label text) returns uuid language sql stable as $$
  select actor from req where req.label = $1 order by ctid limit 1 $$;
-- Begins call n of a turn as a tool of the given tier.
create function pg_temp.call(label text, n integer, tier text default 'internal_edit')
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'call-' || $2, 'sourcing_run_search', 1, $3, 'none', '{"roleId": "x"}')
$$;
-- Settles call n as the runner would, with the given status.
create function pg_temp.done(label text, n integer, status text default 'ok')
returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), $3, case when $3 = 'ok' then null else 'tool_failed' end,
    case when $3 = 'ok' then 'sourcing_run_proposal' end,
    case when $3 = 'ok' then '{"status": "ok"}'::jsonb end,
    case when $3 = 'ok' then '{"status": "ok"}'::jsonb end, null)
$$;
create function pg_temp.std() returns jsonb language sql immutable as $$
  select '{"roleId": "00000000-0000-4000-8000-000000028431", "strategyId": "x", "n": 1}'::jsonb $$;
create function pg_temp.prop(label text, n integer) returns text language sql as $$
  select outcome from private.create_agent_proposed_action(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'spend', pg_temp.std(), '{"title": "Run"}', '[]')
$$;
create function pg_temp.settle_proposed(label text, n integer) returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'proposed', null, 'sourcing_run_proposal',
    pg_catalog.jsonb_build_object('status', 'proposed', 'proposalId', pg_temp.pid($2), 'data', '{}'::jsonb),
    pg_catalog.jsonb_build_object('proposalId', pg_temp.pid($2), 'status', 'proposed'), null)
$$;
create function pg_temp.beg(n integer, k integer default 1, m uuid default null)
returns text language sql as $$
  select outcome from private.begin_agent_proposed_action(
    coalesce($3, pg_temp.a()), pg_temp.au(coalesce($3, pg_temp.a())), pg_temp.pid($1),
    pg_temp.sha($1), '{}', pg_temp.key($2))
$$;
create function pg_temp.fin(n integer, k integer default 1) returns text language sql as $$
  select outcome from private.settle_agent_proposed_action(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.pid($1), pg_temp.key($2),
    'executed', 'run_requested', '{"runId": "r1"}', pg_catalog.gen_random_uuid())
$$;
create function pg_temp.dis(n integer) returns text language plpgsql as $$
declare
  version_value bigint;
begin
  select (loaded.proposal_json ->> 'lockVersion')::bigint into version_value
  from private.load_agent_proposed_action(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.pid($1)) as loaded;
  return (select outcome from private.dismiss_agent_proposed_action(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.pid($1), version_value,
    pg_catalog.gen_random_uuid()));
end
$$;

-- The conversation's lock version, read through the head door.
create function pg_temp.lv(conv uuid, m uuid) returns bigint language sql as $$
  select (head.conversation_json ->> 'lockVersion')::bigint
  from private.load_agent_conversation_head($2, pg_temp.au($2), $1) as head
$$;

-- Contexts, as the web host would build them.
create function pg_temp.tctx(label text, n integer, token uuid default null)
returns text language sql stable as $$
  select pg_catalog.jsonb_build_object('v', 1, 'kind', 'turn', 'turnId', pg_temp.trn($1),
    'toolCallId', pg_temp.cid($2), 'runnerToken', coalesce($3, pg_temp.tok($1)))::text
$$;
create function pg_temp.pctx(n integer, k integer) returns text language sql stable as $$
  select pg_catalog.jsonb_build_object('v', 1, 'kind', 'proposal',
    'proposedActionId', pg_temp.pid($1), 'confirmKey', pg_temp.key($2))::text
$$;

-- Renames a conversation as the agent would, under a context (null: none) that
-- is set only for this call, and returns the door's outcome.
create function pg_temp.ren(ctx text, conv uuid, title text, m uuid default null)
returns text language plpgsql as $$
declare
  previous text := pg_catalog.current_setting('provena.agent_context', true);
  actor uuid := coalesce($4, pg_temp.a());
  result text;
begin
  if $1 is not null then
    perform pg_catalog.set_config('provena.agent_context', $1, true);
  end if;
  select outcome into result from private.rename_agent_conversation(
    actor, pg_temp.au(actor), $2, pg_temp.lv($2, actor), $3, 'agent',
    pg_catalog.gen_random_uuid());
  perform pg_catalog.set_config('provena.agent_context', coalesce(previous, ''), true);
  return result;
end
$$;
-- Requests a sourcing search as the confirmation of a proposal would, through the
-- real door the sourcing executor calls, under a context set only for this call.
create function pg_temp.run(ctx text, key text) returns text language plpgsql as $$
declare
  previous text := pg_catalog.current_setting('provena.agent_context', true);
  result text;
begin
  perform pg_catalog.set_config('provena.agent_context', $1, true);
  select outcome into result from private.request_sourcing_run(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.role1(),
    '00000000-0000-4000-8000-000000028473'::uuid, 0, 100, null::jsonb, $2,
    pg_catalog.gen_random_uuid(), 50, null::bigint, null::uuid,
    current_date, '00000000-0000-4000-8000-000000028472'::uuid,
    'exa_search'::text, null::bigint, null::integer);
  perform pg_catalog.set_config('provena.agent_context', coalesce(previous, ''), true);
  return result;
end
$$;
create function pg_temp.focus(ctx text, conv uuid) returns text language plpgsql as $$
declare
  previous text := pg_catalog.current_setting('provena.agent_context', true);
  result text;
begin
  perform pg_catalog.set_config('provena.agent_context', $1, true);
  select outcome into result from private.set_agent_conversation_focus(
    pg_temp.a(), pg_temp.au(pg_temp.a()), $2, pg_temp.lv($2, pg_temp.a()),
    pg_temp.company1(), pg_temp.role1(), 'agent', pg_catalog.gen_random_uuid());
  perform pg_catalog.set_config('provena.agent_context', coalesce(previous, ''), true);
  return result;
end
$$;
-- Writes one audit row directly, as a door would, under an optional context.
create function pg_temp.ins(
  label text, ctx text, kind text, turn uuid, call uuid, proposal uuid,
  occurred timestamptz default null
) returns text language plpgsql as $$
declare
  previous text := pg_catalog.current_setting('provena.agent_context', true);
begin
  if $2 is not null then
    perform pg_catalog.set_config('provena.agent_context', $2, true);
  end if;
  insert into app.audit_events (
    action, resource_type, actor_kind, member_id, agent_turn_id, agent_tool_call_id,
    agent_proposed_action_id, occurred_at
  ) values (
    $1, 'pgtap', $3::app.actor_kind, case when $3 = 'member' then pg_temp.a() end,
    $4, $5, $6, coalesce($7, pg_catalog.transaction_timestamp()));
  perform pg_catalog.set_config('provena.agent_context', coalesce(previous, ''), true);
  return 'inserted';
end
$$;
-- What an audit row of a label carries.
create function pg_temp.cols(label text) returns jsonb language sql as $$
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id)
  from app.audit_events as audit where audit.action = $1
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113231000'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous ledger floor: the web minimum moves in code, not in the ledger');

select has_function('private', 'stamp_audit_agent_context', array[]::text[],
  'the stamp trigger function exists');
select has_function('private', 'load_agent_turn_audit', array['uuid','uuid','uuid'],
  'load_agent_turn_audit exists');
select has_function('private', 'review_decision_context_v4_valid', array['jsonb'],
  'the version 4 validator exists');

select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    attribute_row.attname, attribute_row.atttypid::pg_catalog.regtype::text,
    attribute_row.attnotnull) order by attribute_row.attname collate pg_catalog."C")
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.audit_events'::pg_catalog.regclass
    and attribute_row.attname like 'agent\_%'
    and not attribute_row.attisdropped),
  '[["agent_proposed_action_id", "uuid", false], ["agent_tool_call_id", "uuid", false], ["agent_turn_id", "uuid", false]]'::jsonb,
  'the audit trail gains three nullable uuid columns');
select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    constraint_row.conname, pg_catalog.pg_get_constraintdef(constraint_row.oid),
    constraint_row.convalidated) order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.audit_events'::pg_catalog.regclass
    and constraint_row.contype = 'f'
    and constraint_row.conname like 'audit\_events\_agent\_%'),
  '[["audit_events_agent_proposed_action_fkey", "FOREIGN KEY (agent_proposed_action_id) REFERENCES app.agent_proposed_actions(id) ON DELETE RESTRICT", true],
    ["audit_events_agent_tool_call_fkey", "FOREIGN KEY (agent_tool_call_id, agent_turn_id) REFERENCES app.agent_tool_calls(id, turn_id) ON DELETE RESTRICT", true],
    ["audit_events_agent_turn_fkey", "FOREIGN KEY (agent_turn_id) REFERENCES app.agent_turns(id) ON DELETE RESTRICT", true]]'::jsonb,
  'the three columns are validated restricting foreign keys, and the tool call is tied to its own turn');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'agent_tool_calls_id_turn_key'
    and constraint_row.contype = 'u'
    and constraint_row.conrelid = 'app.agent_tool_calls'::pg_catalog.regclass
    and constraint_row.conkey = (
      select pg_catalog.array_agg(attribute_row.attnum order by wanted.ordinality)
      from pg_catalog.unnest(array['id', 'turn_id']) with ordinality as wanted(name, ordinality)
      inner join pg_catalog.pg_attribute as attribute_row
        on attribute_row.attrelid = 'app.agent_tool_calls'::pg_catalog.regclass
        and attribute_row.attname = wanted.name)),
  'a tool call has a unique (id, turn_id) key for the composite foreign key');
select ok((select constraint_row.convalidated from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'audit_events_agent_shape_check'
    and constraint_row.conrelid = 'app.audit_events'::pg_catalog.regclass),
  'the shape check exists and is validated');
select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    index_row.indexname, index_row.indexdef like '%WHERE (agent\_%\_id IS NOT NULL)'
    ) order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'audit_events'
    and index_row.indexname like 'audit\_events\_agent\_%'),
  '[["audit_events_agent_proposal_idx", true], ["audit_events_agent_turn_idx", true]]'::jsonb,
  'both lookups are partial indexes over the rows that carry the column');
select ok(exists (select 1 from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.audit_events'::pg_catalog.regclass
    and trigger_row.tgname = 'audit_events_agent_context'
    and not trigger_row.tgisinternal
    and trigger_row.tgfoid = 'private.stamp_audit_agent_context()'::pg_catalog.regprocedure
    and (trigger_row.tgtype & 1) = 1
    and (trigger_row.tgtype & 2) = 2
    and (trigger_row.tgtype & 4) = 4),
  'the stamp runs before insert, for each row');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_backup'), ('provena_release_operator'))
    as runtime_role(role_name)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('stamp_audit_agent_context', 'review_decision_context_v4_valid')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')),
  0, 'no runtime role can execute the stamp or the version 4 validator');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('provena_backup', false),
    ('provena_release_operator', false)) as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('load_agent_turn_audit', 'settle_agent_proposed_action')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'the turn audit read and the recreated settle door are executable by the web runtime and no other role');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_release_operator')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.audit_events'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'no runtime or browser role gained a privilege on the audit trail');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.audit_events'::pg_catalog.regclass),
  array['audit_events_backup_select'], 'only the backup read policy exists on the audit trail');

-- 2. Fixtures ----------------------------------------------------------------

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000028401'),
  ('00000000-0000-4000-8000-000000028402'),
  ('00000000-0000-4000-8000-000000028403');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000028411', '00000000-0000-4000-8000-000000028401', 'audit-a@example.test', 'Audit A'),
  ('00000000-0000-4000-8000-000000028412', '00000000-0000-4000-8000-000000028402', 'audit-b@example.test', 'Audit B'),
  ('00000000-0000-4000-8000-000000028413', '00000000-0000-4000-8000-000000028403', 'audit-r@example.test', 'Audit R');
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028413';
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028421', 'Audit Co', 'audit-co', 'UTC', '00000000-0000-4000-8000-000000028411');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028431', '00000000-0000-4000-8000-000000028421', 'Audit Role', 'active', 'UTC', '00000000-0000-4000-8000-000000028411');
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000028441', 'agent_chat_turn', 144, 'pgtap-provider',
  'pgtap-model', 'pgTAP audit prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-audit');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028441';

set local role provena_web;
select is(pg_temp.cap('t1', pg_temp.a(), 'The main chat'), 'started', 'A starts the main chat');
select is(pg_temp.cap('t2', pg_temp.a(), 'A chat whose turn will finish'), 'started', 'A starts a second chat');
select is(pg_temp.cap('t3', pg_temp.a(), 'A chat whose turn will be stopped'), 'started', 'A starts a third chat');
select is(pg_temp.cap('tb', pg_temp.b(), 'B chat'), 'started', 'B starts a chat of their own');

select is(array[
    pg_temp.call('t1', 1), pg_temp.call('t1', 2), pg_temp.call('t1', 3, 'spend'),
    pg_temp.call('t1', 4, 'spend'), pg_temp.call('t1', 5), pg_temp.call('t1', 9),
    pg_temp.call('t2', 6), pg_temp.call('t3', 7), pg_temp.call('tb', 8)],
  pg_catalog.array_fill('begun'::text, array[9]),
  'a tool call begins in each turn');

-- 3. Without a context nothing changes -------------------------------------------

select is(pg_temp.ren(null, pg_temp.cnv('t1'), 'Plain rename'), 'renamed',
  'a door with no context renames the conversation');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id, audit.actor_kind::text, audit.member_id)
  from app.audit_events as audit
  where audit.action = 'agent.conversation_renamed' and audit.resource_id = pg_temp.cnv('t1')),
  pg_catalog.jsonb_build_array(null, null, null, 'member', pg_temp.a()),
  'its audit row carries no agent column');
set local role provena_web;

select is(pg_temp.ren('', pg_temp.cnv('t1'), 'Empty context rename'), 'renamed',
  'an empty context, as a finished transaction leaves behind, is as good as none');
set local role provena_migrator;
select is((
  select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action = 'agent.conversation_renamed' and audit.resource_id = pg_temp.cnv('t1')
    and audit.agent_turn_id is null and audit.agent_tool_call_id is null
    and audit.agent_proposed_action_id is null),
  2, 'both rows stay unstamped');

select is(pg_temp.ins('pgtap.explicit', null, 'member', pg_temp.trn('t1'), pg_temp.cid(1), null),
  'inserted', 'explicit values with no context are accepted as a door or a restore wrote them');
select is(pg_temp.cols('pgtap.explicit'),
  pg_catalog.jsonb_build_array(pg_temp.trn('t1'), pg_temp.cid(1), null),
  'and kept as written');
select throws_ok($$select pg_temp.ins('pgtap.mismatch', null, 'member', pg_temp.trn('t1'), pg_temp.cid(6), null)$$,
  '23503', 'insert or update on table "audit_events" violates foreign key constraint "audit_events_agent_tool_call_fkey"',
  'a tool call of another turn is refused by the composite foreign key');
select throws_ok($$select pg_temp.ins('pgtap.noturn', null, 'member', null, pg_temp.cid(1), null)$$,
  '23514', 'new row for relation "audit_events" violates check constraint "audit_events_agent_shape_check"',
  'a tool call without its turn is refused by the shape check');
select throws_ok($$select pg_temp.ins('pgtap.system', null, 'system', pg_temp.trn('t1'), null, null)$$,
  '23514', 'new row for relation "audit_events" violates check constraint "audit_events_agent_shape_check"',
  'a turn on a row no Member acted is refused by the shape check');
set local role provena_web;

-- 4. A turn context stamps what its tool call writes -----------------------------

select is(pg_temp.ren(pg_temp.tctx('t1', 1), pg_temp.cnv('t1'), 'Agent rename'), 'renamed',
  'a tool call renames the conversation under its context');
select is(pg_temp.focus(pg_temp.tctx('t1', 2), pg_temp.cnv('t1')), 'focused',
  'another tool call of the turn sets the focus under its context');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id, audit.actor_kind::text, audit.member_id)
  from app.audit_events as audit
  where audit.action = 'agent.conversation_renamed' and audit.resource_id = pg_temp.cnv('t1')
    and audit.agent_turn_id is not null),
  pg_catalog.jsonb_build_array(pg_temp.trn('t1'), pg_temp.cid(1), null, 'member', pg_temp.a()),
  'the rename row carries the turn and the call, and its actor is still the Member');
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id, audit.actor_kind::text, audit.member_id)
  from app.audit_events as audit
  where audit.action = 'agent.conversation_focus_set' and audit.resource_id = pg_temp.cnv('t1')),
  pg_catalog.jsonb_build_array(pg_temp.trn('t1'), pg_temp.cid(2), null, 'member', pg_temp.a()),
  'so does the focus row, with its own call');
select is(pg_temp.ins('pgtap.system_under', pg_temp.tctx('t1', 1), 'system', null, null, null),
  'inserted', 'a row no Member acted is accepted under a context');
select is(pg_temp.cols('pgtap.system_under'), pg_catalog.jsonb_build_array(null, null, null),
  'and left unstamped');
select is(pg_temp.ins('pgtap.stamped_same', pg_temp.tctx('t1', 1), 'member', pg_temp.trn('t1'), pg_temp.cid(1), null),
  'inserted', 'explicit values that agree with the context are accepted');
select is(pg_temp.cols('pgtap.stamped_same'),
  pg_catalog.jsonb_build_array(pg_temp.trn('t1'), pg_temp.cid(1), null),
  'and kept');
select throws_ok($$select pg_temp.ins('pgtap.disagree', pg_temp.tctx('t1', 1), 'member', pg_temp.trn('tb'), null, null)$$,
  '42501', 'agent_context_rejected', 'an explicit turn that is not the context''s is rejected');
select throws_ok($$select pg_temp.ins('pgtap.disagree_call', pg_temp.tctx('t1', 1), 'member', pg_temp.trn('t1'), pg_temp.cid(2), null)$$,
  '42501', 'agent_context_rejected', 'an explicit tool call that is not the context''s is rejected');
set local role provena_web;

-- 5. A forged, stale or mismatched turn context aborts the write --------------------

-- The conversation and its audit rows must end exactly as they are now.
create temporary table before_state (state jsonb) on commit drop;
grant all on before_state to provena_web, provena_migrator;
create function pg_temp.state_of(conv uuid) returns jsonb language sql as $$
  select pg_catalog.jsonb_build_array(
    (select pg_catalog.jsonb_build_array(conversation.title, conversation.lock_version)
     from app.agent_conversations as conversation where conversation.id = $1),
    (select pg_catalog.count(*) from app.audit_events as audit where audit.resource_id = $1))
$$;
set local role provena_migrator;
insert into before_state select pg_temp.state_of(pg_temp.cnv('t1'));
set local role provena_web;

select throws_ok($$select pg_temp.ren(pg_temp.tctx('t1', 1, pg_catalog.gen_random_uuid()), pg_temp.cnv('t1'), 'Forged token')$$,
  '42501', 'agent_context_rejected', 'a forged runner token is rejected');
select throws_ok($$select pg_temp.ren(pg_temp.tctx('t1', 1), pg_temp.cnv('tb'), 'Other Member', pg_temp.b())$$,
  '42501', 'agent_context_rejected', 'another Member''s write cannot ride A''s turn');
select throws_ok($$select pg_temp.ren(pg_catalog.jsonb_build_object('v', 1, 'kind', 'turn', 'turnId', pg_temp.trn('t1'), 'toolCallId', pg_temp.cid(6), 'runnerToken', pg_temp.tok('t1'))::text, pg_temp.cnv('t1'), 'Other turn call')$$,
  '42501', 'agent_context_rejected', 'a tool call of another turn is rejected');
select throws_ok($$select pg_temp.ren(pg_catalog.jsonb_build_object('v', 1, 'kind', 'turn', 'turnId', pg_catalog.gen_random_uuid(), 'toolCallId', pg_temp.cid(1), 'runnerToken', pg_temp.tok('t1'))::text, pg_temp.cnv('t1'), 'Unknown turn')$$,
  '42501', 'agent_context_rejected', 'a turn that does not exist is rejected');
select throws_ok($$select pg_temp.ren(pg_catalog.jsonb_build_object('v', 1, 'kind', 'turn', 'turnId', pg_temp.trn('t1'), 'toolCallId', pg_catalog.gen_random_uuid(), 'runnerToken', pg_temp.tok('t1'))::text, pg_temp.cnv('t1'), 'Unknown call')$$,
  '42501', 'agent_context_rejected', 'a tool call that does not exist is rejected');

-- A tool call that already settled, as after a timeout the runner gave up on.
select is(pg_temp.done('t1', 5, 'unavailable'), 'settled', 'the runner settles a timed out call');
select throws_ok($$select pg_temp.ren(pg_temp.tctx('t1', 5), pg_temp.cnv('t1'), 'Late write')$$,
  '42501', 'agent_context_rejected', 'a late write from a settled tool call is rejected');
select is(pg_temp.done('t1', 9, 'ok'), 'settled', 'a call that finished ok');
select throws_ok($$select pg_temp.ren(pg_temp.tctx('t1', 9), pg_temp.cnv('t1'), 'Finished call')$$,
  '42501', 'agent_context_rejected', 'a finished call cannot write either');

-- A turn that completed.
select is(pg_temp.done('t2', 6, 'ok'), 'settled', 'the call of the second turn finishes');
select is((select outcome from private.complete_agent_turn(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t2'), pg_temp.tok('t2'))),
  'completed', 'the second turn completes');
select throws_ok($$select pg_temp.ren(pg_temp.tctx('t2', 6), pg_temp.cnv('t2'), 'After the turn')$$,
  '42501', 'agent_context_rejected', 'a settled turn''s context is rejected');
select throws_ok($$select pg_temp.ren(pg_temp.tctx('t2', 6, '00000000-0000-4000-8000-0000000284ff'), pg_temp.cnv('t2'), 'After the turn')$$,
  '42501', 'agent_context_rejected', 'a settled turn has no token to match');

-- A turn the Member stopped.
select is((select outcome from private.stop_agent_turn(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t3'), pg_catalog.gen_random_uuid())),
  'stopped', 'the third turn is stopped');
select throws_ok($$select pg_temp.ren(pg_temp.tctx('t3', 7), pg_temp.cnv('t3'), 'After the stop')$$,
  '42501', 'agent_context_rejected', 'a stopped turn''s context is rejected');

-- Malformed contexts.
select throws_ok($$select pg_temp.ren('not json', pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'text that is not JSON is invalid');
select throws_ok($$select pg_temp.ren('[]', pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'an array is invalid');
select throws_ok($$select pg_temp.ren('{}', pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'an empty object is invalid');
select throws_ok($$select pg_temp.ren((pg_temp.tctx('t1', 1)::jsonb || '{"extra": 1}')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'an extra key is invalid');
select throws_ok($$select pg_temp.ren((pg_temp.tctx('t1', 1)::jsonb - 'runnerToken')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'a missing key is invalid');
select throws_ok($$select pg_temp.ren((pg_temp.tctx('t1', 1)::jsonb || '{"v": 2}')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'another version is invalid');
select throws_ok($$select pg_temp.ren((pg_temp.tctx('t1', 1)::jsonb || '{"kind": "stop"}')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'an unknown kind is invalid');
select throws_ok($$select pg_temp.ren((pg_temp.tctx('t1', 1)::jsonb || '{"turnId": "not-a-uuid"}')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'an id that is not a uuid is invalid');
select throws_ok($$select pg_temp.ren((pg_temp.tctx('t1', 1)::jsonb || pg_catalog.jsonb_build_object('turnId', pg_catalog.upper(pg_temp.trn('t1')::text)))::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'an uppercase uuid is invalid: the host writes them in one form');
select throws_ok($$select pg_temp.ren((pg_temp.tctx('t1', 1)::jsonb || '{"toolCallId": 5}')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'an id that is not a string is invalid');
select throws_ok($$select pg_temp.ren(pg_catalog.jsonb_build_object('v', 1, 'kind', 'turn', 'proposedActionId', pg_catalog.gen_random_uuid(), 'confirmKey', pg_catalog.gen_random_uuid())::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'a turn context carrying proposal keys is invalid');
select throws_ok($$select pg_temp.ren(pg_catalog.jsonb_build_object('v', 1, 'kind', 'proposal', 'turnId', pg_temp.trn('t1'), 'toolCallId', pg_temp.cid(1), 'runnerToken', pg_temp.tok('t1'))::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'a proposal context carrying turn keys is invalid');

set local role provena_migrator;
select is(pg_temp.state_of(pg_temp.cnv('t1')), (select state from before_state),
  'none of the rejected writes left a title change, a version bump or an audit row behind');
set local role provena_web;

-- The failure does not poison the next door in the same session.
select is(pg_temp.ren(null, pg_temp.cnv('t1'), 'After the rejections'), 'renamed',
  'a plain door still works after rejections');

-- A turn that is still running but past its lease has lost the runner fence.
select is(pg_temp.cap('t4', pg_temp.a(), 'A chat whose lease will lapse'), 'started',
  'A starts a fourth chat');
select is(pg_temp.call('t4', 10), 'begun', 'a tool call begins in the fourth turn');
select is(pg_temp.ren(pg_temp.tctx('t4', 10), pg_temp.cnv('t1'), 'Before the lease lapses'),
  'renamed', 'a write under the fourth turn''s context goes through while its lease is live');
set local role provena_migrator;
update app.agent_turns
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = pg_temp.trn('t4') and status = 'running';
select ok((select turn.status = 'running'
    and turn.lease_expires_at < pg_catalog.transaction_timestamp()
  from app.agent_turns as turn where turn.id = pg_temp.trn('t4')),
  'the lease of the fourth turn passes while the turn still runs');
set local role provena_web;
select throws_ok($$select pg_temp.ren(pg_temp.tctx('t4', 10), pg_temp.cnv('t1'), 'Past the lease')$$,
  '42501', 'agent_context_rejected', 'a running turn past its lease is rejected, as the runner fence treats it');

-- 6. A proposal context stamps what a confirmation writes ---------------------------

select is(pg_temp.prop('t1', 3), 'created', 'call 3 proposes a search');
select is(pg_temp.prop('t1', 4), 'created', 'call 4 proposes a search');
set local role provena_migrator;
insert into prop_ids (n, id, sha)
select n.n, proposal.id, proposal.payload_sha256
from (values (3), (4)) as n(n)
inner join app.agent_proposed_actions as proposal on proposal.tool_call_id = pg_temp.cid(n.n);
set local role provena_web;
select is(array[pg_temp.settle_proposed('t1', 3), pg_temp.settle_proposed('t1', 4)],
  array['settled', 'settled'], 'both calls settle as proposed');

select throws_ok($$select pg_temp.ren(pg_temp.pctx(3, 1), pg_temp.cnv('t1'), 'Not confirming')$$,
  '42501', 'agent_context_rejected', 'a proposal nobody has begun confirming is rejected');
select is(pg_temp.beg(3, 1), 'begun', 'A begins confirming proposal 3');
select throws_ok($$select pg_temp.ren(pg_temp.pctx(3, 2), pg_temp.cnv('t1'), 'Wrong key')$$,
  '42501', 'agent_context_rejected', 'a confirm key that is not the click''s is rejected');
select throws_ok($$select pg_temp.ren(pg_temp.pctx(3, 1), pg_temp.cnv('tb'), 'Other confirmer', pg_temp.b())$$,
  '42501', 'agent_context_rejected', 'a Member who did not click cannot ride the confirmation');
select throws_ok($$select pg_temp.ren(pg_catalog.jsonb_build_object('v', 1, 'kind', 'proposal', 'proposedActionId', pg_catalog.gen_random_uuid(), 'confirmKey', pg_temp.key(1))::text, pg_temp.cnv('t1'), 'Unknown proposal')$$,
  '42501', 'agent_context_rejected', 'a proposal that does not exist is rejected');
select throws_ok($$select pg_temp.ren((pg_temp.pctx(3, 1)::jsonb || '{"extra": 1}')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'a proposal context with an extra key is invalid');
select throws_ok($$select pg_temp.ren((pg_temp.pctx(3, 1)::jsonb || '{"confirmKey": "x"}')::text, pg_temp.cnv('t1'), 'Malformed')$$,
  '22023', 'agent_context_invalid', 'a proposal context with a bad key is invalid');

select is(pg_temp.ren(pg_temp.pctx(3, 1), pg_temp.cnv('t1'), 'Confirmed rename'), 'renamed',
  'the confirming click''s write goes through under its context');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id = pg_temp.pid(3), audit.actor_kind::text, audit.member_id)
  from app.audit_events as audit
  where audit.action = 'agent.conversation_renamed' and audit.resource_id = pg_temp.cnv('t1')
    and audit.agent_proposed_action_id is not null),
  pg_catalog.jsonb_build_array(null, null, true, 'member', pg_temp.a()),
  'the row names the proposal, no turn and no call, and its actor is the clicking Member');
-- The door a confirmed search really calls is stamped the same way: it needs a
-- Role with a brain and a strategy version to request a run against.
insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000028471', pg_temp.role1());
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000028474', '00000000-0000-4000-8000-000000028471', 1,
  'human_edit'::app.brain_version_source, 1, 'pgtap-audit', '{}'::jsonb, pg_temp.a());
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000028474',
  latest_approved_version_id = '00000000-0000-4000-8000-000000028474'
where id = '00000000-0000-4000-8000-000000028471';
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000028472', pg_temp.role1(),
   '00000000-0000-4000-8000-000000028473', '00000000-0000-4000-8000-000000028473');
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id,
  prompt_text, query_plan_json
) values (
  '00000000-0000-4000-8000-000000028473', '00000000-0000-4000-8000-000000028472', 1,
  'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000028474',
  '{"kind": "checklist", "schemaVersion": 1, "filters": {"pool": []}, "ranking": [],
    "sort": "stable", "requirements": [{"id": "r1", "kind": "employer", "quantifier": "any",
    "values": ["Synthetic Employer"]}], "definitions": [],
    "notes": {"assumptions": [], "answers": []}}'::jsonb,
  'Employer includes Synthetic', 'No preferences yet', 'pgTAP audit.', pg_temp.a(),
  'Synthetic engineers.',
  '{"schemaVersion": 1, "variants": [{"query": "synthetic engineer one", "numResults": 10},
    {"query": "synthetic engineer two", "numResults": 10},
    {"query": "synthetic engineer three", "numResults": 10}]}'::jsonb);
set local role provena_web;
select is(pg_temp.run(pg_temp.pctx(3, 1), 'pgtap-audit-run'), 'created',
  'the sourcing door the confirmation calls requests a run under its context');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id = pg_temp.pid(3), audit.actor_kind::text, audit.member_id)
  from app.audit_events as audit
  where audit.action = 'sourcing.run_requested' and audit.agent_proposed_action_id is not null),
  pg_catalog.jsonb_build_array(null, null, true, 'member', pg_temp.a()),
  'the run request row names the proposal, and its actor is the clicking Member');
select is(pg_temp.ins('pgtap.proposal_system', pg_temp.pctx(3, 1), 'system', null, null, null),
  'inserted', 'a row no Member acted is accepted under a confirmation too');
select is(pg_temp.cols('pgtap.proposal_system'), pg_catalog.jsonb_build_array(null, null, null),
  'and left unstamped');
select throws_ok($$select pg_temp.ins('pgtap.proposal_turn', pg_temp.pctx(3, 1), 'member', pg_temp.trn('t1'), null, null)$$,
  '42501', 'agent_context_rejected', 'an explicit turn under a confirmation is rejected');
select throws_ok($$select pg_temp.ins('pgtap.proposal_other', pg_temp.pctx(3, 1), 'member', null, null, pg_temp.pid(4))$$,
  '42501', 'agent_context_rejected', 'an explicit proposal that is not the context''s is rejected');
select throws_ok($$select pg_temp.ins('pgtap.turn_proposal', pg_temp.tctx('t1', 1), 'member', null, null, pg_temp.pid(3))$$,
  '42501', 'agent_context_rejected', 'an explicit proposal under a turn context is rejected');
select throws_ok($$select pg_temp.ins('pgtap.both', null, 'member', pg_temp.trn('t1'), null, pg_temp.pid(3))$$,
  '23514', 'new row for relation "audit_events" violates check constraint "audit_events_agent_shape_check"',
  'a row is caused by a turn or a confirmation, never both');
set local role provena_web;

-- 7. Settling stamps the proposal; dismissing does not ------------------------------

select is(pg_temp.fin(3, 1), 'settled', 'the click settles its proposal');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id = pg_temp.pid(3), audit.actor_kind::text, audit.member_id,
    audit.resource_id = pg_temp.pid(3))
  from app.audit_events as audit
  where audit.action = 'agent.proposed_action_settled' and audit.resource_id = pg_temp.pid(3)),
  pg_catalog.jsonb_build_array(null, null, true, 'member', pg_temp.a(), true),
  'the settle row names its proposal without any context');
set local role provena_web;
select throws_ok($$select pg_temp.ren(pg_temp.pctx(3, 1), pg_temp.cnv('t1'), 'After settling')$$,
  '42501', 'agent_context_rejected', 'a settled proposal''s confirmation is over');
select is(pg_temp.dis(4), 'dismissed', 'A dismisses the other proposal');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id)
  from app.audit_events as audit
  where audit.action = 'agent.proposed_action_dismissed' and audit.resource_id = pg_temp.pid(4)),
  pg_catalog.jsonb_build_array(null, null, null),
  'the dismiss row leaves the columns null: its resource already names the proposal');
set local role provena_web;

-- 8. Reading the trail of a turn ----------------------------------------------------

select is((select pg_catalog.jsonb_array_length(loaded.actions_json)
  from private.load_agent_turn_audit(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1')) as loaded
  where loaded.outcome = 'loaded'),
  7, 'the owner reads the rows its calls caused, its confirmations caused and their settlements');
select is((select pg_catalog.jsonb_agg(entry ->> 'action' order by entry ->> 'action', entry ->> 'via')
  from private.load_agent_turn_audit(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1')) as loaded
  cross join lateral pg_catalog.jsonb_array_elements(loaded.actions_json) as entry
  where entry ->> 'via' = 'proposal'),
  '["agent.conversation_renamed", "agent.proposed_action_settled", "sourcing.run_requested"]'::jsonb,
  'the confirmed proposal''s rows are read through the proposal');
select is((select pg_catalog.jsonb_agg(entry ->> 'action' order by entry ->> 'action')
  from private.load_agent_turn_audit(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1')) as loaded
  cross join lateral pg_catalog.jsonb_array_elements(loaded.actions_json) as entry
  where entry ->> 'via' = 'tool_call'),
  '["agent.conversation_focus_set", "agent.conversation_renamed", "pgtap.explicit", "pgtap.stamped_same"]'::jsonb,
  'the rows its tool calls caused are read through the tool call');
select is((select pg_catalog.bool_or(entry ?| array['before_json', 'after_json', 'beforeJson',
      'afterJson', 'ip_hash', 'ipHash', 'user_agent', 'userAgent'])
  from private.load_agent_turn_audit(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1')) as loaded
  cross join lateral pg_catalog.jsonb_array_elements(loaded.actions_json) as entry),
  false, 'no row carries before or after content, a hash or a user agent');
select is((select pg_catalog.jsonb_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
  from (select distinct key
    from private.load_agent_turn_audit(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1')) as loaded
    cross join lateral pg_catalog.jsonb_array_elements(loaded.actions_json) as entry
    cross join lateral pg_catalog.jsonb_object_keys(entry) as key) as entry_key),
  '["action", "occurredAt", "proposedActionId", "resourceId", "resourceType", "toolCallId", "via"]'::jsonb,
  'an entry has exactly the action, its resource, its time, the call or proposal and how it was found');
select is((select loaded.outcome from private.load_agent_turn_audit(
    pg_temp.b(), pg_temp.au(pg_temp.b()), pg_temp.trn('t1')) as loaded),
  'not_found', 'another active Member reads nothing of the turn');
select is((select loaded.actions_json is null from private.load_agent_turn_audit(
    pg_temp.b(), pg_temp.au(pg_temp.b()), pg_temp.trn('t1')) as loaded),
  true, 'and gets no rows with the refusal');
select is((select loaded.outcome from private.load_agent_turn_audit(
    pg_temp.r(), pg_temp.au(pg_temp.r()), pg_temp.trn('t1')) as loaded),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select loaded.outcome from private.load_agent_turn_audit(
    pg_temp.a(), pg_temp.au(pg_temp.b()), pg_temp.trn('t1')) as loaded),
  'actor_forbidden', 'a Member id with another Member''s login is forbidden');
select is((select loaded.outcome from private.load_agent_turn_audit(
    pg_temp.a(), pg_temp.au(pg_temp.a()), null) as loaded),
  'invalid_request', 'no turn is an invalid request');
select is((select loaded.outcome from private.load_agent_turn_audit(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_catalog.gen_random_uuid()) as loaded),
  'not_found', 'a turn that does not exist is not found');
select is((select pg_catalog.jsonb_array_length(loaded.actions_json)
  from private.load_agent_turn_audit(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t3')) as loaded),
  0, 'a turn with no stamped rows reads an empty list');

set local role provena_migrator;
select is(pg_temp.ins('pgtap.late', null, 'member', pg_temp.trn('t1'), pg_temp.cid(1), null,
    '2099-01-01 00:00:00+00'), 'inserted', 'a late row is written for the ordering check');
select is(pg_temp.ins('pgtap.early', null, 'member', pg_temp.trn('t1'), pg_temp.cid(1), null,
    '2001-01-01 00:00:00+00'), 'inserted', 'an early row is written for the ordering check');
set local role provena_web;
select is((select pg_catalog.jsonb_build_array(
    loaded.actions_json -> 0 ->> 'action',
    loaded.actions_json -> (pg_catalog.jsonb_array_length(loaded.actions_json) - 1) ->> 'action')
  from private.load_agent_turn_audit(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1')) as loaded),
  pg_catalog.jsonb_build_array('pgtap.early', 'pgtap.late'), 'rows are listed oldest first');

-- 9. Decision context version 4 -----------------------------------------------------

create function pg_temp.v4(patch jsonb default '{}') returns jsonb language sql immutable as $$
  select ('{"schemaVersion": 4, "view": "chat", "turnId": "00000000-0000-4000-8000-000000028451",
    "cardOrdinal": 2, "cardsShown": 5, "band": "near_miss",
    "promptVersionId": "00000000-0000-4000-8000-000000028452", "dwellMs": 9100,
    "dialogOpenMs": null, "firstReasonCode": "weak_domain", "source": "member",
    "proposedActionId": null}'::jsonb) || $1
$$;
set local role provena_migrator;
select ok(private.review_decision_context_valid(pg_temp.v4()), 'a member decision is a valid version 4 context');
select ok(private.review_decision_context_valid(pg_temp.v4(
    '{"source": "agent_proposal", "proposedActionId": "00000000-0000-4000-8000-000000028453"}')),
  'a confirmed proposal names its proposal');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"proposedActionId": "00000000-0000-4000-8000-000000028453"}')),
  'a Member decision cannot name a proposal');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"source": "agent_proposal"}')),
  'a confirmed proposal cannot leave its id out');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"source": "agent_proposal", "proposedActionId": "nope"}')),
  'nor give a malformed id');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"source": "agent"}')),
  'an unknown source is invalid');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"source": null}')),
  'a null source is invalid');
select ok(not private.review_decision_context_valid(pg_temp.v4() || '{"extra": 1}'),
  'an extra key is invalid');
select ok(not private.review_decision_context_valid(pg_temp.v4() - 'proposedActionId'),
  'a missing proposal key is invalid');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"view": "table"}')),
  'a table view cannot be stored under version 4');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"cardsShown": 1}')),
  'the card cannot be beyond the cards shown');
select ok(not private.review_decision_context_valid(pg_temp.v4('{"schemaVersion": 5}')),
  'an unknown version is invalid');
select ok(private.review_decision_context_valid(pg_temp.v4('{"schemaVersion": 3}') - 'source' - 'proposedActionId'),
  'a version 3 context is still valid');
select ok(private.review_decision_context_valid(pg_temp.v4('{"schemaVersion": 4}')) and
  not private.review_decision_context_valid(pg_temp.v4('{"schemaVersion": 3}')),
  'version 3 is not version 4 and the reverse');
select ok(private.review_decision_context_valid(
    '{"schemaVersion": 1, "band": "all", "review": "all", "tier": "all", "score": "all",
      "company": null, "view": "table", "page": 1, "pageSize": 25, "ordinalOnPage": 1,
      "dwellMs": null}'::jsonb),
  'a version 1 context is still valid');

select * from finish();
rollback;
