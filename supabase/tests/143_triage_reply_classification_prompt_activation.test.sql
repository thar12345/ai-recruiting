-- TRI-07 / PRO-234: the reviewed reply classification prompt is active.
--
-- Migration 20260917060000 activates `reply_classification` v1 without
-- touching its content or any other prompt, and records no floor raise. The
-- stories that prove classification end to end live in
-- `apps/workflows/testkit/verify-triage-phase1-acceptance.ts`; this suite pins
-- the lifecycle fact they depend on.
begin;
select plan(7);

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20260917060000' and minimum_runtime_revision = '20260917042941'),
  'the activation keeps the previous runtime floor: no function, table or grant changed');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'b7000000-0000-4000-8000-000000000001'
     and capability = 'reply_classification' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-5.6-luna'
     and activated_at is not null and retired_at is null),
  1,
  'reply_classification v1 is active and not retired');

select is(
  (select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'reply_classification'
     and prompt_row.activated_at is not null
     and prompt_row.retired_at is null),
  array['b7000000-0000-4000-8000-000000000001'::uuid],
  'exactly the reviewed version is what intake''s prompt lookup finds');

select ok(
  (select prompt_row.schema_hash = '8f379d5c9c2a7ff5264fb32425879e192513f58b90c319dea1d9153f984cd064'
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
       = prompt_row.schema_hash
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = 'ac54962f2ed968c68b2882add8be4cd6c9cf77329589d11e62fe40bbee3b7e94'
   from app.ai_prompt_versions as prompt_row
   where prompt_row.id = 'b7000000-0000-4000-8000-000000000001'),
  'the activated template and schema are byte for byte the reviewed seed');

select ok(
  (select prompt_row.activated_at = revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'b7000000-0000-4000-8000-000000000001'
     and revision_row.revision = '20260917060000'),
  'the activation is stamped by this migration''s transaction');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20260917060000'
     and prompt_row.activated_at = revision_row.applied_at),
  1,
  'no other prompt''s lifecycle moved in the same transaction');

set local role provena_migrator;
select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null
    where id = 'b7000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the activation cannot be rewound; turning classification off is the workflows gate');

select * from finish();
rollback;
