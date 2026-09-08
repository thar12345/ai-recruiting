begin;

select plan(13);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260908094853'
      and minimum_runtime_revision = '20260907221500'
  ),
  'the inactive Filters V2 prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select id, version_number
    from app.ai_prompt_versions
    where capability = 'strategy_generation' and version_number <= 7
    order by version_number
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000003'::uuid, 1::integer),
      ('a4000000-0000-4000-8000-000000000005'::uuid, 2::integer),
      ('a4000000-0000-4000-8000-000000000006'::uuid, 3::integer),
      ('a4000000-0000-4000-8000-000000000008'::uuid, 4::integer),
      ('a4000000-0000-4000-8000-000000000009'::uuid, 5::integer),
      ('a4000000-0000-4000-8000-00000000000a'::uuid, 6::integer),
      ('a4000000-0000-4000-8000-00000000000b'::uuid, 7::integer)
  $$,
  'the immutable generation prompts remain beside the reviewed V7 prompt'
);

select results_eq(
  $$
    select id, version_number
    from app.ai_prompt_versions
    where capability = 'strategy_agent_response' and version_number <= 3
    order by version_number
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000004'::uuid, 1::integer),
      ('a4000000-0000-4000-8000-000000000007'::uuid, 2::integer),
      ('a4000000-0000-4000-8000-00000000000c'::uuid, 3::integer)
  $$,
  'the immutable agent prompts remain beside the reviewed V3 prompt'
);

select results_eq(
  $$
    select capability, provider, model_default,
      activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid
    )
    order by capability
  $$,
  $$
    values
      ('strategy_agent_response'::text, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('strategy_generation'::text, 'openai'::text,
       'gpt-5.6-terra'::text, true, true)
  $$,
  'the V7 and V3 prompts are seeded inactive and unretired'
);

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions
   where capability in ('strategy_agent_response', 'strategy_generation')
     and activated_at is not null and retired_at is null),
  0,
  'the migration activates neither Strategy capability'
);

select results_eq(
  $$
    select capability, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid
    )
    order by capability
  $$,
  $$
    values
      ('strategy_agent_response'::text,
       'a962d79a4e473d017cc5fa6e605afb7ff22260378c34b58d60fdc4e43e2e8636'::text),
      ('strategy_generation'::text,
       'f9d62d9369a97224beb6d1962926f40ae3bfe4dc447b456de2b1435dd410bd3c'::text)
  $$,
  'the Filters V2 prompt templates retain their exact reviewed bytes'
);

select results_eq(
  $$
    select capability, schema_hash
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid
    )
    order by capability
  $$,
  $$
    values
      ('strategy_agent_response'::text,
       '08c27672ae3edb980b29990ce3c49e1010d4c037638e13e4eb46e297b0030d20'::text),
      ('strategy_generation'::text,
       '6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2'::text)
  $$,
  'the Filters V2 provider schema identities are exact'
);

select ok(
  not exists (
    select 1 from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid
    ) and schema_hash is distinct from pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'
    ), 'hex')
  ),
  'each stored schema hash derives from PostgreSQL canonical jsonb text'
);

select ok(
  not exists (
    select 1 from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid
    ) and (
      output_schema_json
        #>> '{$defs,filters,properties,schemaVersion,$ref}'
          <> '#/$defs/filters_schema_version_v2'
      or output_schema_json #> '{$defs,filters_schema_version_v2,enum}'
          <> '[2]'::jsonb
    )
  ),
  'both new output schemas require Filters schemaVersion 2'
);

select ok(
  not exists (
    select 1 from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid
    ) and not (
      output_schema_json
        #> '{$defs,employment_leaf,anyOf,0,properties,field,enum}'
          ? 'current_role_description'
    )
  ),
  'both new schemas admit current role description inside employment groups'
);

select ok(
  (select generation.schema_hash =
      'a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf'
      and agent.schema_hash =
        'a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395'
      and generation.output_schema_json
        #>> '{$defs,filters,properties,schemaVersion,$ref}'
          = '#/$defs/schema_version'
      and agent.output_schema_json
        #>> '{$defs,filters,properties,schemaVersion,$ref}'
          = '#/$defs/schema_version'
   from app.ai_prompt_versions as generation
   cross join app.ai_prompt_versions as agent
   where generation.id = 'a4000000-0000-4000-8000-00000000000a'::uuid
     and agent.id = 'a4000000-0000-4000-8000-000000000007'::uuid),
  'the V6 and V2 predecessor parsers remain byte-identical Filters V1 history'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      'Never allow the title from one concurrent current job') > 0
      and pg_catalog.strpos(prompt_template,
        'Preserve the V6 recall policy') > 0
      and pg_catalog.strpos(prompt_template,
        'every firm constraint stays outside the occupational alternatives') > 0
      and pg_catalog.strpos(prompt_template,
        'cover every Role Brain anti-pattern') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-00000000000b'::uuid),
  'generation V7 preserves recall while enforcing correlation and coverage'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      'must not cause you to delete a valid route') > 0
      and pg_catalog.strpos(prompt_template,
        'every firm constraint applies across every route') > 0
      and pg_catalog.strpos(prompt_template,
        'positive requirements and every anti-pattern remain covered') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-00000000000c'::uuid),
  'agent V3 treats denied evidence as unknown and preserves reviewed coverage'
);

select * from finish();
rollback;
