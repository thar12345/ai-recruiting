-- A5-20: Filters V3 Strategy prompts are immutable, inactive, carry the
-- reviewed V3 provider schemas and select the Filters V3 contract pair.
begin;

select plan(14);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260911160100'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive Filters V3 prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select capability, version_number, id
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number between 8 and 9)
      or (capability = 'strategy_agent_response' and version_number between 4 and 5)
      or (capability in ('strategy_expansion', 'strategy_feedback_review')
        and version_number between 2 and 3)
    order by capability, version_number
  $$,
  $$
    values
      ('strategy_agent_response'::text, 4::integer,
       'a4000000-0000-4000-8000-00000000000e'::uuid),
      ('strategy_agent_response'::text, 5::integer,
       'a4000000-0000-4000-8000-000000000010'::uuid),
      ('strategy_expansion'::text, 2::integer,
       'a5120000-0000-4000-8000-000000000002'::uuid),
      ('strategy_expansion'::text, 3::integer,
       'a5120000-0000-4000-8000-000000000003'::uuid),
      ('strategy_feedback_review'::text, 2::integer,
       'a5130000-0000-4000-8000-000000000002'::uuid),
      ('strategy_feedback_review'::text, 3::integer,
       'a5130000-0000-4000-8000-000000000003'::uuid),
      ('strategy_generation'::text, 8::integer,
       'a4000000-0000-4000-8000-00000000000d'::uuid),
      ('strategy_generation'::text, 9::integer,
       'a4000000-0000-4000-8000-00000000000f'::uuid)
  $$,
  'each V3 prompt is appended beside its immutable predecessor'
);

select results_eq(
  $$
    select id, provider, model_default, activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000f'::uuid,
      'a4000000-0000-4000-8000-000000000010'::uuid,
      'a5120000-0000-4000-8000-000000000003'::uuid,
      'a5130000-0000-4000-8000-000000000003'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-00000000000f'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a4000000-0000-4000-8000-000000000010'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a5120000-0000-4000-8000-000000000003'::uuid, 'openai'::text,
       'gpt-5-mini'::text, true, true),
      ('a5130000-0000-4000-8000-000000000003'::uuid, 'openai'::text,
       'gpt-5-mini'::text, true, true)
  $$,
  'the V3 prompts keep their predecessor models and are seeded inactive and unretired'
);

select results_eq(
  $$
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000d'::uuid,
      'a4000000-0000-4000-8000-00000000000e'::uuid,
      'a4000000-0000-4000-8000-00000000000f'::uuid,
      'a4000000-0000-4000-8000-000000000010'::uuid,
      'a5120000-0000-4000-8000-000000000002'::uuid,
      'a5120000-0000-4000-8000-000000000003'::uuid,
      'a5130000-0000-4000-8000-000000000002'::uuid,
      'a5130000-0000-4000-8000-000000000003'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-00000000000d'::uuid,
       '5f4c7dd800529921a01b2558709985cbd99578305923294d9c9dfa9c56cddfab'::text),
      ('a4000000-0000-4000-8000-00000000000e'::uuid,
       'c0bf56949b7b675a893b39da16efbb231df12987a946c02f5eb18039b687bd66'::text),
      ('a4000000-0000-4000-8000-00000000000f'::uuid,
       'cb95d465ee5474c9222d6786c784d2528a274386e0e7f13e3251d4a4e4ca412c'::text),
      ('a4000000-0000-4000-8000-000000000010'::uuid,
       'da8b34cab806eb2d1ad58a0c0be19aaf1d8c2b8e4763b9d67fc046b6cb99e60b'::text),
      ('a5120000-0000-4000-8000-000000000002'::uuid,
       '0b6978ca86108acfd8b3258ba1fad99ebdc3fe51fedf56a2596f9198afc48830'::text),
      ('a5120000-0000-4000-8000-000000000003'::uuid,
       'e091db0a2f5150d9d39788c07fda668fc30425bacc1ba9abf3abc75c12d16e38'::text),
      ('a5130000-0000-4000-8000-000000000002'::uuid,
       '4eb6ba4afa93b7847f2df3d11456960129bf6ffdb8f4799e71ccad54e87178d7'::text),
      ('a5130000-0000-4000-8000-000000000003'::uuid,
       'cf2b7ef9d6ca687674441ba3aaa1409400a7f600c3151b04567c06242e3aeaff'::text)
  $$,
  'new templates are exact and every predecessor keeps its reviewed bytes'
);

