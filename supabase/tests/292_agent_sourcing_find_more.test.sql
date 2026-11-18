-- PRO-588: Find more and revising a search from the Member's decisions. The thread
-- door, the feedback door with every outcome and the lineage it counts over, and
-- the settle door that opens a watch for a Find more run.
begin;

select plan(55);

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

-- Fixture ids: 292xx. Auth users 01-03, Members 11-13 (A owns the chats, B is a
-- second active Member, R is revoked), Companies 21 and 22, Roles 31 (main),
-- 32 (another Role in Company 21) and 34 (Company 22, archived later), prompt 81.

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
  select ('00000000-0000-4000-8000-0000000292' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.fid3(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000029' || pg_catalog.lpad($1::text, 3, '0'))::uuid $$;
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
  select ('00000000-0000-4000-8000-0000002926' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.key(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002927' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.call(label text, n integer, tool text, tier text default 'spend')
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.who($1), pg_temp.au(pg_temp.who($1)), pg_temp.trn($1), pg_temp.tok($1),
    pg_temp.cid($2), 'call-' || $2, $3, 1, $4, 'none', '{"roleId": "x"}')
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
-- A door's whole answer as one json document, with the person-free outcome first.
create function pg_temp.thread(conv uuid, role uuid, m uuid default null) returns jsonb
language sql as $$
  select pg_catalog.to_jsonb(door)
  from private.load_agent_sourcing_thread(
    coalesce($3, pg_temp.a()), pg_temp.au(coalesce($3, pg_temp.a())), $1, $2) as door $$;
create function pg_temp.feedback(conv uuid, role uuid, run uuid default null, m uuid default null)
returns jsonb language sql as $$
  select pg_catalog.to_jsonb(door)
  from private.load_agent_sourcing_feedback(
    coalesce($4, pg_temp.a()), pg_temp.au(coalesce($4, pg_temp.a())), $1, $2, $3) as door $$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116100700'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous ledger floor: the web minimum moves in code, not in the ledger');

select has_function('private', 'load_agent_sourcing_thread',
  array['uuid','uuid','uuid','uuid'], 'the thread door exists');
select has_function('private', 'load_agent_sourcing_feedback',
  array['uuid','uuid','uuid','uuid','uuid'], 'the feedback door exists');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('service_role', false),
    ('authenticator', false), ('supabase_auth_admin', false),
    ('provena_backup', false), ('provena_release_operator', false))
    as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('load_agent_sourcing_thread', 'load_agent_sourcing_feedback',
      'settle_agent_proposed_action')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'both new doors and the patched settle door are executable by the web runtime and no other role');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in ('load_agent_sourcing_thread', 'load_agent_sourcing_feedback')
    and (door.prosecdef is not true or door.proconfig is distinct from array['search_path=""']
      or door.provolatile <> 's')),
  0, 'both new doors are stable and security definer with an empty search path');
select is((
  select pg_catalog.array_agg(proc.proargnames[position.index] order by position.index)
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargnames, 1) as position(index)
  where proc.oid = 'private.load_agent_sourcing_thread(uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position.index] = 't'),
  array['outcome', 'strategy_id', 'current_version_id', 'current_version_brief_id'],
  'the thread door returns ids only');
select is((
  select pg_catalog.array_agg(proc.proargnames[position.index] order by position.index)
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargnames, 1) as position(index)
  where proc.oid = 'private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position.index] = 't'),
  array['outcome', 'feedback_json'],
  'the feedback door returns an outcome and counts');
select is((
  select pg_catalog.count(*)::integer
  from (values ('sourcing_run_search'), ('sourcing_propose_search'), ('sourcing_find_more'))
    as tool(name)
  where pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.settle_agent_proposed_action(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)'::pg_catalog.regprocedure),
    pg_catalog.format('''%s''', tool.name)) > 0),
  3, 'the settle door names Find more beside the two older search tools');

-- 2. Fixtures ----------------------------------------------------------------

