begin;

select plan(127);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
grant usage on schema extensions to provena_release_operator;

-- Fixture ids: 282xx. Auth users 01-02, Members 11-12 (A owns the agent turns,
-- B owns nothing), prompt 41, AI runs 51 onwards.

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
    when '00000000-0000-4000-8000-000000028211'::uuid then '00000000-0000-4000-8000-000000028201'::uuid
    else '00000000-0000-4000-8000-000000028202'::uuid
  end
$$;
create function pg_temp.actor(label text) returns uuid language sql stable as $$
  select actor from req where req.label = $1 order by ctid limit 1
$$;
create function pg_temp.trn(label text) returns uuid language sql stable as $$
  select turn_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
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
-- A final step with a priced cost, then the status folds.
create function pg_temp.step(
  label text, idx integer, micro bigint, cost_status text, final boolean default true
) returns text language sql as $$
  select outcome from private.record_agent_turn_step(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), $2, 'step text', null, null, 100, 50, $3, $5, $4)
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
-- The turn row and its ai_runs row as one string.
create function pg_temp.turn_cost(label text) returns text language sql stable as $$
  select pg_catalog.concat_ws('|',
    turn_row.cost_calculation_status, coalesce(turn_row.cost_micro_usd::text, 'null'),
    run_row.status::text, run_row.cost_calculation_status,
    coalesce(run_row.cost_micro_usd::text, 'null'), run_row.cost_minor::text)
  from app.agent_turns as turn_row
  join app.ai_runs as run_row on run_row.id = turn_row.ai_run_id
  where turn_row.id = pg_temp.trn($1)
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230800'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the ledger runtime floor: every existing door signature stays');

select is((
  select pg_catalog.array_agg(column_row.column_name::text order by column_row.column_name::text)
  from information_schema.columns as column_row
  where column_row.table_schema = 'app'
    and ((column_row.table_name = 'ai_runs' and column_row.column_name = 'cost_micro_usd')
      or (column_row.table_name = 'agent_turns' and column_row.column_name = 'cost_calculation_status'))),
  array['cost_calculation_status', 'cost_micro_usd'],
  'ai_runs has an exact micro-USD cost and agent_turns a cost status');

select is((
  select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname::text)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.ai_runs'::pg_catalog.regclass
    and constraint_row.conname like 'ai_runs_cost%'),
  array['ai_runs_cost_calculation_check', 'ai_runs_cost_check',
    'ai_runs_cost_micro_usd_check', 'ai_runs_cost_unpriced_check'],
  'the ai_runs cost checks are in place');

select has_function('private', 'default_ai_run_cost_status', array[]::text[],
  'the default-status trigger function exists');
select has_function('private', 'record_ai_run_cost', array['uuid','boolean','bigint','text'],
  'the guarded cost write exists');
select hasnt_function('private', 'declare_ai_run_cost', array['uuid','bigint','text'],
  'no declare-then-trigger door exists: a door writes its own cost');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.ai_runs'::pg_catalog.regclass
    and not trigger_row.tgisinternal
    and trigger_row.tgname = 'ai_runs_default_cost_status'
    and trigger_row.tgtype & 2 = 2
    and trigger_row.tgtype & 16 = 16
    and trigger_row.tgtype & (4 | 8 | 32) = 0),
  1, 'the status default is a before-update row trigger only, never on insert');
select has_function('private', 'record_agent_turn_step',
  array['uuid','uuid','uuid','uuid','integer','text','jsonb','jsonb','integer','integer','bigint','boolean','text'],
  'the 13-argument step door exists');
select has_function('private', 'record_agent_turn_step',
  array['uuid','uuid','uuid','uuid','integer','text','jsonb','jsonb','integer','integer','bigint','boolean'],
  'the 12-argument step door stays for builds that still call it');
select has_function('private', 'read_ai_spend_by_member_day', array['date','date'],
  'the spend read door exists');

-- Every new door signature: the worker runs it, the web runtime runs the step
-- door, and nobody else runs anything.
create temporary table worker_doors (signature text primary key) on commit drop;
insert into worker_doors values
  ('private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint,text)'),
  ('private.complete_message_draft(uuid,uuid,uuid,text,jsonb,integer,integer,bigint,text)'),
  ('private.complete_campaign_copy_draft(uuid,uuid,uuid,jsonb,jsonb,jsonb,integer,integer,bigint,text)'),
  ('private.complete_role_brain_generation(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)'),
  ('private.complete_role_brain_diff(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)'),
  ('private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,text,integer)'),
  ('private.complete_company_brain_generation(uuid,uuid,uuid,jsonb,jsonb,integer,integer,text,text,integer,bigint,text)'),
  ('private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,text,jsonb,jsonb,integer,integer,bigint,text,jsonb,jsonb,jsonb,jsonb,jsonb,text,integer,jsonb,text,jsonb,bigint)');

select is((
  select pg_catalog.count(*)::integer from worker_doors
  where pg_catalog.has_function_privilege('provena_worker', worker_doors.signature, 'EXECUTE')),
  8, 'the worker runs all eight door signatures that carry a cost');
select is((
  select pg_catalog.count(*)::integer
  from worker_doors
  cross join (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
    ('service_role'), ('anon'), ('authenticated'), ('public')) as other_role(role_name)
  where pg_catalog.has_function_privilege(other_role.role_name, worker_doors.signature, 'EXECUTE')),
  0, 'no other role runs a door that carries a cost');

