-- PRO-585: the search brief of a Role in an agent chat. The table, its grants
-- and policy, the append-only guard, the save door with every outcome, the audit
-- row and its turn stamp, and the two read doors with link visibility.
begin;

select plan(88);

-- Fixture ids: 285xx. Auth users 01-03, Members 11-13 (A owns the chats, B is a
-- second active Member, R is revoked), Company 21, Roles 31 and 32, prompt 41.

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
    when '00000000-0000-4000-8000-000000028511'::uuid then '00000000-0000-4000-8000-000000028501'::uuid
    when '00000000-0000-4000-8000-000000028512'::uuid then '00000000-0000-4000-8000-000000028502'::uuid
    else '00000000-0000-4000-8000-000000028503'::uuid
  end
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028511'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028512'::uuid $$;
create function pg_temp.r() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028513'::uuid $$;
create function pg_temp.company1() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028521'::uuid $$;
create function pg_temp.role1() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028531'::uuid $$;
create function pg_temp.role2() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000028532'::uuid $$;
create function pg_temp.trn(label text) returns uuid language sql stable as $$
  select turn_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.cnv(label text) returns uuid language sql stable as $$
  select conversation_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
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
  select ('00000000-0000-4000-8000-0000002856' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
-- Begins call n of a turn as the named tool.
create function pg_temp.call(label text, n integer, tool text, tier text default 'internal_edit')
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'call-' || $2, $3, 1, $4, 'none', '{"roleId": "x"}')
$$;
-- Settles call n as the runner would, with a result.
create function pg_temp.done(label text, n integer, kind text, result jsonb, status text default 'ok')
returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), $5, case when $5 = 'ok' then null else 'tool_failed' end,
    $3, $4, '{"status": "ok"}'::jsonb, null)
$$;
create function pg_temp.lv(conv uuid, m uuid) returns bigint language sql as $$
  select (head.conversation_json ->> 'lockVersion')::bigint
  from private.load_agent_conversation_head($2, pg_temp.au($2), $1) as head
$$;
create function pg_temp.tctx(label text, n integer) returns text language sql stable as $$
  select pg_catalog.jsonb_build_object('v', 1, 'kind', 'turn', 'turnId', pg_temp.trn($1),
    'toolCallId', pg_temp.cid($2), 'runnerToken', pg_temp.tok($1))::text
$$;
-- A brief naming the given target companies (a jsonb array of {providerCompanyId, name}).
create function pg_temp.brief(targets jsonb, excluded jsonb default '[]', note text default 'x')
returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'note', $3,
    'items', pg_catalog.jsonb_build_object(
      'target_companies', pg_catalog.jsonb_build_object(
        'answer', pg_catalog.jsonb_build_object('companies', $1)),
      'excluded_companies', pg_catalog.jsonb_build_object(
        'answer', pg_catalog.jsonb_build_object('companies', $2))))
$$;
create function pg_temp.co(id text, name text) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_build_object('providerCompanyId', $1, 'name', $2) $$;

-- Saves as the agent or the Member, under a turn context when one is given
-- (null: none), and returns outcome and version as text.
create function pg_temp.sv(
  ctx text, actor uuid, conv uuid, role uuid, expected integer, brief jsonb,
  src text, call uuid
) returns text language plpgsql as $$
declare
  previous text := pg_catalog.current_setting('provena.agent_context', true);
  result text;
begin
  if $1 is not null then
    perform pg_catalog.set_config('provena.agent_context', $1, true);
  end if;
  select saved.outcome || ' ' || coalesce(saved.version_number::text, '-') into result
  from private.save_agent_sourcing_brief(
    $2, pg_temp.au($2), $3, $4, $5, $6, $7, $8, pg_catalog.gen_random_uuid()) as saved;
  perform pg_catalog.set_config('provena.agent_context', coalesce(previous, ''), true);
  return result;
end
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116100000'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous ledger floor: the web minimum moves in code, not in the ledger');

