-- PRO-648. The migration that retires version 1 of the persona and target company prompts and
-- activates version 2: the rows it moves, what it leaves alone, its refusals, its no-op rerun, and
-- the feedback gate the active version opens, from the database as migrated.
begin;
select plan(53);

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

create function pg_temp.life(p_capability text) returns text language sql as $function$
  select pg_catalog.string_agg(prompt_row.id::text || ':' || prompt_row.version_number::text || ':'
    || case when prompt_row.retired_at is not null then 'retired'
            when prompt_row.activated_at is not null then 'active' else 'inactive' end,
    ',' order by prompt_row.version_number)
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = p_capability
$function$;
grant execute on function pg_temp.life(text) to public;
create function pg_temp.active_ids(p_capability text) returns uuid[] language sql as $function$
  select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = p_capability
    and prompt_row.activated_at is not null and prompt_row.retired_at is null
$function$;
grant execute on function pg_temp.active_ids(text) to public;
create function pg_temp.sha(p_text text) returns text language sql as $function$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(p_text, 'UTF8'), 'sha256'), 'hex')
$function$;
grant execute on function pg_temp.sha(text) to public;

-- The migration's activation blocks, byte for byte (scripts/local/ai-prompts.test.ts
-- compares them with the migration), so their refusals run against this database.
create temporary table activation_block (capability text primary key, sql text not null) on commit drop;
insert into activation_block values ('autonomous_sourcing_persona', $block$do $activate_autonomous_sourcing_persona_prompt_v2$
declare
  previous_prompt_id constant uuid := 'a6000000-0000-4000-8000-000000000001';
  prompt_id constant uuid := 'a6000000-0000-4000-8000-000000000002';
  expected_template_hash constant text :=
    '20e9758ef4b1e97b5a3c56867e22c1ddfdd4d8d1f2ba764e1e4cfccca466f47a';
  expected_schema_hash constant text :=
    'ca7e8552eef4ff2fc60915263f4427a9f47917b8a4d103991af85581d67aeede';
  previous_record app.ai_prompt_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
begin
  -- Both rows are locked, in id order for every caller, before either is read.
  perform 1
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id in (previous_prompt_id, prompt_id)
  order by prompt_row.id
  for update;

  select prompt_row.* into previous_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_prompt_id;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_persona'
    or prompt_record.version_number is distinct from 2
    or prompt_record.provider is distinct from 'openai'
    or prompt_record.model_default is distinct from 'gpt-5.6-luna'
    or prompt_record.reasoning_effort is distinct from 'low'
    or prompt_record.schema_hash is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.output_schema_json::text, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.prompt_template, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_template_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V2 prompt conflicts.';
  end if;

  if previous_record.id is null
    or previous_record.capability is distinct from 'autonomous_sourcing_persona'
    or previous_record.version_number is distinct from 1
    or previous_record.schema_hash is distinct from expected_schema_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V2 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_persona'
      and prompt_row.id not in (previous_prompt_id, prompt_id)
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing persona prompt is already active.';
  end if;

  -- A rerun finds the finished state: V2 is active, so V1 cannot be (one row of a
  -- capability is active at a time), and nothing changes.
  if prompt_record.activated_at is not null then
    return;
  end if;

  -- A retired V1 beside an inactive V2 is a stop an operator chose. Activating V2
  -- would turn the capability back on, so it is refused.
  if previous_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V1 prompt is retired.';
  end if;

  -- Retirement is one-way and refused for a row that was never activated, so V1 is
  -- retired only where it is active. Where it never was, there is nothing to retire.
  if previous_record.activated_at is not null then
    update app.ai_prompt_versions as prompt_row
    set retired_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = previous_prompt_id;
  end if;

  update app.ai_prompt_versions as prompt_row
  set activated_at = pg_catalog.transaction_timestamp()
  where prompt_row.id = prompt_id;
end
$activate_autonomous_sourcing_persona_prompt_v2$;$block$);
insert into activation_block values ('autonomous_sourcing_target_companies', $block$do $activate_autonomous_sourcing_target_companies_prompt_v2$
declare
  previous_prompt_id constant uuid := 'a8000000-0000-4000-8000-000000000001';
  prompt_id constant uuid := 'a8000000-0000-4000-8000-000000000002';
  expected_template_hash constant text :=
    '2ff43e6cc18fd852243aa5a6b09f7fb2470f0b206de10a2c8cc6850bb7a8366c';
  expected_schema_hash constant text :=
    'aac2c56ab8e281cb51a0e306145eb29cda7c1142688d3fdde6492494acd1d7b5';
  previous_record app.ai_prompt_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
begin
  -- Both rows are locked, in id order for every caller, before either is read.
  perform 1
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id in (previous_prompt_id, prompt_id)
  order by prompt_row.id
  for update;

  select prompt_row.* into previous_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_prompt_id;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_target_companies'
    or prompt_record.version_number is distinct from 2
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
      message = 'The reviewed autonomous sourcing target companies V2 prompt conflicts.';
  end if;

  if previous_record.id is null
    or previous_record.capability is distinct from 'autonomous_sourcing_target_companies'
    or previous_record.version_number is distinct from 1
    or previous_record.schema_hash is distinct from expected_schema_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V2 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_target_companies'
      and prompt_row.id not in (previous_prompt_id, prompt_id)
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing target companies prompt is already active.';
  end if;

  -- A rerun finds the finished state: V2 is active, so V1 cannot be (one row of a
  -- capability is active at a time), and nothing changes.
  if prompt_record.activated_at is not null then
    return;
  end if;

  -- A retired V1 beside an inactive V2 is a stop an operator chose. Activating V2
  -- would turn the capability back on, so it is refused.
  if previous_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V1 prompt is retired.';
  end if;

  -- Retirement is one-way and refused for a row that was never activated, so V1 is
  -- retired only where it is active. Where it never was, there is nothing to retire.
  if previous_record.activated_at is not null then
    update app.ai_prompt_versions as prompt_row
    set retired_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = previous_prompt_id;
  end if;

  update app.ai_prompt_versions as prompt_row
  set activated_at = pg_catalog.transaction_timestamp()
  where prompt_row.id = prompt_id;
end
$activate_autonomous_sourcing_target_companies_prompt_v2$;$block$);
grant select on activation_block to public;
create temporary table prompt_original on commit drop as
  select prompt_row.id, prompt_row.prompt_template, prompt_row.activated_at, prompt_row.retired_at
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id in ('a6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000002');
grant select on prompt_original to public;
create function pg_temp.run_activation(p_capability text) returns void language plpgsql
as $function$
begin
  execute (select block.sql from activation_block as block where block.capability = p_capability);