select is((
  select pg_catalog.string_agg(
    role_row.role_name || ':' || pg_catalog.has_function_privilege(
      role_row.role_name,
      'private.record_agent_turn_step(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer,integer,bigint,boolean,text)',
      'EXECUTE')::text,
    ',' order by role_row.ordinal)
  from (values
    (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
    (4, 'provena_release_operator'), (5, 'service_role'), (6, 'anon'),
    (7, 'authenticated'), (8, 'public')
  ) as role_row(ordinal, role_name)),
  'provena_web:true,provena_worker:false,provena_backup:false,provena_release_operator:false,service_role:false,anon:false,authenticated:false,public:false',
  'only the web runtime runs the 13-argument step door');

select is((
  select pg_catalog.string_agg(
    role_row.role_name || ':' || pg_catalog.has_function_privilege(
      role_row.role_name, 'private.read_ai_spend_by_member_day(date,date)', 'EXECUTE')::text,
    ',' order by role_row.ordinal)
  from (values
    (1, 'provena_release_operator'), (2, 'provena_web'), (3, 'provena_worker'),
    (4, 'provena_backup'), (5, 'service_role'), (6, 'anon'), (7, 'authenticated'),
    (8, 'public')
  ) as role_row(ordinal, role_name)),
  'provena_release_operator:true,provena_web:false,provena_worker:false,provena_backup:false,service_role:false,anon:false,authenticated:false,public:false',
  'only the release operator reads AI spend');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as function_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('service_role'), ('anon'), ('authenticated'),
    ('public')) as role_row(role_name)
  where function_row.oid in (
      'private.ai_run_cost_is_valid(bigint,text)'::pg_catalog.regprocedure,
      'private.ai_run_cost_minor(bigint)'::pg_catalog.regprocedure,
      'private.ai_run_is_open(uuid)'::pg_catalog.regprocedure,
      'private.record_ai_run_cost(uuid,boolean,bigint,text)'::pg_catalog.regprocedure,
      'private.default_ai_run_cost_status()'::pg_catalog.regprocedure)
    and pg_catalog.has_function_privilege(role_row.role_name, function_row.oid, 'EXECUTE')),
  0, 'the cost helpers, the guarded write and the trigger function have no grant');

select is((
  select pg_catalog.bool_and(function_row.prosecdef)
  from pg_catalog.pg_proc as function_row
  where function_row.oid in (select worker_doors.signature::pg_catalog.regprocedure from worker_doors)
    and function_row.proconfig = array['search_path=""']),
  true, 'each new door is a security definer with an empty search path');

-- 2. The new doors refuse an inconsistent cost before they touch anything -----

