-- PRO-579: a chat watches the background job it started. The table, the status
-- trigger on sourcing_runs, the settle door that opens a watch, the two web
-- reads, the notification of a settled job and the personal-data rule: a watch
-- holds ids, tokens and times only.
begin;

select plan(158);

grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

-- Fixture ids: 283xx. Auth users 01-04, Members 11-14 (A owns the chats, B is a
-- second active Member, R is revoked, C requests one run and is revoked later),
-- Companies 21 and 22, Roles 31-37 (Role 2 is in Company 22), prompt 81 and
-- import 82. The runs are numbered like their Roles.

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

create temporary table mark (
  k text primary key,
  v bigint,
  t timestamptz
) on commit drop;
grant all on mark to provena_web, provena_migrator;

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000283' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.au(m uuid) returns uuid language sql immutable as $$
  select case m
    when pg_temp.fid(11) then pg_temp.fid(1)
    when pg_temp.fid(12) then pg_temp.fid(2)
    when pg_temp.fid(13) then pg_temp.fid(3)
    else pg_temp.fid(4)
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
create function pg_temp.cid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002835' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.key(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002836' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.call(label text, n integer) returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    (select actor from req where req.label = $1 order by ctid limit 1),
    pg_temp.au((select actor from req where req.label = $1 order by ctid limit 1)),
    pg_temp.trn($1), pg_temp.tok($1), pg_temp.cid($2),
    'call-' || $2, 'sourcing_run_search', 1, 'spend', 'none', '{"roleId": "x"}')
$$;
create function pg_temp.prop(label text, n integer, role uuid) returns text language sql as $$
  select outcome from private.create_agent_proposed_action(
    (select actor from req where req.label = $1 order by ctid limit 1),
    pg_temp.au((select actor from req where req.label = $1 order by ctid limit 1)),
    pg_temp.trn($1), pg_temp.tok($1), pg_temp.cid($2), 'spend',
    pg_catalog.jsonb_build_object('roleId', $3, 'n', $2), '{"title": "Run"}', '[]')
$$;
create function pg_temp.pid(n integer) returns uuid language sql stable security definer as $$
  select proposal.id from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
create function pg_temp.sha(n integer) returns text language sql stable security definer as $$
  select proposal.payload_sha256 from app.agent_proposed_actions as proposal where proposal.tool_call_id = pg_temp.cid($1) $$;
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
create function pg_temp.beg(n integer, m uuid default null) returns text language sql as $$
  select outcome from private.begin_agent_proposed_action(
    coalesce($2, pg_temp.a()), pg_temp.au(coalesce($2, pg_temp.a())), pg_temp.pid($1),
    pg_temp.sha($1), '{}', pg_temp.key($1))
$$;
create function pg_temp.fin(
  n integer, status text, result jsonb, m uuid default null
) returns text language sql as $$
  select outcome from private.settle_agent_proposed_action(
    coalesce($4, pg_temp.a()), pg_temp.au(coalesce($4, pg_temp.a())), pg_temp.pid($1),
    pg_temp.key($1), $2, 'run_requested', $3, pg_catalog.gen_random_uuid())
$$;
-- Proposes call n for a Role, confirms it and settles it as the executor would,
-- with a result that names the run. Returns the outcome of the settle.
create function pg_temp.exe(
  label text, n integer, role uuid, result jsonb, status text default 'executed'
) returns text language plpgsql as $$
declare
  call_outcome text;
  proposal_outcome text;
  proposed_outcome text;
  begin_outcome text;
begin
  call_outcome := pg_temp.call($1, $2);
  proposal_outcome := pg_temp.prop($1, $2, $3);
  proposed_outcome := pg_temp.settle_proposed($1, $2);
  begin_outcome := pg_temp.beg($2, (select actor from req where req.label = $1 order by ctid limit 1));
  if call_outcome || proposal_outcome || proposed_outcome || begin_outcome
    is distinct from 'beguncreatedsettledbegun'
  then
    return call_outcome || proposal_outcome || proposed_outcome || begin_outcome;
  end if;
  return pg_temp.fin($2, $5, $4, (select actor from req where req.label = $1 order by ctid limit 1));
end
$$;
create function pg_temp.wst(n integer) returns text language sql stable security definer as $$
  select watch.state || ':' || (watch.settled_at is not null)::text
  from app.agent_job_watches as watch
  join app.agent_tool_calls as call_row on call_row.id = watch.tool_call_id
  where call_row.id = pg_temp.cid($1) $$;
create function pg_temp.wcount(c uuid) returns integer language sql stable security definer as $$
  select pg_catalog.count(*)::integer from app.agent_job_watches as watch where watch.conversation_id = $1 $$;
create function pg_temp.settled(c uuid) returns timestamptz language sql stable security definer as $$
  select watch.settled_at from app.agent_job_watches as watch where watch.conversation_id = $1 $$;
create function pg_temp.wid(c uuid) returns uuid language sql stable security definer as $$
  select watch.id from app.agent_job_watches as watch where watch.conversation_id = $1 $$;
create function pg_temp.jobnotes(c uuid) returns integer language sql stable security definer as $$
  select pg_catalog.count(*)::integer from app.agent_messages as message
  where message.conversation_id = $1 and message.text like 'Job %' $$;
create function pg_temp.jobnote(c uuid) returns text language sql stable security definer as $$
  select message.text from app.agent_messages as message
  where message.conversation_id = $1 and message.text like 'Job %'
  order by message.ordinal limit 1 $$;
create function pg_temp.denied(statement text) returns boolean
language plpgsql as $$
begin
  execute statement;
  return false;
exception when insufficient_privilege then
  return true;
end
$$;
-- The conversation's ordinal counter, attention and activity.
create function pg_temp.snap(k text, c uuid) returns text language sql security definer as $$
  insert into mark (k, v, t)
  select $1, conversation.last_ordinal, conversation.attention_at
  from app.agent_conversations as conversation where conversation.id = $2
  on conflict (k) do update set v = excluded.v, t = excluded.t
  returning 'marked' $$;