select has_function('private', 'save_agent_sourcing_brief',
  array['uuid','uuid','uuid','uuid','integer','jsonb','text','uuid','uuid'],
  'the save door exists');
select has_function('private', 'load_agent_sourcing_brief', array['uuid','uuid','uuid','uuid'],
  'the brief read door exists');
select has_function('private', 'load_agent_conversation_grounded_companies', array['uuid','uuid','uuid'],
  'the grounded companies read door exists');
select has_function('private', 'agent_conversation_grounded_companies', array['uuid'],
  'the grounding helper exists');
select has_function('private', 'protect_agent_sourcing_briefs_history', array[]::text[],
  'the append-only guard exists');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('provena_backup', false),
    ('provena_release_operator', false)) as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('save_agent_sourcing_brief', 'load_agent_sourcing_brief',
      'load_agent_conversation_grounded_companies')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'the three doors are executable by the web runtime and no other role');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_backup'), ('provena_release_operator'))
    as runtime_role(role_name)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('agent_conversation_grounded_companies',
      'protect_agent_sourcing_briefs_history')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')),
  0, 'no runtime role can execute the helper or the guard');

select ok((select class_row.relrowsecurity from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.agent_sourcing_briefs'::pg_catalog.regclass),
  'row level security is on');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.agent_sourcing_briefs'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_release_operator')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'no runtime or browser role has a table privilege');
select is((
  select pg_catalog.array_agg(privilege.privilege_name order by privilege.privilege_name)
  from pg_catalog.pg_class as relation
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
    and pg_catalog.has_table_privilege('provena_backup', relation.oid, privilege.privilege_name)),
  array['select'], 'the backup role can only read');
select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    attribute_row.attname, attribute_row.atttypid::pg_catalog.regtype::text,
    attribute_row.attnotnull) order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  '[["id","uuid",true],["conversation_id","uuid",true],["company_id","uuid",true],["role_id","uuid",true],["version_number","integer",true],["brief_json","jsonb",true],["source","text",true],["created_by_member_id","uuid",true],["agent_tool_call_id","uuid",false],["created_at","timestamp with time zone",true]]'::jsonb,
  'the table has the planned columns');
select ok(exists (select 1 from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
    and trigger_row.tgname = 'agent_sourcing_briefs_protect'
    and not trigger_row.tgisinternal
    and (trigger_row.tgtype & 1) = 1
    and (trigger_row.tgtype & 2) = 2
    and (trigger_row.tgtype & 8) = 8
    and (trigger_row.tgtype & 16) = 16),
  'the guard runs before update and before delete, for each row');

-- 2. Fixtures ----------------------------------------------------------------

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000028501'),
  ('00000000-0000-4000-8000-000000028502'),
  ('00000000-0000-4000-8000-000000028503');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000028511', '00000000-0000-4000-8000-000000028501', 'brief-a@example.test', 'Brief A'),
  ('00000000-0000-4000-8000-000000028512', '00000000-0000-4000-8000-000000028502', 'brief-b@example.test', 'Brief B'),
  ('00000000-0000-4000-8000-000000028513', '00000000-0000-4000-8000-000000028503', 'brief-r@example.test', 'Brief R');
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028513';
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028521', 'Brief Co', 'brief-co', 'UTC', '00000000-0000-4000-8000-000000028511');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028531', '00000000-0000-4000-8000-000000028521', 'Brief Role', 'active', 'UTC', '00000000-0000-4000-8000-000000028511'),
  ('00000000-0000-4000-8000-000000028532', '00000000-0000-4000-8000-000000028521', 'Other Role', 'active', 'UTC', '00000000-0000-4000-8000-000000028511');
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000028541', 'agent_chat_turn', 91, 'pgtap-provider',
  'pgtap-model', 'pgTAP brief prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-brief');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028541';

set local role provena_web;
select is(pg_temp.cap('t1', pg_temp.a(), 'The main chat'), 'started', 'A starts the main chat');
select is(pg_temp.cap('t2', pg_temp.a(), 'A chat with no focus'), 'started', 'A starts a chat with no focus');
select is(pg_temp.cap('tb', pg_temp.b(), 'B chat'), 'started', 'B starts a chat of their own');

