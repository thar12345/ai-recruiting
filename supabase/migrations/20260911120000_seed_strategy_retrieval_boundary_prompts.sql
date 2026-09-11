-- A5-16: retrieval-boundary Strategy prompts. Both rows are immutable, seeded
-- inactive from their exact reviewed predecessors, and keep Filters V2 schemas.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $strategy_generation_prompt_v8$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-00000000000d';
  expected_prompt_hash constant text :=
    '5f4c7dd800529921a01b2558709985cbd99578305923294d9c9dfa9c56cddfab';
  -- Each earlier sentence must occur exactly once in the reviewed V7 bytes.
  replacements constant text[] := array[
    [$r1_old$Optimize for recall within genuine eligibility requirements, while keeping an occupational anchor so unrelated professions do not enter the pool. Do not optimize for the fewest output items or the most restrictive query.$r1_old$,
     $r1_new$Optimize for recall inside a bounded, eligible pool, and keep an occupational anchor so unrelated professions do not enter it. A Sourcing Run retrieves only the first few hundred profiles of the matching pool in provider order, so a pool of millions is a retrieval failure rather than recall: almost everyone in it would never be read. Every route must carry the firm location boundary, a current-role occupational anchor and the exclusions the Role Brain anti-patterns require; never emit an unbounded route.$r1_new$],
    [$r2_old$Few filters are not inherently safer or better.$r2_old$,
     $r2_new$Few filters are not inherently safer or better, and neither are few firm constraints: a route without its eligibility boundary returns an arbitrary slice of an enormous pool.$r2_new$],
    [$r3_old$Seniority usually belongs in Criteria: do not require the target level to appear verbatim in a candidate's current title unless the Brain explicitly requires that title.$r3_old$,
     $r3_new$Express seniority through searchable proxies as well as Criteria. For an individual-contributor role, exclude current titles that signal a founder, executive or people-management track, such as Founder, Co-Founder, CEO, CTO, Chief, VP, Director and Head of, unless the Brain wants those people; add current-role tenure or current company headcount bounds only when the Brain states them; and offer level-bearing title families such as Senior Software Engineer beside the plain family rather than instead of it. Still assess level in Criteria, and never require the target level to appear verbatim in a current title unless the Brain explicitly requires that title.$r3_new$],
    [$r4_old$Put genuine non-negotiable eligibility in hardConstraints, outside the root alternatives, so every route obeys it.$r4_old$,
     $r4_new$Put genuine non-negotiable eligibility in hardConstraints, outside the root alternatives, so every route obeys it. A covered Role Brain location_rule is eligibility, not a preference: express it in hardConstraints as a person_region or person_city set, or as a person_location radius only when the Brain grounds both its centre and its distance. When the Brain also accepts relocation, relocation never removes the boundary: keep the local area inside each core route, add exactly one separate relocation route bounded by the widest region the Brain supports and a stricter current-role anchor, and leave no route without a location boundary.$r4_new$],
    [$r5_old$Use current_title when current occupation matters. Use any_title when relevant experience can be current or past, including people between roles.$r5_old$,
     $r5_new$For an individual-contributor role the occupational anchor is current_title, because past titles admit people who have since become founders, executives or managers. Use any_title only inside a route that also constrains the present, for example beside current-title exclusions for founder, executive and management titles, which also keeps people between roles discoverable.$r5_new$],
    [$r6_old$Prefer a penalty for qualitative concerns; reserve hard exclusion for an explicit absolute requirement expressible in Filters.$r6_old$,
     $r6_new$A founder, executive or people-management anti-pattern is expressible in Filters: add current_title and headline exclude leaves with phrase match to hardConstraints and link them to a hard_exclude criterion grounded to that anti-pattern. Use a penalty only for a concern the Filters schema cannot express.$r6_new$],
    [$r7_old$- A Canada-wide staff-level software product role with flexible company size and a preferred web stack: require Canada, then admit alternative Software Engineer, Software Developer, or Product Engineer title families. Staff is assessed through scope and technical influence in Criteria, not a lone Staff title filter. Add a grounded alternative description route if it captures software-product builders with unconventional titles. Rank end-to-end ownership, system design, independent written collaboration, relevant product/domain experience, and preferred technologies; keep flexible size and technologies out of mandatory filters. A Principal Software Engineer and a Senior Software Developer remain discoverable; a Chief of Staff without software evidence does not enter merely because Staff appears in the title.$r7_old$,
     $r7_new$- A New York City senior individual-contributor software engineering role whose Brain requires the New York City area or willingness to relocate, with anti-patterns against people managers and founders: in hardConstraints, require the United States and exclude current titles and headlines containing Founder, Co-Founder, CEO, CTO, Chief, VP, Director or Head of, each exclusion linked to a hard_exclude criterion grounded to those anti-patterns. Under any, give a core route that requires the grounded area (a New York, New Jersey and Connecticut person_region set, or a grounded New York City radius) together with Software Engineer, Senior Software Engineer, Staff Software Engineer and Software Developer current_title families, and one relocation route that keeps the United States boundary and requires the stricter Senior or Staff Software Engineer current_title families. Assess level, ownership and stack in Criteria. A Senior Software Engineer in Brooklyn is discoverable; the CTO of a four-person startup and a software engineer in Bangalore are not.$r7_new$]
  ];
  amendment constant text := $v8_amendment$

## Retrieval boundary amendment (v8)
A Sourcing Run reads only the first few hundred profiles of the pool the Filters define and cannot read the rest, so recall means keeping qualified people inside a bounded pool, never maximizing the pool. A location boundary kept inside every root route because the Brain accepts relocation is the one permitted exception to keeping firm constraints outside the occupational alternatives. This amendment controls where an earlier instruction could be read otherwise.