create function pg_temp.ord_since(k text, c uuid) returns bigint language sql security definer as $$
  select conversation.last_ordinal - (select mark.v from mark where mark.k = $1)
  from app.agent_conversations as conversation where conversation.id = $2 $$;
create function pg_temp.attention_moved(k text, c uuid) returns boolean language sql security definer as $$
  select conversation.attention_at is distinct from (select mark.t from mark where mark.k = $1)
  from app.agent_conversations as conversation where conversation.id = $2 $$;
-- A run's watch, by run.
create function pg_temp.wstate(run uuid, conv uuid default null) returns text language sql stable security definer as $$
  select watch.state || ':' || (watch.settled_at is not null)::text
  from app.agent_job_watches as watch
  where watch.resource_id = $1 and watch.conversation_id = coalesce($2, pg_temp.cnv('t1')) $$;
create function pg_temp.set_status(run uuid, status text, failure text default null)
returns text language sql as $$
  update app.sourcing_runs as run_row
  set status = $2::app.run_status,
    failure_code = $3,
    completed_at = case when $2 in ('completed', 'failed', 'cancelled')
      then pg_catalog.transaction_timestamp() end
  where run_row.id = $1
  returning $2 $$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230900'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the previous runtime floor: one table, one trigger and doors an older build never calls');

select has_function('private', 'notify_agent_job_watch', array['text','uuid','text'],
  'notify_agent_job_watch exists');
select has_function('private', 'notify_sourcing_run_job_watch', array[]::text[],
  'the trigger function exists');
select has_function('private', 'agent_job_state_for_run_status', array['text'],
  'the status mapping exists');
select has_function('private', 'load_agent_job_watches', array['uuid','uuid','uuid'],
  'load_agent_job_watches exists');
select has_function('private', 'list_agent_waiting_jobs', array['uuid','uuid','integer'],
  'list_agent_waiting_jobs exists');
select has_function('private', 'settle_agent_proposed_action',
  array['uuid','uuid','uuid','uuid','text','text','jsonb','uuid'],
  'settle_agent_proposed_action keeps its signature');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  cross join lateral (values ('provena_web', true), ('provena_worker', false),
    ('authenticated', false), ('anon', false), ('provena_backup', false),
    ('provena_release_operator', false)) as runtime_role(role_name, expected)
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in (
      'load_agent_job_watches', 'list_agent_waiting_jobs', 'settle_agent_proposed_action')
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.oid, 'EXECUTE')
      is distinct from runtime_role.expected),
  0, 'the two reads and the settle door are executable by the web runtime and no other role');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as helper
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('provena_backup'), ('provena_release_operator')) as runtime_role(role_name)
  where helper.pronamespace = 'private'::pg_catalog.regnamespace
    and helper.proname in (
      'notify_agent_job_watch', 'notify_sourcing_run_job_watch',
      'agent_job_state_for_run_status')
    and pg_catalog.has_function_privilege(runtime_role.role_name, helper.oid, 'EXECUTE')),
  0, 'the notify helper, the trigger function and the mapping have no grant');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as door
  where door.pronamespace = 'private'::pg_catalog.regnamespace
    and door.proname in (
      'notify_agent_job_watch', 'notify_sourcing_run_job_watch',
      'load_agent_job_watches', 'list_agent_waiting_jobs')
    and (door.prosecdef is not true
      or door.proconfig is distinct from array['search_path=""'])),
  0, 'the doors, the helper and the trigger function are security definer with an empty search path');

select is((
  select pg_catalog.pg_get_triggerdef(trigger_row.oid)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.sourcing_runs'::pg_catalog.regclass
    and trigger_row.tgname = 'sourcing_runs_notify_agent_job_watch'),
  'CREATE TRIGGER sourcing_runs_notify_agent_job_watch AFTER UPDATE OF status ON app.sourcing_runs FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION private.notify_sourcing_run_job_watch()',
  'the trigger fires after a status update that changed the status, for each row');

select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.agent_job_watches'::pg_catalog.regclass),
  'row-level security is enabled on the watches table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_release_operator')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.agent_job_watches'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'no runtime or browser role holds a privilege on the watches table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.agent_job_watches', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.agent_job_watches', 'update'),
  'the backup role can only read the watches table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.agent_job_watches'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists');

select is((
  select pg_catalog.array_agg(attribute_row.attname::text || ':' || pg_catalog.format_type(attribute_row.atttypid, null)
    order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.agent_job_watches'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  array['id:uuid', 'conversation_id:uuid', 'tool_call_id:uuid', 'resource_type:text',
    'resource_id:uuid', 'state:text', 'settled_at:timestamp with time zone',
    'notified_at:timestamp with time zone', 'created_at:timestamp with time zone',
    'updated_at:timestamp with time zone'],
  'the watch holds ids, two tokens and times: no text that could carry a name or a message');
select is((
  select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.agent_job_watches'::pg_catalog.regclass),
  array['agent_job_watches_conversation_fkey', 'agent_job_watches_conversation_resource_key',
    'agent_job_watches_pkey', 'agent_job_watches_resource_type_check',
    'agent_job_watches_settled_check', 'agent_job_watches_state_check',
    'agent_job_watches_tool_call_fkey'],
  'the watch has its keys, two restricting foreign keys and three checks');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.agent_job_watches'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'),
  2, 'both foreign keys restrict deletion');
