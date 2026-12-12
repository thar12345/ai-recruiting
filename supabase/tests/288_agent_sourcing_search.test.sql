-- PRO-586: the agent chat saves an unapproved search version from a ready brief.
-- The two new columns, the save door with every outcome, the thread it opens and
-- the ten-thread limit that counts only chat threads, the audit row and its turn
-- stamp, and the settle door that opens a watch for the new tool's run.
begin;

select plan(94);

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

-- Fixture ids: 288xx. Auth users 01-03, Members 11-13 (A owns the chats, B is a
-- second active Member, R is revoked), Company 21, Roles 31-38, briefs 101+,
-- chats opened by hand 201+, prompt 81.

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

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000288' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.fid3(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000028' || pg_catalog.lpad($1::text, 3, '0'))::uuid $$;
create function pg_temp.au(m uuid) returns uuid language sql immutable as $$
  select case m
    when pg_temp.fid(11) then pg_temp.fid(1)
    when pg_temp.fid(12) then pg_temp.fid(2)
    else pg_temp.fid(3)
  end
$$;
create function pg_temp.a() returns uuid language sql immutable as $$ select pg_temp.fid(11) $$;
create function pg_temp.b() returns uuid language sql immutable as $$ select pg_temp.fid(12) $$;
create function pg_temp.r() returns uuid language sql immutable as $$ select pg_temp.fid(13) $$;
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
create function pg_temp.cap(
  label text, m uuid, txt text, company uuid default null, role uuid default null
) returns text language sql as $$
  with result as (
    insert into req
    select $1, $2, q.*
    from private.request_agent_turn(
      $2, pg_temp.au($2), null, $3, $4, $5, pg_catalog.gen_random_uuid(), null,
      pg_catalog.gen_random_uuid()) as q
    returning outcome)
  select outcome from result
$$;
create function pg_temp.cid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002886' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.key(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002887' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
-- Begins call n of a turn as the named tool.
create function pg_temp.call(label text, n integer, tool text, tier text default 'spend')
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'call-' || $2, $3, 1, $4, 'none', '{"roleId": "x"}')
$$;
create function pg_temp.done(label text, n integer, kind text, result jsonb, status text default 'ok')
returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), $5, case when $5 = 'ok' then null else 'tool_failed' end,
    $3, $4, '{"status": "ok"}'::jsonb, null)
$$;
create function pg_temp.tctx(label text, n integer) returns text language sql stable as $$
  select pg_catalog.jsonb_build_object('v', 1, 'kind', 'turn', 'turnId', pg_temp.trn($1),
    'toolCallId', pg_temp.cid($2), 'runnerToken', pg_temp.tok($1))::text
$$;

-- A minimal checklist spec v2: one variant, no requirement, with optional company ids in an
-- employer rule inside a group and a ranking signal.
create function pg_temp.spec(
  companies jsonb default null, ranking_companies jsonb default null,
  variants jsonb default '[{"query": "synthetic account executives", "numResults": 10}]'
) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_build_object(
    'kind', 'checklist', 'schemaVersion', 2,
    'queryPlan', pg_catalog.jsonb_build_object('schemaVersion', 1, 'variants', $3),
    'ranking', case when $2 is null then '[]'::pg_catalog.jsonb else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('kind', 'signal', 'signal', 'company_set',
        'companyIds', $2, 'values', $2, 'weight', 'medium', 'min', null, 'max', null, 'text', null)) end,
    'requirements', case when $1 is null then '[]'::pg_catalog.jsonb else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('id', 'brief-excluded-companies', 'label', 'Not at those',
        'origin', 'member', 'allowance', pg_catalog.jsonb_build_object('min', null, 'max', null),
        'rule', pg_catalog.jsonb_build_object('kind', 'group', 'op', 'not', 'rules',
          pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'employer',
            'quantifier', 'any', 'companyIds', $1, 'values', $1))))) end,
    'definitions', '[]'::pg_catalog.jsonb,
    'notes', pg_catalog.jsonb_build_object('assumptions', '[]'::pg_catalog.jsonb, 'answers', '[]'::pg_catalog.jsonb))
$$;

-- The spec with one more ranking criterion, a preference as the compiler writes
-- it: a judgement that names no company, so its company ids are a JSON null.
create function pg_temp.pref(spec jsonb) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_set($1, '{ranking}',
    ($1 -> 'ranking') || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'judgement', 'signal', null, 'companyIds', null, 'values', null,
      'weight', 'medium', 'min', null, 'max', null, 'text', 'Has led a team of ten.')))
$$;

