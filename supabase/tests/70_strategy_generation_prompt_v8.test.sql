-- A5-16: retrieval-boundary Strategy prompts are immutable, inactive and
-- select the existing Filters V2 contract pair.
begin;

select plan(12);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260911120000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive retrieval-boundary prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select id, version_number
    from app.ai_prompt_versions
    where capability = 'strategy_generation' and version_number between 6 and 8
    order by version_number
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-00000000000a'::uuid, 6::integer),
      ('a4000000-0000-4000-8000-00000000000b'::uuid, 7::integer),
      ('a4000000-0000-4000-8000-00000000000d'::uuid, 8::integer)
  $$,
  'generation V8 is appended beside the immutable V6 and V7 prompts'
);

select results_eq(
  $$
    select id, version_number
    from app.ai_prompt_versions
    where capability = 'strategy_agent_response' and version_number between 3 and 4
    order by version_number
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-00000000000c'::uuid, 3::integer),
      ('a4000000-0000-4000-8000-00000000000e'::uuid, 4::integer)
  $$,
  'agent V4 is appended beside the immutable V3 prompt'
);

select results_eq(
  $$
    select capability, provider, model_default,
      activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000d'::uuid,
      'a4000000-0000-4000-8000-00000000000e'::uuid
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
  'the V8 and V4 prompts are seeded inactive and unretired'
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
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000a'::uuid,
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid,
      'a4000000-0000-4000-8000-00000000000d'::uuid,
      'a4000000-0000-4000-8000-00000000000e'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-00000000000a'::uuid,
       '612a76b2779bcdca5e3d580536c0a2c6304473311b03cb4f62e33dc5ada763d6'::text),
      ('a4000000-0000-4000-8000-00000000000b'::uuid,
       'f9d62d9369a97224beb6d1962926f40ae3bfe4dc447b456de2b1435dd410bd3c'::text),
      ('a4000000-0000-4000-8000-00000000000c'::uuid,
       'a962d79a4e473d017cc5fa6e605afb7ff22260378c34b58d60fdc4e43e2e8636'::text),
      ('a4000000-0000-4000-8000-00000000000d'::uuid,
       '5f4c7dd800529921a01b2558709985cbd99578305923294d9c9dfa9c56cddfab'::text),
      ('a4000000-0000-4000-8000-00000000000e'::uuid,
       'c0bf56949b7b675a893b39da16efbb231df12987a946c02f5eb18039b687bd66'::text)
  $$,
  'new templates are exact and every predecessor keeps its reviewed bytes'
);

select ok(
  (select generation.schema_hash = previous_generation.schema_hash
      and generation.output_schema_json = previous_generation.output_schema_json
      and agent.schema_hash = previous_agent.schema_hash
      and agent.output_schema_json = previous_agent.output_schema_json
      and generation.schema_hash =
        '6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2'
      and agent.schema_hash =
        '08c27672ae3edb980b29990ce3c49e1010d4c037638e13e4eb46e297b0030d20'
   from app.ai_prompt_versions as generation
   cross join app.ai_prompt_versions as previous_generation
   cross join app.ai_prompt_versions as agent
   cross join app.ai_prompt_versions as previous_agent
   where generation.id = 'a4000000-0000-4000-8000-00000000000d'::uuid
     and previous_generation.id = 'a4000000-0000-4000-8000-00000000000b'::uuid
     and agent.id = 'a4000000-0000-4000-8000-00000000000e'::uuid
     and previous_agent.id = 'a4000000-0000-4000-8000-00000000000c'::uuid),
  'both new prompts keep the exact Filters V2 provider schemas'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000a'::uuid,
      'a4000000-0000-4000-8000-00000000000b'::uuid,
      'a4000000-0000-4000-8000-00000000000d'::uuid,
      'a4000000-0000-4000-8000-000000000007'::uuid,
      'a4000000-0000-4000-8000-00000000000c'::uuid,
      'a4000000-0000-4000-8000-00000000000e'::uuid
    )
    order by capability, version_number
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v1'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v1'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text)
  $$,
  'V8 and V4 select the Filters V2 pair while predecessors keep their pairs'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      'a pool of millions is a retrieval failure rather than recall') > 0
      and pg_catalog.strpos(prompt_template,
        'neither are few firm constraints') > 0
      and pg_catalog.strpos(prompt_template,
        'Express seniority through searchable proxies') > 0
      and pg_catalog.strpos(prompt_template,
        'A covered Role Brain location_rule is eligibility, not a preference') > 0
      and pg_catalog.strpos(prompt_template,
        'the occupational anchor is current_title') > 0
      and pg_catalog.strpos(prompt_template,
        'add current_title and headline exclude leaves') > 0
      and pg_catalog.strpos(prompt_template,
        'A New York City senior individual-contributor software engineering role') > 0
      and pg_catalog.strpos(prompt_template,
        '## Retrieval boundary amendment (v8)') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-00000000000d'::uuid),
  'generation V8 carries every retrieval-boundary replacement and the self-check'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      'Do not optimize for the fewest output items or the most restrictive query.') = 0
      and pg_catalog.strpos(prompt_template, 'A Canada-wide staff-level') = 0
      and pg_catalog.strpos(prompt_template,
        'Seniority usually belongs in Criteria') = 0
      and pg_catalog.strpos(prompt_template,
        'Use any_title when relevant experience can be current or past') = 0
      and pg_catalog.strpos(prompt_template,
        'Prefer a penalty for qualitative concerns') = 0
      and pg_catalog.strpos(prompt_template,
        'Never allow the title from one concurrent current job') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-00000000000d'::uuid),
  'generation V8 removes the unbounded-recall sentences and keeps the V7 correlation amendment'
);

select ok(
  (select pg_catalog.left(current_prompt.prompt_template,
        pg_catalog.length(previous_prompt.prompt_template))
      = previous_prompt.prompt_template
      and pg_catalog.strpos(current_prompt.prompt_template,
        '## Retrieval boundary amendment (v4)') > 0
      and pg_catalog.strpos(current_prompt.prompt_template,
        'never remove it because relocation is acceptable') > 0
   from app.ai_prompt_versions as current_prompt
   cross join app.ai_prompt_versions as previous_prompt
   where current_prompt.id = 'a4000000-0000-4000-8000-00000000000e'::uuid
     and previous_prompt.id = 'a4000000-0000-4000-8000-00000000000c'::uuid),
  'agent V4 appends the retrieval-boundary amendment to the exact V3 template'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-00000000000d'::uuid$$,
  null,
  null,
  'the seeded V8 template cannot be rewritten in place'
);

select * from finish();
rollback;