select results_eq(
  $$
    select id, schema_hash,
      case when capability in ('strategy_generation', 'strategy_agent_response')
        then pg_catalog.encode(extensions.digest(
          pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'
        ), 'hex')
        else private.strategy_sha256(
          private.strategy_canonical_json(output_schema_json)
        )
      end
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000f'::uuid,
      'a4000000-0000-4000-8000-000000000010'::uuid,
      'a5120000-0000-4000-8000-000000000003'::uuid,
      'a5130000-0000-4000-8000-000000000003'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-00000000000f'::uuid,
       '31fba21a84af1d3b9ad27d299908ceeba62b4a804a3c253628b96f820ece223e'::text,
       '31fba21a84af1d3b9ad27d299908ceeba62b4a804a3c253628b96f820ece223e'::text),
      ('a4000000-0000-4000-8000-000000000010'::uuid,
       '3882bac939217d9593ee169845a33976c766e0cb9090178a48aabfd3b77814ab'::text,
       '3882bac939217d9593ee169845a33976c766e0cb9090178a48aabfd3b77814ab'::text),
      ('a5120000-0000-4000-8000-000000000003'::uuid,
       'd93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582'::text,
       'd93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582'::text),
      ('a5130000-0000-4000-8000-000000000003'::uuid,
       '666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9'::text,
       '666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9'::text)
  $$,
  'each V3 schema hash is pinned and recomputes from its stored schema'
);

select ok(
  (select pg_catalog.bool_and(
      output_schema_json #> '{$defs,filters_schema_version_v3}'
        = '{"enum":[3],"type":"integer"}'::jsonb
      and output_schema_json #> '{$defs,filters,properties,schemaVersion}'
        = '{"$ref":"#/$defs/filters_schema_version_v3"}'::jsonb
      and not (output_schema_json -> '$defs' ? 'filters_schema_version_v2'))
   from app.ai_prompt_versions
   where id in (
     'a4000000-0000-4000-8000-00000000000f'::uuid,
     'a4000000-0000-4000-8000-000000000010'::uuid,
     'a5120000-0000-4000-8000-000000000003'::uuid,
     'a5130000-0000-4000-8000-000000000003'::uuid
   )),
  'every V3 prompt schema selects Filters schemaVersion 3 only'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('a4000000-0000-4000-8000-00000000000d'::uuid,
      '6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2'::text),
     ('a4000000-0000-4000-8000-00000000000e'::uuid,
      '08c27672ae3edb980b29990ce3c49e1010d4c037638e13e4eb46e297b0030d20'::text),
     ('a5120000-0000-4000-8000-000000000002'::uuid,
      '0f0ac62a7b22279619cf24c6aa0c29e50bbcb3510cb355351591ac43be2e6dec'::text),
     ('a5130000-0000-4000-8000-000000000002'::uuid,
      'b63fc1624ca4374b9e9b12b136b736b0ad356aa144173981679fdc8089aceedd'::text)
   ) as pinned(id, schema_hash)
   join app.ai_prompt_versions as previous on previous.id = pinned.id
   where previous.schema_hash = pinned.schema_hash
     and previous.output_schema_json #> '{$defs,filters_schema_version_v2}'
       = '{"enum":[2],"type":"integer"}'::jsonb),
  4,
  'every predecessor keeps its reviewed Filters V2 schema'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000d'::uuid,
      'a4000000-0000-4000-8000-00000000000f'::uuid,
      'a4000000-0000-4000-8000-00000000000e'::uuid,
      'a4000000-0000-4000-8000-000000000010'::uuid
    )
    order by capability, version_number
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v2'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text)
  $$,
  'generation V9 and agent V5 select the Filters V3 pair while V8 and V4 keep V2'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      'seniority enums, funding filters, or a total-years-of-experience field') = 0
      and pg_catalog.strpos(prompt_template,
        'Return one Strategy Generation Output V2 contract object') = 0
      and pg_catalog.strpos(prompt_template,
        'Return one Strategy Generation Output V3 contract object') > 0
      and pg_catalog.strpos(prompt_template, 'and schemaVersion 3 for Filters.') > 0
      and pg_catalog.strpos(prompt_template,
        '## Filters V3 vocabulary amendment (v9)') > 0
      and pg_catalog.strpos(prompt_template, 'current_seniority') > 0
      and pg_catalog.strpos(prompt_template, 'no_current_employment') > 0
      and pg_catalog.strpos(prompt_template, 'Before returning, additionally verify: Filters schemaVersion is 3') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-00000000000f'::uuid),
  'generation V9 lifts the V2 vocabulary ban and names every V3 leaf with a self-check'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      'a pool of millions is a retrieval failure rather than recall') > 0
      and pg_catalog.strpos(prompt_template,
        'A covered Role Brain location_rule is eligibility, not a preference') > 0
      and pg_catalog.strpos(prompt_template,
        'Express seniority through searchable proxies') > 0
      and pg_catalog.strpos(prompt_template,
        'add current_title and headline exclude leaves') > 0
      and pg_catalog.strpos(prompt_template,
        '## Retrieval boundary amendment (v8)') > 0
      and pg_catalog.strpos(prompt_template,
        'Never allow the title from one concurrent current job') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-00000000000f'::uuid),
  'generation V9 keeps every V8 retrieval-boundary sentence and the V7 correlation amendment'
);