select is((
  select pg_catalog.array_agg(index_row.indexname::text order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'agent_job_watches'),
  array['agent_job_watches_conversation_resource_key', 'agent_job_watches_pkey',
    'agent_job_watches_resource_idx'],
  'the trigger''s lookup has its own index beside the unique key');

-- The helper has no grant, so the owning role calls it.
set local role provena_migrator;
select is(array[
  private.agent_job_state_for_run_status('queued'),
  private.agent_job_state_for_run_status('running'),
  private.agent_job_state_for_run_status('evaluating'),
  private.agent_job_state_for_run_status('completed'),
  private.agent_job_state_for_run_status('failed'),
  private.agent_job_state_for_run_status('cancelled')],
  array['queued', 'searching', 'judging', 'done', 'failed', 'stopped'],
  'each run status maps to its watch state');
select is(private.agent_job_state_for_run_status('partially_completed'), null,
  'partially_completed has no watch state');
reset role;

-- 2. Fixtures ----------------------------------------------------------------

insert into auth.users (id) values
  (pg_temp.fid(1)), (pg_temp.fid(2)), (pg_temp.fid(3)), (pg_temp.fid(4));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.fid(11), pg_temp.fid(1), 'watch-a@example.test', 'Watch A'),
  (pg_temp.fid(12), pg_temp.fid(2), 'watch-b@example.test', 'Watch B'),
  (pg_temp.fid(13), pg_temp.fid(3), 'watch-r@example.test', 'Watch R'),
  (pg_temp.fid(14), pg_temp.fid(4), 'watch-c@example.test', 'Watch C');
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(13);
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.fid(21), 'Watch Co One', 'watch-co-one', 'UTC', pg_temp.fid(11)),
  (pg_temp.fid(22), 'Watch Co Two', 'watch-co-two', 'UTC', pg_temp.fid(11));
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
select pg_temp.fid(30 + role_number),
  case when role_number = 2 then pg_temp.fid(22) else pg_temp.fid(21) end,
  'Watch Role ' || role_number, 'active'::app.role_status, 'UTC', pg_temp.fid(11)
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
  'watch-brain-' || role_number, '{}'::jsonb, pg_temp.fid(11)
from pg_catalog.generate_series(1, 8) as role_number;
update app.role_brains as brain_row
set current_version_id = version_row.id,
  latest_approved_version_id = version_row.id
from app.role_brain_versions as version_row
where version_row.role_brain_id = brain_row.id
  and version_row.content_checksum like 'watch-brain-%';
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
select pg_temp.fid(60 + role_number), pg_temp.fid(30 + role_number),
  pg_temp.fid(70 + role_number), pg_temp.fid(70 + role_number)
from pg_catalog.generate_series(1, 8) as role_number;
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
)
select pg_temp.fid(70 + role_number), pg_temp.fid(60 + role_number),
  1, 'human_edit'::app.strategy_version_source, pg_temp.fid(50 + role_number),
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Synthetic job watch fixture.',
  pg_temp.fid(11),
  case when role_number <> 5 then 'Senior engineers who worked at Acme.' end,
  case when role_number <> 5 then
    '{"schemaVersion":1,"variants":[{"query":"senior engineer formerly at Acme","numResults":10},{"query":"staff engineer Acme alumni","numResults":10},{"query":"principal engineer Acme","numResults":10}]}'::jsonb
  end
from pg_catalog.generate_series(1, 8) as role_number;
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  pg_temp.fid(81), 'agent_chat_turn', 145, 'pgtap-provider',
  'pgtap-model', 'pgTAP job watch prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-job-watch');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(81);

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), pg_temp.fid(71),
  0, 100, null, 'job-watch-run-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(61), 'exa_search', null, null
) \gset run1_
select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(32), pg_temp.fid(72),
  0, 100, null, 'job-watch-run-2', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(62), 'exa_search', null, null
) \gset run2_
select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(33), pg_temp.fid(73),
  0, 100, null, 'job-watch-run-3', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(63), 'exa_search', null, null
) \gset run3_
select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(34), pg_temp.fid(74),
  0, 100, null, 'job-watch-run-4', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(64), 'exa_search', null, null
) \gset run4_
select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(35), pg_temp.fid(75),
  0, 100, null, 'job-watch-run-5', pg_catalog.gen_random_uuid(), 50, 30000,
  null, current_date, pg_temp.fid(65), 'crust_search', null, null
) \gset run5_
select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(14), pg_temp.fid(4), pg_temp.fid(36), pg_temp.fid(76),
  0, 100, null, 'job-watch-run-6', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(66), 'exa_search', null, null
) \gset run6_
select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(37), pg_temp.fid(77),
  0, 100, null, 'job-watch-run-7', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(67), 'exa_search', null, null
) \gset run7_

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(38), pg_temp.fid(78),
  0, 100, null, 'job-watch-run-8', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(68), 'exa_search', null, null
) \gset run8_

select is(
  :'run1_outcome'::text || ':' || :'run2_outcome'::text || ':' || :'run3_outcome'::text
    || ':' || :'run4_outcome'::text || ':' || :'run5_outcome'::text || ':'
    || :'run6_outcome'::text || ':' || :'run7_outcome'::text,
  'created:created:created:created:created:created:created',
  'seven runs are requested, one for each Role, all queued');

-- Role 7's run becomes a LinkedIn import run, which is not a search.
insert into app.imports (id, type, company_id, role_id, created_by_member_id) values
  (pg_temp.fid(82), 'linkedin_urls', pg_temp.fid(21), pg_temp.fid(37), pg_temp.fid(11));
update app.sourcing_runs
set source = 'linkedin_url_import'::app.run_source, source_import_id = pg_temp.fid(82)
where id = :'run7_run_id'::uuid;
-- Run 4 is already completed when its proposal settles, and run 3 is judging.
select pg_temp.set_status(:'run3_run_id'::uuid, 'evaluating') \gset s_
select pg_temp.set_status(:'run4_run_id'::uuid, 'completed') \gset s_
update app.sourcing_runs
set scanned_count = 40, match_count = 7, near_miss_count = 3,
  cost_micro_usd = 21000, cost_cap_micro_usd = 500000
where id = :'run4_run_id'::uuid;

set local role provena_web;
select is(pg_temp.cap('t1', pg_temp.a(), null,
  'Source Canary Person canary-person@example.invalid',
  pg_temp.fid(21), pg_temp.fid(31)), 'started', 'A starts a chat focused on Role 1');
select is(pg_temp.cap('t2', pg_temp.a(), null, 'A second chat'), 'started',
  'A starts a second chat');
select is(pg_temp.cap('tb', pg_temp.b(), null, 'B chat'), 'started',
  'B starts a chat of their own');