end
$function$;
grant execute on function pg_temp.run_activation(text) to public;

-- The database as migrated.
select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions as revision
   where revision.revision = '20261123132103' and revision.minimum_runtime_revision = '20261117030958'
     and revision.release_sha is null),
  1,
  'the activation keeps the previous runtime floor: no function, table or grant changed');
select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions as revision
   where revision.revision > '20261123113000' and revision.revision <= '20261123132103'),
  1,
  'and it is the only revision after the market news activation up to its own');

select is(pg_temp.life('autonomous_sourcing_persona'), 'a6000000-0000-4000-8000-000000000001:1:retired,a6000000-0000-4000-8000-000000000002:2:active',
  'persona version 1 is retired and version 2 is active');
select is(pg_temp.life('autonomous_sourcing_target_companies'), 'a8000000-0000-4000-8000-000000000001:1:retired,a8000000-0000-4000-8000-000000000002:2:active',
  'target companies version 1 is retired and version 2 is active');
select is(pg_temp.active_ids('autonomous_sourcing_persona'), array['a6000000-0000-4000-8000-000000000002'::uuid],
  'exactly version 2 is what the persona gate and the persona doors find');
select is(pg_temp.active_ids('autonomous_sourcing_target_companies'), array['a8000000-0000-4000-8000-000000000002'::uuid],
  'and what the build''s research gate finds');

