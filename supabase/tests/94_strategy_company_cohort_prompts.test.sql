-- A5-24: company-first route Strategy prompts are immutable, inactive, chained
-- from the exact ranked-route predecessors by id and hash, carry the reviewed
-- company-cohort provider schemas and keep the Filters V3 contract pair.
begin;

select plan(10);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912150200'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive company-first prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select capability, version_number, id
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number between 11 and 12)
      or (capability = 'strategy_agent_response' and version_number between 7 and 8)
    order by capability, version_number
  $$,
  $$
    values
      ('strategy_agent_response'::text, 7::integer,
       'a4000000-0000-4000-8000-000000000014'::uuid),
      ('strategy_agent_response'::text, 8::integer,
       'a4000000-0000-4000-8000-000000000016'::uuid),
      ('strategy_generation'::text, 11::integer,
       'a4000000-0000-4000-8000-000000000013'::uuid),
      ('strategy_generation'::text, 12::integer,
       'a4000000-0000-4000-8000-000000000015'::uuid)
  $$,
  'each company-first prompt is appended beside its immutable ranked-route predecessor'
);

select results_eq(
  $$
    select id, provider, model_default, activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000015'::uuid,
      'a4000000-0000-4000-8000-000000000016'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000015'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('a4000000-0000-4000-8000-000000000016'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true)
  $$,
  'the company-first prompts keep their predecessor model and are seeded inactive and unretired'
);

select results_eq(
  $$
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000013'::uuid,
      'a4000000-0000-4000-8000-000000000014'::uuid,
      'a4000000-0000-4000-8000-000000000015'::uuid,
      'a4000000-0000-4000-8000-000000000016'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000013'::uuid,
       'ddade1d9bb3b1bc30fb402e944c20e35ada791b99fb7b3b2dcfbdffb276643d8'::text),
      ('a4000000-0000-4000-8000-000000000014'::uuid,
       '4e73ce28a3fe032effea0049f8b2e2ba5e754f58b2520ad5aee81cc77728ef54'::text),
      ('a4000000-0000-4000-8000-000000000015'::uuid,
       '3e523fb92365cc5555dcda5b2a758fb2922171f346a40d31611dd8d7f747238a'::text),
      ('a4000000-0000-4000-8000-000000000016'::uuid,
       '9b787b94d00d4542f6f912d1b54b2f51cb26232572103c70a6ed2d230e20c5f0'::text)
  $$,
  'new templates are exact and every ranked-route predecessor keeps its reviewed bytes'
);

select results_eq(
  $$
    select id, schema_hash,
      pg_catalog.encode(extensions.digest(
        pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'
      ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000015'::uuid,
      'a4000000-0000-4000-8000-000000000016'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000015'::uuid,
       'bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc'::text,
       'bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc'::text),
      ('a4000000-0000-4000-8000-000000000016'::uuid,
       '422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9'::text,
       '422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9'::text)
  $$,
  'each company-first schema hash is pinned and recomputes from its stored schema'
);

select ok(
  (select pg_catalog.bool_and(
      pg_catalog.jsonb_array_length(output_schema_json #> '{$defs,route,anyOf}') = 3
      and output_schema_json #> '{$defs,route,anyOf}' @> '[{"properties":{"kind":{"enum":["filtered"],"type":"string"}}}]'::jsonb
      and output_schema_json #> '{$defs,route,anyOf}' @> '[{"properties":{"kind":{"enum":["ranked"],"type":"string"}}}]'::jsonb
      and output_schema_json #> '{$defs,route,anyOf}' @> '[{"properties":{"kind":{"enum":["company_cohort"],"type":"string"},"companyQuery":{"$ref":"#/$defs/company_cohort_query"}}}]'::jsonb
      and output_schema_json #> '{$defs,company_cohort_query,properties}' ?& array[
        'acquisitionStatus', 'companyDomains', 'companyLimit', 'companyNames',
        'headcountGrowth', 'headcountTotal', 'industries',
        'lastFundraiseBeforeMonths'
      ]
      and not (output_schema_json::text like '%crustdata_company_id%')
      and output_schema_json #> '{$defs,filters,properties,routes}'
        = '{"anyOf":[{"items":{"$ref":"#/$defs/route"},"maxItems":4,"minItems":1,"type":"array"},{"type":"null"}]}'::jsonb)
   from app.ai_prompt_versions
   where id in (
     'a4000000-0000-4000-8000-000000000015'::uuid,
     'a4000000-0000-4000-8000-000000000016'::uuid
   )),
  'every company-first schema offers a filtered, ranked or company_cohort route with a provider-neutral company query'
);

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions
   where id in (
       'a4000000-0000-4000-8000-000000000013'::uuid,
       'a4000000-0000-4000-8000-000000000014'::uuid
     )
     and pg_catalog.jsonb_array_length(output_schema_json #> '{$defs,route,anyOf}') = 2
     and not (output_schema_json #> '{$defs}' ? 'company_cohort_query')),
  2,
  'the ranked-route predecessors keep their reviewed schema without a company cohort route'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000013'::uuid,
      'a4000000-0000-4000-8000-000000000015'::uuid,
      'a4000000-0000-4000-8000-000000000014'::uuid,
      'a4000000-0000-4000-8000-000000000016'::uuid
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
  'generation V11/V12 and agent V7/V8 all select the Filters V3 pair'
);

select ok(
  (select pg_catalog.bool_and(
      pg_catalog.left(current_prompt.prompt_template,
        pg_catalog.length(previous_prompt.prompt_template))
        = previous_prompt.prompt_template
      and pg_catalog.length(current_prompt.prompt_template)
        > pg_catalog.length(previous_prompt.prompt_template)
      and pg_catalog.strpos(current_prompt.prompt_template, pairs.heading) > 0
      and pg_catalog.strpos(current_prompt.prompt_template, 'Company Brain item') > 0)
   from (values
     ('a4000000-0000-4000-8000-000000000015'::uuid,
      'a4000000-0000-4000-8000-000000000013'::uuid,
      '## Company-first routes amendment (v12)'::text),
     ('a4000000-0000-4000-8000-000000000016'::uuid,
      'a4000000-0000-4000-8000-000000000014'::uuid,
      '## Company-first routes amendment (v8)'::text)
   ) as pairs(current_id, previous_id, heading)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt
     on previous_prompt.id = pairs.previous_id),
  'every company-first prompt appends Company Brain grounded guidance to exact predecessor bytes'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-000000000015'::uuid$$,
  null,
  null,
  'the seeded V12 template cannot be rewritten in place'
);

select * from finish();
rollback;