-- The Members opened their chats an hour ago; every settled run is newer.
set local role provena_migrator;
update app.agent_conversations
set last_viewed_at = last_viewed_at - interval '1 hour'
where id in (pg_temp.cnv('t1'), pg_temp.cnv('t2'), pg_temp.cnv('tb'));
set local role provena_web;

-- 3. The settle door opens a watch ----------------------------------------------

select is(pg_temp.snap('t1', pg_temp.cnv('t1')), 'marked', 'the chat''s counter is noted');
select is(pg_temp.exe('t1', 1, pg_temp.fid(31),
  pg_catalog.jsonb_build_object('runId', :'run1_run_id'::uuid)), 'settled',
  'an executed search settles');
select is(pg_temp.wst(1), 'queued:false',
  'a queued run opens a queued watch with no settled time');
select is(pg_temp.wcount(pg_temp.cnv('t1')), 1, 'the chat has one watch');
select is(pg_temp.jobnotes(pg_temp.cnv('t1')), 0, 'no job note was added');
select is(pg_temp.attention_moved('t1', pg_temp.cnv('t1')), false,
  'opening a watch does not mark the chat as needing attention');

select is(pg_temp.fin(1, 'executed', pg_catalog.jsonb_build_object('runId', :'run1_run_id'::uuid)),
  'stale', 'settling the proposal again is refused and opens nothing more');
select is(pg_temp.wcount(pg_temp.cnv('t1')), 1, 'still one watch');

-- A result that names no search of this Role settles the proposal and opens none.
select is(pg_temp.exe('t1', 2, pg_temp.fid(31),
  pg_catalog.jsonb_build_object('runId', :'run2_run_id'::uuid)), 'settled',
  'a run of another Role settles');
select is(pg_temp.exe('t1', 3, pg_temp.fid(31),
  pg_catalog.jsonb_build_object('runId', pg_catalog.gen_random_uuid())), 'settled',
  'a run that does not exist settles');
select is(pg_temp.exe('t1', 4, pg_temp.fid(31), '{"runId": "r1"}'), 'settled',
  'a run id that is not a uuid settles');
select is(pg_temp.exe('t1', 5, pg_temp.fid(37),
  pg_catalog.jsonb_build_object('runId', :'run7_run_id'::uuid)), 'settled',
  'a run that is not a search settles');
select is(pg_temp.exe('t1', 6, pg_temp.fid(33),
  pg_catalog.jsonb_build_object('runId', :'run3_run_id'::uuid), 'failed'), 'settled',
  'a proposal that failed settles');
select is(pg_temp.exe('t1', 7, pg_temp.fid(33), '{"runId": 5}'), 'settled',
  'a run id that is not a string settles');
select is(pg_temp.exe('t1', 8, pg_temp.fid(33), '{}'), 'settled',
  'a result with no run id settles');
select is(pg_temp.wcount(pg_temp.cnv('t1')), 1,
  'none of them opened a watch');

-- A run already past queued opens its watch in the state it is in.
select is(pg_temp.exe('t1', 9, pg_temp.fid(33),
  pg_catalog.jsonb_build_object('runId', :'run3_run_id'::uuid)), 'settled',
  'a search that is already judging settles');
select is(pg_temp.wst(9), 'judging:false', 'its watch starts judging');
select is(pg_temp.snap('t1done', pg_temp.cnv('t1')), 'marked',
  'the chat is noted before a finished search settles');
select is(pg_temp.exe('t1', 10, pg_temp.fid(34),
  pg_catalog.jsonb_build_object('runId', :'run4_run_id'::uuid)), 'settled',
  'a search that is already done settles');
select is(pg_temp.wst(10), 'done:true', 'its watch starts done, with a settled time');
select is(pg_temp.attention_moved('t1done', pg_temp.cnv('t1')), true,
  'a search that was already done marks the chat as needing attention, like one that finishes later');
select is(pg_temp.jobnotes(pg_temp.cnv('t1')), 1,
  'and adds its job note');
select is(pg_temp.jobnote(pg_temp.cnv('t1')),
  'Job sourcing_run ' || :'run4_run_id' || ' settled: done.',
  'the note is the same line of ids and tokens a later settlement writes');
select is(pg_temp.exe('t1', 11, pg_temp.fid(35),
  pg_catalog.jsonb_build_object('runId', :'run5_run_id'::uuid)), 'settled',
  'a Crust search settles');
select is(pg_temp.wst(11), 'queued:false', 'a Crust search is watched too');
select is(pg_temp.exe('t1', 12, pg_temp.fid(36),
  pg_catalog.jsonb_build_object('runId', :'run6_run_id'::uuid)), 'settled',
  'a search another Member requested settles');
select is(pg_temp.wst(12), 'queued:false', 'its watch starts queued');

-- The same run in other chats.
select is(pg_temp.exe('t2', 21, pg_temp.fid(34),
  pg_catalog.jsonb_build_object('runId', :'run4_run_id'::uuid)), 'settled',
  'the second chat settles a proposal for the finished run');
select is(pg_temp.exe('tb', 31, pg_temp.fid(34),
  pg_catalog.jsonb_build_object('runId', :'run4_run_id'::uuid)), 'settled',
  'so does B''s chat');
select is(pg_temp.wcount(pg_temp.cnv('t2')) + pg_temp.wcount(pg_temp.cnv('tb')), 2,
  'each chat watches the run on its own');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.agent_job_watches), 7,
  'seven watches exist: five in the first chat and one in each of the others');
select throws_ok($$insert into app.agent_job_watches (
    conversation_id, tool_call_id, resource_type, resource_id, state, settled_at)
  select conversation_id, tool_call_id, resource_type, resource_id, 'queued', null
  from app.agent_job_watches limit 1$$, '23505', null,
  'a conversation watches a job once');
select throws_ok($$update app.agent_job_watches set state = 'done'
  where state = 'queued'$$, '23514', null,
  'a settled state needs a settled time');
select throws_ok($$update app.agent_job_watches set state = 'running'$$, '23514', null,
  'the state is one of the six tokens');
select throws_ok($$update app.agent_job_watches set resource_type = 'import'$$, '23514', null,
  'only a sourcing run can be watched');