insert into auth.users (id) values (pg_temp.fid(1)), (pg_temp.fid(2)), (pg_temp.fid(3));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.fid(11), pg_temp.fid(1), 'more-a@example.test', 'More A'),
  (pg_temp.fid(12), pg_temp.fid(2), 'more-b@example.test', 'More B'),
  (pg_temp.fid(13), pg_temp.fid(3), 'more-r@example.test', 'More R');
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(13);
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.fid(21), 'More Co', 'more-co', 'UTC', pg_temp.fid(11)),
  (pg_temp.fid(22), 'More Archived Co', 'more-archived-co', 'UTC', pg_temp.fid(11));
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.fid(31), pg_temp.fid(21), 'More Role', 'active', 'UTC', pg_temp.fid(11)),
  (pg_temp.fid(32), pg_temp.fid(21), 'More Other Role', 'active', 'UTC', pg_temp.fid(11)),
  (pg_temp.fid(34), pg_temp.fid(22), 'More Archived Role', 'active', 'UTC', pg_temp.fid(11));
insert into app.role_brains (id, role_id)
select pg_temp.fid(40 + role_number), pg_temp.fid(30 + role_number)
from (values (1), (2), (4)) as role(role_number);
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
)
select pg_temp.fid(50 + role_number), pg_temp.fid(40 + role_number),
  1, 'human_edit'::app.brain_version_source, 1,
  'more-brain-' || role_number, '{}'::jsonb, pg_temp.fid(11)
from (values (1), (2), (4)) as role(role_number);
update app.role_brains as brain_row
set current_version_id = version_row.id, latest_approved_version_id = version_row.id
from app.role_brain_versions as version_row
where version_row.role_brain_id = brain_row.id
  and version_row.content_checksum like 'more-brain-%';
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  pg_temp.fid(81), 'agent_chat_turn', 292, 'pgtap-provider',
  'pgtap-model', 'pgTAP find more prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-more');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(81);

set local role provena_web;
select is(pg_temp.cap('t1', pg_temp.a(), 'The main chat', pg_temp.fid(21), pg_temp.fid(31)),
  'started', 'A starts a chat focused on Role 31');
select is(pg_temp.cap('t2', pg_temp.b(), 'A chat on another Role', pg_temp.fid(21), pg_temp.fid(32)),
  'started', 'B starts a chat focused on Role 32');
select is(pg_temp.cap('t3', pg_temp.a(), 'A chat in a Company archived later', pg_temp.fid(22), pg_temp.fid(34)),
  'started', 'A starts a chat focused on the Role of Company 22');
select is(pg_temp.cap('tb', pg_temp.b(), 'B''s chat', pg_temp.fid(21), pg_temp.fid(31)),
  'started', 'B starts a chat focused on Role 31');
select is(pg_temp.cap('tn', pg_temp.a(), 'A chat with no focus'),
  'started', 'A starts a chat with no focus');

-- 3. The thread door ----------------------------------------------------------

select is(pg_temp.thread(pg_temp.cnv('t1'), pg_temp.fid(31)),
  '{"outcome": "no_thread", "strategy_id": null, "current_version_id": null,
    "current_version_brief_id": null}'::jsonb,
  'a chat that has opened no search has no thread');

-- The chat's thread (strategy 61) holds version 1 written without a brief link and
-- version 2 compiled from brief 102. Chat B's thread (62) searches the same Role.
set local role provena_migrator;
insert into app.agent_sourcing_briefs (
  id, conversation_id, company_id, role_id, version_number, brief_json, source, created_by_member_id
) values
  (pg_temp.fid3(101), pg_temp.cnv('t1'), pg_temp.fid(21), pg_temp.fid(31), 1,
   '{"schemaVersion": 1}'::jsonb, 'member', pg_temp.fid(11)),
  (pg_temp.fid3(102), pg_temp.cnv('t1'), pg_temp.fid(21), pg_temp.fid(31), 2,
   '{"schemaVersion": 1}'::jsonb, 'member', pg_temp.fid(11));