set local role provena_worker;
select throws_ok($$
  select * from private.complete_reply_classification(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'interested', 'Agrees.', 1, 1, null::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'classification refuses a calculated cost with no amount');
select throws_ok($$
  select * from private.complete_reply_classification(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'interested', 'Agrees.', 1, 1, -1::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'classification refuses a negative amount');
select throws_ok($$
  select * from private.complete_reply_classification(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'interested', 'Agrees.', 1, 1, 1000000000001::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'classification refuses an amount over one million dollars');
select throws_ok($$
  select * from private.complete_reply_classification(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'interested', 'Agrees.', 1, 1, 5::bigint, 'unpriced')
$$, '22023', 'AI run cost is invalid.', 'classification refuses an amount on an unpriced run');
select throws_ok($$
  select * from private.complete_reply_classification(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'interested', 'Agrees.', 1, 1, null::bigint, 'estimated')
$$, '22023', 'AI run cost is invalid.', 'classification refuses a status it does not know');
select throws_ok($$
  select * from private.complete_reply_classification(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'interested', 'Agrees.', 1, 1, null::bigint, null)
$$, '22023', 'AI run cost is invalid.', 'classification refuses a missing status');
select throws_ok($$
  select * from private.complete_message_draft(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'Hello', '[]'::jsonb, 1, 1, null::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'message draft refuses an inconsistent cost');
select throws_ok($$
  select * from private.complete_campaign_copy_draft(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, 1, 1, null::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'campaign copy refuses an inconsistent cost');
select throws_ok($$
  select * from private.complete_role_brain_generation(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid(), '{}'::jsonb, '{}'::jsonb, 1, 1, null::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'Role Brain generation refuses an inconsistent cost');
select throws_ok($$
  select * from private.complete_role_brain_diff(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), '{}'::jsonb, '[]'::jsonb,
    1, 1, null::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'Role Brain diff refuses an inconsistent cost');
select throws_ok($$
  select * from private.settle_sourcing_judgement_batch(
    pg_catalog.gen_random_uuid(), 0, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    '[]'::jsonb, '{}'::jsonb, null, false, 1, 1, null::bigint, 'calculated', 1)
$$, '22023', 'AI run cost is invalid.', 'judgement refuses an inconsistent cost');
select throws_ok($$
  select * from private.complete_company_brain_generation(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    '{}'::jsonb, '{}'::jsonb, 1, 1, 'reported', null, 0, null::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'Company Brain refuses an inconsistent cost');
select throws_ok($$
  select * from private.complete_sourcing_chat_turn(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    null, 'Reply', null, null, '[]'::jsonb, '{}'::jsonb, 1, 1, null::bigint, 'calculated',
    null, null, null, null, null, null, null, null, null, null, 0::bigint)
$$, '22023', 'AI run cost is invalid.', 'sourcing chat refuses an inconsistent cost');
-- A valid cost on a run that is not there settles nothing and is not an error.
select is((
  select pg_catalog.count(*)::integer from private.complete_reply_classification(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'interested', 'Agrees.', 1, 1, 440::bigint, 'calculated')),
  1, 'a valid cost passes through to the existing door, which answers for itself');
set local role provena_migrator;

-- 3. Fixtures ----------------------------------------------------------------

reset role;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000028201'),
  ('00000000-0000-4000-8000-000000028202');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000028211', '00000000-0000-4000-8000-000000028201', 'cost-a@example.test', 'Cost A'),
  ('00000000-0000-4000-8000-000000028212', '00000000-0000-4000-8000-000000028202', 'cost-b@example.test', 'Cost B');
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000028241', 'agent_chat_turn', 142, 'pgtap-provider',
  'pgtap-model', 'pgTAP agent prompt', '{"type":"string"}'::jsonb, 'sha256:pgtap-cost');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028241';

create function pg_temp.mk(n integer, run_status app.work_status default 'processing')
returns void language plpgsql as $$
declare
  run_id uuid := ('00000000-0000-4000-8000-0000000282' || pg_catalog.lpad((50 + n)::text, 2, '0'))::uuid;
begin
  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, completed_at
  ) values (
    run_id, 'agent_chat_turn', '00000000-0000-4000-8000-000000028241', 'pgtap-provider',
    'pgtap-model', run_status, 'cost-' || n, '{}'::jsonb,
    case when run_status in ('pending', 'processing') then null
      else pg_catalog.transaction_timestamp() end);
end
$$;
create function pg_temp.cost_of(run_id uuid) returns text language sql stable as $$
  select pg_catalog.concat_ws('|', coalesce(run_row.cost_calculation_status, 'null'),
    coalesce(run_row.cost_micro_usd::text, 'null'), run_row.cost_minor::text)
  from app.ai_runs as run_row where run_row.id = $1
$$;

-- 4. The status default and the guarded cost write ---------------------------

select pg_temp.mk(1);
select pg_temp.mk(2, 'dead_lettered');
select pg_temp.mk(3, 'succeeded');

-- A data-only restore inserts rows that are already settled; none is rewritten.
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028252'), 'null|null|0',
  'a restore-style insert of a dead-lettered run with no status keeps a null status');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028253'), 'null|null|0',
  'a restore-style insert of a succeeded run with no status keeps a null status');
insert into app.ai_runs (
  id, capability, prompt_version_id, provider, model, status, idempotency_key,
  input_manifest_json, completed_at, cost_calculation_status, cost_micro_usd, cost_minor
) values (
  '00000000-0000-4000-8000-000000028299', 'agent_chat_turn',
  '00000000-0000-4000-8000-000000028241', 'pgtap-provider', 'pgtap-model', 'succeeded',
  'cost-restored', '{}'::jsonb, pg_catalog.transaction_timestamp(), 'calculated', 12345, 2);
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028299'), 'calculated|12345|2',
  'a restore-style insert keeps the cost it was backed up with');

update app.ai_runs
set status = 'failed', completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028251';
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028251'), 'unknown|null|0',
  'a failure door that knows nothing about cost leaves the run unknown, not unrecorded');

select pg_temp.mk(4);
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028254'), 'null|null|0',
  'a run that has not settled has no cost status');
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp(),
  cost_calculation_status = 'calculated', cost_micro_usd = 20000, cost_minor = 2
where id = '00000000-0000-4000-8000-000000028254';
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028254'), 'calculated|20000|2',
  'a run that settles with its own status keeps it: the trigger only fills a missing one');
update app.ai_runs set output_schema_version = 1
where id = '00000000-0000-4000-8000-000000028254';
update app.ai_runs set status = 'succeeded' where id = '00000000-0000-4000-8000-000000028254';
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028254'), 'calculated|20000|2',
  'a run that is already settled is not touched by a later write');

-- A forged setting reaches nothing. Any role can set it; nothing reads it.
set local role provena_worker;
select lives_ok($$
  select pg_catalog.set_config('provena.ai_run_cost',
    '{"aiRunId":"00000000-0000-4000-8000-000000028255","costMicroUsd":999999,"status":"calculated"}', true)
$$, 'any role can still set the old declaration name');
set local role provena_migrator;
select pg_temp.mk(5);
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028255';
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028255'), 'unknown|null|0',
  'a forged set_config for this run changes nothing when it settles');
select lives_ok($$select pg_catalog.set_config('provena.ai_run_cost', 'not json', true)$$,
  'and so a value that is not JSON');
select pg_temp.mk(6);
select lives_ok($$
  update app.ai_runs
  set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp()
  where id = '00000000-0000-4000-8000-000000028256'
$$, 'a forged value that is not JSON no longer breaks settlement');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028256'), 'unknown|null|0',
  'and the run it settles is unknown');
select lives_ok($$select pg_catalog.set_config('provena.ai_run_cost', '', true)$$,
  'the forged setting is cleared');