-- Saves for call n of the labelled turn, under that turn's audit context when asked,
-- and returns the outcome, the version number and the lock version as one token.
create function pg_temp.sv(
  label text, n integer, conv uuid, role uuid, brief_id uuid, brief_version integer,
  spec jsonb, prompt text default 'Synthetic account executives.', with_context boolean default false,
  actor uuid default null
) returns text language plpgsql as $$
declare
  previous text := pg_catalog.current_setting('provena.agent_context', true);
  result text;
  who uuid := coalesce($10, pg_temp.who($1));
begin
  if $9 then
    perform pg_catalog.set_config('provena.agent_context', pg_temp.tctx($1, $2), true);
  end if;
  select saved.outcome || ' ' || coalesce(saved.version_number::text, '-') || ' '
    || coalesce(saved.lock_version::text, '-') into result
  from private.save_agent_sourcing_search(
    who, pg_temp.au(who), $3, pg_temp.cid($2), $4, $5, $6, $7, $8,
    'filters text', 'criteria text', pg_catalog.gen_random_uuid()) as saved;
  perform pg_catalog.set_config('provena.agent_context', coalesce(previous, ''), true);
  return result;
end
$$;
create function pg_temp.ver(call_n integer) returns uuid language sql stable security definer as $$
  select audit.resource_id from app.audit_events as audit
  where audit.action = 'agent.sourcing_search_saved'
    and audit.after_json ->> 'toolCallId' = pg_temp.cid($1)::text $$;
create function pg_temp.denied(statement text) returns boolean
language plpgsql as $$
begin
  execute statement;
  return false;
exception when insufficient_privilege then
  return true;
end
$$;
create function pg_temp.vcount(c uuid, role uuid) returns integer language sql stable security definer as $$
  select pg_catalog.count(*)::integer from app.strategy_versions as v
  join app.strategies as s on s.id = v.strategy_id
  where s.agent_conversation_id = $1 and s.role_id = $2 $$;
create function pg_temp.sid(c uuid) returns uuid language sql stable security definer as $$
  select s.id from app.strategies as s where s.agent_conversation_id = $1 and s.archived_at is null $$;
-- The chat's thread of a Role that was archived, and the restore door as a Member calls it.
create function pg_temp.old_thread(c uuid, role uuid) returns uuid language sql stable security definer as $$
  select s.id from app.strategies as s
  where s.agent_conversation_id = $1 and s.role_id = $2 and s.archived_at is not null
  order by s.thread_number limit 1 $$;
create function pg_temp.rst(m uuid, role uuid, strategy uuid) returns text language sql as $$
  select outcome from private.restore_sourcing_chat_thread(
    $1, pg_temp.au($1), $2, $3, pg_catalog.gen_random_uuid()) $$;
create function pg_temp.tcount(c uuid, role uuid) returns integer language sql stable security definer as $$
  select pg_catalog.count(*)::integer from app.strategies as s
  where s.agent_conversation_id = $1 and s.role_id = $2 $$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116100400'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous ledger floor: the web minimum moves in code, not in the ledger');

select has_function('private', 'save_agent_sourcing_search',
  array['uuid','uuid','uuid','uuid','uuid','uuid','integer','jsonb','text','text','text','uuid'],
  'the save door exists');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('service_role', false),
    ('provena_backup', false), ('provena_release_operator', false))
    as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname = 'save_agent_sourcing_search'
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'the door is executable by the web runtime and no other role');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  where door.proname = 'save_agent_sourcing_search'
    and (door.prosecdef is not true or door.proconfig is distinct from array['search_path=""'])),
  0, 'the door is security definer with an empty search path');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('provena_backup', false))
    as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname = 'settle_agent_proposed_action'
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'the settle door keeps its grant after the patch');

select is((
  select pg_catalog.jsonb_build_array(attribute_row.attnum, attribute_row.attname,
    attribute_row.atttypid::pg_catalog.regtype::text, attribute_row.attnotnull)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.strategy_versions'::pg_catalog.regclass
    and attribute_row.attname = 'agent_sourcing_brief_id'),
  '[19, "agent_sourcing_brief_id", "uuid", false]'::jsonb,
  'strategy_versions gains a nullable brief id after the query plan');
select is((
  select pg_catalog.jsonb_build_array(constraint_row.confdeltype::text,
    constraint_row.confrelid::pg_catalog.regclass::text)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'strategy_versions_agent_sourcing_brief_fkey'),
  '["r", "app.agent_sourcing_briefs"]'::jsonb,
  'the brief id restricts deletion of the brief');
select is((
  select pg_catalog.jsonb_build_array(attribute_row.atttypid::pg_catalog.regtype::text,
    attribute_row.attnotnull)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.strategies'::pg_catalog.regclass
    and attribute_row.attname = 'agent_conversation_id'),
  '["uuid", false]'::jsonb, 'strategies gains a nullable conversation id');
