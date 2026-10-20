begin;

select plan(9);

select ok(exists (select 1 from app.schema_revisions
  where revision = '20261019035514' and minimum_runtime_revision = '20261019035514'
    and release_sha is null),
  'the named employer narrowing prompt has its own runtime floor');

select ok(exists (select 1 from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000023' and capability = 'sourcing_chat_turn'
    and activated_at is not null and retired_at is not null),
  'the reviewed v23 prompt was activated and is retired rather than deleted');

select ok(exists (select 1 from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000022' and capability = 'sourcing_chat_turn'
    and activated_at is not null and retired_at is not null),
  'the reviewed v22 prompt was activated and is retired rather than deleted');

select is((select output_schema_json from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000023'),
  (select output_schema_json from app.ai_prompt_versions
  where id = 'c7000000-0000-4000-8000-000000000022'),
  'the output schema is unchanged from v22');

select isnt((select prompt_template from app.ai_prompt_versions where version_number = 23 and capability = 'sourcing_chat_turn'),
  (select prompt_template from app.ai_prompt_versions where version_number = 22 and capability = 'sourcing_chat_turn'),
  'the prompt template differs from v22');

select ok((select prompt_template like '%code narrows the pool to those companies, by id or by name%'
  from app.ai_prompt_versions where version_number = 23 and capability = 'sourcing_chat_turn'),
  'the pool paragraph says code narrows the pool by a named employer');

select ok((select prompt_template not like '%never sent to the search provider%'
    and prompt_template not like '%because neither does%'
  from app.ai_prompt_versions where version_number = 23 and capability = 'sourcing_chat_turn'),
  'the withdrawn claims that a requirement never reaches the provider and that no company condition narrows the pool are gone');

select is((select model_default || ':' || reasoning_effort from app.ai_prompt_versions
  where version_number = 23 and capability = 'sourcing_chat_turn'),
  'gpt-6-sol:medium', 'the model and reasoning effort are unchanged');

select is((select schema_hash from app.ai_prompt_versions
  where version_number = 23 and capability = 'sourcing_chat_turn'),
  (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions where version_number = 23 and capability = 'sourcing_chat_turn'),
  'the immutable prompt schema hash covers the stored schema');

select * from finish();
rollback;
