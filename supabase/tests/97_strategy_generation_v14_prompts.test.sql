-- PRO-203: generation v14 and agent v10 are immutable, inactive, chained from
-- their exact predecessors by id and hash, keep their provider schemas and
-- target the Filters V3 pair.
begin;

select plan(7);

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260913150200'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the inactive PRO-203 prompts preserve the runtime compatibility floor'
);

select results_eq(
  $$
    select capability, version_number, id, provider, model_default,
      activated_at is null, retired_at is null
    from app.ai_prompt_versions
    where (capability = 'strategy_generation' and version_number = 14)
      or (capability = 'strategy_agent_response' and version_number = 10)
    order by capability
  $$,
  $$
    values
      ('strategy_agent_response'::text, 10::integer,
       'a4000000-0000-4000-8000-000000000020'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true),
      ('strategy_generation'::text, 14::integer,
       'a4000000-0000-4000-8000-000000000019'::uuid, 'openai'::text,
       'gpt-5.6-terra'::text, true, true)
  $$,
  'generation V14 and agent V10 are appended inactive and unretired'
);

select results_eq(
  $$
    select id, pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'
    ), 'hex')
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000017'::uuid,
      'a4000000-0000-4000-8000-000000000018'::uuid,
      'a4000000-0000-4000-8000-000000000019'::uuid,
      'a4000000-0000-4000-8000-000000000020'::uuid
    )
    order by id
  $$,
  $$
    values
      ('a4000000-0000-4000-8000-000000000017'::uuid,
       '6ac42eba097dcaf9bf9d64f727a421ed8172037c381e21d74b51eacf505e96e1'::text),
      ('a4000000-0000-4000-8000-000000000018'::uuid,
       '46d13babde426039cf8d20d61127fead7ed5fff1a58ae50e73bedae4e79db127'::text),
      ('a4000000-0000-4000-8000-000000000019'::uuid,
       '4c29887d4fd1e5017eea78f78bb25a63e7f02ecd46b5895186b5e2e564f94a2a'::text),
      ('a4000000-0000-4000-8000-000000000020'::uuid,
       '677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12'::text)
  $$,
  'new templates are exact and their predecessors keep their reviewed bytes'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('a4000000-0000-4000-8000-000000000019'::uuid,
      'a4000000-0000-4000-8000-000000000017'::uuid,
      '## Anti-pattern coverage, refusal and cohort template amendment (v14)'::text),
     ('a4000000-0000-4000-8000-000000000020'::uuid,
      'a4000000-0000-4000-8000-000000000018'::uuid,
      '## Anti-pattern coverage and cohort template amendment (v10)'::text)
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
  'each PRO-203 prompt appends its amendment to exact predecessor bytes with the same schema'
);

select results_eq(
  $$
    select private.strategy_prompt_mapping_contract_id(id)
    from app.ai_prompt_versions
    where id in (
      'a4000000-0000-4000-8000-000000000019'::uuid,
      'a4000000-0000-4000-8000-000000000020'::uuid
    )
    order by capability, version_number
  $$,
  $$
    values
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text),
      ('crust-person-search-2025-11-01.strategy-filters-v3'::text)
  $$,
  'generation V14 and agent V10 select the Filters V3 pair'
);

select ok(
  (select pg_catalog.strpos(prompt_template, 'coverageCriteria') > 0
    and pg_catalog.strpos(prompt_template, 'previousRefusal') > 0
    and pg_catalog.strpos(prompt_template,
      'strategy_anti_pattern_coverage_invalid') > 0
   from app.ai_prompt_versions
   where id = 'a4000000-0000-4000-8000-000000000019'::uuid),
  'generation V14 names the coverage criteria, the previous refusal and its closed codes'
);

select throws_ok(
  $$update app.ai_prompt_versions set prompt_template = prompt_template || ' '
    where id = 'a4000000-0000-4000-8000-000000000019'::uuid$$,
  null,
  null,
  'the seeded V14 template cannot be rewritten in place'
);

select * from finish();
rollback;
