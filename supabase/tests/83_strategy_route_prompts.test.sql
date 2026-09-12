-- A5-22: route-aware Strategy prompts are immutable, inactive, carry the
-- reviewed route-aware provider schemas, keep the Filters V3 contract pair and
-- hand their schema hash to the expansion and feedback-review adapters.
begin;

select plan(15);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912100300'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive route-aware prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select capability, version_number, id
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number between 9 and 10)
      or (capability = 'strategy_agent_response' and version_number between 5 and 6)
      or (capability in ('strategy_expansion', 'strategy_feedback_review')
        and version_number between 3 and 4)
    order by capability, version_number
  $$,
  $$
    values
      ('strategy_agent_response'::text, 5::integer,
       'a4000000-0000-4000-8000-000000000010'::uuid),
      ('strategy_agent_response'::text, 6::integer,
       'a4000000-0000-4000-8000-000000000012'::uuid),
      ('strategy_expansion'::text, 3::integer,
       'a5120000-0000-4000-8000-000000000003'::uuid),
      ('strategy_expansion'::text, 4::integer,
       'a5120000-0000-4000-8000-000000000004'::uuid),
      ('strategy_feedback_review'::text, 3::integer,
       'a5130000-0000-4000-8000-000000000003'::uuid),
      ('strategy_feedback_review'::text, 4::integer,
       'a5130000-0000-4000-8000-000000000004'::uuid),
      ('strategy_generation'::text, 9::integer,
       'a4000000-0000-4000-8000-00000000000f'::uuid),
      ('strategy_generation'::text, 10::integer,
       'a4000000-0000-4000-8000-000000000011'::uuid)
  $$,
  'each route-aware prompt is appended beside its immutable predecessor'
);

select results_eq(
  $$
    select id, provider, model_default, activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000011'::uuid,
      'a4000000-0000-4000-8000-000000000012'::uuid,
      'a5120000-0000-4000-8000-000000000004'::uuid,
      'a5130000-0000-4000-8000-000000000004'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000011'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a4000000-0000-4000-8000-000000000012'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a5120000-0000-4000-8000-000000000004'::uuid, 'openai'::text,
       'gpt-5-mini'::text, true, true),
      ('a5130000-0000-4000-8000-000000000004'::uuid, 'openai'::text,
       'gpt-5-mini'::text, true, true)
  $$,
  'the route-aware prompts keep their predecessor models and are seeded inactive and unretired'
);

