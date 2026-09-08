begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $strategy_generation_prompt_v7$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-00000000000b';
  expected_prompt text;
  expected_schema jsonb;
  expected_prompt_hash constant text :=
    'f9d62d9369a97224beb6d1962926f40ae3bfe4dc447b456de2b1435dd410bd3c';
  expected_schema_hash constant text :=
    '6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2';
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a4000000-0000-4000-8000-00000000000a'::uuid
    and prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 6
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5.6-terra'
    and prompt_row.schema_hash =
      'a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf'
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = '612a76b2779bcdca5e3d580536c0a2c6304473311b03cb4f62e33dc5ada763d6';

  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy generation V6 prompt is unavailable.';
  end if;

  expected_prompt := pg_catalog.replace(
    pg_catalog.replace(
      previous.prompt_template,
      'Return one Strategy Generation Output V1 object in the supplied schema.',
      'Return one Strategy Generation Output V2 contract object in the supplied schema.'
    ),
    'Use schemaVersion 1 throughout.',
    'Use schemaVersion 1 for the generation envelope, Criteria and grounding, and schemaVersion 2 for Filters.'
  ) || $v7_amendment$

## Filters V2 correlation and capability amendment
The supplied capabilityContext is an exact pinned observation for the later Crust execution target. It changes evidence expectations, not the supported recruiting meaning of Filters V2. A denied, missing, stale or unknown Search response field means candidate evidence may be unavailable after retrieval; it does not prove that a candidate lacks the fact and must not delete a valid title, current-role-description, profile-summary or skill route. Endpoint availability affects later execution readiness, not Strategy design. Autocomplete support is a later exact-value check: a missing or different suggestion never authorizes silently replacing or removing a Brain-grounded literal. Use only the target Filters schema and mapping named by capabilityContext, and never claim that an account check or Search ran.

Filters V2 classifies current_role_description as a current-employment field. Whenever one all requirement combines current title, current company, current role description, current company headcount, current-role tenure or primary-role status, place those positive predicates inside one same_employment wrapper with scope current so one current job must satisfy them. This includes description-based occupational routes anchored by a current title or company. Never allow the title from one concurrent current job and the description or company from another to satisfy one route. Keep separate occupational alternatives below any, and give each correlated route its own complete same-employment group. Apply the existing matching-scope rule to past and any employment fields.

Preserve the V6 recall policy: broad conventional title and adjacent-background alternatives remain distinct, every non-title route retains a grounded occupational anchor, and every firm constraint stays outside the occupational alternatives so it applies to every route. Keep desirable technologies, flexible company size or stage, and qualitative preferences in positive Criteria unless the Brain explicitly makes them firm. Preserve complete material positive criteria and cover every Role Brain anti-pattern with a penalty or an exactly linked hard exclusion. Thin, denied or missing description, summary or skills evidence is unknown rather than negative evidence; do not delete otherwise valid routes or pad a sparse input with invented facts.

Before returning, additionally verify that every current title, company and description conjunction binds to one job; every OR route obeys every firm constraint; missing response evidence did not erase a valid route; preferred technologies and flexible company size remain ranking considerations unless explicitly firm; and all material positive requirements and anti-patterns remain represented. Return only the structured object.$v7_amendment$;

  expected_schema := pg_catalog.jsonb_set(
    pg_catalog.jsonb_set(
      pg_catalog.jsonb_set(
        previous.output_schema_json,
        array[
          '$defs', 'employment_leaf', 'anyOf', '0', 'properties',
          'field', 'enum'
        ]::text[],
        '["current_title","past_title","any_title","current_role_description"]'::jsonb,
        false
      ),
      array[
        '$defs', 'filters', 'properties', 'schemaVersion', '$ref'
      ]::text[],
      '"#/$defs/filters_schema_version_v2"'::jsonb,
      false
    ),
    array['$defs', 'filters_schema_version_v2']::text[],
    '{"enum":[2],"type":"integer"}'::jsonb,
    true
  );

  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy generation V7 prompt hash changed.';
  end if;
  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_schema::text, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_schema_hash then
    raise exception using errcode = '23514',
      message = 'Strategy generation V7 schema hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.version_number = 7;

  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from expected_schema
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V7 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy generation V7 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_generation', 7, 'openai', 'gpt-5.6-terra',
      expected_prompt, expected_schema, expected_schema_hash
    );
  end if;
end
$strategy_generation_prompt_v7$;

