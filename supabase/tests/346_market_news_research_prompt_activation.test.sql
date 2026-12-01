-- PRO-656. The migration that activates the reviewed market news research prompt: the row it
-- activates, what it leaves alone, its refusals and its no-op rerun, and the daily door
-- queueing the day's tasks from the database as migrated, with no test-side activation.
begin;
select plan(32);

-- Migration 20261123161238 activates the learning prompt (suite 348). The story below starts
-- from the lifecycle before it, so the prompt goes back to its seeded, inactive lifecycle
-- inside this suite's own rolled-back transaction, as the earlier rewinds of this suite do.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id = 'a9000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

-- Migration 20261130133856 retires version 1 of the market news research prompt and activates version
-- 2 (suite 397). The story below starts from the lifecycle before it, so version 2 is removed and version
-- 1 is active again, inside this suite's own rolled-back transaction, as the earlier rewinds do.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
delete from app.ai_prompt_versions where id = 'aa000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set retired_at = null
where id = 'aa000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

-- Migration 20261123132103 retires version 1 of the persona and target company prompts and
-- activates version 2 (suite 347). The story below starts from the lifecycle before it, so
-- both capabilities go back to version 1 active and version 2 as seeded, inside this suite's
-- own rolled-back transaction, as suites 344 and 345 do for the news prompt.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002');
update app.ai_prompt_versions set retired_at = null
where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

-- The migration's activation block, byte for byte (scripts/local/ai-prompts.test.ts
-- compares it with the migration), so its refusals run against this database.
create temporary table activation_block (sql text) on commit drop;
insert into activation_block values ($block$do $activate_market_news_research_prompt_v1$
declare
  prompt_id constant uuid := 'aa000000-0000-4000-8000-000000000001';
  expected_template_hash constant text :=
    '0f775ea3a8fbece55fb1c3642f0312c3d9b909ed179971dbfe159a6d34fdeb37';
  expected_schema_hash constant text :=
    'cec88f2a8c00de9e75e8bc7725192d3f6c256fc657f9547d95242f02beba7775';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'market_news_research'
    or prompt_record.version_number is distinct from 1
    or prompt_record.provider is distinct from 'openai'
    or prompt_record.model_default is distinct from 'gpt-6-sol'
    or prompt_record.reasoning_effort is distinct from 'medium'
    or prompt_record.schema_hash is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.output_schema_json::text, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.prompt_template, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_template_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed market news research V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed market news research V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'market_news_research'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another market news research prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_market_news_research_prompt_v1$;$block$);
grant select on activation_block to public;
create temporary table prompt_original on commit drop as
  select prompt_template, activated_at from app.ai_prompt_versions
  where id = 'aa000000-0000-4000-8000-000000000001';
grant select on prompt_original to public;
create function pg_temp.run_activation() returns void language plpgsql
as $function$
begin
  execute (select block.sql from activation_block as block);
end
$function$;
grant execute on function pg_temp.run_activation() to public;

select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions as revision
   where revision.revision = '20261123113000' and revision.minimum_runtime_revision = '20261117030958'
     and revision.release_sha is null),
  1,
  'the activation keeps the previous runtime floor: no function, table or grant changed');

select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions as revision
   where revision.revision > '20261123082723' and revision.revision <= '20261123113000'),
  1,
  'and it is the only revision after the news doors up to its own');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'aa000000-0000-4000-8000-000000000001'
     and capability = 'market_news_research' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-6-sol'
     and reasoning_effort = 'medium'
     and activated_at is not null and retired_at is null),
  1,
  'market_news_research v1 is active and not retired');

select is(
  (select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'market_news_research'
     and prompt_row.activated_at is not null
     and prompt_row.retired_at is null),
  array['aa000000-0000-4000-8000-000000000001'::uuid],
  'exactly the reviewed version is what the daily door and the research door find');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'market_news_research'),
  1,
  'and it is the capability''s only row');

select ok(
  (select prompt_row.schema_hash = 'cec88f2a8c00de9e75e8bc7725192d3f6c256fc657f9547d95242f02beba7775'
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
       = prompt_row.schema_hash
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = '0f775ea3a8fbece55fb1c3642f0312c3d9b909ed179971dbfe159a6d34fdeb37'
   from app.ai_prompt_versions as prompt_row
   where prompt_row.id = 'aa000000-0000-4000-8000-000000000001'),
  'the activated template and schema are byte for byte the reviewed seed');

