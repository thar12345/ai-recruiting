-- PRO-186: Search-resolvable criteria and stable cohort bound prompts, and
-- company-first expansion and recent-feedback prompts, are immutable, inactive,
-- chained from their exact predecessors by id and hash and pinned by the
-- purpose cost policy.
begin;

select plan(12);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912180000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive PRO-186 prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select capability, version_number, id
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number between 12 and 13)
      or (capability = 'strategy_agent_response' and version_number between 8 and 9)
      or (capability in ('strategy_expansion', 'strategy_feedback_review')
        and version_number between 4 and 5)
    order by capability, version_number
  $$,
  $$
    values
      ('strategy_agent_response'::text, 8::integer,
       'a4000000-0000-4000-8000-000000000016'::uuid),
      ('strategy_agent_response'::text, 9::integer,
       'a4000000-0000-4000-8000-000000000018'::uuid),
      ('strategy_expansion'::text, 4::integer,
       'a5120000-0000-4000-8000-000000000004'::uuid),
      ('strategy_expansion'::text, 5::integer,
       'a5120000-0000-4000-8000-000000000005'::uuid),
      ('strategy_feedback_review'::text, 4::integer,
       'a5130000-0000-4000-8000-000000000004'::uuid),
      ('strategy_feedback_review'::text, 5::integer,
       'a5130000-0000-4000-8000-000000000005'::uuid),
      ('strategy_generation'::text, 12::integer,
       'a4000000-0000-4000-8000-000000000015'::uuid),
      ('strategy_generation'::text, 13::integer,
       'a4000000-0000-4000-8000-000000000017'::uuid)
  $$,
  'each PRO-186 prompt is appended beside its immutable predecessor'
);

select results_eq(
  $$
    select id, provider, model_default, activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000018'::uuid,
      'a5120000-0000-4000-8000-000000000005'::uuid,
      'a5130000-0000-4000-8000-000000000005'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000017'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a4000000-0000-4000-8000-000000000018'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a5120000-0000-4000-8000-000000000005'::uuid, 'openai'::text,
       'gpt-5-mini'::text, true, true),
      ('a5130000-0000-4000-8000-000000000005'::uuid, 'openai'::text,
       'gpt-5-mini'::text, true, true)
  $$,
  'the PRO-186 prompts keep their predecessor models and are seeded inactive and unretired'
);

select results_eq(
  $$
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000015'::uuid,
      'a4000000-0000-4000-8000-000000000016'::uuid,
      'a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000018'::uuid,
      'a5120000-0000-4000-8000-000000000004'::uuid,
      'a5120000-0000-4000-8000-000000000005'::uuid,
      'a5130000-0000-4000-8000-000000000004'::uuid,
      'a5130000-0000-4000-8000-000000000005'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000015'::uuid,
       '3e523fb92365cc5555dcda5b2a758fb2922171f346a40d31611dd8d7f747238a'::text),
      ('a4000000-0000-4000-8000-000000000016'::uuid,
       '9b787b94d00d4542f6f912d1b54b2f51cb26232572103c70a6ed2d230e20c5f0'::text),
      ('a4000000-0000-4000-8000-000000000017'::uuid,
       '6ac42eba097dcaf9bf9d64f727a421ed8172037c381e21d74b51eacf505e96e1'::text),
      ('a4000000-0000-4000-8000-000000000018'::uuid,
       '46d13babde426039cf8d20d61127fead7ed5fff1a58ae50e73bedae4e79db127'::text),
      ('a5120000-0000-4000-8000-000000000004'::uuid,
       '5e6c6a1f36ee427f9cd3d33820a69a89dc6149eb29c41cceb540d800f8110994'::text),
      ('a5120000-0000-4000-8000-000000000005'::uuid,
       '06c0cc6f2702527897143837ba7ed9534e7c86bdfba9e1d0ca6b2c24c3210d8f'::text),
      ('a5130000-0000-4000-8000-000000000004'::uuid,
       '54b87e0b25cd01afc1cd3c2c5412ce5e364020c4373fc9d404a04c100d69de20'::text),
      ('a5130000-0000-4000-8000-000000000005'::uuid,
       '8f83d97ad138e597ede9204084ff37ec94e29521753c6859a7c740ea4b166d31'::text)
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
      'a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000018'::uuid,
      'a5120000-0000-4000-8000-000000000005'::uuid,
      'a5130000-0000-4000-8000-000000000005'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000017'::uuid,
       'bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc'::text,
       'bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc'::text),
      ('a4000000-0000-4000-8000-000000000018'::uuid,
       '422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9'::text,
       '422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9'::text),
      ('a5120000-0000-4000-8000-000000000005'::uuid,
       '388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637'::text,
       '388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637'::text),
      ('a5130000-0000-4000-8000-000000000005'::uuid,
       '8c441e9197f965a20b8b6b3a282719210cf2f9e686bb87ff20206faa9ea9c83b'::text,
       '8c441e9197f965a20b8b6b3a282719210cf2f9e686bb87ff20206faa9ea9c83b'::text)
  $$,
  'each PRO-186 schema hash is pinned and recomputes from its stored schema'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000015'::uuid),
     ('a4000000-0000-4000-8000-000000000018'::uuid,
      'a4000000-0000-4000-8000-000000000016'::uuid)
   ) as pairs(current_id, previous_id)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt on previous_prompt.id = pairs.previous_id
   where current_prompt.output_schema_json = previous_prompt.output_schema_json
     and current_prompt.schema_hash = previous_prompt.schema_hash),
  2,
  'generation V13 and agent V9 keep their predecessors'' company-first provider schemas'
);