insert into app.strategies (id, role_id, thread_number, agent_conversation_id, created_by_member_id)
values
  (pg_temp.fid(61), pg_temp.fid(31), 1, pg_temp.cnv('t1'), pg_temp.fid(11)),
  (pg_temp.fid(62), pg_temp.fid(31), 2, pg_temp.cnv('tb'), pg_temp.fid(12)),
  (pg_temp.fid(63), pg_temp.fid(32), 1, pg_temp.cnv('t2'), pg_temp.fid(11));
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id,
  agent_sourcing_brief_id
)
select pg_temp.fid(70 + version.id_number), pg_temp.fid(version.thread_number), version.version_number,
  'human_edit'::app.strategy_version_source, pg_temp.fid(version.brain_number),
  '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"synthetic engineers","numResults":10}]},"ranking":[],"requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Variants', 'Criteria', 'Synthetic find more fixture.', pg_temp.fid(11), version.brief_id
from (values
  (1, 61, 1, 51, null::uuid),
  (2, 61, 2, 51, pg_temp.fid3(102)),
  (3, 62, 1, 51, null::uuid),
  (4, 63, 1, 52, null::uuid)) as version(id_number, thread_number, version_number, brain_number, brief_id);
update app.strategies set current_version_id = pg_temp.fid(71), latest_approved_version_id = pg_temp.fid(71)
where id = pg_temp.fid(61);
update app.strategies set current_version_id = pg_temp.fid(73), latest_approved_version_id = pg_temp.fid(73)
where id = pg_temp.fid(62);
update app.strategies set current_version_id = pg_temp.fid(74), latest_approved_version_id = pg_temp.fid(74)
where id = pg_temp.fid(63);
set local role provena_web;

select is(pg_temp.thread(pg_temp.cnv('t1'), pg_temp.fid(31)),
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'strategy_id', pg_temp.fid(61),
    'current_version_id', pg_temp.fid(71), 'current_version_brief_id', null),
  'a current version written without a brief link says so');

set local role provena_migrator;
update app.strategies set current_version_id = pg_temp.fid(72) where id = pg_temp.fid(61);
set local role provena_web;
select is(pg_temp.thread(pg_temp.cnv('t1'), pg_temp.fid(31)),
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'strategy_id', pg_temp.fid(61),
    'current_version_id', pg_temp.fid(72), 'current_version_brief_id', pg_temp.fid3(102)),
  'the current version names the brief row it was compiled from');

select is(pg_temp.thread(pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.b())->>'outcome', 'not_found',
  'another Member''s chat is not found');
select is(pg_temp.thread(pg_temp.cnv('t1'), pg_temp.fid(32))->>'outcome', 'not_found',
  'a Role other than the one in focus is not found');
select is(pg_temp.thread(pg_temp.cnv('tn'), pg_temp.fid(31))->>'outcome', 'not_found',
  'a chat with no focus is not found');
select is(pg_temp.thread(pg_catalog.gen_random_uuid(), pg_temp.fid(31))->>'outcome', 'not_found',
  'a conversation that does not exist is not found');
select is(pg_temp.thread(pg_temp.cnv('t1'), pg_temp.fid(31), pg_temp.r())->>'outcome', 'actor_forbidden',
  'a revoked Member is forbidden');
select is((select outcome from private.load_agent_sourcing_thread(
    pg_temp.a(), pg_temp.au(pg_temp.b()), pg_temp.cnv('t1'), pg_temp.fid(31))),
  'actor_forbidden', 'a Member id paired with another Member''s auth user is forbidden');
select is((select outcome from private.load_agent_sourcing_thread(
    null, pg_temp.au(pg_temp.a()), pg_temp.cnv('t1'), pg_temp.fid(31))),
  'invalid_request', 'a missing Member id is invalid');
select is((select outcome from private.load_agent_sourcing_thread(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.cnv('t1'), null)),
  'invalid_request', 'a missing Role id is invalid');

set local role provena_migrator;
update app.companies set status = 'archived', archived_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(22);
set local role provena_web;
select is(pg_temp.thread(pg_temp.cnv('t3'), pg_temp.fid(34))->>'outcome', 'role_not_found',
  'a Role of an archived Company is not found');

set local role provena_migrator;
update app.strategies
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(12)
where id = pg_temp.fid(62);
set local role provena_web;
select is(pg_temp.thread(pg_temp.cnv('tb'), pg_temp.fid(31), pg_temp.b())->>'outcome', 'no_thread',
  'an archived thread is no thread');

