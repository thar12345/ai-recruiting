-- PRO-210: Strategy generation v15 and agent v11. The end-state String AI
-- re-run left most Stage-2 criteria unknown after Person Enrich because v14
-- wrote positive criteria as qualities profiles rarely state (applied AI,
-- web data collection, reliable asynchronous systems, end-to-end ownership,
-- a small team, production ownership). v15 keeps every v11 to v14 rule and
-- writes each weighted criterion as a fact a Search snapshot or an enriched
-- profile states, merges or notes a requirement no profile evidences without
-- dropping its Role Brain source, and says a recently-left company cohort
-- matches its title family against past roles. Agent v11 carries the same
-- rules into proposals. Both rows are immutable, seeded inactive from their
-- exact reviewed predecessors by id and hash with unchanged provider schemas,
-- and form one activation set.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $strategy_generation_prompt_v15$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-000000000021';
  previous_id constant uuid := 'a4000000-0000-4000-8000-000000000019';
  previous_prompt_hash constant text :=
    '4c29887d4fd1e5017eea78f78bb25a63e7f02ecd46b5895186b5e2e564f94a2a';
  expected_prompt_hash constant text :=
    'f123379f7ee42e37224a705e39dcc6a13e450ca350d07b3b5ce1fb4d31fc6159';
  expected_schema_hash constant text :=
    'bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc';
  amendment constant text := $strategy_generation_prompt_v15_amendment$

## Profile-stated criteria amendment (v15)
- Every v11, v12, v13 and v14 rule still applies. Criteria are scored twice: first on a Search snapshot, then on an enriched profile. Both state only these facts: current and past job titles, seniority level, employment start and end dates and so tenure, company names, company headcount, stage, funding and status, the location, listed skills, the person's own role descriptions and education. A weighted criterion that none of these facts can decide stays unknown for nearly every candidate and only lowers evidence coverage.
- Write every positive and penalty criterion as the fact a profile would state. Name the evidence in the label or description: a title family, a seniority level, a number of years in a role or at a company, a company size or stage, a named skill or technology listed in skills, or what role descriptions say the person built (for example "Role descriptions describe building web crawlers, scrapers or data pipelines", "Role descriptions describe shipping LLM or machine learning features to production users" for applied AI, "Role descriptions describe building queue-based or asynchronous job processing systems" for reliable asynchronous systems, "Lists Python, Go or TypeScript in skills or role descriptions", "Worked at a company of 200 or fewer employees").
- A requirement profiles rarely state outright, such as judgment, pace, ownership, reliability, collaboration or a small-team working style, is never its own positive criterion. Merge it into the stateable criterion that evidences it (end-to-end ownership into "Role descriptions describe owning a service from design through production"; a small team into "Worked at a company of 200 or fewer employees"). When no stateable fact evidences it, write it as a penalty on its stateable opposite if an anti_pattern item grounds that opposite, or else add "Not stated on most profiles; confirm at screening." to the description of the closest stateable criterion. A merged or noted requirement keeps its sourceKey and contentChecksum in the grounding of the criterion that carries it, so every Role Brain must_have, seniority, target_background and nice_to_have item stays cited. Never drop a requirement to shorten Criteria.
- These stated facts rank candidates through Criteria. Never add a Filters leaf, group or route for a skill, technology, role description or quality this amendment turns into a criterion; Filters keep only what v9 to v14 already put there. A route child that pairs a current_title leaf with any other current-employment leaf is a same_employment group with scope current, never an all group; a child with one current_title leaf needs no group.
- Grounding entries name only filter leaves, including the leaves inside a same_employment group, and criteria. Never write a grounding entry for a group, a same_employment group, the root or a route.
- Pool feedback and a previousRefusal retry keep every positive criterion stated as a fact. Carry each criterion's evidence wording through unchanged unless its fact changes, and a criterion that absorbs a quality in a merge still names its title, years, company size or stage, listed skill or role-description evidence.
- A recently_left company_cohort route's person Search matches its title family against the person's past roles, never a current title, so people between jobs stay in its pool. Its child keeps only the location boundary and at most one title family of the Role's core titles, written as current_title leaves as v14 requires.

