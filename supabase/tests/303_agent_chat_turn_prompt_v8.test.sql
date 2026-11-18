-- PRO-595: agent chat prompt version 8 is seeded inactive beside versions 1 to 7.
-- The row, its transport (provider, model, effort and output schema, unchanged
-- from version 7), the reviewed template, the one paragraph it adds to
-- version 7's, the unique version number and the data-only revision.
begin;

select plan(15);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  1::bigint,
  'agent_chat_turn has exactly one version 8');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  'd1000000-0000-4000-8000-000000000008'::uuid,
  'version 8 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  'version 8 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4, 5, 6, 7, 8)
      and activated_at is not null),
  'no migration activates version 2, 3, 4, 5, 6, 7 or 8');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 8 uses version 7''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 8 keeps version 7''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 8 keeps version 7''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  '15ddcf5a871b17079ab1943e48564517dfec114a838f8a2c6b76a5e26e5df435',
  'the version 8 template is the reviewed text');

select ok(
  (select prompt_template like '%When the Member asks to add or create a Company: search Companies first with companies_search.%'
      and prompt_template like '%If a Company of that name exists, focus it with focus_set and say so instead of creating another.%'
      and prompt_template like '%If they gave none, look the name up once with company_lookup and use the domain it returns.%'
      and prompt_template like '%If the lookup is unavailable, fails or returns no domain, ask for the website.%'
      and prompt_template like '%If more than one result has that name, ask which company they mean or for its website. In each of those cases propose nothing and stop.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  'version 8 searches first, researches the website once and asks when it is missing or ambiguous');

select ok(
  (select prompt_template like '%ask whether the client''s signed agreement allows Provena to use its hiring decisions to train models, and stop; never assume allowed.%'
      and prompt_template like '%Propose denied when they say no or do not know, and say it can be changed on the Company page.%'
      and prompt_template like '%call companies_create once.%'
      and prompt_template like '%never say it was created, and do not call it again for the same Company.%'
      and prompt_template like '%If it refuses because a Company of that name already exists, say so and offer to focus it.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  'version 8 asks the training question, proposes once and never says the Company was created');

select is(
  (select pg_catalog.replace(
      prompt_template,
      $para$When the Member asks to add or create a Company: search Companies first with companies_search. If a Company of that name exists, focus it with focus_set and say so instead of creating another. Use the website the Member gave. If they gave none, look the name up once with company_lookup and use the domain it returns. If the lookup is unavailable, fails or returns no domain, ask for the website. If more than one result has that name, ask which company they mean or for its website. In each of those cases propose nothing and stop. Unless they have already said it, ask whether the client's signed agreement allows Provena to use its hiring decisions to train models, and stop; never assume allowed. Propose denied when they say no or do not know, and say it can be changed on the Company page. Once you have the name, the website (or the Member's choice of none) and the training answer, call companies_create once. Say the card must be confirmed before the Company is created and its research starts, never say it was created, and do not call it again for the same Company. If it refuses because a Company of that name already exists, say so and offer to focus it.$para$ || E'\n\n',
      '')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  (select prompt_template from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 8 is version 7 plus the Company creation paragraph');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'e6ae88209ab8ae6d88028c81519638dec284150f7dabfd551ca63489d7f86011',
  'version 7 keeps its reviewed template');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000030053'::uuid, capability, 8,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 8 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261116101600'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261116101600'),
  1::bigint,
  'the revision row is recorded once');

select * from finish();
rollback;