-- 4. The feedback door --------------------------------------------------------

select is(pg_temp.feedback(pg_temp.cnv('t2'), pg_temp.fid(32), null, pg_temp.b()),
  '{"outcome": "no_search", "feedback_json": null}'::jsonb,
  'a thread that has run nothing has no search to read feedback of');
select is(pg_temp.feedback(pg_temp.cnv('tn'), pg_temp.fid(31))->>'outcome', 'not_found',
  'a chat with no focus is not found');
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), null, pg_temp.b())->>'outcome', 'not_found',
  'another Member''s chat is not found');
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(32))->>'outcome', 'not_found',
  'a Role other than the one in focus is not found');
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), null, pg_temp.r())->>'outcome', 'actor_forbidden',
  'a revoked Member is forbidden');
select is(pg_temp.feedback(pg_temp.cnv('t3'), pg_temp.fid(34))->>'outcome', 'role_not_found',
  'a Role of an archived Company is not found');
select is((select outcome from private.load_agent_sourcing_feedback(
    pg_temp.a(), pg_temp.au(pg_temp.a()), null, pg_temp.fid(31), null)),
  'invalid_request', 'a missing conversation is invalid');

-- Runs. Thread 61 holds A1 (a root, run 1), A2 (continues A1, run 2), B1 (a new root
-- after a revision, run 3) and C1 (cancelled, run 4). Thread 62 of the other chat
-- holds X1 (run 5) and thread 63 of the other Role holds Y1 (run 1 of that Role).
set local role provena_migrator;
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id,
  status, attempt_number, idempotency_key, input_json, correlation_id, completed_at)
select pg_catalog.format('00000000-0000-4000-8000-0000002928c%s', run_index)::uuid,
  'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
  pg_catalog.format('00000000-0000-4000-8000-0000002928d%s', run_index)::uuid,
  'succeeded'::app.work_status, 1,
  pg_catalog.format('find-more-run-job-%s', run_index), '{}'::jsonb,
  pg_catalog.format('00000000-0000-4000-8000-0000002928f%s', run_index)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 6) as run_index;
-- run index: 1 A1, 2 A2, 3 B1, 4 C1, 5 X1, 6 Y1
insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
  strategy_version_id, role_brain_version_id, requested_batch_size, status,
  requested_by_member_id, job_run_id, correlation_id, completed_at,
  cost_cap_micro_usd, query_variant_cap)
select pg_catalog.format('00000000-0000-4000-8000-0000002928d%s', run.index)::uuid,
  case run.index when 6 then pg_temp.fid(32) else pg_temp.fid(31) end,
  case run.index when 5 then pg_temp.fid(62) when 6 then pg_temp.fid(63) else pg_temp.fid(61) end,
  case run.index when 6 then 1 else run.index end,
  'exa_search'::app.run_source,
  case run.index when 5 then pg_temp.fid(73) when 6 then pg_temp.fid(74)
    when 1 then pg_temp.fid(71) else pg_temp.fid(72) end,
  case run.index when 6 then pg_temp.fid(52) else pg_temp.fid(51) end,
  100,
  case run.index when 4 then 'cancelled' else 'completed' end::app.run_status,
  pg_temp.fid(11),
  pg_catalog.format('00000000-0000-4000-8000-0000002928c%s', run.index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-0000002928f%s', run.index)::uuid,
  pg_catalog.transaction_timestamp(), 1000000, 5
from (select generate_series as index from pg_catalog.generate_series(1, 6)) as run;
-- A2 continues A1.
update app.sourcing_runs
set parent_run_id = '00000000-0000-4000-8000-0000002928d1', lineage_kind = 'continuation',
  lineage_root_run_id = '00000000-0000-4000-8000-0000002928d1',
  page_size = 100, requested_match_count = 50
where id = '00000000-0000-4000-8000-0000002928d2';

-- People, snapshots and candidacies: one set per result of thread 61 and 62.
insert into app.people (id, full_name)
select pg_temp.fid3(200 + person_index), 'Synthetic Feedback Person ' || person_index
from pg_catalog.generate_series(1, 20) as person_index;
insert into app.person_profile_snapshots (id, person_id, profile_schema_version,
  full_name, profile_json, content_checksum, observed_at)
select pg_temp.fid3(220 + person_index), pg_temp.fid3(200 + person_index),
  2, 'Synthetic Feedback Person ' || person_index, '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat((person_index % 10)::text, 63) || pg_catalog.chr(97 + person_index),
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 20) as person_index;
set constraints all deferred;
insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
  current_state_event_id, surfaced_at)
