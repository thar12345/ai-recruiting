begin;

select plan(6);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260905211702'
      and minimum_runtime_revision = '20260904200000'
  ),
  'the Strategy-agent source-closure refinement records an additive revision'
);

select results_eq(
  $$
    select id, version_number
    from app.ai_prompt_versions
    where capability = 'strategy_agent_response'
      and version_number <= 2
    order by version_number
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000004'::uuid, 1::integer),
      ('a4000000-0000-4000-8000-000000000007'::uuid, 2::integer)
  $$,
  'the immutable agent V1 prompt remains beside the reviewed V2 prompt'
);

select results_eq(
  $$
    select
      provider,
      model_default,
      activated_at is null as is_inactive,
      retired_at is null as is_unretired
    from app.ai_prompt_versions
    where id = 'a4000000-0000-4000-8000-000000000007'::uuid
  $$,
  $$
    values ('openai'::text, 'gpt-5.6-terra'::text, true, true)
  $$,
  'the V2 Strategy-agent prompt is seeded inactive and unretired'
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
    where id = 'a4000000-0000-4000-8000-000000000007'::uuid
  ),
  '4aae4adafd570c893069a8c8eeaacda05b946136b585f582834bd43b6a3e46ee',
  'the V2 Strategy-agent prompt retains its exact reviewed bytes'
);

select is(
  (
    select schema_hash
    from app.ai_prompt_versions
    where id = 'a4000000-0000-4000-8000-000000000007'::uuid
  ),
  'a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395',
  'the V2 agent prompt retains the reviewed provider schema identity'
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
      on original.id = 'a4000000-0000-4000-8000-000000000004'::uuid
    where refined.id = 'a4000000-0000-4000-8000-000000000007'::uuid
  ),
  'the V2 agent prompt reuses the exact reviewed schema with a matching hash'
);

select * from finish();
rollback;