select ok(
  (select prompt_row.activated_at = revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'aa000000-0000-4000-8000-000000000001'
     and revision_row.revision = '20261123113000'),
  'the activation is stamped by this migration''s transaction');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261123113000'
     and prompt_row.activated_at = revision_row.applied_at),
  1,
  'no other prompt''s lifecycle moved in the same transaction');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'autonomous_sourcing_learning'
     and prompt_row.version_number = 1 and prompt_row.activated_at is null
     and prompt_row.retired_at is null
     and pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
       prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = '234f9e8e68390e6fc11015a6f4b6c63af11b731e31bcac13539817f9f82fd786'),
  1,
  'the learning prompt stays inactive and its template is unchanged');

select is(
  (select pg_catalog.array_agg(prompt_row.capability || ':' || prompt_row.version_number::text
     order by prompt_row.capability)
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.capability in ('autonomous_sourcing_persona', 'autonomous_sourcing_judgement',
       'autonomous_sourcing_target_companies')
     and prompt_row.activated_at is not null and prompt_row.retired_at is null
     and prompt_row.activated_at <> revision_row.applied_at
     and revision_row.revision = '20261123113000'),
  array['autonomous_sourcing_judgement:1', 'autonomous_sourcing_persona:1',
        'autonomous_sourcing_target_companies:1'],
  'the prompts the sourcing cycle reads stay active, activated by their own earlier migrations');

set local role provena_migrator;
select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null
    where id = 'aa000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the activation cannot be rewound');

-- A second run of the migration's activation changes nothing.
select lives_ok($q$select pg_temp.run_activation()$q$,
  'running the activation again is a no-op');
select is(
  (select activated_at from app.ai_prompt_versions where id = 'aa000000-0000-4000-8000-000000000001'),
  (select activated_at from prompt_original),
  'and leaves the activation time alone');
reset role;

-- ---------------------------------------------------------------------------
-- The daily door on the database as migrated: the prompt is active and nothing here activates it.
-- ---------------------------------------------------------------------------

grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000034601');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000346' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.enq() returns jsonb language plpgsql as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_worker;
  select pg_catalog.to_jsonb(answer) into result
  from private.enqueue_market_news_research(pg_temp.tid(999)) as answer;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.q(text), pg_temp.enq() to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000034601', 'na-active@example.test',
    'Active Member', 'active', null);
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Na Alpha', 'na-alpha', 'naalpha.example.test', pg_temp.tid(11));
insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
values (pg_temp.tid(100), pg_temp.tid(21), 'Na Role', 'active', 'America/Toronto',
  pg_catalog.now(), pg_temp.tid(11));
insert into app.role_brains (id, role_id) values (pg_temp.tid(101), pg_temp.tid(100));
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.tid(102), pg_temp.tid(101), 1, 'human_edit', 1, 'na-fixture', '{}'::jsonb,
  pg_temp.tid(11));
update app.role_brains set current_version_id = pg_temp.tid(102),
  latest_approved_version_id = pg_temp.tid(102) where id = pg_temp.tid(101);
insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
  enabled_changed_at)
values (pg_temp.tid(100), true, pg_temp.tid(11), pg_catalog.now());
insert into app.market_companies (exa_company_id, name, domain, entry_reason, tracking_status,
  industries)
values ('exa-na-001', 'Name of exa-na-001', null, 'role_target', 'tracked', array['Na Industry']);
insert into app.autonomous_sourcing_target_companies (role_id, provider, provider_company_id,
  name, source_group, status)
values (pg_temp.tid(100), 'exa', 'exa-na-001', 'Name of exa-na-001', 'recommended', 'queued');
reset role;

select is(
  pg_temp.q($q$select pg_catalog.count(*)::text from app.market_news_tasks$q$), '0',
  'no news task exists before the door runs');

select is(pg_temp.enq() ->> 'outcome', 'queued',
  'with the prompt active the door queues the day instead of answering prompt_unavailable');
select is(
  pg_temp.q($q$select pg_catalog.string_agg(task_row.scope || ':' || task_row.status::text,
      ',' order by task_row.scope) from app.market_news_tasks as task_row$q$),
  'company:queued,industry:queued',
  'it queued one company task and one industry task');
select is(
  pg_temp.q($q$select pg_catalog.count(*)::text from app.market_news_tasks as task_row
    join app.job_runs as job_row on job_row.id = task_row.job_run_id
    join app.outbox_events as event_row on event_row.id = job_row.workflow_outbox_event_id
    where job_row.job_type = 'research-market-news-v1'
      and event_row.event_type = 'provena/market-news.research.requested.v1'$q$),
  '2',
  'each task has its job and its event');