select is((select outcome from private.set_agent_conversation_focus(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.cnv('t1'),
    pg_temp.lv(pg_temp.cnv('t1'), pg_temp.a()), pg_temp.company1(), pg_temp.role1(),
    'member', pg_catalog.gen_random_uuid())),
  'focused', 'the main chat is focused on Role 31');

select is(array[
    pg_temp.call('t1', 1, 'sourcing_update_brief'),
    pg_temp.call('t1', 2, 'company_lookup', 'ai_work'),
    pg_temp.call('t1', 3, 'sourcing_run_search', 'spend'),
    pg_temp.call('t1', 4, 'sourcing_ask_question'),
    pg_temp.call('t1', 5, 'company_lookup', 'ai_work'),
    pg_temp.call('t1', 6, 'company_lookup', 'ai_work'),
    pg_temp.call('t1', 7, 'roles_get'),
    pg_temp.call('t2', 8, 'sourcing_update_brief'),
    pg_temp.call('tb', 9, 'sourcing_update_brief')],
  pg_catalog.array_fill('begun'::text, array[9]),
  'tool calls begin in each turn');

select is(pg_temp.done('t1', 2, 'company_lookup_results',
    '{"status": "ok", "data": {"companies": [
      {"providerCompanyId": "exa-1", "name": "Acme"},
      {"providerCompanyId": "exa-2", "name": "Globex"},
      {"providerCompanyId": 7, "name": "Numeric id"},
      {"providerCompanyId": "exa-bad"},
      "not an object"]}}'::jsonb),
  'settled', 'an ok lookup returns two usable companies and three malformed rows');
select is(pg_temp.done('t1', 5, 'company_lookup_results',
    '{"status": "ok", "data": {"companies": [{"providerCompanyId": "exa-1", "name": "Acme Corporation"}, {"providerCompanyId": "exa-3", "name": "Initech"}]}}'::jsonb),
  'settled', 'a later ok lookup renames one and adds one');
select is(pg_temp.done('t1', 6, 'company_lookup_results',
    '{"status": "refused", "reason": "query_protected_attribute"}'::jsonb, 'refused'),
  'settled', 'a refused lookup returns nothing');
select is(pg_temp.done('t1', 7, 'role_brief',
    '{"status": "ok", "data": {"companies": [{"providerCompanyId": "exa-4", "name": "Other tool"}]}}'::jsonb),
  'settled', 'another tool''s result is never a grounding source');

-- 3. Save, as the agent --------------------------------------------------------

select is(pg_temp.sv(pg_temp.tctx('t1', 1), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 0,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-1', 'Acme'))), 'agent', pg_temp.cid(1)),
  'saved 1', 'the first version is saved from a running update call');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(brief.version_number, brief.source, brief.agent_tool_call_id,
    brief.created_by_member_id, brief.company_id, brief.role_id)
  from app.agent_sourcing_briefs as brief where brief.conversation_id = pg_temp.cnv('t1')),
  pg_catalog.jsonb_build_array(1, 'agent', pg_temp.cid(1), pg_temp.a(), pg_temp.company1(), pg_temp.role1()),
  'the row names the call, the Member, the Company and the Role');
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id, audit.actor_kind::text, audit.member_id,
    audit.after_json)
  from app.audit_events as audit
  where audit.action = 'agent.sourcing_brief_saved'
    and audit.resource_id = (select brief.id from app.agent_sourcing_briefs as brief
      where brief.conversation_id = pg_temp.cnv('t1'))),
  pg_catalog.jsonb_build_array(pg_temp.trn('t1'), pg_temp.cid(1), null, 'member', pg_temp.a(),
    '{"source": "agent", "versionNumber": 1}'::jsonb),
  'the audit row carries the version and source only, stamped with the turn and the call');
set local role provena_web;

