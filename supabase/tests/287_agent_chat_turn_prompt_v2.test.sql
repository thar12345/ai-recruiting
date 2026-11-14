-- PRO-585: agent chat prompt version 2 is seeded inactive beside version 1. The
-- row, its unchanged transport (provider, model, effort and output schema), the
-- reviewed template, the unique version number and the data-only revision.
begin;

select plan(14);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  1::bigint,
  'agent_chat_turn has exactly one version 2');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  'd1000000-0000-4000-8000-000000000002'::uuid,
  'version 2 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  'version 2 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2
      and activated_at is not null),
  'no migration activates version 2');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1),
  'version 2 uses version 1''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1),
  'version 2 keeps version 1''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1),
  'version 2 keeps version 1''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  '85c2a004d105bc5af0e6a7be706d41451c019332ce53a3c738b5210fd1f37d6e',
  'the version 2 template is the reviewed text');

select ok(
  (select prompt_template like '%Before any search, build the search brief%'
      and prompt_template like '%exactly one question per turn%'
      and prompt_template like '%never put an age, a generation or a gender%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  'version 2 carries the brief rules');

select ok(
  (select prompt_template not like '%cannot start searches%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 2),
  'version 2 no longer says the agent can only read');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1),
  '1c95ccb3880cbf790323352fbc7c0430a7d604d66f30c58f36dfd7c92873fe2c',
  'version 1 keeps its reviewed template');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000028751'::uuid, capability, 2,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 2 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261114100200'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261114100200'),
  1::bigint,
  'the revision row is recorded once');

select ok(
  (select pg_catalog.max(revision) = '20261114100200' from app.schema_revisions),
  'the prompt revision is the head');

select * from finish();
rollback;