select pg_temp.fid3(240 + person_index), pg_temp.fid(31), pg_temp.fid3(200 + person_index),
  'surfaced'::app.candidate_pipeline_state, pg_temp.fid3(260 + person_index),
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 20) as person_index;
insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id,
  company_id, from_state, to_state, actor_kind, actor_member_id, source_type, occurred_at)
select pg_temp.fid3(260 + person_index), pg_temp.fid3(240 + person_index), 1,
  pg_temp.fid(31), pg_temp.fid(21), null,
  'surfaced'::app.candidate_pipeline_state, 'member'::app.actor_kind, pg_temp.fid(11),
  'find_more_fixture', pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 20) as person_index;

-- Result n (1 to 8) of A1, c1 to c8 carried into A2 (people 1 to 8), n1 and n2 new in
-- A2 (people 9 and 10), b1 in B1 (person 11), k1 in the cancelled C1 (person 12), x1 in
-- X1 (person 13).
insert into app.sourcing_run_results (id, sourcing_run_id, role_id,
  strategy_version_id, person_id, candidacy_id, profile_snapshot_id, provider_rank,
  is_net_new, eligibility, review_disposition, band, match_rank, match_score,
  signal_scores_json, carried_from_result_id)
select pg_temp.fid3(300 + result.id_number),
  pg_catalog.format('00000000-0000-4000-8000-0000002928d%s', result.run_index)::uuid,
  pg_temp.fid(31),
  case result.run_index when 1 then pg_temp.fid(71) when 5 then pg_temp.fid(73) else pg_temp.fid(72) end,
  pg_temp.fid3(200 + result.person_index), pg_temp.fid3(240 + result.person_index),
  pg_temp.fid3(220 + result.person_index), result.id_number, true, 'eligible',
  result.disposition, 'match', result.id_number, 90 - result.id_number, '{}'::jsonb,
  case when result.carried_from is null then null else pg_temp.fid3(300 + result.carried_from) end
from (values
  -- id, run, person, disposition, carried from
  (1, 1, 1, 'rejected', null::integer), (2, 1, 2, 'rejected', null), (3, 1, 3, 'rejected', null),
  (4, 1, 4, 'rejected', null), (5, 1, 5, 'rejected', null), (6, 1, 6, 'rejected', null),
  (7, 1, 7, 'approved', null), (8, 1, 8, 'approved', null),
  (11, 2, 1, 'rejected', 1), (12, 2, 2, 'rejected', 2), (13, 2, 3, 'rejected', 3),
  (14, 2, 4, 'rejected', 4), (15, 2, 5, 'rejected', 5), (16, 2, 6, 'rejected', 6),
  (17, 2, 7, 'approved', 7), (18, 2, 8, 'approved', 8),
  (21, 2, 9, 'rejected', null), (22, 2, 10, 'rejected', null),
  (31, 3, 11, 'rejected', null), (41, 4, 12, 'rejected', null), (51, 5, 13, 'rejected', null)
) as result(id_number, run_index, person_index, disposition, carried_from);

-- The decisions. A bulk confirmation's rows carry a valid version 5 context with
-- view agent_batch and source agent_proposal; the others are one-by-one panel
-- decisions or carry none.
insert into app.feedback_events (id, company_id, role_id, candidacy_id, strategy_version_id,
  kind, reason_code, reason_text, structured_feedback_json, actor_kind, actor_member_id,
  occurred_at, source_type, source_id)