select is(pg_temp.sv(pg_temp.tctx('t1', 1), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 1,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-1', 'Acme'))), 'agent', pg_temp.cid(1)),
  'unchanged 1', 'the same brief again is unchanged, whatever version the writer expected');
select is(pg_temp.sv(pg_temp.tctx('t1', 1), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 0,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-2', 'Globex'))), 'agent', pg_temp.cid(1)),
  'conflict 1', 'a change built on version 0 conflicts with version 1');
select is(pg_temp.sv(pg_temp.tctx('t1', 4), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 1,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-1', 'Acme'), pg_temp.co('exa-3', 'Initech'))),
    'agent', pg_temp.cid(4)),
  'saved 2', 'an ask-question call saves version 2');

select is(pg_temp.sv(pg_temp.tctx('t1', 1), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-9', 'Invented'))), 'agent', pg_temp.cid(1)),
  'company_ungrounded 2', 'a company no lookup returned is refused');
select is(pg_temp.sv(pg_temp.tctx('t1', 1), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-1', 'Acme')), pg_catalog.jsonb_build_array(pg_temp.co('exa-4', 'Other tool'))),
    'agent', pg_temp.cid(1)),
  'company_ungrounded 2', 'an excluded company is grounded the same way, and another tool''s result does not count');
select is(pg_temp.sv(pg_temp.tctx('t1', 1), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('7', 'Numeric id'))), 'agent', pg_temp.cid(1)),
  'company_ungrounded 2', 'a malformed lookup row grounds nothing');
select is(pg_temp.sv(pg_temp.tctx('t1', 1), pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('name', 'No id'))), 'agent', pg_temp.cid(1)),
  'company_ungrounded 2', 'a company without an id is refused');

select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]', '[]', 'wrong tool'), 'agent', pg_temp.cid(3)),
  'not_found -', 'a running call of another tool cannot write');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]', '[]', 'settled call'), 'agent', pg_temp.cid(2)),
  'not_found -', 'a settled call cannot write');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]', '[]', 'no call'), 'agent', pg_catalog.gen_random_uuid()),
  'not_found -', 'a call that does not exist cannot write');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]', '[]', 'other conversation'), 'agent', pg_temp.cid(8)),
  'not_found -', 'a call of another conversation cannot write');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]', '[]', 'other member'), 'agent', pg_temp.cid(9)),
  'not_found -', 'a call of another Member''s turn cannot write');

select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]'), 'agent', null),
  'invalid_request -', 'an agent write must name its call');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]'), 'member', pg_temp.cid(1)),
  'invalid_request -', 'a member write must not name a call');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]'), 'system', null),
  'invalid_request -', 'an unknown source is refused');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), -1,
    pg_temp.brief('[]'), 'agent', pg_temp.cid(1)),
  'invalid_request -', 'a negative expected version is refused');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    '{"schemaVersion": 3, "items": {}}'::jsonb, 'agent', pg_temp.cid(1)),
  'invalid_request -', 'another schema version is refused');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    '[1]'::jsonb, 'agent', pg_temp.cid(1)),
  'invalid_request -', 'a brief that is not an object is refused');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]', '[]', pg_catalog.repeat('x', 33000)), 'agent', pg_temp.cid(1)),
  'invalid_request -', 'a brief over 32 KiB is refused');
select is(pg_temp.sv(null, pg_temp.a(), null, pg_temp.role1(), 2, pg_temp.brief('[]'), 'agent', pg_temp.cid(1)),
  'invalid_request -', 'a missing conversation id is refused');

select is(pg_temp.sv(null, pg_temp.r(), pg_temp.cnv('t1'), pg_temp.role1(), 2, pg_temp.brief('[]'), 'agent', pg_temp.cid(1)),
  'actor_forbidden -', 'a revoked Member is refused');