do $strategy_agent_prompt_v3$
declare
  prompt_id constant uuid := 'a4000000-0000-4000-8000-00000000000c';
  expected_prompt text;
  expected_schema jsonb;
  expected_prompt_hash constant text :=
    'a962d79a4e473d017cc5fa6e605afb7ff22260378c34b58d60fdc4e43e2e8636';
  expected_schema_hash constant text :=
    '08c27672ae3edb980b29990ce3c49e1010d4c037638e13e4eb46e297b0030d20';
  previous app.ai_prompt_versions%rowtype;
  existing app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into previous
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a4000000-0000-4000-8000-000000000007'::uuid
    and prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 2
    and prompt_row.provider = 'openai'
    and prompt_row.model_default = 'gpt-5.6-terra'
    and prompt_row.schema_hash =
      'a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395'
    and pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
    ), 'hex') = '4aae4adafd570c893069a8c8eeaacda05b946136b585f582834bd43b6a3e46ee';

  if previous.id is null then
    raise exception using errcode = '23514',
      message = 'The reviewed Strategy agent V2 prompt is unavailable.';
  end if;

  expected_prompt := previous.prompt_template || $v3_amendment$

## Filters V2 correlation and capability amendment
The complete business-data envelope includes the pinned capabilityContext for the later Crust target. It changes expected candidate evidence, not the recruiting meaning of a Strategy. A denied, unavailable, missing, stale or unknown description, summary or skills response field must not cause you to delete a valid route, claim that candidates lack the fact or substitute a different literal. Endpoint availability affects later execution readiness only. Autocomplete support permits a later exact-value check; it does not authorize rewriting a Brain-grounded value. Never claim that a provider check or Search ran.

Every changed Filters after-state must use Filters schemaVersion 2. Filters V2 makes current_role_description a current-employment predicate. Whenever an all route combines current title, company, description, headcount, tenure or primary-role status, put the positive predicates in one same_employment group with scope current so a single concurrent job satisfies them. Do not let a title from one current role combine with a description or company from another. Preserve equivalent past and any scope correlation. Keep genuine firm constraints outside occupational alternatives so every OR route obeys them. Preserve broad conventional title and adjacent-background alternatives unless the Member explicitly and validly changes them. Keep desirable technologies, flexible company size or stage, and qualitative preferences in positive Criteria unless the Brain makes them firm. Preserve complete material positive criteria and represent every Role Brain anti-pattern as a penalty or an exactly linked hard exclusion.

For a Filters change or explicit compatibility repair, return the complete Filters V2 after-state. Never silently reinterpret or rewrite a legacy Filters V1 Strategy during an explanation or Criteria-only request. A V1-to-V2 compatibility proposal must be visible as a Filters change, preserve all unaffected meanings and exact values, correlate current role descriptions with their title and company route, and state that the result still needs human confirmation and ordinary approval. Do not drop thin or denied-evidence routes merely to make the tree smaller.

Before returning a proposal, verify that every occupational alternative remains genuinely relevant, every firm constraint applies across every route, every current-employment conjunction binds title, company and description to one job, preferred technologies and flexible company size remain ranking considerations unless explicitly firm, positive requirements and every anti-pattern remain covered, and unavailable response evidence is described as unknown rather than absent. This amendment controls if an earlier instruction could be read otherwise. Follow the supplied JSON Schema exactly and return only the structured object.$v3_amendment$;

  expected_schema := pg_catalog.jsonb_set(
    pg_catalog.jsonb_set(
      pg_catalog.jsonb_set(
        previous.output_schema_json,
        array[
          '$defs', 'employment_leaf', 'anyOf', '0', 'properties',
          'field', 'enum'
        ]::text[],
        '["current_title","past_title","any_title","current_role_description"]'::jsonb,
        false
      ),
      array[
        '$defs', 'filters', 'properties', 'schemaVersion', '$ref'
      ]::text[],
      '"#/$defs/filters_schema_version_v2"'::jsonb,
      false
    ),
    array['$defs', 'filters_schema_version_v2']::text[],
    '{"enum":[2],"type":"integer"}'::jsonb,
    true
  );

  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_prompt_hash then
    raise exception using errcode = '23514',
      message = 'Strategy agent V3 prompt hash changed.';
  end if;
  if pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(expected_schema::text, 'UTF8'), 'sha256'
  ), 'hex') is distinct from expected_schema_hash then
    raise exception using errcode = '23514',
      message = 'Strategy agent V3 schema hash changed.';
  end if;

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.version_number = 3;

  if existing.id is not null then
    if existing.id is distinct from prompt_id
      or existing.provider is distinct from 'openai'
      or existing.model_default is distinct from 'gpt-5.6-terra'
      or existing.prompt_template is distinct from expected_prompt
      or existing.output_schema_json is distinct from expected_schema
      or existing.schema_hash is distinct from expected_schema_hash then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V3 prompt conflicts.';
    end if;
  else
    if exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = prompt_id
    ) then
      raise exception using errcode = '23514',
        message = 'The reviewed Strategy agent V3 prompt ID is already in use.';
    end if;
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash
    ) values (
      prompt_id, 'strategy_agent_response', 3, 'openai', 'gpt-5.6-terra',
      expected_prompt, expected_schema, expected_schema_hash
    );
  end if;
end
$strategy_agent_prompt_v3$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260908094853', '20260908094100', null);

reset search_path;
reset role;
commit;