select pg_temp.fid3(400 + decision.id_number), pg_temp.fid(21), pg_temp.fid(31),
  pg_temp.fid3(240 + decision.person_index), pg_temp.fid(72), 'cpl_rejection'::app.feedback_kind,
  decision.code, decision.reason_text,
  pg_catalog.jsonb_build_object('schemaVersion', 1, 'sourceKind', decision.kind,
    'sourceCode', decision.code, 'sourceItemId', decision.item_id,
    'sourceText', decision.source_text, 'note', decision.note),
  'member'::app.actor_kind, pg_temp.fid(11), pg_catalog.transaction_timestamp(),
  'review_action', pg_temp.fid3(500 + decision.id_number)
from (values
  (1, 1, 'standard', 'too_senior', null, 'Too senior', null, null),
  (2, 2, 'standard', 'too_senior', null, 'Too senior', null, null),
  (3, 3, 'standard', 'too_senior', null, 'Too senior', null, null),
  (4, 4, 'standard', 'too_junior', null, 'Too junior', null, null),
  (5, 5, 'brain', 'role_brain_anti_pattern', pg_temp.fid3(600)::text,
    pg_catalog.repeat('Agency recruiters ', 15), null, null),
  (6, 6, 'custom', 'custom', null, 'SECRET-CUSTOM-WORDS about a person', 'SECRET-CUSTOM-WORDS about a person', null),
  (21, 9, 'standard', 'too_senior', null, 'Too senior', 'SECRET-NOTE about a person', 'SECRET-NOTE about a person'),
  (22, 10, 'standard', 'wrong_industry', null, 'Wrong industry', null, null),
  (31, 11, 'standard', 'tenure_too_long', null, 'Tenure too long', null, null),
  (41, 12, 'standard', 'too_senior', null, 'Too senior', null, null),
  (51, 13, 'standard', 'too_senior', null, 'Too senior', null, null)
) as decision(id_number, person_index, kind, code, item_id, source_text, reason_text, note);
insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action,
  actor_member_id, feedback_event_id, occurred_at, decision_context_json)
select pg_temp.fid3(500 + decision.id_number), pg_temp.fid3(300 + decision.id_number),
  pg_temp.fid3(240 + decision.person_index), decision.action::app.review_action,
  pg_temp.fid(11), case when decision.action = 'reject' then pg_temp.fid3(400 + decision.id_number) end,
  pg_catalog.transaction_timestamp(),
  case decision.context
    when 'panel' then pg_catalog.jsonb_build_object('schemaVersion', 5, 'view', 'pack_panel',
      'conversationId', pg_temp.cnv('t1'), 'turnId', pg_temp.trn('t1'), 'toolCallId', pg_temp.cid(1),
      'cardOrdinal', 1, 'cardsShown', 1, 'band', 'match', 'promptVersionId', pg_temp.fid(81),
      'dwellMs', null, 'dialogOpenMs', null, 'firstReasonCode', null, 'source', 'member',
      'proposedActionId', null)
    when 'batch' then pg_catalog.jsonb_build_object('schemaVersion', 5, 'view', 'agent_batch',
      'conversationId', pg_temp.cnv('t1'), 'turnId', pg_temp.trn('t1'), 'toolCallId', pg_temp.cid(1),
      'cardOrdinal', 1, 'cardsShown', 1, 'band', 'match', 'promptVersionId', pg_temp.fid(81),
      'dwellMs', null, 'dialogOpenMs', null, 'firstReasonCode', null, 'source', 'agent_proposal',
      'proposedActionId', pg_temp.fid(99))
    end
from (values
  (1, 1, 'reject', null), (2, 2, 'reject', 'panel'), (3, 3, 'reject', 'batch'),
  (4, 4, 'reject', 'batch'), (5, 5, 'reject', null), (6, 6, 'reject', null),
  (7, 7, 'approve', null), (8, 8, 'approve', 'batch'),
  (21, 9, 'reject', null), (22, 10, 'reject', 'batch'),
  (31, 11, 'reject', null), (41, 12, 'reject', null), (51, 13, 'reject', null)
) as decision(id_number, person_index, action, context);

-- PRO-527: the Member later changed person 7 from approved to rejected on the
-- tip run's row. The switch is a new, superseding action; the approval stays
-- stored, and the person counts once, by the decision that stands.
insert into app.feedback_events (id, company_id, role_id, candidacy_id, strategy_version_id,
  kind, reason_code, reason_text, structured_feedback_json, actor_kind, actor_member_id,
  occurred_at, source_type, source_id)