select is((select outcome from private.save_agent_sourcing_brief(
    pg_temp.a(), pg_temp.au(pg_temp.b()), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]'), 'agent', pg_temp.cid(1), pg_catalog.gen_random_uuid())),
  'actor_forbidden', 'a Member id with another Member''s auth user is refused');
select is(pg_temp.sv(null, pg_temp.b(), pg_temp.cnv('t1'), pg_temp.role1(), 2, pg_temp.brief('[]'), 'member', null),
  'not_found -', 'a Member who does not own the chat cannot write');
select is(pg_temp.sv(null, pg_temp.a(), pg_catalog.gen_random_uuid(), pg_temp.role1(), 2, pg_temp.brief('[]'), 'member', null),
  'not_found -', 'an unknown conversation is not found');

select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role2(), 0, pg_temp.brief('[]'), 'member', null),
  'role_not_in_focus -', 'a Role other than the focus has no brief');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t2'), pg_temp.role1(), 0, pg_temp.brief('[]'), 'member', null),
  'role_not_in_focus -', 'a chat with no focus has no brief');

select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief('[]', '[]', 'member while running'), 'member', null),
  'turn_running -', 'a card answer is refused while a turn runs');

-- 4. The turn ends: the Member answers ------------------------------------------

select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'), pg_temp.cid(1),
    'ok', null, 'sourcing_brief', '{"status": "ok"}'::jsonb, '{"status": "ok"}'::jsonb, null)),
  'settled', 'the update call settles');
select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'), pg_temp.cid(3),
    'cancelled', 'tool_failed', null, null, null, null)),
  'settled', 'the other running calls settle');
select is((select outcome from private.settle_agent_tool_call(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'), pg_temp.cid(4),
    'ok', null, 'sourcing_question', '{"status": "ok"}'::jsonb, '{"status": "ok"}'::jsonb, null)),
  'settled', 'the ask call settles');
select is((select outcome from private.complete_agent_turn(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'))),
  'completed', 'the turn completes');

select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 2,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-1', 'Acme Corporation')),
      '[]', 'member answer'), 'member', null),
  'saved 3', 'the Member saves version 3 once no turn runs');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 3,
    pg_temp.brief(pg_catalog.jsonb_build_array(pg_temp.co('exa-1', 'Acme Corporation')),
      '[]', 'second member answer'), 'agent', pg_temp.cid(1)),
  'not_found -', 'a settled call cannot write after the turn ended either');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id, audit.after_json)
  from app.audit_events as audit
  where audit.action = 'agent.sourcing_brief_saved'
    and audit.resource_id = (select brief.id from app.agent_sourcing_briefs as brief
      where brief.conversation_id = pg_temp.cnv('t1') and brief.version_number = 3)),
  pg_catalog.jsonb_build_array(null, null, '{"source": "member", "versionNumber": 3}'::jsonb),
  'a Member write has no turn or call on its audit row');
select is((
  select pg_catalog.jsonb_agg(brief.version_number order by brief.version_number)
  from app.agent_sourcing_briefs as brief where brief.conversation_id = pg_temp.cnv('t1')),
  '[1, 2, 3]'::jsonb, 'every saved version is kept and nothing else was written');
set local role provena_web;

-- 5. Reads ---------------------------------------------------------------------

select is((select pg_catalog.jsonb_build_array(loaded.outcome, loaded.version_number, loaded.source,
      loaded.brief_json -> 'note')
    from private.load_agent_sourcing_brief(pg_temp.a(), pg_temp.au(pg_temp.a()),
      pg_temp.cnv('t1'), pg_temp.role1()) as loaded),
  '["loaded", 3, "member", "member answer"]'::jsonb, 'the owner reads the newest version');
select is((select outcome from private.load_agent_sourcing_brief(pg_temp.a(), pg_temp.au(pg_temp.a()),
      pg_temp.cnv('t1'), pg_temp.role2())),
  'none', 'a Role with no brief reads as none');
select is((select outcome from private.load_agent_sourcing_brief(pg_temp.b(), pg_temp.au(pg_temp.b()),
      pg_temp.cnv('t1'), pg_temp.role1())),
  'not_found', 'another Member cannot read a private chat''s brief');