select throws_ok($$update app.agent_job_watches set settled_at = null
  where state = 'done'$$, '23514', null,
  'a done watch cannot lose its settled time');
set local role provena_web;
select ok(pg_temp.denied('select * from app.agent_job_watches'),
  'the web runtime cannot read the table');
select ok(pg_temp.denied('insert into app.agent_job_watches (conversation_id) values (null)'),
  'the web runtime cannot write the table');
select ok(pg_temp.denied('select private.notify_agent_job_watch(''sourcing_run'', gen_random_uuid(), ''done'')'),
  'the web runtime cannot call the notify helper');
set local role provena_worker;
select ok(pg_temp.denied('select * from private.load_agent_job_watches(null, null, null)'),
  'the worker runtime cannot read the watches');
select ok(pg_temp.denied('select * from private.list_agent_waiting_jobs(null, null, 5)'),
  'the worker runtime cannot list the packs');
select ok(pg_temp.denied('select private.notify_agent_job_watch(''sourcing_run'', gen_random_uuid(), ''done'')'),
  'the worker runtime cannot call the notify helper');
set local role provena_web;

-- 4. The chat's own read --------------------------------------------------------

create function pg_temp.lw(m uuid, c uuid) returns jsonb language sql as $$
  select loaded.watches_json
  from private.load_agent_job_watches($1, pg_temp.au($1), $2) as loaded $$;
create function pg_temp.lwo(m uuid, c uuid) returns text language sql as $$
  select loaded.outcome
  from private.load_agent_job_watches($1, pg_temp.au($1), $2) as loaded $$;

select is(pg_temp.lwo(pg_temp.a(), pg_temp.cnv('t1')), 'loaded', 'the owner reads the watches');
select is(pg_catalog.jsonb_array_length(pg_temp.lw(pg_temp.a(), pg_temp.cnv('t1'))), 5,
  'the chat has five watches');
select is((
  select pg_catalog.array_agg(item.key order by item.key collate pg_catalog."C")
  from (select pg_catalog.jsonb_object_keys(pg_temp.lw(pg_temp.a(), pg_temp.cnv('t1')) -> 0) as key) as item),
  array['costCapMicroUsd', 'costMicroUsd', 'failureCode', 'matchCount',
    'nearMissCount', 'roleId', 'runId', 'runNumber', 'scannedCount', 'settledAt',
    'state', 'toolCallId', 'watchId'],
  'a watch carries these keys and no others');
select is((
  select item -> 'state'
  from pg_catalog.jsonb_array_elements(pg_temp.lw(pg_temp.a(), pg_temp.cnv('t1'))) as item
  where item ->> 'runId' = :'run3_run_id'),
  '"judging"'::jsonb, 'a judging run reads as judging');
select is((
  select pg_catalog.jsonb_build_array(item -> 'state',
    item -> 'scannedCount', item -> 'matchCount', item -> 'nearMissCount',
    item -> 'costMicroUsd', item -> 'costCapMicroUsd',
    item -> 'roleId', item -> 'toolCallId')
  from pg_catalog.jsonb_array_elements(pg_temp.lw(pg_temp.a(), pg_temp.cnv('t1'))) as item
  where item ->> 'runId' = :'run4_run_id'),
  pg_catalog.jsonb_build_array('done', 40, 0, 0, 21000, 500000,
    pg_temp.fid(34), pg_temp.cid(10)),
  'a finished Exa run with no reviewable rows reads zero matches and near misses alongside its spend, Role and call');
select is((
  select item -> 'runNumber'
  from pg_catalog.jsonb_array_elements(pg_temp.lw(pg_temp.a(), pg_temp.cnv('t1'))) as item
  where item ->> 'runId' = :'run1_run_id'),
  '1'::jsonb, 'the run number comes from the run');
select is(pg_temp.lwo(pg_temp.b(), pg_temp.cnv('t1')), 'not_found',
  'another Member cannot read a private chat''s watches');
select is(pg_temp.lwo(pg_temp.a(), pg_catalog.gen_random_uuid()), 'not_found',
  'a conversation that does not exist is not found');
select is(pg_temp.lwo(pg_temp.r(), pg_temp.cnv('t1')), 'actor_forbidden',
  'a Member who is not active is forbidden');
select is((select loaded.outcome from private.load_agent_job_watches(
    pg_temp.a(), pg_catalog.gen_random_uuid(), pg_temp.cnv('t1')) as loaded),
  'actor_forbidden', 'a wrong auth user is forbidden');
select is(pg_temp.lwo(pg_temp.a(), null), 'invalid_request', 'no conversation is invalid');
select is(pg_temp.lw(pg_temp.a(), pg_temp.cnv('t2')) -> 0 ->> 'roleId', pg_temp.fid(34)::text,
  'the second chat reads its own watch');
set local role provena_migrator;
update app.agent_conversations set visibility = 'link' where id = pg_temp.cnv('t1');
set local role provena_web;
select is(pg_temp.lwo(pg_temp.b(), pg_temp.cnv('t1')), 'loaded',
  'any active Member reads the watches of a link chat');
select is(pg_catalog.jsonb_array_length(pg_temp.lw(pg_temp.b(), pg_temp.cnv('t1'))), 5,
  'with all of them');
select is(pg_temp.lwo(pg_temp.r(), pg_temp.cnv('t1')), 'actor_forbidden',
  'but not a Member who is not active');
set local role provena_migrator;
update app.agent_conversations set visibility = 'private' where id = pg_temp.cnv('t1');
set local role provena_web;
-- Reading does not mark the chat as viewed.
set local role provena_migrator;
select is((select conversation.last_viewed_at < pg_catalog.transaction_timestamp()
  from app.agent_conversations as conversation where conversation.id = pg_temp.cnv('t1')),
  true, 'the watch read left the chat unviewed');
set local role provena_web;

-- 5. A status change reaches the watch, in the same transaction ----------------

set local role provena_migrator;
-- The Member has seen everything so far; what follows is new.
update app.agent_conversations set attention_at = null where id = pg_temp.cnv('t1');
select is(pg_temp.snap('t1', pg_temp.cnv('t1')), 'marked', 'the chat''s counter is noted again');

