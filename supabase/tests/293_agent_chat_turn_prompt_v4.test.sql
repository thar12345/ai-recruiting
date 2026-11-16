-- PRO-588: agent chat prompt version 4 is seeded inactive beside versions 1 to 3.
-- The row, its transport (provider, model, effort and output schema, unchanged
-- from version 2, and so from version 3), the reviewed template, the unique
-- version number and the data-only revision.
begin;

select plan(17);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  1::bigint,
  'agent_chat_turn has exactly one version 4');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'd1000000-0000-4000-8000-000000000004'::uuid,
  'version 4 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'version 4 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4)
      and activated_at is not null),
  'no migration activates version 2, 3 or 4');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  'version 4 uses version 2''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  'version 4 keeps version 2''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  'version 4 keeps version 2''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  '474694e16f14bcb59b317835f31433687f3072cde1cd5e60671a2e02ea1b8279',
  'the version 4 template is the reviewed text');

select ok(
  (select prompt_template like '%call it once with three things only%'
      and prompt_template like '%at most 240 characters%'
      and prompt_template like '%code builds every requirement from the brief%'
      and prompt_template like '%then stop and do not call the tool again%'
      and prompt_template like '%a draft Role cannot be searched from chat yet%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'version 4 carries the search tool paragraphs');

select ok(
  (select prompt_template like '%Before any search, build the search brief%'
      and prompt_template like '%exactly one question per turn%'
      and prompt_template like '%never put an age, a generation or a gender%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'version 4 keeps the brief rules');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  '85c2a004d105bc5af0e6a7be706d41451c019332ce53a3c738b5210fd1f37d6e',
  'version 2 keeps its reviewed template');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1),
  '1c95ccb3880cbf790323352fbc7c0430a7d604d66f30c58f36dfd7c92873fe2c',
  'version 1 keeps its reviewed template');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 3),
  'd553f00074c08f5bd62698ac4154f17a35a4a0970e21b50b8a281ad2ac3016d5',
  'version 3 keeps its reviewed template');

select ok(
  (select prompt_template like '%When the Member asks for more of the same%'
      and prompt_template like '%never call the search tool to get more of the same%'
      and prompt_template like '%Never say it started.%'
      and prompt_template like '%offer a new search for the same brief with different web searches%'
      and prompt_template like '%When the Member asks you to refine the search%'
      and prompt_template like '%decisions the Member confirmed in bulk are counted apart%'
      and prompt_template like '%Never apply feedback from an earlier search again%'
      and prompt_template like '%Answer in plain text.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'version 4 carries the find more and revision paragraphs, before the closing one');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000029351'::uuid, capability, 4,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 4 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261116100800'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261116100800'),
  1::bigint,
  'the revision row is recorded once');

select * from finish();
rollback;
