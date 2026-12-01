begin;
select plan(4);

select is(
  (select provider || ':' || model_default || ':' || reasoning_effort || ':' || version_number::text
   from app.ai_prompt_versions
   where capability = 'candidate_compensation_estimation' and activated_at is not null and retired_at is null),
  'openai:gpt-6-sol:medium:1',
  'compensation prompt has the reviewed model and effort'
);
select ok(
  exists (select 1 from app.ai_prompt_versions
    where id = 'a5438bb1-73eb-4d82-835c-e6ce7842ca01'::uuid
      and schema_hash = pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex')),
  'compensation schema hash matches the stored structured output contract'
);
select ok(
  exists (select 1 from app.ai_prompt_versions
    where capability = 'candidate_compensation_estimation'
      and prompt_template like '%Never turn missing bonus or equity into zero%'
      and prompt_template like '%no hiring role budget%'),
  'compensation inference preserves unknown components and excludes the role budget'
);
select ok(
  exists (select 1 from app.schema_revisions where revision = '20261201093624' and release_sha is null),
  'compensation prompt revision is recorded'
);

select * from finish();
rollback;
