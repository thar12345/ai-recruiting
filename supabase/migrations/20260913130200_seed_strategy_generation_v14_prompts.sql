-- PRO-203: Strategy generation v14 and agent v10. The end-state String AI Run
-- lost a company cohort route's whole share because its person template
-- (region, five title anchors and a job function) matched no one once the
-- resolved companies narrowed it, and a pool-feedback regeneration was refused
-- because v13's 12-item cap and its rule against repeating a hard constraint
-- let it drop the only penalty that covered an anti-pattern. v14 keeps anti-
-- pattern coverage above every Criteria limit, returns poolEvidence's coverage
-- criteria, uses a refused attempt's closed code on a retry and keeps a
-- company_cohort child to its location boundary and one core title family.
-- Agent v10 carries the coverage and cohort template rules into proposals.
-- Both rows are immutable, seeded inactive from their exact reviewed
-- predecessors by id and hash with unchanged provider schemas, and form one
-- activation set.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $strategy_generation_prompt_v14$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-000000000019';
  previous_id constant uuid := 'a4000000-0000-4000-8000-000000000017';
  previous_prompt_hash constant text :=
    '6ac42eba097dcaf9bf9d64f727a421ed8172037c381e21d74b51eacf505e96e1';
  expected_prompt_hash constant text :=
    '4c29887d4fd1e5017eea78f78bb25a63e7f02ecd46b5895186b5e2e564f94a2a';
  expected_schema_hash constant text :=
    'bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc';
  amendment constant text := $strategy_generation_prompt_v14_amendment$

## Anti-pattern coverage, refusal and cohort template amendment (v14)
- Anti-pattern coverage outranks every Criteria limit. Every Role Brain anti_pattern item stays cited, with its exact sourceKey and contentChecksum, by the grounding of at least one hard_exclude or penalty criterion; a Filters hard constraint never replaces that criterion. A penalty criterion is often the only coverage for an anti-pattern hardConstraints cannot express, such as a background or a career pattern, so never merge it away or drop it. The 12-item Criteria limit applies to positive criteria only: merge positive prose criteria before changing any hard_exclude or penalty criterion, and the rule never to repeat a hard constraint's exclusion applies to positive criteria only.
- When poolEvidence lists coverageCriteria, return every one of those criteria with the same id, effect, label and description, grounded by the same sourceKeys. Pool feedback changes routes, their children and positive criteria, never anti-pattern coverage.
- When previousRefusal is present, an earlier output for this exact Strategy was refused by validation with that code. Keep every rule and repair exactly that cause: strategy_anti_pattern_coverage_invalid means an anti_pattern sourceKey had no hard_exclude or penalty criterion citing it; strategy_source_manifest_invalid means a grounding source did not copy an input sourceKey and its exact contentChecksum; strategy_route_query_ungrounded means a ranked query used a word no Brain item, Role title, Company name or filter literal carries; strategy_company_cohort_ungrounded means a company_cohort route named a company, domain or industry no Company Brain item states; any other code means a structural rule above was broken.
- A company_cohort route's child is only its person template. The resolved companies narrow it hard: a person must also have worked at one of at most a few dozen named companies within the recency window. Write that child as broad as the Role allows: the location boundary every route obeys and one current_title family of the Role's core titles, nothing else. Never put a job function, seniority, headcount, tenure, years-of-experience, skill or second title family leaf in a company_cohort child. hardConstraints still apply to it, and the criteria rank the people it finds.

Before returning, additionally verify: every Role Brain anti_pattern sourceKey appears in the grounding of a hard_exclude or penalty criterion; when poolEvidence lists coverageCriteria, each one is returned with its sourceKeys; and each company_cohort child holds only its location boundary and one current_title family. Return only the structured object.$strategy_generation_prompt_v14_amendment$;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
  expected_prompt text;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_id
    and prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 13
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
      message = 'The reviewed Strategy generation V13 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || amendment;
  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy generation V14 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 14;
  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from previous.output_schema_json
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V14 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V14 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_generation', 14, 'openai', 'gpt-5.6-terra',
      expected_prompt, previous.output_schema_json, expected_schema_hash
    );
  end if;
end
$strategy_generation_prompt_v14$;

do $strategy_agent_prompt_v10$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-000000000020';
  previous_id constant uuid := 'a4000000-0000-4000-8000-000000000018';
  previous_prompt_hash constant text :=
    '46d13babde426039cf8d20d61127fead7ed5fff1a58ae50e73bedae4e79db127';
  expected_prompt_hash constant text :=
    '677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12';
  expected_schema_hash constant text :=
    '422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9';
  amendment constant text := $strategy_agent_prompt_v10_amendment$

## Anti-pattern coverage and cohort template amendment (v10)
A proposal keeps every hard_exclude and penalty criterion that grounds a Role Brain anti_pattern item, with the same id, effect and sourceKeys, unless the Member asks to change that exact criterion; a Filters hard constraint never replaces it, and a Criteria limit never removes it. A proposal keeps each company_cohort route's child as its broad person template: the location boundary every route obeys and one current_title family of the Role's core titles, because the resolved companies already narrow it. When the Member asks a company_cohort route to find fewer or different people, change its companyQuery bounds, companyLimit or leftWithinMonths, or propose a separate route, and say which in the message; never add a job function, seniority, headcount, tenure, years-of-experience, skill or second title family leaf to that child. A strategy_item source cites only a Filters leaf or Criteria item whose block and itemKey the current Strategy version's sources list; a route, its childId and an all or any group are not items, so cite a route through its leaves.$strategy_agent_prompt_v10_amendment$;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
  expected_prompt text;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_id
    and prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 9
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
      message = 'The reviewed Strategy agent V9 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || amendment;
  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy agent V10 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 10;
  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from previous.output_schema_json
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V10 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V10 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_agent_response', 10, 'openai', 'gpt-5.6-terra',
      expected_prompt, previous.output_schema_json, expected_schema_hash
    );
  end if;
end
$strategy_agent_prompt_v10$;

-- Generation v14 and agent v10 target the Filters V3 pair.
do $mapping_patch$
declare
  definition text;
  markers constant text[] := array[
    'and prompt_row.version_number between 9 and 13',
    'and prompt_row.version_number between 5 and 9'
  ];
  replacements constant text[] := array[
    'and prompt_row.version_number between 9 and 14',
    'and prompt_row.version_number between 5 and 10'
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
      raise exception 'PRO-203 could not patch the prompt mapping marker %',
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
values ('20260913130200', '20260908022000', null);

reset search_path;
reset role;
commit;
