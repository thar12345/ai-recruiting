-- TRI-12 / PRO-239: the reviewed submission note prompt is active.
--
-- Migration 20260917090000 activates `triage_submission_note` v1 without
-- touching its content or any other prompt, and records no floor raise. The
-- stories that prove Submit end to end live in
-- `apps/workflows/testkit/verify-triage-phase2-acceptance.ts`; this suite pins
-- the lifecycle fact they depend on.
begin;
select plan(7);

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20260917090000' and minimum_runtime_revision = '20260917042941'),
  'the activation keeps the previous runtime floor: no function, table or grant changed');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'b7000000-0000-4000-8000-000000000002'
     and capability = 'triage_submission_note' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-5.6-luna'
     and activated_at is not null and retired_at is not null),
  1,
  'triage_submission_note v1 remains activated and is retired by v2');

select is(
  (select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'triage_submission_note'
     and prompt_row.activated_at is not null
     and prompt_row.retired_at is null),
  array['b7000000-0000-4000-8000-000000000005'::uuid],
  'exactly the reviewed version is what a note draft request''s prompt lookup finds');

select ok(
  (select prompt_row.schema_hash = 'ab4511614bfbc8e9832f95ad245e9f418a05f5de44241214777b2644a0a5f774'
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
       = prompt_row.schema_hash
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = 'd4dbec7d40a620655d823ab9a62873f99ad32c78b69756c2974725bbdd93b63f'
   from app.ai_prompt_versions as prompt_row
   where prompt_row.id = 'b7000000-0000-4000-8000-000000000002'),
  'the activated template and schema are byte for byte the reviewed seed');

select ok(
  (select prompt_row.activated_at = revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'b7000000-0000-4000-8000-000000000002'
     and revision_row.revision = '20260917090000'),
  'the activation is stamped by this migration''s transaction');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20260917090000'
     and prompt_row.activated_at = revision_row.applied_at),
  1,
  'no other prompt''s lifecycle moved in the same transaction');

set local role provena_migrator;
select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null
    where id = 'b7000000-0000-4000-8000-000000000002'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the activation cannot be rewound; a note without a model is written by hand');

select * from finish();
rollback;