select is((select outcome from private.load_agent_sourcing_brief(pg_temp.r(), pg_temp.au(pg_temp.r()),
      pg_temp.cnv('t1'), pg_temp.role1())),
  'actor_forbidden', 'a revoked Member cannot read');
select is((select outcome from private.load_agent_sourcing_brief(pg_temp.a(), pg_temp.au(pg_temp.a()),
      pg_temp.cnv('t1'), null)),
  'invalid_request', 'a missing Role id is refused');
select is((select outcome from private.load_agent_sourcing_brief(pg_temp.a(), pg_temp.au(pg_temp.a()),
      pg_catalog.gen_random_uuid(), pg_temp.role1())),
  'not_found', 'an unknown conversation is not found');

select is((select loaded.companies_json
    from private.load_agent_conversation_grounded_companies(pg_temp.a(), pg_temp.au(pg_temp.a()),
      pg_temp.cnv('t1')) as loaded),
  '[{"name": "Acme Corporation", "providerCompanyId": "exa-1"},
    {"name": "Initech", "providerCompanyId": "exa-3"},
    {"name": "Globex", "providerCompanyId": "exa-2"}]'::jsonb,
  'the grounded companies are the usable rows of ok lookups, newest call first, each with its newest name');
select is((select loaded.companies_json
    from private.load_agent_conversation_grounded_companies(pg_temp.a(), pg_temp.au(pg_temp.a()),
      pg_temp.cnv('t2')) as loaded),
  '[]'::jsonb, 'a chat with no lookup has none');
select is((select outcome from private.load_agent_conversation_grounded_companies(
      pg_temp.b(), pg_temp.au(pg_temp.b()), pg_temp.cnv('t1'))),
  'not_found', 'another Member cannot read a private chat''s companies');
select is((select outcome from private.load_agent_conversation_grounded_companies(
      pg_temp.r(), pg_temp.au(pg_temp.r()), pg_temp.cnv('t1'))),
  'actor_forbidden', 'a revoked Member cannot read the companies');
select is((select outcome from private.load_agent_conversation_grounded_companies(
      pg_temp.a(), pg_temp.au(pg_temp.a()), null)),
  'invalid_request', 'a missing conversation id is refused for the companies');

select is((select outcome from private.set_agent_conversation_visibility(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.cnv('t1'),
    pg_temp.lv(pg_temp.cnv('t1'), pg_temp.a()), 'link', pg_catalog.gen_random_uuid())),
  'updated', 'the owner shares the chat by link');
select is((select pg_catalog.jsonb_build_array(loaded.outcome, loaded.version_number)
    from private.load_agent_sourcing_brief(pg_temp.b(), pg_temp.au(pg_temp.b()),
      pg_temp.cnv('t1'), pg_temp.role1()) as loaded),
  '["loaded", 3]'::jsonb, 'any active Member reads the brief of a link chat');
select is((select outcome from private.load_agent_conversation_grounded_companies(
      pg_temp.b(), pg_temp.au(pg_temp.b()), pg_temp.cnv('t1'))),
  'loaded', 'and its companies');
select is(pg_temp.sv(null, pg_temp.b(), pg_temp.cnv('t1'), pg_temp.role1(), 3, pg_temp.brief('[]'), 'member', null),
  'not_found -', 'but only the owner writes');

-- 6. Archived Role, archived conversation ----------------------------------------

set local role provena_migrator;
update app.roles set status = 'archived'::app.role_status, archived_at = pg_catalog.transaction_timestamp() where id = pg_temp.role1();
set local role provena_web;
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 3,
    pg_temp.brief('[]', '[]', 'archived role'), 'member', null),
  'role_archived -', 'an archived Role takes no new version');
select is((select outcome from private.load_agent_sourcing_brief(pg_temp.a(), pg_temp.au(pg_temp.a()),
      pg_temp.cnv('t1'), pg_temp.role1())),
  'loaded', 'but its brief can still be read');