select is(
  (select pg_catalog.array_agg(prompt_row.id::text || ':' || prompt_row.provider || ':'
      || prompt_row.model_default || ':' || prompt_row.reasoning_effort order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row where prompt_row.id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002')),
  array['a6000000-0000-4000-8000-000000000002:openai:gpt-5.6-luna:low', 'a8000000-0000-4000-8000-000000000002:openai:gpt-6-sol:medium'],
  'the active rows keep version 1''s provider, model and effort');
select is(
  (select pg_catalog.array_agg(pg_temp.sha(prompt_row.prompt_template) order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row where prompt_row.id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002')),
  array['20e9758ef4b1e97b5a3c56867e22c1ddfdd4d8d1f2ba764e1e4cfccca466f47a',
        '2ff43e6cc18fd852243aa5a6b09f7fb2470f0b206de10a2c8cc6850bb7a8366c'],
  'the activated templates are byte for byte the reviewed seeds');
select is(
  (select pg_catalog.array_agg(prompt_row.schema_hash || ':' || pg_temp.sha(prompt_row.output_schema_json::text)
      order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row where prompt_row.id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002')),
  array['ca7e8552eef4ff2fc60915263f4427a9f47917b8a4d103991af85581d67aeede:ca7e8552eef4ff2fc60915263f4427a9f47917b8a4d103991af85581d67aeede',
        'aac2c56ab8e281cb51a0e306145eb29cda7c1142688d3fdde6492494acd1d7b5:aac2c56ab8e281cb51a0e306145eb29cda7c1142688d3fdde6492494acd1d7b5'],
  'and so are their schemas, as stored and as hashed');
select is(
  (select pg_catalog.array_agg(pg_temp.sha(prompt_row.prompt_template) order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row where prompt_row.id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001')),
  array['f9cf16b3b3875d3cf2c16664e660e3d108c887722f7b0315f6ec6e725f8b4eca',
        '1fe4b5ba4fcbfd57190a0090ec1d91caa0bce6a0b2a2ab759c24c8c4d9889d7a'],
  'the retired version 1 templates are unchanged');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261123132103'
     and prompt_row.id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002') and prompt_row.activated_at = revision_row.applied_at),
  2, 'the activations are stamped by this migration''s transaction');
select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261123132103'
     and prompt_row.id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001') and prompt_row.retired_at = revision_row.applied_at),
  2, 'and so are the retirements');
select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261123132103'
     and (prompt_row.activated_at = revision_row.applied_at or prompt_row.retired_at = revision_row.applied_at)),
  4, 'no other prompt''s lifecycle moved in the same transaction');
select is(
  (select pg_catalog.array_agg(prompt_row.capability || ':' || prompt_row.version_number::text
     order by prompt_row.capability)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability in ('autonomous_sourcing_judgement', 'autonomous_sourcing_learning',
       'market_news_research')
     and prompt_row.activated_at is not null and prompt_row.retired_at is null),
  array['autonomous_sourcing_judgement:1', 'market_news_research:1'],
  'the judgement and news prompts stay active and the learning prompt stays inactive');

-- What the active version opens.
set local role provena_migrator;
select is(private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_persona'), true,
  'the persona prompt reads feedback: the rewrite and the second begin door''s feedback are on');
select is(private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_target_companies'), true,
  'the target company prompt reads feedback too');
select is(
  (select pg_catalog.array_agg(private.autonomous_sourcing_prompt_reads_feedback(capability.name)
     order by capability.name)
   from (values ('autonomous_sourcing_judgement'), ('autonomous_sourcing_learning'),
     ('market_news_research'), ('no_such_capability')) as capability(name)),
  array[false, false, false, false],
  'and no other capability does');

select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null where id = 'a6000000-0000-4000-8000-000000000002'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the persona activation cannot be rewound');
select throws_ok(
  $$update app.ai_prompt_versions set retired_at = null where id = 'a8000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'and the target company retirement cannot be undone');

-- A second run of each activation changes nothing.
select lives_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  'running the persona activation again is a no-op');
select lives_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  'and so is running the target company activation');
select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   join prompt_original as original on original.id = prompt_row.id
   where prompt_row.activated_at is not distinct from original.activated_at
     and prompt_row.retired_at is not distinct from original.retired_at),
  4, 'and leaves every activation and retirement time alone');

-- The rollback shape: version 2 is retired and nothing replaces it, so no row is active and
-- nothing reads feedback. This runs inside the rolled-back test transaction.
select lives_ok(
  $$update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
    where id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002')$$,
  'version 2 can be retired');
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability in ('autonomous_sourcing_persona', 'autonomous_sourcing_target_companies')
     and activated_at is not null and retired_at is null),
  0, 'a retired version 2 leaves no active persona or target company prompt');
select is(
  private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_persona')
  or private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_target_companies'),
  false, 'and nothing reads feedback');
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  '23514', 'The reviewed autonomous sourcing persona V2 prompt is retired.',
  'a rerun over a retired version 2 is refused');
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  '23514', 'The reviewed autonomous sourcing target companies V2 prompt is retired.',
  'for the target company prompt too');