values (pg_temp.fid3(457), pg_temp.fid(21), pg_temp.fid(31), pg_temp.fid3(247), pg_temp.fid(72),
  'cpl_rejection'::app.feedback_kind, 'too_junior', null,
  pg_catalog.jsonb_build_object('schemaVersion', 1, 'sourceKind', 'standard',
    'sourceCode', 'too_junior', 'sourceItemId', null, 'sourceText', 'Too junior', 'note', null),
  'member'::app.actor_kind, pg_temp.fid(11), pg_catalog.transaction_timestamp(),
  'review_action', pg_temp.fid3(557));
insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action,
  actor_member_id, feedback_event_id, occurred_at, decision_context_json,
  supersedes_review_action_id)
values (pg_temp.fid3(557), pg_temp.fid3(317), pg_temp.fid3(247), 'reject'::app.review_action,
  pg_temp.fid(11), pg_temp.fid3(457), pg_catalog.transaction_timestamp(),
  pg_catalog.jsonb_build_object('schemaVersion', 5, 'view', 'pack_panel',
    'conversationId', pg_temp.cnv('t1'), 'turnId', pg_temp.trn('t1'), 'toolCallId', pg_temp.cid(1),
    'cardOrdinal', 1, 'cardsShown', 1, 'band', 'match', 'promptVersionId', pg_temp.fid(81),
    'dwellMs', null, 'dialogOpenMs', null, 'firstReasonCode', null, 'source', 'member',
    'proposedActionId', null),
  pg_temp.fid3(507));
set local role provena_web;

-- A1 and A2 are one lineage, so the pack asked for by either counts both runs and
-- every decision once: the carried rows hold no decision of their own.
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d2'::uuid),
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'feedback_json', pg_catalog.jsonb_build_object(
    'packId', '00000000-0000-4000-8000-0000002928d2'::uuid,
    'runCount', 2,
    'decided', '{"approved": {"agentBatch": 1, "oneByOne": 0},
                 "rejected": {"agentBatch": 3, "oneByOne": 6}}'::jsonb,
    'standardReasons', '[{"code": "too_senior", "counts": {"agentBatch": 1, "oneByOne": 3}},
                         {"code": "too_junior", "counts": {"agentBatch": 1, "oneByOne": 1}},
                         {"code": "wrong_industry", "counts": {"agentBatch": 1, "oneByOne": 0}}]'::jsonb,
    'brainReasons', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'itemId', pg_temp.fid3(600),
      'text', pg_catalog.left(pg_catalog.repeat('Agency recruiters ', 15), 200),
      'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb)),
    'customCounts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb)),
  'the lineage of the continuation counts every person once by the decision that stands, bulk decisions apart from one-by-one ones');

select is((
  select pg_catalog.sum((counts.value)::integer)::integer
  from pg_catalog.jsonb_each(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31),
      '00000000-0000-4000-8000-0000002928d2'::uuid) #> '{feedback_json,decided}') as kind(key, value),
    pg_catalog.jsonb_each(kind.value) as counts(key, value)),
  10, 'a switched person is one of ten decided people, not two decisions');

select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d1'::uuid)
    #>> '{feedback_json,decided}',
  pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d2'::uuid)
    #>> '{feedback_json,decided}',
  'asking for the root of the lineage reads the same decisions');

-- No custom wording, no note, no person and no candidacy ever leaves the door.
select is((
  select pg_catalog.count(*)::integer
  from (select pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31),
      '00000000-0000-4000-8000-0000002928d2'::uuid)::text as answer) as door
  where door.answer like '%SECRET%'
    or exists (
      select 1 from pg_catalog.generate_series(1, 20) as person(index)
      where pg_catalog.strpos(door.answer, pg_temp.fid3(200 + person.index)::text) > 0
        or pg_catalog.strpos(door.answer, pg_temp.fid3(240 + person.index)::text) > 0)),
  0, 'the answer holds no custom wording, no note, no person id and no candidacy id');

