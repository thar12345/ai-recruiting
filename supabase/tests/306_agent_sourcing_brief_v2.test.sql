-- PRO-603: the search brief is stored as schemaVersion 2. The revision row, the
-- save door's grants, the relaxed check on the table, and the door itself: it
-- saves a version 2 brief and still a version 1 one, and refuses every other
-- envelope.
begin;

select plan(20);

-- Fixture ids: 306xx. Auth user 01, Member 11, Company 21, Role 31, prompt 41.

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

create function pg_temp.a() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000030611'::uuid $$;
create function pg_temp.au() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000030601'::uuid $$;
create function pg_temp.company1() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000030621'::uuid $$;
create function pg_temp.role1() returns uuid language sql immutable as $$
  select '00000000-0000-4000-8000-000000030631'::uuid $$;
create function pg_temp.cnv() returns uuid language sql stable as $$
  select conversation_id from req where req.label = 't1' and outcome = 'started' order by ctid limit 1
$$;
create function pg_temp.trn() returns uuid language sql stable as $$
  select turn_id from req where req.label = 't1' and outcome = 'started' order by ctid limit 1
$$;
create function pg_temp.tok() returns uuid language sql stable as $$
  select runner_token from req where req.label = 't1' and outcome = 'started' order by ctid limit 1
$$;
create function pg_temp.cap() returns text language sql as $$
  with result as (
    insert into req
    select 't1', pg_temp.a(), q.*
    from private.request_agent_turn(
      pg_temp.a(), pg_temp.au(), null, 'The brief chat', null, null,
      pg_catalog.gen_random_uuid(), null, pg_catalog.gen_random_uuid()) as q
    returning outcome)
  select outcome from result
$$;
create function pg_temp.lv() returns bigint language sql as $$
  select (head.conversation_json ->> 'lockVersion')::bigint
  from private.load_agent_conversation_head(pg_temp.a(), pg_temp.au(), pg_temp.cnv()) as head
$$;
-- Saves as the Member and returns outcome and version as text.
create function pg_temp.sv(expected integer, brief jsonb) returns text language sql as $$
  select saved.outcome || ' ' || coalesce(saved.version_number::text, '-')
  from private.save_agent_sourcing_brief(
    pg_temp.a(), pg_temp.au(), pg_temp.cnv(), pg_temp.role1(), $1, $2,
    'member', null, pg_catalog.gen_random_uuid()) as saved
$$;
create function pg_temp.direct(version integer, brief jsonb) returns void language sql as $$
  insert into app.agent_sourcing_briefs (
    conversation_id, company_id, role_id, version_number, brief_json, source,
    created_by_member_id)
  values (pg_temp.cnv(), pg_temp.company1(), pg_temp.role1(), $1, $2, 'member', pg_temp.a())
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116211246'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous ledger floor: the web minimum moves in code, not in the ledger');

select has_function('private', 'save_agent_sourcing_brief',
  array['uuid','uuid','uuid','uuid','integer','jsonb','text','uuid','uuid'],
  'the save door keeps its signature');
select function_privs_are('private', 'save_agent_sourcing_brief',
  array['uuid','uuid','uuid','uuid','integer','jsonb','text','uuid','uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can call the save door');
select function_privs_are('private', 'save_agent_sourcing_brief',
  array['uuid','uuid','uuid','uuid','integer','jsonb','text','uuid','uuid'],
  'provena_worker', array[]::text[], 'the worker runtime cannot call the save door');
select function_privs_are('private', 'save_agent_sourcing_brief',
  array['uuid','uuid','uuid','uuid','integer','jsonb','text','uuid','uuid'],
  'authenticated', array[]::text[], 'the browser role cannot call the save door');
select function_privs_are('private', 'save_agent_sourcing_brief',
  array['uuid','uuid','uuid','uuid','integer','jsonb','text','uuid','uuid'],
  'anon', array[]::text[], 'the anonymous role cannot call the save door');

select ok((
  select constraint_row.convalidated
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%''1''::jsonb%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%''2''::jsonb%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%32768%'
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
    and constraint_row.conname = 'agent_sourcing_briefs_json_check'),
  'the table check is validated and names schema versions 1 and 2 and the size limit');

-- 2. Fixtures ----------------------------------------------------------------

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000030601');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000030611', '00000000-0000-4000-8000-000000030601', 'brief-v2@example.test', 'Brief V2');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000030621', 'Brief V2 Co', 'brief-v2-co', 'UTC', '00000000-0000-4000-8000-000000030611');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000030631', '00000000-0000-4000-8000-000000030621', 'Brief V2 Role', 'active', 'UTC', '00000000-0000-4000-8000-000000030611');
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000030641', 'agent_chat_turn', 92, 'pgtap-provider',
  'pgtap-model', 'pgTAP brief v2 prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-brief-v2');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000030641';

set local role provena_web;
select is(pg_temp.cap(), 'started', 'the Member starts a chat');
select is((select outcome from private.set_agent_conversation_focus(
    pg_temp.a(), pg_temp.au(), pg_temp.cnv(), pg_temp.lv(),
    pg_temp.company1(), pg_temp.role1(), 'member', pg_catalog.gen_random_uuid())),
  'focused', 'the chat is focused on the Role');
select is((select outcome from private.complete_agent_turn(
    pg_temp.a(), pg_temp.au(), pg_temp.trn(), pg_temp.tok())),
  'completed', 'the turn completes, so the Member may write the brief');

-- 3. The save door, as the web runtime ---------------------------------------

select is(pg_temp.sv(0, '{"schemaVersion": 2, "note": "current"}'::jsonb),
  'saved 1', 'a schemaVersion 2 brief is saved');
select is(pg_temp.sv(1, '{"schemaVersion": 1, "note": "legacy"}'::jsonb),
  'saved 2', 'a schemaVersion 1 brief is still saved');
select is(pg_temp.sv(2, '{"schemaVersion": 1, "note": "legacy"}'::jsonb),
  'unchanged 2', 'the same brief again is unchanged');
select is(pg_temp.sv(2, '{"schemaVersion": 3, "note": "future"}'::jsonb),
  'invalid_request -', 'schemaVersion 3 is refused');
select is(pg_temp.sv(2, '{"note": "no version"}'::jsonb),
  'invalid_request -', 'a brief with no schemaVersion is refused');
select is(pg_temp.sv(2, '{"schemaVersion": "2", "note": "text"}'::jsonb),
  'invalid_request -', 'a schemaVersion written as a string is refused');
select is((select loaded.brief_json ->> 'note'
    from private.load_agent_sourcing_brief(pg_temp.a(), pg_temp.au(), pg_temp.cnv(), pg_temp.role1()) as loaded),
  'legacy', 'the newest saved version is read back');

-- 4. The table check, as the owner role --------------------------------------

set local role provena_migrator;
select lives_ok($$select pg_temp.direct(3, '{"schemaVersion": 2}'::jsonb)$$,
  'a version 2 row can be stored directly');
select throws_ok($$select pg_temp.direct(4, '{"schemaVersion": 3}'::jsonb)$$, '23514',
  null, 'a schemaVersion 3 row is refused by the check');
select throws_ok($$select pg_temp.direct(4, '{"schemaVersion": "2"}'::jsonb)$$, '23514',
  null, 'a schemaVersion written as a string is refused by the check');

select * from finish();
rollback;