-- The lifecycle before the migration: version 1 active, version 2 as seeded. The one-way
-- trigger is off only to put the rows back, inside this rolled-back transaction.
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null, retired_at = null
where id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002');
update app.ai_prompt_versions set retired_at = null where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
select is(pg_temp.life('autonomous_sourcing_persona') || ' ' || pg_temp.life('autonomous_sourcing_target_companies'),
  'a6000000-0000-4000-8000-000000000001:1:active,a6000000-0000-4000-8000-000000000002:2:inactive a8000000-0000-4000-8000-000000000001:1:active,a8000000-0000-4000-8000-000000000002:2:inactive',
  'both capabilities are back to version 1 active and version 2 as seeded');

-- The activation from there: version 1 is retired and version 2 is activated in one stamp.
select lives_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  'the persona activation runs');
select is(pg_temp.life('autonomous_sourcing_persona'), 'a6000000-0000-4000-8000-000000000001:1:retired,a6000000-0000-4000-8000-000000000002:2:active',
  'and retires version 1 and activates version 2');
select is(
  (select version_one.retired_at = version_two.activated_at
   from app.ai_prompt_versions as version_one, app.ai_prompt_versions as version_two
   where version_one.id = 'a6000000-0000-4000-8000-000000000001' and version_two.id = 'a6000000-0000-4000-8000-000000000002'),
  true, 'in the same instant');
select is(pg_temp.life('autonomous_sourcing_target_companies'), 'a8000000-0000-4000-8000-000000000001:1:active,a8000000-0000-4000-8000-000000000002:2:inactive',
  'and leaves the other capability alone');
select is(private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_persona'), true,
  'the persona prompt reads feedback from then on');
select is(private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_target_companies'), false,
  'and the target company prompt does not until its own activation');
select lives_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  'the target company activation runs');
select is(pg_temp.life('autonomous_sourcing_target_companies'), 'a8000000-0000-4000-8000-000000000001:1:retired,a8000000-0000-4000-8000-000000000002:2:active',
  'and retires version 1 and activates version 2');

-- A version 1 that was never activated cannot be retired, so there is nothing to retire.
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null, retired_at = null where id = 'a8000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set retired_at = null where id = 'a8000000-0000-4000-8000-000000000001';
update app.ai_prompt_versions set activated_at = null where id = 'a8000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
select is(pg_temp.life('autonomous_sourcing_target_companies'), 'a8000000-0000-4000-8000-000000000001:1:inactive,a8000000-0000-4000-8000-000000000002:2:inactive',
  'target companies version 1 is put back to never activated');
select lives_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  'the activation runs over it');
select is(pg_temp.life('autonomous_sourcing_target_companies'), 'a8000000-0000-4000-8000-000000000001:1:inactive,a8000000-0000-4000-8000-000000000002:2:active',
  'and activates version 2 without touching version 1');
select lives_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  'running it again is a no-op');
select is(pg_temp.life('autonomous_sourcing_target_companies'), 'a8000000-0000-4000-8000-000000000001:1:inactive,a8000000-0000-4000-8000-000000000002:2:active',
  'and changes nothing');

-- Content that differs from the reviewed seed is refused. The immutability trigger is off only
-- to put different content in place, and everything is put back.
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null, retired_at = null where id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002');
update app.ai_prompt_versions set retired_at = null where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');
update app.ai_prompt_versions set activated_at = (select original.activated_at from prompt_original as original where original.id = 'a6000000-0000-4000-8000-000000000001')
where id = 'a6000000-0000-4000-8000-000000000001';
update app.ai_prompt_versions set activated_at = (select original.activated_at from prompt_original as original where original.id = 'a8000000-0000-4000-8000-000000000001')
where id = 'a8000000-0000-4000-8000-000000000001';
update app.ai_prompt_versions set prompt_template = prompt_template || ' tampered' where id = 'a6000000-0000-4000-8000-000000000002';
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  '23514', 'The reviewed autonomous sourcing persona V2 prompt conflicts.',
  'tampered persona version 2 text is refused');
update app.ai_prompt_versions
set prompt_template = (select original.prompt_template from prompt_original as original where original.id = 'a6000000-0000-4000-8000-000000000002')
where id = 'a6000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set schema_hash = pg_catalog.repeat('0', 64) where id = 'a8000000-0000-4000-8000-000000000002';
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  '23514', 'The reviewed autonomous sourcing target companies V2 prompt conflicts.',
  'a different schema digest on target companies version 2 is refused');