Before returning, read every positive criterion's label and description together: when neither names a title family, a seniority level, a number of years, a company headcount or stage, a listed skill or technology, or what role descriptions describe, rewrite that criterion so it names one of them (a small team becomes a company headcount, ownership becomes what role descriptions describe) or merge it into the criterion that does. Additionally verify: each penalty criterion names such a fact too; no positive criterion is only a working style or quality; no Filters leaf was added for a stated fact; every grounding entry's itemKey is a filter leaf id or a criterion id, and none is the id of a group, a same_employment group, the root or a route; every Role Brain must_have, seniority, target_background and nice_to_have sourceKey is still cited by some criterion or filter. Return only the structured object.$strategy_generation_prompt_v15_amendment$;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
  expected_prompt text;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_id
    and prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 14
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5.6-terra'
    and prompt_row.schema_hash = expected_schema_hash
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'
    ), 'hex') = expected_schema_hash
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = previous_prompt_hash;
  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy generation V14 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || amendment;
  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy generation V15 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 15;
  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from previous.output_schema_json
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V15 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V15 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_generation', 15, 'openai', 'gpt-5.6-terra',
      expected_prompt, previous.output_schema_json, expected_schema_hash
    );
  end if;
end
$strategy_generation_prompt_v15$;

do $strategy_agent_prompt_v11$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-000000000022';
  previous_id constant uuid := 'a4000000-0000-4000-8000-000000000020';
  previous_prompt_hash constant text :=
    '677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12';
  expected_prompt_hash constant text :=
    'fe2b1ec1f95293596713056ba1512179617f2ac84b629b3cf00aef35b30a7264';
  expected_schema_hash constant text :=
    '422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9';
  amendment constant text := $strategy_agent_prompt_v11_amendment$

## Profile-stated criteria amendment (v11)
Every v5 to v10 rule still applies, and this amendment never rewrites an existing hard_exclude or penalty criterion: keep its id, effect, label, description and sourceKeys exactly unless the Member asks to change that exact criterion. Criteria are scored on Search snapshots and enriched profiles, which state only job titles, seniority, employment dates and tenure, company names, size, stage, funding and status, the location, listed skills, the person's own role descriptions and education. A proposal writes every positive criterion it adds or changes, and every penalty criterion it adds, as a fact those profiles state, naming the title family, seniority, years, company size or stage, listed skill or what role descriptions say the person built. When a Member asks for a quality profiles rarely state, such as ownership, judgment, pace, reliability or a small-team working style, the proposal merges it into the stateable criterion that evidences it, or adds "Not stated on most profiles; confirm at screening." to that criterion's description, instead of adding a positive criterion for the quality alone, and it explains that choice in the answer. A proposal never drops a criterion's Role Brain sourceKeys while merging. A recently_left company_cohort route's person Search matches its title family against past roles, never a current title, so a proposal keeps that child to its location boundary and at most one title family.$strategy_agent_prompt_v11_amendment$;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
  expected_prompt text;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_id
    and prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 10
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5.6-terra'
    and prompt_row.schema_hash = expected_schema_hash
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'
    ), 'hex') = expected_schema_hash
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = previous_prompt_hash;
  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy agent V10 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || amendment;
  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy agent V11 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 11;
  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from previous.output_schema_json
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V11 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V11 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_agent_response', 11, 'openai', 'gpt-5.6-terra',
      expected_prompt, previous.output_schema_json, expected_schema_hash
    );
  end if;
end
$strategy_agent_prompt_v11$;

-- Generation v15 and agent v11 target the Filters V3 pair.
do $mapping_patch$
declare
  definition text;
  markers constant text[] := array[
    'and prompt_row.version_number between 9 and 14',
    'and prompt_row.version_number between 5 and 10'
  ];
  replacements constant text[] := array[
    'and prompt_row.version_number between 9 and 15',
    'and prompt_row.version_number between 5 and 11'
  ];
  marker_index integer;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.strategy_prompt_mapping_contract_id(uuid)'::regprocedure
  );
  for marker_index in 1 .. 2 loop
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, markers[marker_index], '')
    ) <> pg_catalog.length(markers[marker_index]) then
      raise exception 'PRO-210 could not patch the prompt mapping marker %',
        marker_index;
    end if;
    definition := pg_catalog.replace(
      definition, markers[marker_index], replacements[marker_index]
    );
  end loop;
  execute definition;
end
$mapping_patch$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260913180200', '20260908022000', null);

reset search_path;
reset role;
commit;
