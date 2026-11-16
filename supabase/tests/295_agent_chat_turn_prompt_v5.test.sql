-- PRO-589: agent chat prompt version 5 is seeded inactive beside versions 1 to 4.
-- The row, its transport (provider, model, effort and output schema, unchanged
-- from version 4), the reviewed template, the unique version number and the
-- data-only revision.
begin;

select plan(18);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  1::bigint,
  'agent_chat_turn has exactly one version 5');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'd1000000-0000-4000-8000-000000000005'::uuid,
  'version 5 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 5 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4, 5)
      and activated_at is not null),
  'no migration activates version 2, 3, 4 or 5');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'version 5 uses version 4''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'version 5 keeps version 4''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  'version 5 keeps version 4''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'c10a7a161518ecdf6818188a9a9d88ccefa616faea5f93cc4ac499867503d7c9',
  'the version 5 template is the reviewed text');

select ok(
  (select prompt_template like '%call it once with three things only%'
      and prompt_template like '%then stop and do not call the tool again%'
      and prompt_template like '%a draft Role cannot be searched from chat yet%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 5 keeps the search tool paragraphs of version 3');

select ok(
  (select prompt_template like '%When the Member asks for more of the same%'
      and prompt_template like '%never call the search tool to get more of the same%'
      and prompt_template like '%When the Member asks you to refine the search%'
      and prompt_template like '%Never apply feedback from an earlier search again%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 5 keeps the find more and revision paragraphs of version 4');

select ok(
  (select prompt_template like '%propose the batch with the decisions tool, once, for the newest pack of the search%'
      and prompt_template like '%You never decide on a candidate yourself%'
      and prompt_template like '%exactly one catalogue reason, never a reason of your own%'
      and prompt_template like '%Never select on an age, a generation, a gender or any protected attribute%'
      and prompt_template like '%never say that candidates were approved or rejected%'
      and prompt_template like '%a superseded pack means a newer pack of this search%'
      and prompt_template like '%suggest opening the pack panel%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 5 carries the decisions paragraphs');

select ok(
  (select prompt_template like '%call only a read tool again%'
      and prompt_template like '%Never repeat a write, a spend or a proposal because a result was shown as a stub%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 5 refreshes a stubbed result with a read tool and never repeats a write, spend or proposal');

select ok(
  (select prompt_template like '%Before any search, build the search brief%'
      and prompt_template like '%exactly one question per turn%'
      and prompt_template like '%never put an age, a generation or a gender%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 5 keeps the brief rules');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 4),
  '474694e16f14bcb59b317835f31433687f3072cde1cd5e60671a2e02ea1b8279',
  'version 4 keeps its reviewed template');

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
    select '00000000-0000-4000-8000-000000029551'::uuid, capability, 5,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 5 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261116101000'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261116101000'),
  1::bigint,
  'the revision row is recorded once');

select * from finish();
rollback;