-- With no run named, the pack is the thread's newest run: B1, a new root after a
-- revision, so what the Member decided before it is not counted again. The cancelled
-- run after it is skipped.
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31)),
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'feedback_json', pg_catalog.jsonb_build_object(
    'packId', '00000000-0000-4000-8000-0000002928d3'::uuid,
    'runCount', 1,
    'decided', '{"approved": {"agentBatch": 0, "oneByOne": 0},
                 "rejected": {"agentBatch": 0, "oneByOne": 1}}'::jsonb,
    'standardReasons', '[{"code": "tenure_too_long", "counts": {"agentBatch": 0, "oneByOne": 1}}]'::jsonb,
    'brainReasons', '[]'::jsonb,
    'customCounts', '{"agentBatch": 0, "oneByOne": 0}'::jsonb)),
  'the newest search counts its own lineage only, and skips a cancelled run');

select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d4'::uuid)->>'outcome',
  'run_not_found', 'a cancelled run is not found');
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d5'::uuid)->>'outcome',
  'run_not_found', 'a run of another chat''s thread is not found');
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d6'::uuid)->>'outcome',
  'run_not_found', 'a run of another Role is not found');
select is(pg_temp.feedback(pg_temp.cnv('t1'), pg_temp.fid(31), pg_catalog.gen_random_uuid())->>'outcome',
  'run_not_found', 'a run that does not exist is not found');

-- The door writes nothing.
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions
  where sourcing_run_result_id in (select id from app.sourcing_run_results
    where sourcing_run_id in (select id from app.sourcing_runs where role_id = pg_temp.fid(31)))),
  14, 'reading feedback left the decisions as they were');
set local role provena_web;

-- 5. The settle door opens a watch for a Find more run ----------------------------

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
create function pg_temp.watches(c uuid) returns integer language sql stable security definer as $$
  select pg_catalog.count(*)::integer from app.agent_job_watches as watch where watch.conversation_id = $1 $$;
create function pg_temp.watched(c uuid) returns uuid[] language sql stable security definer as $$
  select coalesce(pg_catalog.array_agg(watch.resource_id order by watch.resource_id), '{}'::uuid[])
  from app.agent_job_watches as watch where watch.conversation_id = $1 $$;

set local role provena_web;
select is(array[
    pg_temp.call('t1', 31, 'sourcing_find_more'),
    pg_temp.call('t1', 32, 'sourcing_other_tool'),
    pg_temp.call('t1', 33, 'sourcing_propose_search'),
    pg_temp.call('t1', 34, 'sourcing_run_search'),
    pg_temp.call('t1', 35, 'sourcing_find_more'),
    pg_temp.call('t1', 36, 'sourcing_find_more')],
  array['begun', 'begun', 'begun', 'begun', 'begun', 'begun'], 'six spend calls begin');
select is(pg_temp.exe('t1', 32, pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d1'::uuid), 'settled',
  'an executed search of another tool name settles');
select is(pg_temp.watches(pg_temp.cnv('t1')), 0, 'and opens no watch');
select is(pg_temp.exe('t1', 31, pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d2'::uuid), 'settled',
  'an executed sourcing_find_more settles');
select is(pg_temp.watched(pg_temp.cnv('t1')), array['00000000-0000-4000-8000-0000002928d2']::uuid[],
  'and opens a watch on the new pack''s run');
select is(pg_temp.exe('t1', 33, pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d3'::uuid), 'settled',
  'an executed sourcing_propose_search still settles');
select is(pg_temp.exe('t1', 34, pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d1'::uuid), 'settled',
  'an executed sourcing_run_search of an earlier build still settles');
select is(pg_temp.watches(pg_temp.cnv('t1')), 3, 'and each opens its own watch');
select is(pg_temp.exe('t1', 35, pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d2'::uuid), 'settled',
  'a second Find more naming a run that is already watched settles');
select is(pg_temp.watches(pg_temp.cnv('t1')), 3, 'and finds the watch the run already has');
select is(pg_temp.exe('t1', 36, pg_temp.fid(31), '00000000-0000-4000-8000-0000002928d6'::uuid), 'settled',
  'a Find more result naming a run of another Role settles');
select is(pg_temp.watches(pg_temp.cnv('t1')), 3, 'and opens no watch for it');

select * from finish();
rollback;
