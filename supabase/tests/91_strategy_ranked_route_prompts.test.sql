-- A5-23: ranked-route Strategy prompts are immutable, inactive, chained from
-- the exact route-aware predecessors by id and hash, carry the reviewed
-- ranked-route provider schemas and keep the Filters V3 contract pair.
begin;

select plan(11);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912140200'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive ranked-route prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select capability, version_number, id
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number between 10 and 11)
      or (capability = 'strategy_agent_response' and version_number between 6 and 7)
    order by capability, version_number
  $$,
  $$
    values
      ('strategy_agent_response'::text, 6::integer,
       'a4000000-0000-4000-8000-000000000012'::uuid),
      ('strategy_agent_response'::text, 7::integer,
       'a4000000-0000-4000-8000-000000000014'::uuid),
      ('strategy_generation'::text, 10::integer,
       'a4000000-0000-4000-8000-000000000011'::uuid),
      ('strategy_generation'::text, 11::integer,
       'a4000000-0000-4000-8000-000000000013'::uuid)
  $$,
  'each ranked-route prompt is appended beside its immutable predecessor'
);

select results_eq(
  $$
    select id, provider, model_default, activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000013'::uuid,
      'a4000000-0000-4000-8000-000000000014'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000013'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a4000000-0000-4000-8000-000000000014'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true)
  $$,
  'the ranked-route prompts keep their predecessor model and are seeded inactive and unretired'
);

select results_eq(
  $$
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000011'::uuid,
      'a4000000-0000-4000-8000-000000000012'::uuid,
      'a4000000-0000-4000-8000-000000000013'::uuid,
      'a4000000-0000-4000-8000-000000000014'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000011'::uuid,
       'db8354936467624534056b9d72ebcb2233f0475709967f2f8d29a07f62b52f7c'::text),
      ('a4000000-0000-4000-8000-000000000012'::uuid,
       '5b06f7237b7c55d7e2bc7adfdd1bd01b01a1906e8b9ea365fa7e775356fedc2b'::text),
      ('a4000000-0000-4000-8000-000000000013'::uuid,
       'ddade1d9bb3b1bc30fb402e944c20e35ada791b99fb7b3b2dcfbdffb276643d8'::text),
      ('a4000000-0000-4000-8000-000000000014'::uuid,
       '4e73ce28a3fe032effea0049f8b2e2ba5e754f58b2520ad5aee81cc77728ef54'::text)
  $$,
  'new templates are exact and every predecessor keeps its reviewed bytes'
);

select results_eq(
  $$
    select id, schema_hash,
      pg_catalog.encode(extensions.digest(
        pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'
      ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000013'::uuid,
      'a4000000-0000-4000-8000-000000000014'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000013'::uuid,
       '46d2f6dc41851cbe2bbcff773253e9c90602a7302bac75fdfc1371fcadf1bf95'::text,
       '46d2f6dc41851cbe2bbcff773253e9c90602a7302bac75fdfc1371fcadf1bf95'::text),
      ('a4000000-0000-4000-8000-000000000014'::uuid,
       '68d29dd32ce3b00e8b5884058aa76bb37c593950e4bbcc0fcfe47edb7e6bee6f'::text,
       '68d29dd32ce3b00e8b5884058aa76bb37c593950e4bbcc0fcfe47edb7e6bee6f'::text)
  $$,
  'each ranked-route schema hash is pinned and recomputes from its stored schema'
);

select ok(
  (select pg_catalog.bool_and(
      pg_catalog.jsonb_array_length(output_schema_json #> '{$defs,route,anyOf}') = 2
      and output_schema_json #> '{$defs,route,anyOf}' @> '[{"properties":{"kind":{"enum":["filtered"],"type":"string"}}}]'::jsonb
      and output_schema_json #> '{$defs,route,anyOf}' @> '[{"properties":{"kind":{"enum":["ranked"],"type":"string"},"query":{"type":"string"}}}]'::jsonb
      and output_schema_json #> '{$defs,filters,properties,routes}'
        = '{"anyOf":[{"items":{"$ref":"#/$defs/route"},"maxItems":4,"minItems":1,"type":"array"},{"type":"null"}]}'::jsonb)
   from app.ai_prompt_versions
   where id in (
     'a4000000-0000-4000-8000-000000000013'::uuid,
     'a4000000-0000-4000-8000-000000000014'::uuid
   )),
  'every ranked-route schema offers a filtered or a ranked route in the unchanged route list'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('a4000000-0000-4000-8000-000000000011'::uuid,
      '32e30b6380424cef4a6c0bfec82156a11bd808804c621ab774cfb8312756baa0'::text),
     ('a4000000-0000-4000-8000-000000000012'::uuid,
      '6484c42f19c8bcd1c56cd0e8db934ae63e28bc62edc8f66f575ed333436db1ce'::text)
   ) as pinned(id, schema_hash)
   join app.ai_prompt_versions as previous on previous.id = pinned.id
   where previous.schema_hash = pinned.schema_hash
     and not (output_schema_json #> '{$defs,route}' ? 'anyOf')
     and not (output_schema_json #> '{$defs,route,properties}' ? 'query')),
  2,
  'the named-route predecessors keep their reviewed schema without a ranked route'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000011'::uuid,
      'a4000000-0000-4000-8000-000000000013'::uuid,
      'a4000000-0000-4000-8000-000000000012'::uuid,
      'a4000000-0000-4000-8000-000000000014'::uuid
    )
    order by capability, version_number
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text)
  $$,
  'generation V10/V11 and agent V6/V7 all select the Filters V3 pair'
);

select ok(
  (select pg_catalog.bool_and(
      pg_catalog.left(current_prompt.prompt_template,
        pg_catalog.length(previous_prompt.prompt_template))
        = previous_prompt.prompt_template
      and pg_catalog.length(current_prompt.prompt_template)
        > pg_catalog.length(previous_prompt.prompt_template)
      and pg_catalog.strpos(current_prompt.prompt_template, pairs.heading) > 0)
   from (values
     ('a4000000-0000-4000-8000-000000000013'::uuid,
      'a4000000-0000-4000-8000-000000000011'::uuid,
      '## Ranked retrieval routes amendment (v11)'::text),
     ('a4000000-0000-4000-8000-000000000014'::uuid,
      'a4000000-0000-4000-8000-000000000012'::uuid,
      '## Ranked retrieval routes amendment (v7)'::text)
   ) as pairs(current_id, previous_id, heading)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt
     on previous_prompt.id = pairs.previous_id),
  'every ranked-route prompt appends its amendment to exact predecessor bytes'
);

select ok(
  (select pg_catalog.strpos(prompt_template, '## Route order amendment (v11)') > 0
      and pg_catalog.strpos(prompt_template,
        '## Exclusions, relocation and criteria amendment (v11)') > 0
      and pg_catalog.strpos(prompt_template, '## Pool feedback amendment (v11)') > 0
      and pg_catalog.strpos(prompt_template, 'poolEvidence.hardConstraints') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-000000000013'::uuid),
  'generation V11 adds route order, exclusion, relocation, criteria and hard-constraint preservation guidance'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-000000000013'::uuid$$,
  null,
  null,
  'the seeded V11 template cannot be rewritten in place'
);

select * from finish();
rollback;