select ok(
  (select pg_catalog.bool_and(
      pg_catalog.jsonb_array_length(current_prompt.output_schema_json #> '{$defs,route,anyOf}') = 3
      and current_prompt.output_schema_json #> '{$defs,route,anyOf}' @> '[{"properties":{"kind":{"enum":["ranked"],"type":"string"}}}]'::jsonb
      and current_prompt.output_schema_json #> '{$defs,route,anyOf}' @> '[{"properties":{"kind":{"enum":["company_cohort"],"type":"string"},"companyQuery":{"$ref":"#/$defs/company_cohort_query"}}}]'::jsonb
      and current_prompt.output_schema_json #> '{$defs,company_cohort_query}'
        = generation.output_schema_json #> '{$defs,company_cohort_query}'
      and current_prompt.output_schema_json #> '{$defs,route}'
        = generation.output_schema_json #> '{$defs,route}'
      and not (current_prompt.output_schema_json::text like '%crustdata%')
      and previous_prompt.output_schema_json #> '{$defs,route,properties,kind,enum}' = '["filtered"]'::jsonb)
   from (values
     ('a5120000-0000-4000-8000-000000000005'::uuid,
      'a5120000-0000-4000-8000-000000000004'::uuid),
     ('a5130000-0000-4000-8000-000000000005'::uuid,
      'a5130000-0000-4000-8000-000000000004'::uuid)
   ) as pairs(current_id, previous_id)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt on previous_prompt.id = pairs.previous_id
   cross join app.ai_prompt_versions as generation
   where generation.id = 'a4000000-0000-4000-8000-000000000015'::uuid),
  'expansion and feedback review V5 carry the generation route kinds and provider-neutral cohort query their V4 predecessors lack'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000018'::uuid
    )
    order by capability, version_number
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text)
  $$,
  'generation V13 and agent V9 select the Filters V3 pair'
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
     ('a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000015'::uuid,
      '## Search-resolvable criteria amendment (v13)'::text),
     ('a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000015'::uuid,
      '## Stable cohort bounds amendment (v13)'::text),
     ('a4000000-0000-4000-8000-000000000018'::uuid,
      'a4000000-0000-4000-8000-000000000016'::uuid,
      '## Search-resolvable criteria and stable routes amendment (v9)'::text),
     ('a5120000-0000-4000-8000-000000000005'::uuid,
      'a5120000-0000-4000-8000-000000000004'::uuid,
      'Route kinds amendment (v5):'::text),
     ('a5130000-0000-4000-8000-000000000005'::uuid,
      'a5130000-0000-4000-8000-000000000004'::uuid,
      'Route kinds amendment (v5):'::text)
   ) as pairs(current_id, previous_id, heading)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt
     on previous_prompt.id = pairs.previous_id),
  'every PRO-186 prompt appends its amendment to exact predecessor bytes'
);

select ok(
  (select pg_catalog.strpos(prompt_template,
      'Current seniority level is Senior, Staff or Principal individual contributor.') > 0
    and pg_catalog.strpos(prompt_template,
      'At least 5 years of professional experience.') > 0
    and pg_catalog.strpos(prompt_template, 'companyCohort') > 0
    and pg_catalog.strpos(prompt_template, 'only an upper bound') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-000000000017'::uuid),
  'generation V13 names the Search-resolvable phrasings and treats a cohort count as an upper bound'
);

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id in (
  'a5120000-0000-4000-8000-000000000005'::uuid,
  'a5130000-0000-4000-8000-000000000005'::uuid
);

select results_eq(
  $$
    select policy ->> 'promptSchemaHash', policy ->> 'model',
      (policy ->> 'maximumCostMilliUsd')::bigint
    from (
      select private.sourcing_strategy_ai_cost_policy(id) as policy, capability
      from app.ai_prompt_versions
      where id in (
        'a5120000-0000-4000-8000-000000000005'::uuid,
        'a5130000-0000-4000-8000-000000000005'::uuid
      )
    ) as policies
    order by capability
  $$,
  $$
    values
      ('388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637'::text,
       'gpt-5-mini'::text, 40::bigint),
      ('8c441e9197f965a20b8b6b3a282719210cf2f9e686bb87ff20206faa9ea9c83b'::text,
       'gpt-5-mini'::text, 40::bigint)
  $$,
  'active company-first expansion and feedback prompts receive the unchanged purpose cost policy'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-000000000017'::uuid$$,
  null,
  null,
  'the seeded V13 template cannot be rewritten in place'
);

select * from finish();
rollback;