select is(
  pg_temp.q($q$select run_row.news_enqueue_outcome || ':' || run_row.news_industry_tasks::text
      || ':' || run_row.news_company_tasks::text
    from app.market_refresh_runs as run_row
    where run_row.run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  'queued:1:1',
  'and the day is stamped queued with both counts');
select is(
  pg_temp.q($q$select run_row.reserved_micro_usd::text || ':' || run_row.cost_micro_usd::text
    from app.market_refresh_runs as run_row
    where run_row.run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  '0:0',
  'queueing reserves and spends nothing: the call is reserved when a task begins');
select is(pg_temp.enq() ->> 'outcome', 'already_enqueued',
  'a second call the same day queues nothing more');

-- ---------------------------------------------------------------------------
-- Refusals of the activation block
-- ---------------------------------------------------------------------------

-- Content that differs from the reviewed seed is refused. The immutability
-- trigger is off only to put different text in place, and everything is put back.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set prompt_template = prompt_template || ' tampered'
where id = 'aa000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed market news research V1 prompt conflicts.',
  'tampered template text is refused');
update app.ai_prompt_versions
set prompt_template = (select prompt_template from prompt_original)
where id = 'aa000000-0000-4000-8000-000000000001';

update app.ai_prompt_versions set model_default = 'gpt-5.6-luna'
where id = 'aa000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed market news research V1 prompt conflicts.',
  'a different model is refused');
update app.ai_prompt_versions set model_default = 'gpt-6-sol'
where id = 'aa000000-0000-4000-8000-000000000001';

update app.ai_prompt_versions set reasoning_effort = 'low'
where id = 'aa000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed market news research V1 prompt conflicts.',
  'a different reasoning effort is refused');
update app.ai_prompt_versions set reasoning_effort = 'medium'
where id = 'aa000000-0000-4000-8000-000000000001';

-- Another active version of the capability is refused.
update app.ai_prompt_versions set activated_at = null where id = 'aa000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider,
  model_default, prompt_template, output_schema_json, schema_hash,
  reasoning_effort, activated_at)
select 'aa000000-0000-4000-8000-000000000f03', capability, 3, provider, model_default, prompt_template,
  output_schema_json, schema_hash, reasoning_effort,
  pg_catalog.transaction_timestamp()
from app.ai_prompt_versions where id = 'aa000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'Another market news research prompt is already active.',
  'a second active version is refused');
delete from app.ai_prompt_versions where id = 'aa000000-0000-4000-8000-000000000f03';
update app.ai_prompt_versions
set activated_at = (select activated_at from prompt_original)
where id = 'aa000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'market_news_research' and activated_at is not null and retired_at is null),
  1, 'the tampering and the second version are gone again');
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'aa000000-0000-4000-8000-000000000001'
     and prompt_template = (select prompt_template from prompt_original)
     and model_default = 'gpt-6-sol' and reasoning_effort = 'medium'
     and activated_at = (select activated_at from prompt_original)),
  1, 'and the reviewed row is back as it was');

-- The rollback shape: v1 is retired and nothing replaces it, so no row is
-- active and the daily door answers prompt_unavailable. This runs inside the
-- rolled-back test transaction.
select lives_ok(
  $$update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
    where id = 'aa000000-0000-4000-8000-000000000001'$$,
  'v1 can be retired');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'market_news_research'
     and activated_at is not null and retired_at is null),
  0,
  'a retired v1 leaves no active market news research prompt');

select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed market news research V1 prompt is retired.',
  'the activation refuses a retired v1');

select throws_ok(
  $$update app.ai_prompt_versions set retired_at = null
    where id = 'aa000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'a retired v1 can never be activated again');

reset role;
-- The next day's door finds no active prompt once v1 is retired.
set local role provena_migrator;
update app.market_refresh_runs set news_enqueued_at = null, news_enqueue_outcome = null,
  news_industry_tasks = 0, news_company_tasks = 0
where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
reset role;
select is(pg_temp.enq() ->> 'outcome', 'prompt_unavailable',
  'with the prompt retired the door stamps the day prompt_unavailable and queues nothing more');
select is(
  pg_temp.q($q$select pg_catalog.count(*)::text from app.market_news_tasks$q$), '2',
  'so only the two tasks of the active prompt exist');

select * from finish();
rollback;
