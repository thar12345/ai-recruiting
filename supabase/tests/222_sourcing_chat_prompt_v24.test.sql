begin;

select plan(11);

select ok(exists (select 1 from app.schema_revisions
  where revision = '20261020031022' and minimum_runtime_revision = '20261020031022'
    and release_sha is null),
  'the analysis turn prompt has its own runtime floor');

select is((select id::text from app.ai_prompt_versions
  where capability = 'sourcing_chat_turn' and activated_at is not null and retired_at is null),
  'c7000000-0000-4000-8000-000000000024', 'the reviewed v24 prompt is active');

select ok(exists (select 1 from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000023' and capability = 'sourcing_chat_turn'
    and activated_at is not null and retired_at is not null),
  'the reviewed v23 prompt was activated and is retired rather than deleted');

select is((select output_schema_json from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000024'),
  (select output_schema_json from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000023'),
  'the output schema is unchanged from v23');

select isnt((select prompt_template from app.ai_prompt_versions where version_number = 24 and capability = 'sourcing_chat_turn'),
  (select prompt_template from app.ai_prompt_versions where version_number = 23 and capability = 'sourcing_chat_turn'),
  'the prompt template differs from v23');

select ok((select prompt_template like '%An analysis turn is one where the trusted turnKind is "analysis"%'
  from app.ai_prompt_versions where version_number = 24 and capability = 'sourcing_chat_turn'),
  'the template defines the analysis turn');

select ok((select prompt_template like '%return spec as null and questions as null%'
    and prompt_template like '%as the title-family paragraph sets it%'
    and prompt_template like '%preview_people, find_companies and web_search are not offered on an analysis turn%'
  from app.ai_prompt_versions where version_number = 24 and capability = 'sourcing_chat_turn'),
  'the analysis turn returns no spec, defers to the job-fit rule and names its tools');

select ok((select prompt_template like '%also add exactly one judgement requirement for it%'
  from app.ai_prompt_versions where version_number = 24 and capability = 'sourcing_chat_turn'),
  'the job-fit rule the analysis points at is still in the template');

select is((select model_default || ':' || reasoning_effort from app.ai_prompt_versions
  where version_number = 24 and capability = 'sourcing_chat_turn'),
  'gpt-6-sol:medium', 'the model and reasoning effort are unchanged');

select is((select schema_hash from app.ai_prompt_versions
  where version_number = 24 and capability = 'sourcing_chat_turn'),
  (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions where version_number = 24 and capability = 'sourcing_chat_turn'),
  'the immutable prompt schema hash covers the stored schema');

select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions
  where capability = 'sourcing_chat_turn' and activated_at is not null and retired_at is null),
  1, 'exactly one sourcing chat prompt is active');

select * from finish();
rollback;