select is((
  select pg_catalog.jsonb_build_array(constraint_row.confdeltype::text,
    constraint_row.confrelid::pg_catalog.regclass::text)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'strategies_agent_conversation_fkey'),
  '["r", "app.agent_conversations"]'::jsonb,
  'the conversation id restricts deletion of the chat');
select is((
  select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.strategies_agent_conversation_role_open_key'::pg_catalog.regclass),
  'CREATE UNIQUE INDEX strategies_agent_conversation_role_open_key ON app.strategies USING btree (agent_conversation_id, role_id) WHERE ((agent_conversation_id IS NOT NULL) AND (archived_at IS NULL))',
  'one open thread per chat and Role');

-- 2. Fixtures ----------------------------------------------------------------

insert into auth.users (id) values (pg_temp.fid(1)), (pg_temp.fid(2)), (pg_temp.fid(3));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.fid(11), pg_temp.fid(1), 'search-a@example.test', 'Search A'),
  (pg_temp.fid(12), pg_temp.fid(2), 'search-b@example.test', 'Search B'),
  (pg_temp.fid(13), pg_temp.fid(3), 'search-r@example.test', 'Search R');
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(13);
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.fid(21), 'Search Co', 'search-co', 'UTC', pg_temp.fid(11));
-- Roles 31 main, 32 draft, 33 Role Brain not approved, 34 archived later,
-- 35 and 36 and 37 for the thread limits, 38 for a running search.
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
select pg_temp.fid(30 + role_number), pg_temp.fid(21), 'Search Role ' || role_number,
  case when role_number = 2 then 'draft' else 'active' end::app.role_status,
  case when role_number = 2 then null else 'UTC' end, pg_temp.fid(11)
from pg_catalog.generate_series(1, 8) as role_number;
insert into app.role_brains (id, role_id)
select pg_temp.fid(40 + role_number), pg_temp.fid(30 + role_number)
from pg_catalog.generate_series(1, 8) as role_number;
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
)
select pg_temp.fid(50 + role_number), pg_temp.fid(40 + role_number),
  1, 'human_edit'::app.brain_version_source, 1,
  'search-brain-' || role_number, '{}'::jsonb, pg_temp.fid(11)
from pg_catalog.generate_series(1, 8) as role_number;
update app.role_brains as brain_row
set current_version_id = version_row.id,
  latest_approved_version_id = case when brain_row.role_id = pg_temp.fid(33)
    then null else version_row.id end
from app.role_brain_versions as version_row
where version_row.role_brain_id = brain_row.id
  and version_row.content_checksum like 'search-brain-%';
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  pg_temp.fid(81), 'agent_chat_turn', 92, 'pgtap-provider',
  'pgtap-model', 'pgTAP search prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-search');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(81);

-- Role 38 has an approved search with a run waiting to start.
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (pg_temp.fid(68), pg_temp.fid(38), pg_temp.fid(78), pg_temp.fid(78));
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
) values (
  pg_temp.fid(78), pg_temp.fid(68), 1, 'human_edit'::app.strategy_version_source,
  pg_temp.fid(58), pg_temp.spec(), 'Variants', 'Criteria', 'Synthetic search fixture.',
  pg_temp.fid(11), 'Synthetic account executives.',
  '{"schemaVersion":1,"variants":[{"query":"synthetic account executives","numResults":10}]}'::jsonb);
select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(38), pg_temp.fid(78),
  0, 100, null, 'search-run-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(68), 'exa_search', null, null
) \gset run1_
select is(:'run1_outcome'::text, 'created', 'the fixture search for Role 38 is queued');

set local role provena_web;
select is(pg_temp.cap('t1', pg_temp.a(), 'The main chat', pg_temp.fid(21), pg_temp.fid(31)),
  'started', 'A starts a chat focused on Role 31');
select is(pg_temp.cap('tarch', pg_temp.a(), 'Archived chat', pg_temp.fid(21), pg_temp.fid(31)),
  'started', 'A starts a chat that is archived below');
select is(pg_temp.cap('tn', pg_temp.a(), 'Chat with no focus'), 'started',
  'A starts a chat with no focus');

-- Briefs the chats built, a lookup that grounded two companies, and an archived
-- chat and Role.
set local role provena_migrator;
insert into app.agent_sourcing_briefs (
  id, conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id
)
select pg_temp.fid3(brief.id_number), pg_temp.cnv(brief.label), pg_temp.fid(21),
  pg_temp.fid(brief.role_number), 1, '{"schemaVersion": 1}'::jsonb, 'member', pg_temp.fid(11)