-- The guarded write. Run 57 is open, 58 settled with no status here and
-- priced by its door, 59 settled earlier in this transaction by something else,
-- 60 already priced.
select pg_temp.mk(7);
select pg_temp.mk(8);
select pg_temp.mk(9);
select pg_temp.mk(10);
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp()
where id in ('00000000-0000-4000-8000-000000028258', '00000000-0000-4000-8000-000000028259');
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp(),
  cost_calculation_status = 'calculated', cost_micro_usd = 20000, cost_minor = 2
where id = '00000000-0000-4000-8000-000000028260';

select private.record_ai_run_cost('00000000-0000-4000-8000-000000028257', true, 777, 'calculated');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028257'), 'null|null|0',
  'a run that is still open is not priced');
select private.record_ai_run_cost('00000000-0000-4000-8000-000000028259', false, 777, 'calculated');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028259'), 'unknown|null|0',
  'a run this call did not find open is not priced, even when it is settled and unknown');
select private.record_ai_run_cost('00000000-0000-4000-8000-000000028260', true, 777, 'calculated');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028260'), 'calculated|20000|2',
  'a run that already has a cost is never repriced');
select private.record_ai_run_cost('00000000-0000-4000-8000-000000028258', true, 12345, 'calculated');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028258'), 'calculated|12345|2',
  'the run this call settled is priced exactly, and its cents are the amount rounded up');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028259'), 'unknown|null|0',
  'pricing one run does not price another that settled beside it');

select pg_temp.mk(11);
do $subtransaction$
begin
  begin
    update app.ai_runs
    set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp()
    where id = '00000000-0000-4000-8000-000000028261';
  exception when others then
    null;
  end;
end
$subtransaction$;
select private.record_ai_run_cost('00000000-0000-4000-8000-000000028261', true, 777, 'calculated');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028261'), 'unknown|null|0',
  'a run whose row this transaction did not write itself is not priced');

select pg_temp.mk(12);
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028262';
select private.record_ai_run_cost('00000000-0000-4000-8000-000000028262', true, null, 'unpriced');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028262'), 'unpriced|null|0',
  'an unpriced run keeps no amount and 0 cents');
select pg_temp.mk(13);
update app.ai_runs
set status = 'cancelled', completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028263';
select private.record_ai_run_cost('00000000-0000-4000-8000-000000028263', true, 0, 'calculated');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028263'), 'calculated|0|0',
  'a cancelled run records its cost, and a calculated zero is not unknown');

select throws_ok($$
  select private.record_ai_run_cost(
    '00000000-0000-4000-8000-000000028257', true, null::bigint, 'calculated')
$$, '22023', 'AI run cost is invalid.', 'the guarded write refuses an inconsistent cost itself');
select lives_ok($$
  select private.record_ai_run_cost(
    pg_catalog.gen_random_uuid(), true, 5::bigint, 'calculated')
$$, 'a run that is not there is not an error and writes nothing');

select throws_ok($$
  update app.ai_runs set cost_micro_usd = 50
  where id = '00000000-0000-4000-8000-000000028259'
$$, '23514', null, 'an amount on an unknown run is refused by the table');
select throws_ok($$
  update app.ai_runs set cost_calculation_status = 'unpriced', cost_minor = 1
  where id = '00000000-0000-4000-8000-000000028259'
$$, '23514', null, 'cents on an unpriced run are refused by the table');
select throws_ok($$
  update app.ai_runs set cost_calculation_status = 'calculated', cost_micro_usd = 20001, cost_minor = 2
  where id = '00000000-0000-4000-8000-000000028259'
$$, '23514', null, 'cents that are not the amount rounded up are refused by the table');
select throws_ok($$
  update app.ai_runs set cost_calculation_status = 'estimated'
  where id = '00000000-0000-4000-8000-000000028259'
$$, '23514', null, 'a status the table does not know is refused');

-- 5. Agent turns --------------------------------------------------------------

set local role provena_web;
select is(pg_temp.cap('t1', '00000000-0000-4000-8000-000000028211', 'Priced turn'), 'started',
  'a priced turn starts');
select is(pg_temp.step('t1', 0, 25000, 'calculated'), 'recorded', 'step 0 records a priced cost');
select is(pg_temp.step('t1', 1, 15000, 'calculated'), 'recorded', 'step 1 records a priced cost');
select is(pg_temp.fin('t1'), 'completed', 'the priced turn completes');
set local role provena_migrator;
select is(pg_temp.turn_cost('t1'), 'calculated|40000|succeeded|calculated|40000|4',
  'a priced turn sums its steps; the run records the amount and 4 cents, rounded up');

set local role provena_web;
select is(pg_temp.cap('t2', '00000000-0000-4000-8000-000000028211', 'Unpriced step'), 'started',
  'a turn with an unpriced step starts');
select is(pg_temp.step('t2', 0, 1000, 'calculated'), 'recorded', 'a priced step records');
select is(pg_temp.step('t2', 1, null, 'unpriced'), 'recorded', 'an unpriced step records without an amount');
select is(pg_temp.fin('t2'), 'completed', 'the turn completes');
set local role provena_migrator;
select is(pg_temp.turn_cost('t2'), 'unpriced|null|succeeded|unpriced|null|0',
  'an unpriced step makes the turn unpriced with no amount and 0 cents');

