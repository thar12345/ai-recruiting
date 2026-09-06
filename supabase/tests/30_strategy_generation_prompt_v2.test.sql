begin;

select plan(6);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260905190000'
      and minimum_runtime_revision = '20260904190000'
  ),
  'the Strategy prompt refinement records an additive schema revision'
);

select results_eq(
  $$
    select id, version_number
    from app.ai_prompt_versions
    where capability = 'strategy_generation'
      and version_number <= 2
    order by version_number
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000003'::uuid, 1::integer),
      ('a4000000-0000-4000-8000-000000000005'::uuid, 2::integer)
  $$,
  'the immutable V1 prompt remains beside the reviewed V2 prompt'
);

select results_eq(
  $$
    select
      provider,
      model_default,
      activated_at is null as is_inactive,
      retired_at is null as is_unretired
    from app.ai_prompt_versions
    where id = 'a4000000-0000-4000-8000-000000000005'::uuid
  $$,
  $$
    values ('openai'::text, 'gpt-5.6-terra'::text, true, true)
  $$,
  'the refined Strategy generation prompt is seeded inactive and unretired'
);

select is(
  (
    select pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(prompt_template, 'UTF8'),
        'sha256'
      ),
      'hex'
    )
    from app.ai_prompt_versions
    where id = 'a4000000-0000-4000-8000-000000000005'::uuid
  ),
  '3415c872be59de865333623e66da8f7df7bcbac6350221405b3af022a087895b',
  'the refined Strategy generation prompt retains its exact reviewed bytes'
);

select is(
  (
    select schema_hash
    from app.ai_prompt_versions
    where id = 'a4000000-0000-4000-8000-000000000005'::uuid
  ),
  'a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf',
  'the refined prompt retains the reviewed provider schema identity'
);

select ok(
  (
    select refined.output_schema_json = original.output_schema_json
      and refined.schema_hash = pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(refined.output_schema_json::text, 'UTF8'),
          'sha256'
        ),
        'hex'
      )
    from app.ai_prompt_versions as refined
    join app.ai_prompt_versions as original
      on original.id = 'a4000000-0000-4000-8000-000000000003'::uuid
    where refined.id = 'a4000000-0000-4000-8000-000000000005'::uuid
  ),
  'the refined prompt reuses the exact reviewed schema with a matching hash'
);

select * from finish();
rollback;