from (values (101, 't1', 31), (102, 't1', 32), (103, 't1', 33), (104, 't1', 34),
  (105, 't1', 35), (106, 't1', 37), (107, 't1', 38), (108, 'tarch', 31)) as brief(id_number, label, role_number);
update app.agent_conversations
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(11)
where id = pg_temp.cnv('tarch');
update app.roles set status = 'archived', archived_at = pg_catalog.now()
where id = pg_temp.fid(34);
set local role provena_web;

select is(array[
    pg_temp.call('t1', 1, 'sourcing_propose_search'),
    pg_temp.call('t1', 2, 'company_lookup', 'ai_work'),
    pg_temp.call('t1', 3, 'sourcing_propose_search'),
    pg_temp.call('t1', 4, 'sourcing_propose_search'),
    pg_temp.call('t1', 5, 'sourcing_update_brief', 'internal_edit'),
    pg_temp.call('t1', 6, 'sourcing_propose_search'),
    pg_temp.call('t1', 7, 'sourcing_propose_search'),
    pg_temp.call('t1', 8, 'sourcing_propose_search'),
    pg_temp.call('t1', 9, 'sourcing_propose_search'),
    pg_temp.call('t1', 14, 'sourcing_propose_search'),
    pg_temp.call('t1', 19, 'sourcing_propose_search'),
    pg_temp.call('t1', 20, 'sourcing_propose_search'),
    pg_temp.call('tarch', 17, 'sourcing_propose_search')],
  pg_catalog.array_fill('begun'::text, array[13]),
  'the tool calls begin in each turn');
select is(pg_temp.done('t1', 2, 'company_lookup_results',
    '{"status": "ok", "data": {"companies": [
      {"providerCompanyId": "exa-1", "name": "Acme"},
      {"providerCompanyId": "exa-2", "name": "Globex"}]}}'::jsonb),
  'settled', 'an ok lookup grounds two companies');

-- 3. Saving ------------------------------------------------------------------

select is(pg_temp.sv('t1', 1, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(), 'Synthetic account executives.', true),
  'saved 1 1', 'the first save opens a thread and writes version 1 at lock 1');
select is(pg_temp.vcount(pg_temp.cnv('t1'), pg_temp.fid(31)), 1, 'the chat has one version');
select is(pg_temp.tcount(pg_temp.cnv('t1'), pg_temp.fid(31)), 1, 'and one thread');

set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(
    version_row.source::text, version_row.parent_version_id, version_row.generation_prompt,
    version_row.prompt_text, version_row.query_plan_json = version_row.filters_json -> 'queryPlan',
    version_row.agent_sourcing_brief_id, version_row.created_by_member_id,
    version_row.filters_display_text, version_row.criteria_display_text,
    version_row.role_brain_version_id = pg_temp.fid(51),
    version_row.version_number)
  from app.strategy_versions as version_row where version_row.id = pg_temp.ver(1)),
  pg_catalog.jsonb_build_array('prompt_generated', null, 'Synthetic account executives.',
    'Synthetic account executives.', true, pg_temp.fid3(101), pg_temp.fid(11),
    'filters text', 'criteria text', true, 1),
  'the version holds the persona text, the plan copy, the brief it was built from and the Role Brain');
select is((
  select pg_catalog.jsonb_build_array(strategy_row.thread_number, strategy_row.created_by_member_id,
    strategy_row.agent_conversation_id, strategy_row.current_version_id = pg_temp.ver(1),
    strategy_row.latest_approved_version_id, strategy_row.lock_version, strategy_row.archived_at)
  from app.strategies as strategy_row
  where strategy_row.agent_conversation_id = pg_temp.cnv('t1')),
  pg_catalog.jsonb_build_array(1, pg_temp.fid(11), pg_temp.cnv('t1'), true, null, 1, null),
  'the thread is linked to the chat, current at the new version and not approved');
select is((
  select pg_catalog.jsonb_build_array(audit.agent_turn_id, audit.agent_tool_call_id,
    audit.agent_proposed_action_id, audit.actor_kind::text, audit.member_id,
    audit.resource_type, audit.after_json - 'strategyId')
  from app.audit_events as audit
  where audit.action = 'agent.sourcing_search_saved' and audit.resource_id = pg_temp.ver(1)),
  pg_catalog.jsonb_build_array(pg_temp.trn('t1'), pg_temp.cid(1), null, 'member', pg_temp.fid(11),
    'strategy_version',
    pg_catalog.jsonb_build_object('conversationId', pg_temp.cnv('t1'), 'toolCallId', pg_temp.cid(1),
      'versionNumber', 1, 'briefVersionNumber', 1, 'variantCount', 1)),
  'the audit row carries ids and counts only, stamped with the turn and the call');
set local role provena_web;