set local role provena_web;
select is(pg_temp.cap('t3', '00000000-0000-4000-8000-000000028211', 'Unknown outranks'), 'started',
  'a turn with an unpriced and an unknown step starts');
select is(pg_temp.step('t3', 0, null, 'unpriced'), 'recorded', 'step 0 is unpriced');
select is(pg_temp.step('t3', 1, null, 'unknown'), 'recorded', 'step 1 is unknown');
select is(pg_temp.step('t3', 2, 500, 'calculated'), 'recorded', 'a later priced step cannot repair it');
select is(pg_temp.fin('t3'), 'completed', 'the turn completes');
set local role provena_migrator;
select is(pg_temp.turn_cost('t3'), 'unknown|null|succeeded|unknown|null|0',
  'unknown outranks unpriced and a priced step cannot repair either');

set local role provena_web;
select is(pg_temp.cap('t4', '00000000-0000-4000-8000-000000028211', 'Checkpoint'), 'started',
  'a turn with a streaming checkpoint starts');
select is(pg_temp.step('t4', 0, null, 'unknown', false), 'recorded',
  'a streaming checkpoint records with no cost');
select is(pg_temp.step('t4', 0, 3000, 'calculated'), 'recorded', 'the final write prices the step');
select is(pg_temp.fin('t4'), 'completed', 'the turn completes');
set local role provena_migrator;
select is(pg_temp.turn_cost('t4'), 'calculated|3000|succeeded|calculated|3000|1',
  'a checkpoint adds nothing to the cost: only the final write does');

set local role provena_web;
select is(pg_temp.cap('t5', '00000000-0000-4000-8000-000000028211', 'Failed after a priced step'), 'started',
  'a turn that will fail starts');
select is(pg_temp.step('t5', 0, 8000, 'calculated'), 'recorded', 'its first step is priced');
select is(pg_temp.bad('t5'), 'failed', 'the turn fails on its next call');
set local role provena_migrator;
select is(pg_temp.turn_cost('t5'), 'unknown|null|failed|unknown|null|0',
  'a failed turn records unknown: the call that failed may have been billed');

set local role provena_web;
select is(pg_temp.cap('t6', '00000000-0000-4000-8000-000000028211', 'Stopped with no step'), 'started',
  'a turn that is stopped before any step starts');
select is(pg_temp.stp('t6'), 'stopped', 'the Member stops it');
set local role provena_migrator;
select is(pg_temp.turn_cost('t6'), 'unknown|null|cancelled|unknown|null|0',
  'a turn with no recorded step is unknown, not a calculated zero');

set local role provena_web;
select is(pg_temp.cap('t7', '00000000-0000-4000-8000-000000028211', 'Stopped after a priced step'), 'started',
  'a turn that is stopped after a step starts');
select is(pg_temp.step('t7', 0, 8000, 'calculated'), 'recorded', 'its step is priced');
select is(pg_temp.stp('t7'), 'stopped', 'the Member stops it');
set local role provena_migrator;
select is(pg_temp.turn_cost('t7'), 'unknown|null|cancelled|unknown|null|0',
  'a stopped turn is unknown: the step in flight is unmeasured');

set local role provena_web;
select is(pg_temp.cap('t8', '00000000-0000-4000-8000-000000028211', 'Old build'), 'started',
  'a turn written by an older build starts');
select is((
  select outcome from private.record_agent_turn_step(
    pg_temp.actor('t8'), pg_temp.au(pg_temp.actor('t8')), pg_temp.trn('t8'),
    pg_temp.tok('t8'), 0, 'step text', null, null, 10, 5, 2500, true)),
  'recorded', 'the 12-argument door records an amount as calculated');
select is((
  select outcome from private.record_agent_turn_step(
    pg_temp.actor('t8'), pg_temp.au(pg_temp.actor('t8')), pg_temp.trn('t8'),
    pg_temp.tok('t8'), 1, 'step text', null, null, 10, 5, null, true)),
  'recorded', 'the 12-argument door records no amount as unknown');
select is(pg_temp.fin('t8'), 'completed', 'the turn completes');
set local role provena_migrator;
select is(pg_temp.turn_cost('t8'), 'unknown|null|succeeded|unknown|null|0',
  'an old build''s null cost makes the turn unknown');

set local role provena_web;
select is(pg_temp.cap('t9', '00000000-0000-4000-8000-000000028211', 'Refusals'), 'started',
  'a turn for the refusals starts');
select is((
  select outcome from private.record_agent_turn_step(
    pg_temp.actor('t9'), pg_temp.au(pg_temp.actor('t9')), pg_temp.trn('t9'),
    pg_temp.tok('t9'), 0, 'x', null, null, 1, 1, null, true, 'calculated')),
  'invalid_request', 'a calculated step with no amount is refused');
select is((
  select outcome from private.record_agent_turn_step(
    pg_temp.actor('t9'), pg_temp.au(pg_temp.actor('t9')), pg_temp.trn('t9'),
    pg_temp.tok('t9'), 0, 'x', null, null, 1, 1, 5, true, 'unknown')),
  'invalid_request', 'an amount on an unknown step is refused');