select pg_temp.set_status(:'run1_run_id'::uuid, 'running') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'searching:false',
  'a running run moves the watch to searching, in the writer''s transaction');
select is((select watch.notified_at = pg_catalog.transaction_timestamp()
  from app.agent_job_watches as watch where watch.resource_id = :'run1_run_id'::uuid
    and watch.conversation_id = pg_temp.cnv('t1')),
  true, 'and stamps the notification');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 0::bigint,
  'a state that is not settled adds no note');
select is(pg_temp.attention_moved('t1', pg_temp.cnv('t1')), false,
  'and does not mark the chat as needing attention');

-- The watch and the run roll back together.
savepoint before_judging;
select pg_temp.set_status(:'run1_run_id'::uuid, 'evaluating') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'judging:false', 'an evaluating run moves it to judging');
rollback to savepoint before_judging;
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'searching:false',
  'a rolled back status change leaves the watch where it was');
savepoint before_done;
select pg_temp.set_status(:'run1_run_id'::uuid, 'completed') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'done:true', 'a completed run settles the watch');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 1::bigint, 'and adds one note');
rollback to savepoint before_done;
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'searching:false',
  'a rolled back settlement takes the watch back too');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 0::bigint,
  'and the note, the activity and the attention with it');
select is(pg_temp.attention_moved('t1', pg_temp.cnv('t1')), false,
  'the attention is unchanged after the rollback');

-- A write that is not a status change, and one that changes nothing.
update app.sourcing_runs set cost_micro_usd = 7000 where id = :'run1_run_id'::uuid;
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 0::bigint, 'a spend update notifies nothing');
select is(private.notify_agent_job_watch('sourcing_run', :'run1_run_id'::uuid, 'searching'), 0,
  'telling a watch the state it already has changes nothing');
select is(private.notify_agent_job_watch('sourcing_run', pg_catalog.gen_random_uuid(), 'done'), 0,
  'a job nobody watches has no watch to move');
select throws_ok($$select private.notify_agent_job_watch('sourcing_run', gen_random_uuid(), 'reading')$$,
  '22023', null, 'a state outside the six is refused');
select throws_ok($$select private.notify_agent_job_watch(null, gen_random_uuid(), 'done')$$,
  '22023', null, 'a notification needs a resource');
select pg_temp.set_status(:'run1_run_id'::uuid, 'evaluating') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'judging:false', 'the run moves on to judging');
select pg_temp.set_status(:'run1_run_id'::uuid, 'partially_completed') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'judging:false',
  'partially_completed leaves the watch where it was');

-- A run that finishes marks the chat and says so in the history.
select pg_temp.set_status(:'run1_run_id'::uuid, 'completed') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'done:true', 'the completed run settles the watch');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 1::bigint, 'one note was added');
select is(pg_temp.attention_moved('t1', pg_temp.cnv('t1')), true, 'the chat needs attention');
select is((select conversation.attention_at = pg_catalog.transaction_timestamp()
    and conversation.last_activity_at = pg_catalog.transaction_timestamp()
    and conversation.attention_at > conversation.last_viewed_at
  from app.agent_conversations as conversation where conversation.id = pg_temp.cnv('t1')),
  true, 'with its attention and activity at the settle time, after it was last viewed');
select is((
  select message.author || ':' || message.text || ':' || message.status
  from app.agent_messages as message
  where message.conversation_id = pg_temp.cnv('t1')
  order by message.ordinal desc limit 1),
  'system:Job sourcing_run ' || :'run1_run_id' || ' settled: done.:complete',
  'the note is a system line of ids and tokens');
select is((
  select message.turn_id = (select call_row.turn_id from app.agent_tool_calls as call_row
    where call_row.id = pg_temp.cid(1))
  from app.agent_messages as message
  where message.conversation_id = pg_temp.cnv('t1')
  order by message.ordinal desc limit 1),
  true, 'it belongs to the turn that started the job');
select is((select pg_catalog.count(*)::integer from app.agent_messages as message
  where message.conversation_id = pg_temp.cnv('t1') and message.text like 'Job %'), 2,
  'only the two job notes exist: the finished search''s and this one''s');

-- A settled job can fail later, and a repair can reopen it.
select pg_temp.set_status(:'run1_run_id'::uuid, 'failed', 'workflow_retries_exhausted') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'failed:true', 'a failed run settles the watch as failed');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 2::bigint, 'with a second note');
select pg_temp.set_status(:'run1_run_id'::uuid, 'evaluating') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'judging:false',
  'a repair that reopens the run clears the settled time');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 2::bigint, 'and adds no note');
select pg_temp.set_status(:'run1_run_id'::uuid, 'completed') \gset s_
select is(pg_temp.wstate(:'run1_run_id'::uuid), 'done:true', 'the repaired run settles again');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 3::bigint, 'with a third note');

-- Settling twice is not a change.
select is(private.notify_agent_job_watch('sourcing_run', :'run1_run_id'::uuid, 'done'), 0,
  'a replayed completion changes nothing');
select is(pg_temp.ord_since('t1', pg_temp.cnv('t1')), 3::bigint, 'and adds no note');

-- A run watched from two chats reaches both.
select pg_temp.set_status(:'run4_run_id'::uuid, 'failed', 'sourcing_scoring_incomplete') \gset s_
select is(array[pg_temp.wstate(:'run4_run_id'::uuid, pg_temp.cnv('t1')),
    pg_temp.wstate(:'run4_run_id'::uuid, pg_temp.cnv('t2')),
    pg_temp.wstate(:'run4_run_id'::uuid, pg_temp.cnv('tb'))],
  array['failed:true', 'failed:true', 'failed:true'],
  'a run watched by three chats moves all three watches');
select pg_temp.set_status(:'run4_run_id'::uuid, 'evaluating') \gset s_
select pg_temp.set_status(:'run4_run_id'::uuid, 'completed') \gset s_
select is(array[pg_temp.wstate(:'run4_run_id'::uuid, pg_temp.cnv('t1')),
    pg_temp.wstate(:'run4_run_id'::uuid, pg_temp.cnv('t2')),
    pg_temp.wstate(:'run4_run_id'::uuid, pg_temp.cnv('tb'))],
  array['done:true', 'done:true', 'done:true'],
  'and settles them again');