select is(pg_temp.sv('t1', 1, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(), 'Another text.'),
  'replayed 1 1', 'the same tool call again answers with the version it wrote, whatever it sends');
select is(pg_temp.vcount(pg_temp.cnv('t1'), pg_temp.fid(31)), 1, 'a replay writes nothing');

select is(pg_temp.sv('t1', 3, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(pg_catalog.jsonb_build_array('exa-1', 'exa-2'), pg_catalog.jsonb_build_array('exa-1'))),
  'saved 2 2', 'a second call saves version 2 in the same thread at lock 2');
set local role provena_migrator;
select is((
  select pg_catalog.jsonb_build_array(version_row.parent_version_id = pg_temp.ver(1),
    version_row.version_number)
  from app.strategy_versions as version_row where version_row.id = pg_temp.ver(3)),
  pg_catalog.jsonb_build_array(true, 2), 'its parent is version 1');
select is(pg_temp.tcount(pg_temp.cnv('t1'), pg_temp.fid(31)), 1, 'there is still one thread');
set local role provena_web;

select is((select outcome from private.request_sourcing_run(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.fid(31), pg_temp.ver(3),
    0, 100, null, 'search-run-unapproved', pg_catalog.gen_random_uuid(), 50, null,
    null, current_date,
    pg_temp.sid(pg_temp.cnv('t1')),
    'exa_search', null, null)),
  'not_approved', 'the saved version cannot be run: nothing approved it');

-- Refusals, each before any write.
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(pg_catalog.jsonb_build_array('exa-404'))),
  'company_ungrounded - -', 'a company in a requirement no lookup returned is refused');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(null, pg_catalog.jsonb_build_array('exa-404'))),
  'company_ungrounded - -', 'so is one in a ranking criterion');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(pg_catalog.jsonb_build_array('exa-1', 'exa-404'))),
  'company_ungrounded - -', 'and one among grounded ones');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 2,
    pg_temp.spec()),
  'brief_changed - -', 'a brief version the id does not hold is refused');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(105), 1,
    pg_temp.spec()),
  'not_found - -', 'another conversation''s brief is not found');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_catalog.gen_random_uuid(), 1,
    pg_temp.spec()),
  'not_found - -', 'a brief that does not exist is not found');

select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(32), pg_temp.fid3(101), 1,
    pg_temp.spec()),
  'role_not_in_focus - -', 'a Role that is not the chat''s focus is refused');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('tn'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec()),
  'role_not_in_focus - -', 'a chat with no focus refuses every Role');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(), 'x', false, pg_temp.b()),
  'not_found - -', 'another Member cannot save into the chat');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(), 'x', false, pg_temp.r()),
  'actor_forbidden - -', 'a Member who is not active is forbidden');

select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_catalog.jsonb_set(pg_temp.spec(), '{kind}', '"other"')),
  'invalid_request - -', 'a spec that is not a checklist is invalid');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_catalog.jsonb_set(pg_temp.spec(), '{schemaVersion}', '1')),
  'invalid_request - -', 'a spec that is not version 2 is invalid');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(null, null, '[]')),
  'invalid_request - -', 'a plan with no variant is invalid');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(null, null, '[{"query": "x", "numResults": 500}]')),
  'invalid_request - -', 'a variant over a hundred results is invalid');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(), '   '),
  'invalid_request - -', 'a blank persona text is invalid');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1,
    pg_temp.spec(), pg_catalog.repeat('x', 1501)),
  'invalid_request - -', 'a persona text over 1,500 characters is invalid');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 0,
    pg_temp.spec()),
  'invalid_request - -', 'brief version 0 is invalid');

-- A call that is not a running sourcing_propose_search call of this chat's turn.
select is(pg_temp.sv('t1', 5, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1, pg_temp.spec()),
  'stale - -', 'a call of another tool is stale');
select is(pg_temp.sv('t1', 99, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1, pg_temp.spec()),
  'stale - -', 'a call that does not exist is stale');
select is(pg_temp.sv('tarch', 17, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1, pg_temp.spec()),
  'stale - -', 'a call of another conversation is stale');
select is(pg_temp.done('t1', 6, 'sourcing_run_proposal', '{"status": "refused"}'::jsonb, 'refused'),
  'settled', 'call 6 ends');
select is(pg_temp.sv('t1', 6, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1, pg_temp.spec()),
  'stale - -', 'a call that has ended is stale');
select is(pg_temp.vcount(pg_temp.cnv('t1'), pg_temp.fid(31)), 2,
  'no refusal wrote a version');