set local role provena_migrator;
update app.roles set status = 'active'::app.role_status, archived_at = null where id = pg_temp.role1();
set local role provena_web;

select is((select outcome from private.archive_agent_conversation(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.cnv('t1'),
    pg_temp.lv(pg_temp.cnv('t1'), pg_temp.a()), pg_catalog.gen_random_uuid())),
  'archived', 'the owner archives the chat');
select is(pg_temp.sv(null, pg_temp.a(), pg_temp.cnv('t1'), pg_temp.role1(), 3,
    pg_temp.brief('[]', '[]', 'archived chat'), 'member', null),
  'conversation_archived -', 'an archived chat takes no new version');

-- 7. The table guards itself ------------------------------------------------------

set local role provena_migrator;
select throws_ok($$update app.agent_sourcing_briefs set source = 'member', agent_tool_call_id = null where version_number = 1$$,
  '23514', 'Agent sourcing brief versions are append-only.', 'a version cannot be updated');
select throws_ok($$delete from app.agent_sourcing_briefs where version_number = 1$$,
  '23514', 'Agent sourcing brief versions are append-only.', 'a version cannot be deleted');
select throws_ok(pg_catalog.format(
  'insert into app.agent_sourcing_briefs (conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id) values (%L, %L, %L, 9, %L, %L, %L)',
  pg_temp.cnv('t1'), pg_temp.company1(), pg_temp.role1(), '{"schemaVersion": 1}', 'agent', pg_temp.a()),
  '23514', 'new row for relation "agent_sourcing_briefs" violates check constraint "agent_sourcing_briefs_source_check"',
  'an agent version must name its call');
select throws_ok(pg_catalog.format(
  'insert into app.agent_sourcing_briefs (conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id) values (%L, %L, %L, 9, %L, %L, %L)',
  pg_temp.cnv('t1'), pg_temp.company1(), pg_temp.role1(), '{"schemaVersion": 1}', 'system', pg_temp.a()),
  '23514', 'new row for relation "agent_sourcing_briefs" violates check constraint "agent_sourcing_briefs_source_check"',
  'the source is agent or member');
select throws_ok(pg_catalog.format(
  'insert into app.agent_sourcing_briefs (conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id) values (%L, %L, %L, 0, %L, %L, %L)',
  pg_temp.cnv('t1'), pg_temp.company1(), pg_temp.role1(), '{"schemaVersion": 1}', 'member', pg_temp.a()),
  '23514', 'new row for relation "agent_sourcing_briefs" violates check constraint "agent_sourcing_briefs_version_check"',
  'a version number is positive');
select throws_ok(pg_catalog.format(
  'insert into app.agent_sourcing_briefs (conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id) values (%L, %L, %L, 9, %L, %L, %L)',
  pg_temp.cnv('t1'), pg_temp.company1(), pg_temp.role1(), '[]', 'member', pg_temp.a()),
  '23514', 'new row for relation "agent_sourcing_briefs" violates check constraint "agent_sourcing_briefs_json_check"',
  'the brief is a version 1 object');
select throws_ok(pg_catalog.format(
  'insert into app.agent_sourcing_briefs (conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id) values (%L, %L, %L, 3, %L, %L, %L)',
  pg_temp.cnv('t1'), pg_temp.company1(), pg_temp.role1(), '{"schemaVersion": 1}', 'member', pg_temp.a()),
  '23505', 'duplicate key value violates unique constraint "agent_sourcing_briefs_version_key"',
  'a version number is used once per conversation and Role');
select throws_ok(pg_catalog.format(
  'insert into app.agent_sourcing_briefs (conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id) values (%L, %L, %L, 9, %L, %L, %L)',
  pg_temp.cnv('t1'), pg_catalog.gen_random_uuid(), pg_temp.role1(), '{"schemaVersion": 1}', 'member', pg_temp.a()),
  '23503', 'insert or update on table "agent_sourcing_briefs" violates foreign key constraint "agent_sourcing_briefs_role_fkey"',
  'the Role must belong to the stated Company');

select * from finish();
rollback;
