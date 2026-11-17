-- PRO-607: agent chat prompt version 11 is seeded inactive beside versions 1 to
-- 10. The row, its transport (provider, model, effort and output schema,
-- unchanged from version 10), the reviewed template, the sentences it adds and
-- the ones of version 10 it drops, the paragraphs it keeps, the unique version
-- number and the data-only revision.
begin;

select plan(17);

select is(
  (select count(*) from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  1::bigint,
  'agent_chat_turn has exactly one version 11');

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'd1000000-0000-4000-8000-000000000011'::uuid,
  'version 11 has the reviewed id');

select ok(
  (select activated_at is null and retired_at is null
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'version 11 is seeded inactive and not retired');

select ok(
  (select count(*) = 0 from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number in (2, 3, 4, 5, 6, 7, 8, 9, 10, 11)
      and activated_at is not null),
  'no migration activates version 2, 3, 4, 5, 6, 7, 8, 9, 10 or 11');

select is(
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  (select provider || '/' || model_default || '/' || reasoning_effort
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  'version 11 uses version 10''s provider, model and reasoning effort');

select is(
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  (select schema_hash from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  'version 11 keeps version 10''s output schema hash');

select is(
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  (select output_schema_json from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  'version 11 keeps version 10''s output schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'b9a3025aadcffe20668d7a47e186b724cd061a71bac9ca143489764022df43ef',
  'the version 11 template is the reviewed text');

select is(
  (select pg_catalog.array_length(
      pg_catalog.string_to_array(prompt_template, E'\n\n'), 1)
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  24,
  'version 11 has 24 paragraphs, one more than version 10');

select ok(
  (select prompt_template not like '%Ask exactly one question per turn%'
      and prompt_template not like '%a required item cannot be skipped%'
      and prompt_template not like '%Never record an answer from a Brain, the job description or your own judgement%'
      and prompt_template not like '%While any required item is open%'
      and prompt_template not like '%Code decides which are required%'
      and prompt_template not like '%propose it only when the Member agrees%'
      and prompt_template not like '%and name the target companies the Role Brain gives in that description%'
      and prompt_template not like '%the Role Brain''s own targets first%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'version 11 drops version 10''s one-question and required-item rules and no longer offers the Role Brain''s own targets on a card');

select ok(
  (select prompt_template like '%No item is required: code decides when the brief is ready to search, never you%'
      and prompt_template like '%record every item it covers with the brief update tool, in one call, with the origin set to the Member and without asking again%'
      and prompt_template like '%record each open item that a line of the approved Role Brain answers outright, with the origin set to the Role Brain and a citation of every line it rests on%'
      and prompt_template like '%Never record an answer from the Company Brain, the job description or your own judgement%'
      and prompt_template like '%say in one sentence whether the brief is enough to search%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'version 11 records what the message covers, then what the Role Brain answers with a citation, and says whether the brief is enough');

select ok(
  (select prompt_template like '%When the brief is not enough, ask once.%'
      and prompt_template like '%one card of at most three questions%'
      and prompt_template like '%exactly one recommended answer%'
      and prompt_template like '%say where the recommendation came from: a Role Brain line that only points toward the answer, a section of the Company Brain, the job description or your own judgement%'
      and prompt_template like '%A skip and "not sure" are answers: when the Member says either, record it from their words with the skipped or not sure status, and never ask about that item again.%'
      and prompt_template like '%When the Member sends a card, code saves the answers on it: read the brief again and never record those answers yourself.%'
      and prompt_template like '%A note sent with the card, or a message that edits what they sent, is the Member''s message of this turn: record what it covers with the origin set to the Member and act on it.%'
      and prompt_template like '%The brief tool shows questionsLeft: ask at most that many questions%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'version 11 asks one card of at most three recommended questions, records skip and not sure once and reads a note sent with a card as the Member''s message');

select ok(
  (select prompt_template like '%write the search and propose it in the same turn, without asking the Member to agree first%'
      and prompt_template like '%Write it in one to three sentences that restate their request in their terms, with every gap in the brief filled%'
      and prompt_template like '%the Member''s own words and the answers they gave on a card are member, what you added is inferred, and what you took from the answers the Role Brain gave in the brief is role_brain%'
      and prompt_template like '%If it refuses a part marked role_brain because the brief holds no Role Brain answer, mark that part inferred and propose once more.%'
      and prompt_template like '%update the brief first if an answer changed, revise the persona prompt from their words and propose again once%'
      and prompt_template like '%Never put an age, a generation or a gender in a search, a persona prompt or a preference%'
      and prompt_template like '%The persona prompt is different: it restates the brief for the Member.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'version 11 proposes in the same turn with a marked persona prompt, revises it on a change request and keeps the protected wording rule');

select ok(
  (select prompt_template like '%Education is required only when the Member says so in this turn or a must-have in the Role Brain asks for a degree%'
      and prompt_template like '%When the Member asks to add a transcript to a Role, or to extract or refine its Role Brain from one, put the right Role in focus first.%'
      and prompt_template like '%Answer in plain text. Use short paragraphs or simple hyphen lists, never tables or images.%'
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 11),
  'version 11 keeps version 10''s education rule, transcript paragraph and plain-text rule');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
     from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 10),
  '991727b8c2a3a42eca15cc34199c2cfa6aa0ce14f9da31e1ec174c4a42cd787b',
  'version 10 keeps its reviewed template');

set local role provena_migrator;

select throws_ok(
  $$insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort
    )
    select '00000000-0000-4000-8000-000000030755'::uuid, capability, 11,
      provider, model_default, 'another template', output_schema_json,
      schema_hash, reasoning_effort
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 1$$,
  '23505',
  null,
  'a second version 11 is refused');

reset role;

select is(
  (select pg_catalog.count(*) || '/' || pg_catalog.max(minimum_runtime_revision)
     from app.schema_revisions
    where revision = '20261117023118'),
  '1/20261101021046',
  'the revision is recorded once and keeps the ledger floor');

select * from finish();
rollback;
