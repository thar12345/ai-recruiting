begin;
select plan(19);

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
insert into activation_block values ($block$do $activate_autonomous_sourcing_target_companies_prompt_v1$
declare
  prompt_id constant uuid := 'a8000000-0000-4000-8000-000000000001';
  expected_template_hash constant text :=
    '1fe4b5ba4fcbfd57190a0090ec1d91caa0bce6a0b2a2ab759c24c8c4d9889d7a';
  expected_schema_hash constant text :=
    'aac2c56ab8e281cb51a0e306145eb29cda7c1142688d3fdde6492494acd1d7b5';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_target_companies'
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
      message = 'The reviewed autonomous sourcing target companies V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_target_companies'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing target companies prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_autonomous_sourcing_target_companies_prompt_v1$;$block$);
grant select on activation_block to public;
create temporary table prompt_original on commit drop as
  select prompt_template, activated_at from app.ai_prompt_versions
  where id = 'a8000000-0000-4000-8000-000000000001';
grant select on prompt_original to public;
create function pg_temp.run_activation() returns void language plpgsql
as $function$
begin
  execute (select block.sql from activation_block as block);
end
$function$;
grant execute on function pg_temp.run_activation() to public;

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20261121141532' and minimum_runtime_revision = '20261117030958'
      and release_sha is null),
  'the activation keeps the previous runtime floor: no function, table or grant changed');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'a8000000-0000-4000-8000-000000000001'
     and capability = 'autonomous_sourcing_target_companies' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-6-sol'
     and reasoning_effort = 'medium'
     and activated_at is not null and retired_at is null),
  1,
  'autonomous_sourcing_target_companies v1 is active and not retired');

select is(
  (select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'autonomous_sourcing_target_companies'
     and prompt_row.activated_at is not null
     and prompt_row.retired_at is null),
  array['a8000000-0000-4000-8000-000000000001'::uuid],
  'exactly the reviewed version is what the build''s research gate finds');

select ok(
  (select prompt_row.schema_hash = 'aac2c56ab8e281cb51a0e306145eb29cda7c1142688d3fdde6492494acd1d7b5'
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
       = prompt_row.schema_hash
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = '1fe4b5ba4fcbfd57190a0090ec1d91caa0bce6a0b2a2ab759c24c8c4d9889d7a'
   from app.ai_prompt_versions as prompt_row
   where prompt_row.id = 'a8000000-0000-4000-8000-000000000001'),
  'the activated template and schema are byte for byte the reviewed seed');

select ok(
  (select prompt_row.activated_at = revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'a8000000-0000-4000-8000-000000000001'
     and revision_row.revision = '20261121141532'),
  'the activation is stamped by this migration''s transaction');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261121141532'
     and prompt_row.activated_at = revision_row.applied_at),
  1,
  'no other prompt''s lifecycle moved in the same transaction');

select is(
  (select pg_catalog.array_agg(prompt_row.capability || ':' || prompt_row.version_number::text
     order by prompt_row.capability)
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.capability in ('autonomous_sourcing_persona', 'autonomous_sourcing_judgement')
     and prompt_row.activated_at is not null and prompt_row.retired_at is null
     and prompt_row.activated_at <> revision_row.applied_at
     and revision_row.revision = '20261121141532'),
  array['autonomous_sourcing_judgement:1', 'autonomous_sourcing_persona:1'],
  'the persona and judgement prompts stay active, activated by their own earlier migrations');

select is(
  (select pg_catalog.array_agg(pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex') order by prompt_row.capability)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability in ('autonomous_sourcing_persona', 'autonomous_sourcing_judgement')
     and prompt_row.version_number = 1),
  array['41d2884414384274a164db957afce0257ebfa096178dcb71057fde75005a58be',
        'f9cf16b3b3875d3cf2c16664e660e3d108c887722f7b0315f6ec6e725f8b4eca'],
  'and their templates are unchanged');

set local role provena_migrator;
select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null
    where id = 'a8000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the activation cannot be rewound');

-- A second run of the migration's activation changes nothing.
select lives_ok($q$select pg_temp.run_activation()$q$,
  'running the activation again is a no-op');
select is(
  (select activated_at from app.ai_prompt_versions where id = 'a8000000-0000-4000-8000-000000000001'),
  (select activated_at from prompt_original),
  'and leaves the activation time alone');

-- Content that differs from the reviewed seed is refused. The immutability
-- trigger is off only to put different text in place, and everything is put back.
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set prompt_template = prompt_template || ' tampered'
where id = 'a8000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing target companies V1 prompt conflicts.',
  'tampered template text is refused');
update app.ai_prompt_versions
set prompt_template = (select prompt_template from prompt_original)
where id = 'a8000000-0000-4000-8000-000000000001';

-- Another active version of the capability is refused.
update app.ai_prompt_versions set activated_at = null where id = 'a8000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider,
  model_default, prompt_template, output_schema_json, schema_hash,
  reasoning_effort, activated_at)
select 'a8000000-0000-4000-8000-000000000f03', capability, 3, provider, model_default, prompt_template,
  output_schema_json, schema_hash, reasoning_effort,
  pg_catalog.transaction_timestamp()
from app.ai_prompt_versions where id = 'a8000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'Another autonomous sourcing target companies prompt is already active.',
  'a second active version is refused');
delete from app.ai_prompt_versions where id = 'a8000000-0000-4000-8000-000000000f03';
update app.ai_prompt_versions
set activated_at = (select activated_at from prompt_original)
where id = 'a8000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'autonomous_sourcing_target_companies' and activated_at is not null and retired_at is null),
  1, 'the tampering and the second version are gone again');
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'a8000000-0000-4000-8000-000000000001' and prompt_template = (select prompt_template from prompt_original)),
  1, 'and the reviewed text is back');

-- The rollback shape: v1 is retired and nothing replaces it, so no row is
-- active and the build's research door reads prompt_unavailable. This runs inside the
-- rolled-back test transaction.
select lives_ok(
  $$update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
    where id = 'a8000000-0000-4000-8000-000000000001'$$,
  'v1 can be retired');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'autonomous_sourcing_target_companies'
     and activated_at is not null and retired_at is null),
  0,
  'a retired v1 leaves no active target companies prompt');

select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing target companies V1 prompt is retired.',
  'the activation refuses a retired v1');

select throws_ok(
  $$update app.ai_prompt_versions set retired_at = null
    where id = 'a8000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'a retired v1 can never be activated again');

select * from finish();
rollback;