select is((
  select outcome from private.record_agent_turn_step(
    pg_temp.actor('t9'), pg_temp.au(pg_temp.actor('t9')), pg_temp.trn('t9'),
    pg_temp.tok('t9'), 0, 'x', null, null, 1, 1, null, true, 'estimated')),
  'invalid_request', 'a status the door does not know is refused');
select is((
  select outcome from private.record_agent_turn_step(
    pg_temp.actor('t9'), pg_temp.au(pg_temp.actor('t9')), pg_temp.trn('t9'),
    pg_temp.tok('t9'), 0, 'x', null, null, 1, 1, null, true, null)),
  'invalid_request', 'a missing status is refused');
select is((
  select outcome from private.record_agent_turn_step(
    pg_temp.actor('t9'), pg_temp.au(pg_temp.actor('t9')), pg_temp.trn('t9'),
    pg_temp.tok('t9'), 0, 'x', null, null, 1, 1, -1, true, 'calculated')),
  'invalid_request', 'a negative amount is refused');
set local role provena_migrator;
select is((select step_count::integer from app.agent_turns where id = pg_temp.trn('t9')), 0,
  'the refused writes recorded no step');

-- 6. The spend read ----------------------------------------------------------
-- Turns t1 to t9 ran today as Member A. Five more runs have no Member: one per
-- status on two other days, and one that never settles.

select pg_temp.mk(21);
select pg_temp.mk(22);
select pg_temp.mk(23);
select pg_temp.mk(24);
select pg_temp.mk(25);
update app.ai_runs set created_at = '2026-03-10 23:59:59+00', model = 'priced-model'
where id = '00000000-0000-4000-8000-000000028271';
update app.ai_runs set created_at = '2026-03-11 00:00:00+00', model = 'priced-model'
where id = '00000000-0000-4000-8000-000000028272';
update app.ai_runs set created_at = '2026-03-11 12:00:00+00', model = 'unpriced-model'
where id = '00000000-0000-4000-8000-000000028273';
update app.ai_runs set created_at = '2026-03-11 13:00:00+00', model = 'unknown-model'
where id = '00000000-0000-4000-8000-000000028274';
update app.ai_runs set created_at = '2026-03-13 00:00:00+00', model = 'priced-model'
where id = '00000000-0000-4000-8000-000000028275';
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp(),
  cost_calculation_status = 'calculated', cost_micro_usd = 1500, cost_minor = 1
where id = '00000000-0000-4000-8000-000000028271';
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp(),
  cost_calculation_status = 'calculated', cost_micro_usd = 2500, cost_minor = 1
where id = '00000000-0000-4000-8000-000000028272';
update app.ai_runs
set status = 'succeeded', completed_at = pg_catalog.transaction_timestamp(),
  cost_calculation_status = 'unpriced'
where id = '00000000-0000-4000-8000-000000028273';
update app.ai_runs set status = 'failed', completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028274';

set local role provena_release_operator;
select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    spend.usage_day, spend.member_id is null, spend.model, spend.calculated_micro_usd,
    spend.calculated_runs, spend.unpriced_runs, spend.unknown_runs, spend.unrecorded_runs)
    order by spend.usage_day, spend.member_id is null, spend.model)
  from private.read_ai_spend_by_member_day('2026-03-10', '2026-03-12') as spend),
  '[["2026-03-10", true, "priced-model", 1500, 1, 0, 0, 0],
    ["2026-03-11", true, "priced-model", 2500, 1, 0, 0, 0],
    ["2026-03-11", true, "unknown-model", 0, 0, 0, 1, 0],
    ["2026-03-11", true, "unpriced-model", 0, 0, 1, 0, 0]]'::jsonb,
  'spend is grouped by UTC day, with an exact amount only for calculated runs and each other status counted apart');

select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    spend.usage_day, spend.member_id is null, spend.model, spend.calculated_micro_usd,
    spend.calculated_runs, spend.unrecorded_runs))
  from private.read_ai_spend_by_member_day('2026-03-13', '2026-03-13') as spend),
  '[["2026-03-13", true, "priced-model", 0, 0, 1]]'::jsonb,
  'a run that never settled is counted as unrecorded, not as spend');

select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    spend.member_id, spend.capability, spend.model, spend.calculated_micro_usd,
    spend.calculated_runs, spend.unpriced_runs, spend.unknown_runs, spend.unrecorded_runs))
  from private.read_ai_spend_by_member_day(
    (pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
    (pg_catalog.transaction_timestamp() at time zone 'UTC')::date) as spend
  where spend.member_id is not null),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(
    '00000000-0000-4000-8000-000000028211'::uuid, 'agent_chat_turn', 'pgtap-model',
    43000, 2, 1, 5, 1)),
  'agent turns are attributed to the Member who requested them: two priced turns sum to 43000, one is unpriced, five are unknown and the one still running is unrecorded');

select is((
  select pg_catalog.count(*)::integer
  from private.read_ai_spend_by_member_day('2026-03-01', '2026-03-02')),
  0, 'a range with no runs returns no rows');
select is((
  select pg_catalog.count(*)::integer
  from private.read_ai_spend_by_member_day('2026-01-01', '2026-04-03')),
  5, 'a range of exactly 93 days is allowed');