-- The next turn reads what settled. A line of any other system text is not read.
with bump as (
  update app.agent_conversations
  set last_ordinal = last_ordinal + 1
  where id = pg_temp.cnv('t1')
  returning last_ordinal)
insert into app.agent_messages (conversation_id, turn_id, ordinal, author, text, status)
select pg_temp.cnv('t1'), pg_temp.trn('t1'), bump.last_ordinal, 'system',
  'Call Candidate Canary on +1 415 555 0139', 'complete'
from bump;
set local role provena_web;
create function pg_temp.ctx(m uuid, c uuid) returns jsonb language sql as $$
  select loaded.context_json
  from private.load_agent_turn_context($1, pg_temp.au($1), pg_temp.trn('t1'), pg_temp.tok('t1'), 6, 20) as loaded $$;
select is((select loaded.outcome from private.load_agent_turn_context(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.trn('t1'), pg_temp.tok('t1'), 6, 20) as loaded),
  'loaded', 'the runner reads the turn''s context');
select is(pg_catalog.jsonb_array_length(pg_temp.ctx(pg_temp.a(), pg_temp.cnv('t1')) -> 'systemNotes'), 10,
  'the context carries the newest ten settle notes');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.ctx(pg_temp.a(), pg_temp.cnv('t1')) -> 'systemNotes') as note
  where note ->> 'text' !~ '^(Proposed action [0-9a-f-]{36} \([a-z_]+\) settled: [a-z_]+\.|Job sourcing_run [0-9a-f-]{36} settled: (done|failed|stopped)\.)$'
    or note ->> 'text' ~* '(canary|candidate)'), 0,
  'every note is ids and state words, and the other system line is not among them');
select is((select pg_catalog.array_agg(listed.ordinal order by listed.position)
    = pg_catalog.array_agg(listed.ordinal order by listed.ordinal)
  from (
    select (element.note ->> 'ordinal')::integer as ordinal, element.position
    from pg_catalog.jsonb_array_elements(pg_temp.ctx(pg_temp.a(), pg_temp.cnv('t1')) -> 'systemNotes')
      with ordinality as element(note, position)) as listed),
  true, 'the notes come oldest first');
select is(pg_temp.ctx(pg_temp.a(), pg_temp.cnv('t1')) -> 'systemNotes' -> 9 ->> 'text',
  'Job sourcing_run ' || :'run4_run_id' || ' settled: done.',
  'the newest note is the latest job that settled');
select ok(exists (
  select 1 from pg_catalog.jsonb_array_elements(pg_temp.ctx(pg_temp.a(), pg_temp.cnv('t1')) -> 'systemNotes') as note
  where note ->> 'text' like 'Proposed action %'),
  'a proposal''s settle note is read too');
set local role provena_migrator;

-- 6. The doors that write the status fire the trigger ---------------------------

set local role provena_web;
select is((select outcome from private.stop_sourcing_run(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.fid(35), :'run5_run_id'::uuid,
    pg_catalog.gen_random_uuid())),
  'stopped', 'A stops the Crust run through the stop door');
select is(pg_temp.wstate(:'run5_run_id'::uuid), 'stopped:true',
  'the stop door settled the watch as stopped');

set local role provena_migrator;
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(14);
set local role provena_worker;
select is((select outcome from private.claim_sourcing_run_page_v2(:'run6_job_id'::uuid, 1)),
  'requester_inactive', 'the worker''s claim for a revoked requester stops the run');
set local role provena_migrator;
select is(pg_temp.wstate(:'run6_run_id'::uuid), 'failed:true',
  'the worker door settled the watch as failed');
select is((select run_row.failure_code from app.sourcing_runs as run_row
  where run_row.id = :'run6_run_id'::uuid), 'requester_inactive',
  'with the run''s own failure code');

-- A search the worker claims and then fails through the worker's terminal door.
set local role provena_web;
select is(pg_temp.exe('t1', 13, pg_temp.fid(38),
  pg_catalog.jsonb_build_object('runId', :'run8_run_id'::uuid)), 'settled',
  'a search for the eighth Role settles');
select is(pg_temp.wst(13), 'queued:false', 'its watch starts queued');
set local role provena_worker;
select claim_token as run8_claim_token, outcome as run8_claim_outcome
from private.claim_sourcing_run_page_v2(:'run8_job_id'::uuid, 1) \gset
select is(:'run8_claim_outcome'::text, 'page', 'the worker claims the first page');
set local role provena_migrator;
select is(pg_temp.wstate(:'run8_run_id'::uuid), 'searching:false',
  'the claim moved the watch to searching');
set local role provena_worker;
select is((select outcome from private.fail_sourcing_run(
    :'run8_job_id'::uuid, :'run8_claim_token'::uuid, 'provider_timeout', null::bigint)),
  'failed', 'the worker fails the claimed run');
set local role provena_migrator;
select is(pg_temp.wstate(:'run8_run_id'::uuid), 'failed:true',
  'the worker''s terminal door settled the watch as failed');
select is((select run_row.failure_code from app.sourcing_runs as run_row
  where run_row.id = :'run8_run_id'::uuid), 'provider_timeout',
  'with the run''s own failure code');

-- 7. The home list --------------------------------------------------------------

set local role provena_web;
create function pg_temp.lj(m uuid, n integer default 20) returns jsonb language sql as $$
  select listed.items_json from private.list_agent_waiting_jobs($1, pg_temp.au($1), $2) as listed $$;
create function pg_temp.ljo(m uuid, n integer) returns text language sql as $$
  select listed.outcome from private.list_agent_waiting_jobs($1, pg_temp.au($1), $2) as listed $$;
create function pg_temp.srt(v text[]) returns text[] language sql immutable as $$
  select coalesce(pg_catalog.array_agg(item order by item), array[]::text[]) from pg_catalog.unnest($1) as item $$;
