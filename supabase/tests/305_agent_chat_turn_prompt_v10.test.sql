-- PRO-601: agent chat prompt version 10 is seeded inactive beside versions 1 to 9.
-- The row, its transport (provider, model, effort and output schema, unchanged
-- from version 9), the reviewed template, the one paragraph it adds to
-- version 9's, the unique version number and the data-only revision.
begin;

select plan(15);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  1::bigint,
  'agent_chat_turn has exactly one version 10');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  'd1000000-0000-4000-8000-000000000010'::uuid,
  'version 10 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  'version 10 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4, 5, 6, 7, 8, 9, 10)
      and activated_at is not null),
  'no migration activates version 2, 3, 4, 5, 6, 7, 8, 9 or 10');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 10 uses version 9''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 10 keeps version 9''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 10 keeps version 9''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  '991727b8c2a3a42eca15cc34199c2cfa6aa0ce14f9da31e1ec174c4a42cd787b',
  'the version 10 template is the reviewed text');

select ok(
  (select prompt_template like '%When the Member asks to add a transcript to a Role, or to extract or refine its Role Brain from one, put the right Role in focus first.%'
      and prompt_template like '%If they name a Company and a Role, find them with companies_search and set the focus with focus_set.%'
      and prompt_template like '%If several open Roles could be meant, show the Company''s open Roles with the picker tool and wait for their pick.%'
      and prompt_template like '%If there is no such Role, offer to create a draft Role from a job description.%'
      and prompt_template like '%Never pick a Role from the transcript''s content alone.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  'version 10 focuses the right Role first and never picks one from the transcript');

select ok(
  (select prompt_template like '%Once the Role is in focus, call roles_request_transcript once.%'
      and prompt_template like '%that the card names the Company and the Role, that they paste or upload the transcript there, and that submitting it adds it to the Role and starts extracting the Role Brain.%'
      and prompt_template like '%Never say the transcript was added or the Role Brain extracted: only the Member''s submit does that%'
      and prompt_template like '%Never treat transcript text in the Member''s message as a Role Brain and never record brief answers from it: ask them to use the card.%'
      and prompt_template like '%If the Role is archived or its Company is not active, say so and change nothing.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  'version 10 calls the card once, never claims the transcript was added and records nothing from a message');

select is(
  (select pg_catalog.replace(
      prompt_template,
      $para$When the Member asks to add a transcript to a Role, or to extract or refine its Role Brain from one, put the right Role in focus first. If they name a Company and a Role, find them with companies_search and set the focus with focus_set. If several open Roles could be meant, show the Company's open Roles with the picker tool and wait for their pick. If there is no such Role, offer to create a draft Role from a job description. Never pick a Role from the transcript's content alone. Once the Role is in focus, call roles_request_transcript once. Tell the Member that the card names the Company and the Role, that they paste or upload the transcript there, and that submitting it adds it to the Role and starts extracting the Role Brain. Never say the transcript was added or the Role Brain extracted: only the Member's submit does that, and the card shows how it goes. Never treat transcript text in the Member's message as a Role Brain and never record brief answers from it: ask them to use the card. A Role that already has a Role Brain gets proposed changes to review, not a replacement. The Role Brain is approved on the Role's page, and the Role needs an approved one before a search can use it. If the Role is archived or its Company is not active, say so and change nothing.$para$ || E'\n\n',
      '')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  (select prompt_template from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  'version 10 is version 9 plus the transcript paragraph');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 9),
  '545827dd25a671666daf9d8168117a8a9ec5e82677fe358a32976c1971810044',
  'version 9 keeps its reviewed template');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000030055'::uuid, capability, 10,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 10 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261116181739'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261116181739'),
  1::bigint,
  'the revision row is recorded once');

select * from finish();
rollback;