select throws_ok($$
  select * from private.read_ai_spend_by_member_day('2026-01-01', '2026-04-04')
$$, '22023', 'AI spend range is invalid.', 'a range of 94 days is refused');
select throws_ok($$
  select * from private.read_ai_spend_by_member_day('2026-03-02', '2026-03-01')
$$, '22023', 'AI spend range is invalid.', 'a range that ends before it starts is refused');
select throws_ok($$
  select * from private.read_ai_spend_by_member_day(null, '2026-03-01')
$$, '22023', 'AI spend range is invalid.', 'a missing bound is refused');

-- 7. Real settlements through the new doors ----------------------------------
-- Role Brain generation and Company Brain generation settle a real run through
-- their existing doors (Company Brain through a nested one that writes unknown
-- itself). The cost lands on that run only, whatever the session setting says.

set local role provena_migrator;
select pg_temp.mk(31);
select pg_temp.mk(32);

insert into app.companies (id, name, slug, status, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028221', 'Cost Role Company', 'cost-role-company',
    'active', '00000000-0000-4000-8000-000000028211');
insert into app.roles (id, company_id, title, status, weekly_approval_target, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028231', '00000000-0000-4000-8000-000000028221',
    'Cost Role', 'draft', 3, '00000000-0000-4000-8000-000000028211');
insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000028232', '00000000-0000-4000-8000-000000028231');
insert into app.intake_transcripts (
  id, role_id, version_number, source_kind, raw_text, captured_at, content_checksum,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000028233', '00000000-0000-4000-8000-000000028231', 1,
  'granola_paste', 'Manager: Must have distributed systems experience.',
  '2026-09-02 12:00:00+00', pg_catalog.repeat('a', 64),
  '00000000-0000-4000-8000-000000028211');
insert into app.transcript_lines (
  id, transcript_id, line_number, speaker_label, text, content_checksum
) values (
  '00000000-0000-4000-8000-000000028234', '00000000-0000-4000-8000-000000028233', 1,
  'Manager', 'Must have distributed systems experience.', pg_catalog.repeat('b', 64));

create temporary table role_request on commit drop as
select * from private.request_role_brain_generation(
  '00000000-0000-4000-8000-000000028211', '00000000-0000-4000-8000-000000028201',
  '00000000-0000-4000-8000-000000028231', '00000000-0000-4000-8000-000000028233',
  '00000000-0000-4000-8000-000000028235', '00000000-0000-4000-8000-000000028236');
grant select on role_request to provena_worker;
select is((select outcome from role_request), 'created', 'a Role Brain generation is requested');
select is(pg_temp.cost_of((select ai_run_id from role_request)), 'null|null|0',
  'its run has no cost status until the door settles it');

create temporary table role_claim on commit drop as
select * from private.claim_role_brain_generation(
  (select job_id from role_request), '00000000-0000-4000-8000-000000028237', 120);
select is((select outcome from role_claim limit 1), 'claimed', 'the worker claims the generation');

create temporary table role_draft (value jsonb not null) on commit drop;
insert into role_draft (value)
select pg_catalog.jsonb_build_object(
  'coverage', pg_catalog.jsonb_build_object(
    'must_have', 'covered', 'nice_to_have', 'not_covered', 'anti_pattern', 'not_covered',
    'target_company', 'not_covered', 'target_background', 'not_covered',
    'salary_band', 'not_covered', 'location_rule', 'not_covered',
    'seniority', 'not_covered', 'selling_point', 'not_covered'),
  'items', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'displayText', 'Distributed systems experience',
    'evidence', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'excerpt', 'Must have distributed systems experience.',
      'lineId', '00000000-0000-4000-8000-000000028234', 'lineNumber', 1)),
    'ordinal', 0, 'section', 'must_have', 'stableKey', 'must_have:1')));

grant select on role_draft to provena_worker;

-- A forged declaration for this very run is on the session, and the worker
-- calls the door with the real cost.
select lives_ok(pg_catalog.format($$
  select pg_catalog.set_config('provena.ai_run_cost',
    '{"aiRunId":"%s","costMicroUsd":1,"status":"calculated"}', true)
$$, (select ai_run_id from role_request)), 'a forged declaration for the run is set');
create temporary table role_completion (
  outcome text, version_id uuid, version_number integer, item_count integer
) on commit drop;
grant insert on role_completion to provena_worker;
set local role provena_worker;
insert into role_completion
select * from private.complete_role_brain_generation(
  (select job_id from role_request), (select ai_run_id from role_request),
  '00000000-0000-4000-8000-000000028237', '00000000-0000-4000-8000-000000028233',
  '{"synthetic":"structured-output"}'::jsonb, (select value from role_draft),
  100, 20, 43210::bigint, 'calculated');
set local role provena_migrator;
select is((select outcome from role_completion), 'completed', 'the new door completes the generation');
select is(pg_temp.cost_of((select ai_run_id from role_request)), 'calculated|43210|5',
  'Role Brain generation records the door''s cost, 5 cents rounded up, not the forged one');
select is((select status::text from app.ai_runs where id = (select ai_run_id from role_request)),
  'succeeded', 'on the run the door settled');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028281'), 'null|null|0',
  'an open run beside it is not priced');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028282'), 'null|null|0',
  'nor is another');

