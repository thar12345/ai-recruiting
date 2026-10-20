begin;
select plan(7);

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20261020142140' and minimum_runtime_revision = '20261019064524'),
  'the activation keeps the previous runtime floor: no function, table or grant changed');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'b7000000-0000-4000-8000-000000000003'
     and capability = 'triage_reply_draft' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-5.6-luna'
     and reasoning_effort is null
     and activated_at is not null and retired_at is null),
  1,
  'triage_reply_draft v1 is active and not retired');

select is(
  (select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'triage_reply_draft'
     and prompt_row.activated_at is not null
     and prompt_row.retired_at is null),
  array['b7000000-0000-4000-8000-000000000003'::uuid],
  'exactly the reviewed version is what reply drafting''s prompt lookup finds');

select ok(
  (select prompt_row.schema_hash = 'ab4511614bfbc8e9832f95ad245e9f418a05f5de44241214777b2644a0a5f774'
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
       = prompt_row.schema_hash
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = 'a9ea8a02c6b7ab39740c8a3471fd099ca57a182b96cf23a18974cf311cbc7d77'
   from app.ai_prompt_versions as prompt_row
   where prompt_row.id = 'b7000000-0000-4000-8000-000000000003'),
  'the activated template and schema are byte for byte the reviewed seed');

select ok(
  (select prompt_row.activated_at = revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'b7000000-0000-4000-8000-000000000003'
     and revision_row.revision = '20261020142140'),
  'the activation is stamped by this migration''s transaction');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261020142140'
     and prompt_row.activated_at = revision_row.applied_at),
  1,
  'no other prompt''s lifecycle moved in the same transaction');

set local role provena_migrator;
select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null
    where id = 'b7000000-0000-4000-8000-000000000003'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the activation cannot be rewound; the classifier gate still controls AI calls');

select * from finish();
rollback;