-- The Role and the chat. The one chat is moved from Role to Role with the focus
-- as the owner of the table would, because a Member runs three turns at most.
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(32) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(32), pg_temp.fid3(102), 1, pg_temp.spec()),
  'role_not_active - -', 'a draft Role is refused: activating it is not done from the chat');
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(33) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(33), pg_temp.fid3(103), 1, pg_temp.spec()),
  'role_brain_not_approved - -', 'a Role whose Role Brain is not approved is refused');
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(34) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(34), pg_temp.fid3(104), 1, pg_temp.spec()),
  'role_locked - -', 'an archived Role is refused');
select is(pg_temp.sv('tarch', 17, pg_temp.cnv('tarch'), pg_temp.fid(31), pg_temp.fid3(108), 1, pg_temp.spec()),
  'conversation_archived - -', 'an archived chat is refused');
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(38) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(38), pg_temp.fid3(107), 1, pg_temp.spec()),
  'run_active - -', 'a Role with a search that has not finished is refused');
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(31) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 7, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1, pg_temp.spec(),
    'x', false, null),
  'saved 3 3', 'a refused call leaves the thread ready for the next save');

-- A newer brief makes the old one stale; an archived thread is replaced.
set local role provena_migrator;
insert into app.agent_sourcing_briefs (
  id, conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id
) values (pg_temp.fid3(109), pg_temp.cnv('t1'), pg_temp.fid(21), pg_temp.fid(31), 2,
  '{"schemaVersion": 1}'::jsonb, 'member', pg_temp.fid(11));
set local role provena_web;
select is(pg_temp.sv('t1', 8, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(101), 1, pg_temp.spec()),
  'brief_changed - -', 'a brief that a newer version replaced is refused');
select is(pg_temp.sv('t1', 8, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(109), 2, pg_temp.spec()),
  'saved 4 4', 'the newer brief saves');
set local role provena_migrator;
select is((select agent_sourcing_brief_id from app.strategy_versions where id = pg_temp.ver(8)),
  pg_temp.fid3(109), 'the version carries the newer brief id');
update app.strategies
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(11)
where agent_conversation_id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 9, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(109), 2, pg_temp.spec()),
  'saved 1 1', 'after the thread is archived the chat opens a new one with its own version 1');
select is(pg_temp.tcount(pg_temp.cnv('t1'), pg_temp.fid(31)), 2, 'the chat has an archived thread and an open one');
set local role provena_migrator;
select is((select thread_number from app.strategies
  where agent_conversation_id = pg_temp.cnv('t1') and archived_at is null), 2,
  'the new thread takes the next number');
set local role provena_web;

-- A preference names no company ----------------------------------------------

-- Call 4 only ever fails below, so it is still running when the last save of this
-- block uses it. A turn begins at most 16 calls, so the saves reuse calls.
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(109), 2,
    pg_temp.pref(pg_temp.spec(pg_catalog.jsonb_build_array('exa-404')))),
  'company_ungrounded - -', 'a preference does not hide an ungrounded company in a requirement');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(109), 2,
    pg_temp.pref(pg_temp.spec(null, '[1]'::jsonb))),
  'company_ungrounded - -', 'a company id that is not a string is refused');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(109), 2,
    pg_temp.pref(pg_temp.spec(null, '["exa-1", null]'::jsonb))),
  'company_ungrounded - -', 'so is a null among the ids');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(109), 2,
    pg_catalog.jsonb_set(pg_temp.pref(pg_temp.spec()), '{ranking,0,companyIds}', '"exa-1"')),
  'company_ungrounded - -', 'and company ids that are not an array');
select is(pg_temp.vcount(pg_temp.cnv('t1'), pg_temp.fid(31)), 5, 'no refusal wrote a version');
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.fid3(109), 2,
    pg_temp.pref(pg_temp.spec(pg_catalog.jsonb_build_array('exa-1')))),
  'saved 2 2', 'a ranking criterion whose company ids are null saves, beside a grounded company');
set local role provena_migrator;
select is((select version_row.filters_json -> 'ranking' -> 0 -> 'companyIds'
  from app.strategy_versions as version_row where version_row.id = pg_temp.ver(4)),
  'null'::jsonb, 'the preference is stored with its null company ids');
set local role provena_web;

-- Restoring an archived thread of a chat that has since opened a newer one --------

select is(pg_temp.rst(pg_temp.a(), pg_temp.fid(31), pg_temp.old_thread(pg_temp.cnv('t1'), pg_temp.fid(31))),
  'conversation_thread_open', 'the restore is refused by name, not by the unique index');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.strategies
  where id = pg_temp.old_thread(pg_temp.cnv('t1'), pg_temp.fid(31))), 1,
  'the older thread is still archived');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'sourcing.chat_thread_restored'
    and resource_id = pg_temp.old_thread(pg_temp.cnv('t1'), pg_temp.fid(31))), 0,
  'and the refusal audited no restore');
