begin;
select plan(11);

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20261120105207' and minimum_runtime_revision = '20261117030958'
      and release_sha is null),
  'the activation keeps the previous runtime floor: no function, table or grant changed');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'a7000000-0000-4000-8000-000000000001'
     and capability = 'autonomous_sourcing_judgement' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-6-sol'
     and reasoning_effort = 'medium'
     and activated_at is not null and retired_at is null),
  1,
  'autonomous_sourcing_judgement v1 is active and not retired');

select is(
  (select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'autonomous_sourcing_judgement'
     and prompt_row.activated_at is not null
     and prompt_row.retired_at is null),
  array['a7000000-0000-4000-8000-000000000001'::uuid],
  'exactly the reviewed version is what the cycle''s judge prompt pin finds');

select ok(
  (select prompt_row.schema_hash = '4c6cb6f72c54974d700fdce34ae7fdc0b5df01e0160e6ad3ae91e19f18b900f5'
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
       = prompt_row.schema_hash
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = '41d2884414384274a164db957afce0257ebfa096178dcb71057fde75005a58be'
   from app.ai_prompt_versions as prompt_row
   where prompt_row.id = 'a7000000-0000-4000-8000-000000000001'),
  'the activated template and schema are byte for byte the reviewed seed');

select ok(
  (select prompt_row.activated_at = revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'a7000000-0000-4000-8000-000000000001'
     and revision_row.revision = '20261120105207'),
  'the activation is stamped by this migration''s transaction');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261120105207'
     and prompt_row.activated_at = revision_row.applied_at),
  1,
  'no other prompt''s lifecycle moved in the same transaction');

select ok(
  (select prompt_row.activated_at is not null and prompt_row.retired_at is null
     and prompt_row.activated_at <> revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'a6000000-0000-4000-8000-000000000001'
     and revision_row.revision = '20261120105207'),
  'the persona prompt stays active, activated by its own earlier migration');

set local role provena_migrator;
select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null
    where id = 'a7000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the activation cannot be rewound');

-- The rollback shape: v1 is retired and nothing replaces it, so no row is
-- active and the cycle's judge prompt pin reads unavailable. This runs inside the
-- rolled-back test transaction.
select lives_ok(
  $$update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
    where id = 'a7000000-0000-4000-8000-000000000001'$$,
  'v1 can be retired');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'autonomous_sourcing_judgement'
     and activated_at is not null and retired_at is null),
  0,
  'a retired v1 leaves no active judgement prompt');

select throws_ok(
  $$update app.ai_prompt_versions set retired_at = null
    where id = 'a7000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'a retired v1 can never be activated again');

select * from finish();
rollback;