select results_eq(
  $$
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000f'::uuid,
      'a4000000-0000-4000-8000-000000000010'::uuid,
      'a4000000-0000-4000-8000-000000000011'::uuid,
      'a4000000-0000-4000-8000-000000000012'::uuid,
      'a5120000-0000-4000-8000-000000000003'::uuid,
      'a5120000-0000-4000-8000-000000000004'::uuid,
      'a5130000-0000-4000-8000-000000000003'::uuid,
      'a5130000-0000-4000-8000-000000000004'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-00000000000f'::uuid,
       'cb95d465ee5474c9222d6786c784d2528a274386e0e7f13e3251d4a4e4ca412c'::text),
      ('a4000000-0000-4000-8000-000000000010'::uuid,
       'da8b34cab806eb2d1ad58a0c0be19aaf1d8c2b8e4763b9d67fc046b6cb99e60b'::text),
      ('a4000000-0000-4000-8000-000000000011'::uuid,
       'db8354936467624534056b9d72ebcb2233f0475709967f2f8d29a07f62b52f7c'::text),
      ('a4000000-0000-4000-8000-000000000012'::uuid,
       '5b06f7237b7c55d7e2bc7adfdd1bd01b01a1906e8b9ea365fa7e775356fedc2b'::text),
      ('a5120000-0000-4000-8000-000000000003'::uuid,
       'e091db0a2f5150d9d39788c07fda668fc30425bacc1ba9abf3abc75c12d16e38'::text),
      ('a5120000-0000-4000-8000-000000000004'::uuid,
       '5e6c6a1f36ee427f9cd3d33820a69a89dc6149eb29c41cceb540d800f8110994'::text),
      ('a5130000-0000-4000-8000-000000000003'::uuid,
       'cf2b7ef9d6ca687674441ba3aaa1409400a7f600c3151b04567c06242e3aeaff'::text),
      ('a5130000-0000-4000-8000-000000000004'::uuid,
       '54b87e0b25cd01afc1cd3c2c5412ce5e364020c4373fc9d404a04c100d69de20'::text)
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
      'a4000000-0000-4000-8000-000000000011'::uuid,
      'a4000000-0000-4000-8000-000000000012'::uuid,
      'a5120000-0000-4000-8000-000000000004'::uuid,
      'a5130000-0000-4000-8000-000000000004'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000011'::uuid,
       '32e30b6380424cef4a6c0bfec82156a11bd808804c621ab774cfb8312756baa0'::text,
       '32e30b6380424cef4a6c0bfec82156a11bd808804c621ab774cfb8312756baa0'::text),
      ('a4000000-0000-4000-8000-000000000012'::uuid,
       '6484c42f19c8bcd1c56cd0e8db934ae63e28bc62edc8f66f575ed333436db1ce'::text,
       '6484c42f19c8bcd1c56cd0e8db934ae63e28bc62edc8f66f575ed333436db1ce'::text),
      ('a5120000-0000-4000-8000-000000000004'::uuid,
       '60dc7364cd43d53e7a69f664ce1375a7ef289ad7efc6946f4ed49c2afed5f0f5'::text,
       '60dc7364cd43d53e7a69f664ce1375a7ef289ad7efc6946f4ed49c2afed5f0f5'::text),
      ('a5130000-0000-4000-8000-000000000004'::uuid,
       'fefecd96d74a3f1ed112bb36fec08320059614267a576f7a1d022700852a53d8'::text,
       'fefecd96d74a3f1ed112bb36fec08320059614267a576f7a1d022700852a53d8'::text)
  $$,
  'each route-aware schema hash is pinned and recomputes from its stored schema'
);

select ok(
  (select pg_catalog.bool_and(
      output_schema_json #> '{$defs,filters_schema_version_v3}'
        = '{"enum":[3],"type":"integer"}'::jsonb
      and output_schema_json #> '{$defs,filters,properties,routes}'
        = '{"anyOf":[{"items":{"$ref":"#/$defs/route"},"maxItems":4,"minItems":1,"type":"array"},{"type":"null"}]}'::jsonb
      and output_schema_json #> '{$defs,filters,required}' ? 'routes'
      and output_schema_json #> '{$defs,route,properties,share}'
        = '{"maximum":100,"minimum":10,"type":"integer"}'::jsonb
      and output_schema_json #> '{$defs,route,properties,sort,enum}'
        = '["provider_id","recently_changed_jobs","profile_updated","role_started","company_tenure"]'::jsonb)
   from app.ai_prompt_versions
   where id in (
     'a4000000-0000-4000-8000-000000000011'::uuid,
     'a4000000-0000-4000-8000-000000000012'::uuid,
     'a5120000-0000-4000-8000-000000000004'::uuid,
     'a5130000-0000-4000-8000-000000000004'::uuid
   )),
  'every route-aware schema carries a required nullable Filters V3 route list'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('a4000000-0000-4000-8000-00000000000f'::uuid,
      '31fba21a84af1d3b9ad27d299908ceeba62b4a804a3c253628b96f820ece223e'::text),
     ('a4000000-0000-4000-8000-000000000010'::uuid,
      '3882bac939217d9593ee169845a33976c766e0cb9090178a48aabfd3b77814ab'::text),
     ('a5120000-0000-4000-8000-000000000003'::uuid,
      'd93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582'::text),
     ('a5130000-0000-4000-8000-000000000003'::uuid,
      '666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9'::text)
   ) as pinned(id, schema_hash)
   join app.ai_prompt_versions as previous on previous.id = pinned.id
   where previous.schema_hash = pinned.schema_hash
     and not (previous.output_schema_json -> '$defs' ? 'route')
     and not (previous.output_schema_json #> '{$defs,filters,properties}' ? 'routes')),
  4,
  'every Filters V3 predecessor keeps its reviewed route-free schema'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-00000000000f'::uuid,
      'a4000000-0000-4000-8000-000000000011'::uuid,
      'a4000000-0000-4000-8000-000000000010'::uuid,
      'a4000000-0000-4000-8000-000000000012'::uuid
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
  'generation V9/V10 and agent V5/V6 all select the Filters V3 pair'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      '## Named retrieval routes amendment (v10)') > 0
      and pg_catalog.strpos(prompt_template, '## Pool feedback amendment (v10)') > 0
      and pg_catalog.strpos(prompt_template, 'poolEvidence') > 0
      and pg_catalog.strpos(prompt_template,
        'Before returning, additionally verify: routes is null or lists 2 to 4 routes') > 0
      and pg_catalog.strpos(prompt_template,
        '## Filters V3 vocabulary amendment (v9)') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-000000000011'::uuid),
  'generation V10 keeps the V9 vocabulary and adds the route and pool feedback amendments with a self-check'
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
     ('a4000000-0000-4000-8000-000000000011'::uuid,
      'a4000000-0000-4000-8000-00000000000f'::uuid,
      '## Named retrieval routes amendment (v10)'::text),
     ('a4000000-0000-4000-8000-000000000012'::uuid,
      'a4000000-0000-4000-8000-000000000010'::uuid,
      '## Named retrieval routes amendment (v6)'::text),
     ('a5120000-0000-4000-8000-000000000004'::uuid,
      'a5120000-0000-4000-8000-000000000003'::uuid,
      'Named routes amendment (v4):'::text),
     ('a5130000-0000-4000-8000-000000000004'::uuid,
      'a5130000-0000-4000-8000-000000000003'::uuid,
      'Named routes amendment (v4):'::text)
   ) as pairs(current_id, previous_id, heading)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt
     on previous_prompt.id = pairs.previous_id),
  'every route-aware prompt appends its amendment to exact predecessor bytes'
);

