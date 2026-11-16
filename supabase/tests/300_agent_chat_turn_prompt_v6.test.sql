-- PRO-597: agent chat prompt version 6 is seeded inactive beside versions 1 to 5.
-- The row, its transport (provider, model, effort and output schema, unchanged
-- from version 5), the reviewed template, the unique version number and the
-- data-only revision.
begin;

select plan(14);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  1::bigint,
  'agent_chat_turn has exactly one version 6');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  'd1000000-0000-4000-8000-000000000006'::uuid,
  'version 6 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  'version 6 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4, 5, 6)
      and activated_at is not null),
  'no migration activates version 2, 3, 4, 5 or 6');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 6 uses version 5''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 6 keeps version 5''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'version 6 keeps version 5''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  '744cfc3fa726c2142de7a142ae72637abd77c50872bc438f2c352c3e6918edbc',
  'the version 6 template is the reviewed text');

select ok(
  (select prompt_template like '%Before you ask about target companies, and only when the company lookup tool is offered, research them%'
      and prompt_template like '%call it once, or twice at most%'
      and prompt_template like '%each with the id the lookup returned%'
      and prompt_template like '%do not look up again for that question%'
      and prompt_template like '%Never research companies to exclude%'
      and prompt_template like '%never record a suggested company in the brief yourself: the Member picks%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  'version 6 carries the target company research paragraph');

select ok(
  (select prompt_template like '%Every company that goes into the brief, as a target or an exclusion, must come from the company lookup tool in this chat%'
      and prompt_template like '%propose the batch with the decisions tool, once, for the newest pack of the search%'
      and prompt_template like '%Before any search, build the search brief%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  'version 6 keeps the company lookup, decisions and brief paragraphs of version 5');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 5),
  'c10a7a161518ecdf6818188a9a9d88ccefa616faea5f93cc4ac499867503d7c9',
  'version 5 keeps its reviewed template');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000030051'::uuid, capability, 6,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 6 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261116101300'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261116101300'),
  1::bigint,
  'the revision row is recorded once');

select * from finish();
rollback;
