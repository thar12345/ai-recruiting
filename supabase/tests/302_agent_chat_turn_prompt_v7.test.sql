-- PRO-600: agent chat prompt version 7 is seeded inactive beside versions 1 to 6.
-- The row, its transport (provider, model, effort and output schema, unchanged
-- from version 6), the reviewed template, the unique version number and the
-- data-only revision.
begin;

select plan(16);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  1::bigint,
  'agent_chat_turn has exactly one version 7');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'd1000000-0000-4000-8000-000000000007'::uuid,
  'version 7 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 7 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4, 5, 6, 7)
      and activated_at is not null),
  'no migration activates version 2, 3, 4, 5, 6 or 7');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  'version 7 uses version 6''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  'version 7 keeps version 6''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  'version 7 keeps version 6''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'e6ae88209ab8ae6d88028c81519638dec284150f7dabfd551ca63489d7f86011',
  'the version 7 template is the reviewed text');

select ok(
  (select prompt_template like '%To move a draft Role to active, call the activation tool with the Role and, only when the Member named a time zone, that IANA name; otherwise pass null.%'
      and prompt_template like '%the Role stays a draft until they confirm the card%'
      and prompt_template like '%never say the Role is active%'
      and prompt_template like '%if the Role Brain is not approved, ask the Member to approve it on the Role''s page and then ask you again%'
      and prompt_template like '%if there is no time zone, ask the Member which time zone to use and call the tool again with it%'
      and prompt_template like '%Only draft Roles can be activated.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 7 carries the Role activation paragraph');

select ok(
  (select prompt_template like '%To archive a Role, call the archive tool, then say you proposed it, that archiving is permanent, stops the Role''s outreach and releases its mailboxes, and that nothing changes until they confirm the card%'
      and prompt_template like '%You cannot pause or resume a Role from chat; say so plainly and change nothing.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 7 carries the archive and no-pause rules');

select ok(
  (select prompt_template like '%If the Role is a draft, say that it cannot be searched until it is active, offer to propose activating it with the activation tool, and do not propose a search until it is active.%'
      and prompt_template not like '%a draft Role cannot be searched from chat yet%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 7 offers activation for a draft Role instead of pointing to its screen');

select ok(
  (select prompt_template like '%Before you ask about target companies, and only when the company lookup tool is offered, research them%'
      and prompt_template like '%propose the batch with the decisions tool, once, for the newest pack of the search%'
      and prompt_template like '%Before any search, build the search brief%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 7),
  'version 7 keeps the target company research, decisions and brief paragraphs of version 6');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 6),
  '744cfc3fa726c2142de7a142ae72637abd77c50872bc438f2c352c3e6918edbc',
  'version 6 keeps its reviewed template');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000030052'::uuid, capability, 7,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 7 is refused');

reset role;

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20261116101500'),
  '20261101021046',
  'the revision keeps the ledger floor');

select is(
  (select pg_catalog.count(*) from app.schema_revisions
    where revision = '20261116101500'),
  1::bigint,
  'the revision row is recorded once');

select * from finish();
rollback;