set local role provena_worker;
select is((
  select outcome from private.complete_role_brain_generation(
    (select job_id from role_request), (select ai_run_id from role_request),
    '00000000-0000-4000-8000-000000028237', '00000000-0000-4000-8000-000000028233',
    '{"synthetic":"structured-output"}'::jsonb, (select value from role_draft),
    100, 20, 999999::bigint, 'calculated')),
  'replayed', 'a replay of the door answers for itself');
set local role provena_migrator;
select is(pg_temp.cost_of((select ai_run_id from role_request)), 'calculated|43210|5',
  'a replayed door never reprices the run');

-- Company Brain generation: the old door writes unknown, then the new door
-- records the priced cost over it.
update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
where capability = 'company_brain_generation' and activated_at is not null and retired_at is null;
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash, reasoning_effort, activated_at
)
select '00000000-0000-4000-8000-000000028298'::uuid, capability,
  (select pg_catalog.max(version_number) + 1 from app.ai_prompt_versions
   where capability = 'company_brain_generation'),
  provider, model_default, prompt_template, output_schema_json, schema_hash,
  reasoning_effort, pg_catalog.transaction_timestamp()
from app.ai_prompt_versions where id = 'a3000000-0000-4000-8000-000000000001'::uuid;
insert into app.companies (
  id, name, slug, primary_domain, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000028222', 'Cost Research Company', 'cost-research-company',
  'synthetic.example', 'active', '00000000-0000-4000-8000-000000028211');
insert into app.company_brains (id, company_id) values
  ('00000000-0000-4000-8000-000000028223', '00000000-0000-4000-8000-000000028222');
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
  idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000028224', 'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000028223', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000028222',
  '{"companyId":"00000000-0000-4000-8000-000000028222","companyBrainId":"00000000-0000-4000-8000-000000028223"}'::jsonb,
  '00000000-0000-4000-8000-000000028225');
insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json, payload_schema_version,
  idempotency_key, correlation_id
) values (
  '00000000-0000-4000-8000-000000028226', 'company_brain',
  '00000000-0000-4000-8000-000000028223', 'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000028225","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000028226","companyId":"00000000-0000-4000-8000-000000028222","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000028224"}'::jsonb,
  1, 'company-brain.generate.requested.v1:00000000-0000-4000-8000-000000028222',
  '00000000-0000-4000-8000-000000028225');

create temporary table company_outbox on commit drop as
select * from private.claim_company_brain_outbox_events(
  50, 300, 'inngest:cost-test', '00000000-0000-4000-8000-000000028227');
select is((select pg_catalog.count(*)::integer from company_outbox), 1,
  'the Company Brain event is claimed');
select is((select outcome from private.register_company_brain_workflow_run(
    '00000000-0000-4000-8000-000000028224', '00000000-0000-4000-8000-000000028226',
    'run-cost-company-brain')),
  'registered', 'the job is registered');
select is((select outcome from private.mark_company_brain_outbox_published(
    '00000000-0000-4000-8000-000000028226', '00000000-0000-4000-8000-000000028227',
    '00000000-0000-4000-8000-000000028226', pg_catalog.transaction_timestamp())),
  'finalized', 'the event is published');

create temporary table company_claim on commit drop as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000028224', '00000000-0000-4000-8000-000000028226',
  '00000000-0000-4000-8000-000000028228', 120, 'run-cost-company-brain');
grant select on company_claim to provena_worker;
select is((select outcome from company_claim), 'claimed', 'the worker claims the Company Brain job');

create temporary table company_completion (
  outcome text, version_id uuid, content_state text, item_count integer, source_count integer
) on commit drop;
grant insert on company_completion to provena_worker;
set local role provena_worker;
insert into company_completion
select * from private.complete_company_brain_generation(
  '00000000-0000-4000-8000-000000028224', (select ai_run_id from company_claim),
  '00000000-0000-4000-8000-000000028228',
  '{"what_they_do":{"coverage":"supported","items":[{"text":"Builds synthetic recruiting software.","source_urls":["https://research.example/company"]}]},"stage_and_funding":{"coverage":"unknown","items":[]},"competitors":{"coverage":"unknown","items":[]},"talent_sources":{"coverage":"unknown","items":[]},"selling_points":{"coverage":"unknown","items":[]}}'::jsonb,
  '{"canonicalContent":"synthetic-canonical-v1","contentState":"partial","coverage":{"what_they_do":"supported","stage_and_funding":"unknown","competitor":"unknown","talent_source":"unknown","selling_point":"unknown"},"items":[{"ordinal":0,"origin":"web_researched","section":"what_they_do","sourceUrls":["https://research.example/company"],"stableKey":"what_they_do:0123456789abcdef","text":"Builds synthetic recruiting software."}],"sources":[{"checksumInput":"synthetic-source-v1","publisher":"research.example","title":"Synthetic company research","url":"https://research.example/company"}]}'::jsonb,
  12, 18, 'reported', 'response_synthetic', 1, 25000::bigint, 'calculated');
set local role provena_migrator;
select is((select outcome from company_completion), 'created', 'the new door creates the version');
select is(pg_temp.cost_of((select ai_run_id from company_claim)), 'calculated|25000|3',
  'Company Brain generation records the door''s cost over the unknown its nested door wrote');
select is(pg_temp.cost_of('00000000-0000-4000-8000-000000028281'), 'null|null|0',
  'the open runs are still not priced');

set local role provena_migrator;

select * from finish();
rollback;