update app.strategies
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(11)
where agent_conversation_id = pg_temp.cnv('t1') and role_id = pg_temp.fid(31) and archived_at is null;
set local role provena_web;
select is(pg_temp.rst(pg_temp.a(), pg_temp.fid(31), pg_temp.old_thread(pg_temp.cnv('t1'), pg_temp.fid(31))),
  'restored', 'once the newer thread is archived the older one restores');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from (
    select 1 from app.strategies
    where agent_conversation_id = pg_temp.cnv('t1') and role_id = pg_temp.fid(31) and archived_at is null)
  as open_thread), 1, 'the chat has one open thread for the Role');
set local role provena_web;

-- 4. The thread limit counts chat threads only ------------------------------------

set local role provena_migrator;
-- Role 35 already holds ten open threads from the Sourcing tab.
insert into app.strategies (id, role_id)
select pg_temp.fid3(300 + thread_number), pg_temp.fid(35)
from pg_catalog.generate_series(1, 10) as thread_number;
-- Role 37 holds ten open threads of ten other chats.
insert into app.agent_conversations (id, owner_member_id)
select pg_temp.fid3(200 + chat_number), pg_temp.fid(12)
from pg_catalog.generate_series(1, 10) as chat_number;
insert into app.strategies (id, role_id, agent_conversation_id)
select pg_temp.fid3(320 + chat_number), pg_temp.fid(37), pg_temp.fid3(200 + chat_number)
from pg_catalog.generate_series(1, 10) as chat_number;
select is((select pg_catalog.count(*)::integer from app.strategies
  where role_id = pg_temp.fid(35) and archived_at is null and agent_conversation_id is null), 10,
  'Role 35 holds ten open Sourcing tab threads');
select is((select pg_catalog.count(*)::integer from app.strategies
  where role_id = pg_temp.fid(37) and archived_at is null and agent_conversation_id is not null), 10,
  'Role 37 holds ten open chat threads');
set local role provena_web;

-- A thread the Sourcing tab opened restores as before: the chat check does not touch it.
set local role provena_migrator;
update app.strategies
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(11)
where id = pg_temp.fid3(301);
set local role provena_web;
select is(pg_temp.rst(pg_temp.a(), pg_temp.fid(35), pg_temp.fid3(301)), 'restored',
  'a Sourcing tab thread restores without a chat check');

set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(35) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 14, pg_temp.cnv('t1'), pg_temp.fid(35), pg_temp.fid3(105), 1, pg_temp.spec()),
  'saved 1 1', 'ten open Sourcing tab threads do not block a chat search');
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(37) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(37), pg_temp.fid3(106), 1, pg_temp.spec()),
  'thread_limit - -', 'ten open chat threads block a new one');
select is(pg_temp.tcount(pg_temp.cnv('t1'), pg_temp.fid(37)), 0, 'the refusal opened no thread');

set local role provena_migrator;
update app.strategies
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(11)
where id = pg_temp.fid3(321);
set local role provena_web;
select is(pg_temp.sv('t1', 19, pg_temp.cnv('t1'), pg_temp.fid(37), pg_temp.fid3(106), 1, pg_temp.spec()),
  'saved 1 1', 'an archived chat thread no longer counts');
select is(pg_temp.sv('t1', 20, pg_temp.cnv('t1'), pg_temp.fid(37), pg_temp.fid3(106), 1, pg_temp.spec()),
  'saved 2 2', 'a chat that already has its thread saves again without counting itself');

-- Archiving a chat frees its thread's place in the limit: Role 36 holds ten open
-- threads of ten chats, first live and then archived.
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(36) where id = pg_temp.cnv('t1');
insert into app.agent_sourcing_briefs (
  id, conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id
) values (pg_temp.fid3(110), pg_temp.cnv('t1'), pg_temp.fid(21), pg_temp.fid(36), 1,
  '{"schemaVersion": 1}'::jsonb, 'member', pg_temp.fid(11));
insert into app.agent_conversations (id, owner_member_id)
select pg_temp.fid3(220 + chat_number), pg_temp.fid(12)
from pg_catalog.generate_series(1, 10) as chat_number;
insert into app.strategies (id, role_id, agent_conversation_id)
select pg_temp.fid3(340 + chat_number), pg_temp.fid(36), pg_temp.fid3(220 + chat_number)
from pg_catalog.generate_series(1, 10) as chat_number;
set local role provena_web;
select is(pg_temp.sv('t1', 4, pg_temp.cnv('t1'), pg_temp.fid(36), pg_temp.fid3(110), 1, pg_temp.spec()),
  'thread_limit - -', 'ten open threads of live chats still block a new one');