Before returning, additionally verify: a covered Role Brain location_rule is a location boundary that every route obeys, in hardConstraints or inside every root route; every root route anchors the present occupation with current_title, or pairs any_title with a present-tense constraint; each founder, executive or people-management anti-pattern is a current_title or headline exclusion in hardConstraints linked to a hard_exclude criterion, with penalties kept for what Filters cannot express; seniority has the searchable proxies the Brain supports and is still assessed in Criteria; and no route could plausibly match millions of people, such as a title-only route without a location boundary or a past-title route without a present constraint. Never estimate a pool size or claim that a provider check or Search ran. Return only the structured object.$v8_amendment$;
  expected_prompt text;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
  replacement_index integer;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a4000000-0000-4000-8000-00000000000b'::uuid
    and prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 7
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5.6-terra'
    and prompt_row.schema_hash =
      '6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2'
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = 'f9d62d9369a97224beb6d1962926f40ae3bfe4dc447b456de2b1435dd410bd3c';

  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy generation V7 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template;
  for replacement_index in 1..pg_catalog.array_length(replacements, 1) loop
    if pg_catalog.length(expected_prompt) - pg_catalog.length(pg_catalog.replace(
      expected_prompt, replacements[replacement_index][1], ''
    )) <> pg_catalog.length(replacements[replacement_index][1]) then
      raise exception using errcode = '23514',
        message = 'A Strategy generation V8 replacement did not match exactly once.';
    end if;
    expected_prompt := pg_catalog.replace(
      expected_prompt,
      replacements[replacement_index][1],
      replacements[replacement_index][2]
    );
  end loop;
  expected_prompt := expected_prompt || amendment;

  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy generation V8 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 8;

  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from previous.output_schema_json
      or existing.schema_hash is distinct from previous.schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V8 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V8 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_generation', 8, 'openai', 'gpt-5.6-terra',
      expected_prompt, previous.output_schema_json, previous.schema_hash
    );
  end if;
end
$strategy_generation_prompt_v8$;

do $strategy_agent_prompt_v4$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-00000000000e';
  expected_prompt_hash constant text :=
    'c0bf56949b7b675a893b39da16efbb231df12987a946c02f5eb18039b687bd66';
  expected_prompt text;
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a4000000-0000-4000-8000-00000000000c'::uuid
    and prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 3
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5.6-terra'
    and prompt_row.schema_hash =
      '08c27672ae3edb980b29990ce3c49e1010d4c037638e13e4eb46e297b0030d20'
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = 'a962d79a4e473d017cc5fa6e605afb7ff22260378c34b58d60fdc4e43e2e8636';

  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy agent V3 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || $v4_amendment$

## Retrieval boundary amendment (v4)
A Sourcing Run retrieves only the first few hundred profiles of the pool a Strategy's Filters define, so an unbounded pool returns an arbitrary slice rather than better recall. When you propose a Filters change or explain retrieval, keep a covered Role Brain location_rule as a location boundary that every route obeys, in hardConstraints or inside every root route, and never remove it because relocation is acceptable: add one separately bounded relocation route instead. Anchor individual-contributor routes on current_title and use any_title only beside a present-tense constraint. Represent founder, executive and people-management anti-patterns as current_title or headline exclusions in hardConstraints linked to hard_exclude criteria, keeping penalties for concerns Filters cannot express. Express seniority with the searchable proxies the Brain supports while still assessing level in Criteria.

If a Member asks to remove a location boundary or one of those exclusions, push back and explain that the pool would become unbounded before proposing any change. Never estimate a pool size or claim that a provider check or Search ran. This amendment controls if an earlier instruction could be read otherwise. Follow the supplied JSON Schema exactly and return only the structured object.$v4_amendment$;

  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy agent V4 prompt hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 4;

  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from previous.output_schema_json
      or existing.schema_hash is distinct from previous.schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V4 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V4 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_agent_response', 4, 'openai', 'gpt-5.6-terra',
      expected_prompt, previous.output_schema_json, previous.schema_hash
    );
  end if;
end
$strategy_agent_prompt_v4$;

-- V8 and V4 keep the Filters V2 schema, so they select the existing V2 pair.
create or replace function private.strategy_prompt_mapping_contract_id(
  p_prompt_version_id uuid
)
returns text
language sql
stable
parallel safe
set search_path = ''
as $function$
  select case
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.provider = 'testkit'
      and prompt_row.model_default = 'strategy-generator-fake'
      and prompt_row.prompt_template in (
        'Synthetic local-only Strategy prompt.',
        'Synthetic browser-only Strategy prompt.'
      )
      and prompt_row.schema_hash =
        'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.provider = 'testkit'
      and prompt_row.model_default = 'strategy-agent-fake'
      and prompt_row.prompt_template in (
        'Synthetic local-only Strategy agent prompt.',
        'Synthetic browser-only Strategy agent prompt.'
      )
      and prompt_row.schema_hash =
        'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.version_number between 1 and 6
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.version_number between 7 and 8
      then 'crust-person-search-2025-11-01.strategy-filters-v2'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.version_number between 1 and 2
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.version_number between 3 and 4
      then 'crust-person-search-2025-11-01.strategy-filters-v2'
    else null
  end
  from app.ai_prompt_versions prompt_row
  where prompt_row.id = p_prompt_version_id
$function$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260911120000', '20260908022000', null);

reset search_path;
reset role;
commit;