create function pg_temp.lj_runs(m uuid) returns text[] language sql as $$
  select coalesce(pg_catalog.array_agg(item ->> 'conversationId' || ':' || (item ->> 'roleTitle')
    order by item ->> 'conversationId', item ->> 'roleTitle'), array[]::text[])
  from pg_catalog.jsonb_array_elements(pg_temp.lj($1)) as item $$;

-- The chats were last viewed an hour ago; each pack settled after that.
set local role provena_web;
select is(pg_temp.ljo(pg_temp.a(), 20), 'loaded', 'the owner lists the finished packs');
select is(pg_temp.lj_runs(pg_temp.a()),
  pg_temp.srt(array[pg_temp.cnv('t1') || ':Watch Role 1', pg_temp.cnv('t1') || ':Watch Role 4', pg_temp.cnv('t2') || ':Watch Role 4']),
  'the finished packs of A''s chats are listed: a failed or stopped run is not');
select is(pg_temp.lj_runs(pg_temp.b()), array[pg_temp.cnv('tb') || ':Watch Role 4'],
  'B lists only B''s own pack');
select is((select item
  from pg_catalog.jsonb_array_elements(pg_temp.lj(pg_temp.b())) as item), pg_catalog.jsonb_build_object(
    'conversationId', pg_temp.cnv('tb'), 'conversationTitle', null,
    'roleId', pg_temp.fid(34), 'roleTitle', 'Watch Role 4', 'companyName', 'Watch Co One',
    'runNumber', 1, 'matchCount', 0, 'settledAt', pg_temp.settled(pg_temp.cnv('tb')),
    'watchId', pg_temp.wid(pg_temp.cnv('tb'))),
  'an item names the chat, Role, Company, run and match count');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.lj(pg_temp.a(), 1))), 1, 'the limit applies');
select is(array[pg_temp.ljo(pg_temp.a(), 0), pg_temp.ljo(pg_temp.a(), 21), pg_temp.ljo(pg_temp.a(), null)],
  array['invalid_request', 'invalid_request', 'invalid_request'],
  'a limit outside 1 to 20 is invalid');
select is(pg_temp.ljo(pg_temp.r(), 20), 'actor_forbidden', 'a Member who is not active is forbidden');
select is((select listed.outcome from private.list_agent_waiting_jobs(
    pg_temp.a(), pg_catalog.gen_random_uuid(), 20) as listed),
  'actor_forbidden', 'a wrong auth user is forbidden');

-- A chat that is archived, a Company that is archived, a Role that is archived.
set local role provena_migrator;
update app.agent_conversations
set archived_at = pg_catalog.transaction_timestamp(), archived_by_member_id = pg_temp.fid(11)
where id = pg_temp.cnv('t2');
set local role provena_web;
select is(pg_temp.lj_runs(pg_temp.a()),
  pg_temp.srt(array[pg_temp.cnv('t1') || ':Watch Role 1', pg_temp.cnv('t1') || ':Watch Role 4']),
  'an archived chat''s pack is not listed');
set local role provena_migrator;
update app.roles
set status = 'archived'::app.role_status, archived_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(34);
set local role provena_web;
select is(pg_temp.lj_runs(pg_temp.a()), array[pg_temp.cnv('t1') || ':Watch Role 1'],
  'nor is a pack of an archived Role');
set local role provena_migrator;
update app.roles set status = 'active'::app.role_status, archived_at = null where id = pg_temp.fid(34);
update app.companies
set status = 'archived'::app.company_status, archived_at = pg_catalog.transaction_timestamp()
where id = pg_temp.fid(21);
set local role provena_web;
select is(pg_temp.lj_runs(pg_temp.a()), array[]::text[],
  'nor of an archived Company');
set local role provena_migrator;
update app.companies set status = 'active'::app.company_status, archived_at = null where id = pg_temp.fid(21);
set local role provena_web;

-- Opening the chat clears its packs and its dot.
create function pg_temp.unread(m uuid, c uuid) returns boolean language sql as $$
  select (item ->> 'unread')::boolean
  from private.list_agent_conversations($1, pg_temp.au($1), 'recent', null, null, null, 50) as listed,
    pg_catalog.jsonb_array_elements(listed.conversations_json -> 'items') as item
  where (item ->> 'id')::uuid = $2 $$;
select is(pg_temp.unread(pg_temp.a(), pg_temp.cnv('t1')), true,
  'the chat shows its dot: the jobs settled after it was last viewed');
select is((select outcome from private.load_agent_conversation(
    pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.cnv('t1'), null, 50)),
  'loaded', 'A opens the chat');
select is(pg_temp.unread(pg_temp.a(), pg_temp.cnv('t1')), false, 'the dot is cleared');
select is(pg_temp.lj_runs(pg_temp.a()), array[]::text[], 'and its packs leave the list');
select is(pg_temp.lj_runs(pg_temp.b()), array[pg_temp.cnv('tb') || ':Watch Role 4'],
  'while B''s pack waits for B');

-- 8. Personal data --------------------------------------------------------------

select is((select pg_catalog.count(*)::integer
  from private.load_agent_job_watches(pg_temp.a(), pg_temp.au(pg_temp.a()), pg_temp.cnv('t1')) as loaded
  where loaded.watches_json::text ~* '(canary|@|person)'), 0,
  'the chat read carries none of the seeded name or email');
select is((select pg_catalog.count(*)::integer
  from private.list_agent_waiting_jobs(pg_temp.b(), pg_temp.au(pg_temp.b()), 20) as listed
  where listed.items_json::text ~* '(canary|@|person)'), 0,
  'the pack list carries none of the seeded name or email');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.agent_job_watches as watch
  where watch.state::text ~* '(canary|@|person)'
    or watch.resource_type::text ~* '(canary|@|person)'), 0,
  'no watch row carries the seeded name or email');
select is((select pg_catalog.count(*)::integer from app.agent_messages as message
  where message.text like 'Job %'
    and message.text !~ '^Job sourcing_run [0-9a-f-]{36} settled: (done|failed|stopped)\.$'), 0,
  'every job note is ids and tokens only');

select * from finish();
rollback;
