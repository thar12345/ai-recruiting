-- PRO-467: the first version of the sourcing_strategy_analysis prompt is active
-- with its reviewed identity, hashes and floor, and the sourcing chat prompt is
-- untouched.
begin;

select plan(11);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20261021003753'
      and minimum_runtime_revision = '20261021003753'
      and release_sha is null
  ),
  'the analysis prompt revision pins the runtime floor to itself'
);

select is(
  (select id::text from app.ai_prompt_versions
    where capability = 'sourcing_strategy_analysis'
      and activated_at is not null and retired_at is null),
  'c8000000-0000-4000-8000-000000000001',
  'the reviewed v1 analysis prompt is the sole active one'
);

select is(
  (select version_number::text || ':' || provider || ':' || model_default || ':' || reasoning_effort
    from app.ai_prompt_versions
    where id = 'c8000000-0000-4000-8000-000000000001'),
  '1:openai:gpt-6-sol:medium',
  'the analysis prompt runs on the reviewed provider, model and effort'
);

select is(
  (select schema_hash from app.ai_prompt_versions
    where id = 'c8000000-0000-4000-8000-000000000001'),
  (select pg_catalog.encode(
      extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'),
      'hex')
    from app.ai_prompt_versions
    where id = 'c8000000-0000-4000-8000-000000000001'),
  'the stored schema hash is the hash of the stored schema'
);

select is(
  (select output_schema_json -> 'required' from app.ai_prompt_versions
    where id = 'c8000000-0000-4000-8000-000000000001'),
  '["verdict","summary","suggestions"]'::jsonb,
  'the stored schema asks for a verdict, a summary and suggestions'
);

select is(
  (select output_schema_json #> '{properties,suggestions,maxItems}' from app.ai_prompt_versions
    where id = 'c8000000-0000-4000-8000-000000000001'),
  '5'::jsonb,
  'the stored schema bounds an analysis to five suggestions'
);

select ok(
  (select prompt_template like 'Assess a recruiter''s sourcing strategy%'
    and prompt_template like '%exactly one job-fit judgement requirement%'
    from app.ai_prompt_versions
    where id = 'c8000000-0000-4000-8000-000000000001'),
  'the template assesses a strategy and carries the type-of-job rule'
);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'sourcing_strategy_analysis'),
  1::bigint,
  'there is exactly one analysis prompt version'
);

select is(
  (select id::text from app.ai_prompt_versions
    where capability = 'sourcing_chat_turn' and activated_at is not null and retired_at is null),
  'c7000000-0000-4000-8000-000000000026',
  'the sourcing chat prompt is the reviewed v26 that retired the v25 that retired the v24 that retired the v23 this prompt shipped beside'
);

select is(
  (select version_number::text from app.ai_prompt_versions
    where capability = 'sourcing_chat_turn' and activated_at is not null and retired_at is null),
  '26',
  'the active sourcing chat prompt version is 26'
);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'sourcing_chat_turn' and version_number > 26),
  0::bigint,
  'no later sourcing chat prompt version exists'
);

select * from finish();
rollback;