select ok(
  (select pg_catalog.strpos(definition,
      '60dc7364cd43d53e7a69f664ce1375a7ef289ad7efc6946f4ed49c2afed5f0f5') > 0
      and pg_catalog.strpos(definition,
        'fefecd96d74a3f1ed112bb36fec08320059614267a576f7a1d022700852a53d8') > 0
      and pg_catalog.strpos(definition,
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
  'the purpose cost policy pins the reviewed V2, V3 and route-aware schema hashes'
);

select ok(
  (select pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid)'::regprocedure),
      '''promptSchemaHash'',prompt_record.schema_hash') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.claim_strategy_feedback_review(uuid,uuid,text,uuid,integer,uuid)'::regprocedure),
      '''promptSchemaHash'',prompt_row.schema_hash') > 0),
  'expansion and feedback-review claims return the pinned prompt schema hash'
);

select hasnt_function(
  'private',
  'a5_22_prompt_patch_function',
  'the migration-local patch helper is dropped'
);

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id in (
  'a5120000-0000-4000-8000-000000000004'::uuid,
  'a5130000-0000-4000-8000-000000000004'::uuid
);

select results_eq(
  $$
    select policy ->> 'promptSchemaHash', policy ->> 'model',
      (policy ->> 'maximumCostMilliUsd')::bigint
    from (
      select private.sourcing_strategy_ai_cost_policy(id) as policy, capability
      from app.ai_prompt_versions
      where id in (
        'a5120000-0000-4000-8000-000000000004'::uuid,
        'a5130000-0000-4000-8000-000000000004'::uuid
      )
    ) as policies
    order by capability
  $$,
  $$
    values
      ('60dc7364cd43d53e7a69f664ce1375a7ef289ad7efc6946f4ed49c2afed5f0f5'::text,
       'gpt-5-mini'::text, 40::bigint),
      ('fefecd96d74a3f1ed112bb36fec08320059614267a576f7a1d022700852a53d8'::text,
       'gpt-5-mini'::text, 40::bigint)
  $$,
  'active route-aware expansion and feedback prompts receive the unchanged purpose cost policy'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-000000000011'::uuid$$,
  null,
  null,
  'the seeded V10 template cannot be rewritten in place'
);

select * from finish();
rollback;