update app.ai_prompt_versions set schema_hash = (select schema_hash from app.ai_prompt_versions where id = 'a8000000-0000-4000-8000-000000000001')
where id = 'a8000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set model_default = 'gpt-6-sol' where id = 'a6000000-0000-4000-8000-000000000002';
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  '23514', 'The reviewed autonomous sourcing persona V2 prompt conflicts.',
  'a different model on persona version 2 is refused');
update app.ai_prompt_versions set model_default = 'gpt-5.6-luna' where id = 'a6000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set reasoning_effort = 'high' where id = 'a8000000-0000-4000-8000-000000000002';
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  '23514', 'The reviewed autonomous sourcing target companies V2 prompt conflicts.',
  'a different effort on target companies version 2 is refused');
update app.ai_prompt_versions set reasoning_effort = 'medium' where id = 'a8000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set schema_hash = pg_catalog.repeat('0', 64) where id = 'a6000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  '23514', 'The reviewed autonomous sourcing persona V1 prompt conflicts.',
  'a version 1 that is not the reviewed row is refused');
update app.ai_prompt_versions set schema_hash = (select schema_hash from app.ai_prompt_versions where id = 'a6000000-0000-4000-8000-000000000002')
where id = 'a6000000-0000-4000-8000-000000000001';
select is(pg_temp.life('autonomous_sourcing_persona') || ' ' || pg_temp.life('autonomous_sourcing_target_companies'),
  'a6000000-0000-4000-8000-000000000001:1:active,a6000000-0000-4000-8000-000000000002:2:inactive a8000000-0000-4000-8000-000000000001:1:active,a8000000-0000-4000-8000-000000000002:2:inactive',
  'every refusal left the lifecycle untouched, and the reviewed rows are back');

-- A version 2 that is retired is refused. Version 1 is retired for a moment so that version 2 can
-- be the one active row first.
update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp() where id = 'a6000000-0000-4000-8000-000000000001';
update app.ai_prompt_versions set activated_at = pg_catalog.transaction_timestamp(),
  retired_at = pg_catalog.transaction_timestamp() where id = 'a6000000-0000-4000-8000-000000000002';
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  '23514', 'The reviewed autonomous sourcing persona V2 prompt is retired.',
  'a retired version 2 is not activated again');
update app.ai_prompt_versions set activated_at = null, retired_at = null where id = 'a6000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set retired_at = null where id = 'a6000000-0000-4000-8000-000000000001';

-- A retired version 1 beside an inactive version 2 is a capability an operator stopped. The
-- activation does not turn it back on.
update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_persona')$q$,
  '23514', 'The reviewed autonomous sourcing persona V1 prompt is retired.',
  'a retired persona version 1 beside an inactive version 2 is refused');
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  '23514', 'The reviewed autonomous sourcing target companies V1 prompt is retired.',
  'and so is a retired target companies version 1');
select is(pg_temp.life('autonomous_sourcing_persona') || ' ' || pg_temp.life('autonomous_sourcing_target_companies'),
  'a6000000-0000-4000-8000-000000000001:1:retired,a6000000-0000-4000-8000-000000000002:2:inactive a8000000-0000-4000-8000-000000000001:1:retired,a8000000-0000-4000-8000-000000000002:2:inactive',
  'and neither version 2 was activated');
update app.ai_prompt_versions set retired_at = null
where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');

-- A third version that is active is refused, with version 1 already retired.
update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp() where id = 'a8000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider,
  model_default, prompt_template, output_schema_json, schema_hash, reasoning_effort, activated_at)
select 'a8000000-0000-4000-8000-000000000f03', capability, 3, provider, model_default, prompt_template,
  output_schema_json, schema_hash, reasoning_effort, pg_catalog.transaction_timestamp()
from app.ai_prompt_versions where id = 'a8000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation('autonomous_sourcing_target_companies')$q$,
  '23514', 'Another autonomous sourcing target companies prompt is already active.',
  'a third active version is refused');
delete from app.ai_prompt_versions where id = 'a8000000-0000-4000-8000-000000000f03';
update app.ai_prompt_versions set retired_at = null where id = 'a8000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
select is(pg_temp.life('autonomous_sourcing_persona') || ' ' || pg_temp.life('autonomous_sourcing_target_companies'),
  'a6000000-0000-4000-8000-000000000001:1:active,a6000000-0000-4000-8000-000000000002:2:inactive a8000000-0000-4000-8000-000000000001:1:active,a8000000-0000-4000-8000-000000000002:2:inactive',
  'and each refusal left the capability as it was');

select * from finish();
rollback;
