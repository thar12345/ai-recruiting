-- PRO-210: generation v15 and agent v11 are immutable, inactive, chained from
-- their exact predecessors by id and hash, keep their provider schemas and
-- target the Filters V3 pair.
begin;

select plan(7);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260913180200'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive PRO-210 prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select capability, version_number, id, provider, model_default,
      activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number = 15)
      or (capability = 'strategy_agent_response' and version_number = 11)
    order by capability
  $$,
  $$
    values
      ('strategy_agent_response'::text, 11::integer,
       'a4000000-0000-4000-8000-000000000022'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('strategy_generation'::text, 15::integer,
       'a4000000-0000-4000-8000-000000000021'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true)
  $$,
  'generation V15 and agent V11 are appended inactive and unretired'
);

select results_eq(
  $$
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000019'::uuid,
      'a4000000-0000-4000-8000-000000000020'::uuid,
      'a4000000-0000-4000-8000-000000000021'::uuid,
      'a4000000-0000-4000-8000-000000000022'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000019'::uuid,
       '4c29887d4fd1e5017eea78f78bb25a63e7f02ecd46b5895186b5e2e564f94a2a'::text),
      ('a4000000-0000-4000-8000-000000000020'::uuid,
       '677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12'::text),
      ('a4000000-0000-4000-8000-000000000021'::uuid,
       'f123379f7ee42e37224a705e39dcc6a13e450ca350d07b3b5ce1fb4d31fc6159'::text),
      ('a4000000-0000-4000-8000-000000000022'::uuid,
       'fe2b1ec1f95293596713056ba1512179617f2ac84b629b3cf00aef35b30a7264'::text)
  $$,
  'new templates are exact and their predecessors keep their reviewed bytes'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('a4000000-0000-4000-8000-000000000021'::uuid,
      'a4000000-0000-4000-8000-000000000019'::uuid,
      '## Profile-stated criteria amendment (v15)'::text),
     ('a4000000-0000-4000-8000-000000000022'::uuid,
      'a4000000-0000-4000-8000-000000000020'::uuid,
      '## Profile-stated criteria amendment (v11)'::text)
   ) as pairs(current_id, previous_id, heading)
   join app.ai_prompt_versions as current_prompt on current_prompt.id = pairs.current_id
   join app.ai_prompt_versions as previous_prompt on previous_prompt.id = pairs.previous_id
   where current_prompt.output_schema_json = previous_prompt.output_schema_json
     and current_prompt.schema_hash = previous_prompt.schema_hash
     and pg_catalog.left(current_prompt.prompt_template,
       pg_catalog.length(previous_prompt.prompt_template))
       = previous_prompt.prompt_template
     and pg_catalog.strpos(current_prompt.prompt_template, pairs.heading) > 0),
  2,
  'each PRO-210 prompt appends its amendment to exact predecessor bytes with the same schema'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000021'::uuid,
      'a4000000-0000-4000-8000-000000000022'::uuid
    )
    order by capability, version_number
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text)
  $$,
  'generation V15 and agent V11 select the Filters V3 pair'
);

select ok(
  (select pg_catalog.strpos(prompt_template, 'confirm at screening') > 0
    and pg_catalog.strpos(prompt_template, 'past roles') > 0
    and pg_catalog.strpos(prompt_template, 'Never drop a requirement') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-000000000021'::uuid),
  'generation V15 names the screening note, the past-role cohort match and the kept requirements'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-000000000021'::uuid$$,
  null,
  null,
  'the seeded V15 template cannot be rewritten in place'
);

select * from finish();
rollback;