select ok(
  (select pg_catalog.bool_and(
      pg_catalog.left(current_prompt.prompt_template,
        pg_catalog.length(previous_prompt.prompt_template))
        = previous_prompt.prompt_template
      and pg_catalog.strpos(current_prompt.prompt_template, pairs.heading) > 0)
   from (values
     ('a4000000-0000-4000-8000-000000000010'::uuid,
      'a4000000-0000-4000-8000-00000000000e'::uuid,
      '## Filters V3 vocabulary amendment (v5)'::text),
     ('a5120000-0000-4000-8000-000000000003'::uuid,
      'a5120000-0000-4000-8000-000000000002'::uuid,
      'Filters V3 amendment (v3):'::text),
     ('a5130000-0000-4000-8000-000000000003'::uuid,
      'a5130000-0000-4000-8000-000000000002'::uuid,
      'Filters V3 amendment (v3):'::text)
   ) as pairs(current_id, previous_id, heading)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt
     on previous_prompt.id = pairs.previous_id),
  'agent V5, expansion V3 and feedback V3 append their amendment to exact predecessor bytes'
);

select ok(
  (select pg_catalog.strpos(definition,
      'd93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582') > 0
      and pg_catalog.strpos(definition,
        '666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9') > 0
      and pg_catalog.strpos(definition,
        '0f0ac62a7b22279619cf24c6aa0c29e50bbcb3510cb355351591ac43be2e6dec') > 0
      and pg_catalog.strpos(definition,
        'b63fc1624ca4374b9e9b12b136b736b0ad356aa144173981679fdc8089aceedd') > 0
   from (select pg_catalog.pg_get_functiondef(
     'private.sourcing_strategy_ai_cost_policy(uuid)'::regprocedure
   ) as definition) as policy),
  'the purpose cost policy pins both the reviewed V2 and V3 schema hashes'
);

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id in (
  'a5120000-0000-4000-8000-000000000003'::uuid,
  'a5130000-0000-4000-8000-000000000003'::uuid
);

select results_eq(
  $$
    select policy ->> 'promptSchemaHash', policy ->> 'model',
      (policy ->> 'maximumCostMilliUsd')::bigint
    from (
      select private.sourcing_strategy_ai_cost_policy(id) as policy, capability
      from app.ai_prompt_versions
      where id in (
        'a5120000-0000-4000-8000-000000000003'::uuid,
        'a5130000-0000-4000-8000-000000000003'::uuid
      )
    ) as policies
    order by capability
  $$,
  $$
    values
      ('d93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582'::text,
       'gpt-5-mini'::text, 40::bigint),
      ('666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9'::text,
       'gpt-5-mini'::text, 40::bigint)
  $$,
  'active V3 expansion and feedback prompts receive the unchanged purpose cost policy'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-00000000000f'::uuid$$,
  null,
  null,
  'the seeded V9 template cannot be rewritten in place'
);

select * from finish();
rollback;
