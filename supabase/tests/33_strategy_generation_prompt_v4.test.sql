begin;

select plan(6);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260906000000'
      and minimum_runtime_revision = '20260904200000'
  ),
  'the grounding reliability refinement records an additive schema revision'
);

select results_eq(
  $$
    select id, version_number
    from app.ai_prompt_versions
    where capability = 'strategy_generation'
      and version_number <= 4
    order by version_number
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000003'::uuid, 1::integer),
      ('a4000000-0000-4000-8000-000000000005'::uuid, 2::integer),
      ('a4000000-0000-4000-8000-000000000006'::uuid, 3::integer),
      ('a4000000-0000-4000-8000-000000000008'::uuid, 4::integer)
  $$,
  'the immutable predecessor prompts remain beside the reviewed V4 prompt'
);

select results_eq(
  $$
    select
      provider,
      model_default,
      activated_at is null as is_inactive,
      retired_at is null as is_unretired
    from app.ai_prompt_versions
    where id = 'a4000000-0000-4000-8000-000000000008'::uuid
  $$,
  $$
    values ('openai'::text, 'gpt-5.6-terra'::text, true, true)
  $$,
  'the V4 Strategy generation prompt is seeded inactive and unretired'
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
    where id = 'a4000000-0000-4000-8000-000000000008'::uuid
  ),
  '4774f995d994da30d861ea93cc3062f7063d799ab4880c4fdfa9475b776c9147',
  'the V4 Strategy generation prompt retains its exact reviewed bytes'
);

select is(
  (
    select schema_hash
    from app.ai_prompt_versions
    where id = 'a4000000-0000-4000-8000-000000000008'::uuid
  ),
  'a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf',
  'the V4 prompt retains the reviewed provider schema identity'
);

select ok(
  (
    select refined.output_schema_json = original.output_schema_json
      and refined.output_schema_json = prior.output_schema_json
      and refined.schema_hash = pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(refined.output_schema_json::text, 'UTF8'),
          'sha256'
        ),
        'hex'
      )
    from app.ai_prompt_versions as refined
    join app.ai_prompt_versions as prior
      on prior.id = 'a4000000-0000-4000-8000-000000000006'::uuid
    join app.ai_prompt_versions as original
      on original.id = 'a4000000-0000-4000-8000-000000000003'::uuid
    where refined.id = 'a4000000-0000-4000-8000-000000000008'::uuid
  ),
  'the V4 prompt reuses the exact reviewed schema with a matching hash'
);

select * from finish();
rollback;
