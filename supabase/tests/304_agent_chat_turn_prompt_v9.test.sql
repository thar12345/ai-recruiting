-- Agent chat prompt version 9 is seeded inactive beside versions 1 to 8. The
-- row, its transport (provider, model, effort and output schema, unchanged from
-- version 8), the reviewed template, the rules it changes from version 8's, the
-- unique version number and the data-only revision.
begin;

select plan(14);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  1::bigint,
  'agent_chat_turn has exactly one version 9');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'd1000000-0000-4000-8000-000000000009'::uuid,
  'version 9 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 9 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4, 5, 6, 7, 8, 9)
      and activated_at is not null),
  'no migration activates version 2, 3, 4, 5, 6, 7, 8 or 9');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  'version 9 uses version 8''s provider, model and reasoning effort');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 8),
  'version 9 keeps version 8''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  '545827dd25a671666daf9d8168117a8a9ec5e82677fe358a32976c1971810044',
  'the version 9 template is the reviewed text');

select ok(
  (select prompt_template not like '%Record what a Brain already answers%'
      and prompt_template not like '%and never ask the Member for it%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 9 no longer records a Brain''s answer without asking');

select ok(
  (select prompt_template like '%Never record an answer from a Brain, the job description or your own judgement: ask about every other open item instead, even one a Brain answers.%'
      and prompt_template like '%offer it as the first suggestion and say in the line that says why you ask where it comes from, so the Member can confirm, change or replace it.%'
      and prompt_template like '%record it with the brief update tool with the origin set to the Member, without asking again%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 9 records the Member''s words and offers a Brain''s answer for the Member to confirm');

select ok(
  (select prompt_template like '%When the brief update tool refuses a change, correct it from the reason it gives and try once more; if it is refused again, ask the Member about that item with the question tool.%'
      and prompt_template like '%Never tell the Member to fill in or review the brief on the Role''s page%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 9 retries a refused brief change once and asks instead of sending the Member away');

select ok(
  (select prompt_template like '%the Role Brain''s own targets first%'
      and prompt_template like '%when the Role Brain names companies to exclude, look those names up once and offer them as the suggestions for the Member to confirm.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 9 offers the Role Brain''s companies first for the Member to confirm');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000030054'::uuid, capability, 9,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 9 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261116161317'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261116161317'),
  1::bigint,
  'the revision row is recorded once');

select * from finish();
rollback;