set local role provena_migrator;
update app.agent_conversations
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(12)
where id in (select pg_temp.fid3(220 + chat_number) from pg_catalog.generate_series(1, 10) as chat_number);
set local role provena_web;
select is(pg_temp.sv('t1', 14, pg_temp.cnv('t1'), pg_temp.fid(36), pg_temp.fid3(110), 1, pg_temp.spec()),
  'saved 1 1', 'the same ten threads, their chats archived, do not');

-- The old doors keep their own limit.
select is((select outcome from private.create_sourcing_chat_thread(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.fid(35), 'search-old-door',
    pg_catalog.gen_random_uuid())),
  'thread_limit', 'the Sourcing tab still refuses an eleventh open thread');

-- 5. The settle door opens a watch for the new tool's run -------------------------

reset role;
create function pg_temp.prop(label text, n integer, role uuid) returns text language sql as $$
  select outcome from private.create_agent_proposed_action(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'spend', pg_catalog.jsonb_build_object('roleId', $3, 'n', $2),
    '{"title": "Run"}', '[]')
$$;
create function pg_temp.pid(n integer) returns uuid language sql stable security definer as $$
  select proposal.id from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
create function pg_temp.sha(n integer) returns text language sql stable security definer as $$
  select proposal.payload_sha256 from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
create function pg_temp.proposed(label text, n integer) returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'proposed', null, 'sourcing_run_proposal',
    pg_catalog.jsonb_build_object('status', 'proposed', 'proposalId', pg_temp.pid($2), 'data', '{}'::jsonb),
    pg_catalog.jsonb_build_object('proposalId', pg_temp.pid($2), 'status', 'proposed'), null)
$$;
-- Proposes call n, confirms it and settles it as an executed search of the run.
create function pg_temp.exe(label text, n integer, role uuid, run uuid) returns text language plpgsql as $$
declare
  created_outcome text;
  proposed_outcome text;
  begun_outcome text;
begin
  -- One statement each: a stable helper reads the rows the step before wrote only
  -- from a statement that starts after it.
  created_outcome := pg_temp.prop($1, $2, $3);
  proposed_outcome := pg_temp.proposed($1, $2);
  begun_outcome := (
    select outcome from private.begin_agent_proposed_action(
      pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.pid($2), pg_temp.sha($2),
      '{}', pg_temp.key($2)));
  if created_outcome || proposed_outcome || begun_outcome
    is distinct from 'createdsettledbegun'
  then
    return created_outcome || proposed_outcome || begun_outcome;
  end if;
  return (select outcome from private.settle_agent_proposed_action(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.pid($2), pg_temp.key($2),
    'executed', 'run_requested', pg_catalog.jsonb_build_object('runId', $4),
    pg_catalog.gen_random_uuid()));
end
$$;
create function pg_temp.wstate(c uuid) returns text language sql stable security definer as $$
  select watch.state from app.agent_job_watches as watch where watch.conversation_id = $1 $$;
create function pg_temp.watches(c uuid) returns integer language sql stable security definer as $$
  select pg_catalog.count(*)::integer from app.agent_job_watches as watch where watch.conversation_id = $1 $$;

set local role provena_web;

-- The conversation, focused on Role 38, runs three more calls under three tool names.
set local role provena_migrator;
update app.agent_conversations set role_id = pg_temp.fid(38) where id = pg_temp.cnv('t1');
set local role provena_web;
select is(array[
    pg_temp.call('t1', 31, 'sourcing_propose_search'),
    pg_temp.call('t1', 32, 'sourcing_run_search'),
    pg_temp.call('t1', 33, 'sourcing_other_tool')],
  array['begun', 'begun', 'begun'], 'three spend calls begin');
select is(pg_temp.exe('t1', 33, pg_temp.fid(38), :'run1_run_id'::uuid), 'settled',
  'an executed search of another tool name settles');
select is(pg_temp.watches(pg_temp.cnv('t1')), 0, 'and opens no watch');
select is(pg_temp.exe('t1', 31, pg_temp.fid(38), :'run1_run_id'::uuid), 'settled',
  'an executed sourcing_propose_search settles');
select is(pg_temp.watches(pg_temp.cnv('t1')), 1, 'and opens a watch on its run');
select is(pg_temp.wstate(pg_temp.cnv('t1')), 'queued',
  'the watch starts queued');
select is(pg_temp.exe('t1', 32, pg_temp.fid(38), :'run1_run_id'::uuid), 'settled',
  'an executed sourcing_run_search of an earlier build settles');
select is(pg_temp.watches(pg_temp.cnv('t1')), 1,
  'and finds the watch the run already has: one watch per run and chat');

select * from finish();
rollback;
