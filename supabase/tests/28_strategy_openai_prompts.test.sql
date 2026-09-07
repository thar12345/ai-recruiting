begin;

select plan(7);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260904080001'
      and minimum_runtime_revision = '20260827114317'
  ),
  'the inactive Strategy OpenAI prompt seed records an additive schema revision'
);

select results_eq(
  $$
    select
      id,
      capability,
      version_number,
      provider,
      model_default,
      activated_at is null as is_inactive,
      retired_at is null as is_unretired
    from app.ai_prompt_versions
    where capability in ('strategy_agent_response', 'strategy_generation')
      and version_number = 1
    order by capability
  $$,
  $$
    values
      (
        'a4000000-0000-4000-8000-000000000004'::uuid,
        'strategy_agent_response'::text,
        1::integer,
        'openai'::text,
        'gpt-5.6-terra'::text,
        true,
        true
      ),
      (
        'a4000000-0000-4000-8000-000000000003'::uuid,
        'strategy_generation'::text,
        1::integer,
        'openai'::text,
        'gpt-5.6-terra'::text,
        true,
        true
      )
  $$,
  'the exact reviewed Strategy OpenAI prompt identities and inactive lifecycle are seeded'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.ai_prompt_versions
    where capability in ('strategy_agent_response', 'strategy_generation')
      and activated_at is not null
      and retired_at is null
  ),
  0,
  'neither reviewed Strategy OpenAI prompt is active'
);

select results_eq(
  $$
    select
      capability,
      pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(prompt_template, 'UTF8'),
          'sha256'
        ),
        'hex'
      ) as prompt_hash
    from app.ai_prompt_versions
    where capability in ('strategy_agent_response', 'strategy_generation')
      and version_number = 1
    order by capability
  $$,
  $$
    values
      (
        'strategy_agent_response'::text,
        '981da1523bd6b18826f322ece04d7397e2226125e2ec06b01fb699413c7f9d4f'::text
      ),
      (
        'strategy_generation'::text,
        '8cd309bbb43ecf09a1bb88ab29e88c5f5e3a4caac4448de0a355ab67fbbdfa51'::text
      )
  $$,
  'the reviewed Strategy prompt templates retain their exact bytes'
);

select results_eq(
  $$
    select capability, schema_hash
    from app.ai_prompt_versions
    where capability in ('strategy_agent_response', 'strategy_generation')
      and version_number = 1
    order by capability
  $$,
  $$
    values
      (
        'strategy_agent_response'::text,
        'a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395'::text
      ),
      (
        'strategy_generation'::text,
        'a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf'::text
      )
  $$,
  'the reviewed PostgreSQL-canonical Strategy schema hashes are exact'
);

select ok(
  not exists (
    select 1
    from app.ai_prompt_versions
    where capability in ('strategy_agent_response', 'strategy_generation')
      and schema_hash is distinct from pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(output_schema_json::text, 'UTF8'),
          'sha256'
        ),
        'hex'
      )
  ),
  'each stored Strategy schema hash is derived from PostgreSQL jsonb text'
);

select ok(
  (
    select output_schema_json ->> 'type' = 'object'
      and output_schema_json -> 'additionalProperties' = 'false'::jsonb
      and output_schema_json -> 'required' = '["result"]'::jsonb
      and pg_catalog.jsonb_typeof(
        output_schema_json #> '{properties,result,anyOf}'
      ) = 'array'
    from app.ai_prompt_versions
    where capability = 'strategy_agent_response'
      and version_number = 1
  ),
  'the stored agent schema preserves the strict result wrapper required by OpenAI'
);

select * from finish();
rollback;
