begin;

select plan(7);

select ok(exists (select 1 from app.schema_revisions
  where revision = '20261013221715' and minimum_runtime_revision = '20261013221715'
    and release_sha is null),
  'the location routing prompt has its own runtime floor');

select ok(exists (select 1 from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000021' and capability = 'sourcing_chat_turn'
    and activated_at is not null and retired_at is not null),
  'the reviewed v21 prompt was activated and is retired rather than deleted');

select is((select output_schema_json from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000021'),
  (select output_schema_json from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000020'),
  'the output schema is unchanged from v20');

select isnt((select prompt_template from app.ai_prompt_versions where version_number = 21 and capability = 'sourcing_chat_turn'),
  (select prompt_template from app.ai_prompt_versions where version_number = 20 and capability = 'sourcing_chat_turn'),
  'the prompt template differs from v20');

select ok((select prompt_template like '%is always a pool filter on person_city, person_region or person_country%'
  from app.ai_prompt_versions where version_number = 21 and capability = 'sourcing_chat_turn'),
  'the routing paragraph makes a named place a pool filter');

select is((select model_default || ':' || reasoning_effort from app.ai_prompt_versions
  where version_number = 21 and capability = 'sourcing_chat_turn'),
  'gpt-6-sol:medium', 'the model and reasoning effort are unchanged');

select is((select schema_hash from app.ai_prompt_versions
  where version_number = 21 and capability = 'sourcing_chat_turn'),
  (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions where version_number = 21 and capability = 'sourcing_chat_turn'),
  'the immutable prompt schema hash covers the stored schema');

select * from finish();
rollback;
