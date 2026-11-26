-- Activate the reviewed autonomous sourcing feedback prompts.
--
-- 20261122031757 seeded version 2 of `autonomous_sourcing_persona` and of
-- `autonomous_sourcing_target_companies` inactive beside version 1. The persona
-- plan rewrites a persona, and the persona and target list begin doors send
-- feedback, only while the capability's active prompt is version 2 or later, so
-- until this migration neither the rewrite nor the input existed in any
-- environment. Each version 2 is activated here, once, in every environment,
-- and its version 1 is retired in the same transaction.
-- Activation spends nothing on its own: a cycle or a build starts only when a
-- Member switches a Role on or presses Refresh, and it reaches a provider only
-- when the workflows runtime also holds the OpenAI and Exa keys. Version 2 is
-- version 1 with its model, effort and schema, so each call is reserved against
-- the same caps at the same price. A rewrite is an ordinary persona attempt of
-- the cycle that plans it, reserved against the cycle and Role-month caps
-- before the model is paid for.
--
-- Each row's content is immutable and is re-verified by digest before its
-- lifecycle moves, so a database whose version 2 differs from the reviewed seed
-- refuses the migration instead of activating unreviewed text. Version 1 is
-- retired only where it is active: a target companies version 1 that was never
-- activated cannot be retired and has nothing to retire. A version 2 that is
-- retired, a third active version and a retired version 1 beside an inactive
-- version 2 are refused: the last is a capability an operator stopped, and it is
-- not turned back on here. A rerun over the finished state, version 1 retired
-- and version 2 active, changes nothing. A call already begun on version 1 keeps
-- the prompt version it was admitted with.
--
-- No function, table or grant changes, so neither runtime needs this revision
-- and the stored floor stays where the seed migration left it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regprocedure(
    'private.autonomous_sourcing_prompt_reads_feedback(text)') is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_target_list_research_v2(uuid,uuid)') is null
  then
    raise exception 'The autonomous sourcing feedback doors are missing.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123132103', '20261117030958', null);

do $activate_autonomous_sourcing_persona_prompt_v2$
declare
  previous_prompt_id constant uuid := 'a6000000-0000-4000-8000-000000000001';
  prompt_id constant uuid := 'a6000000-0000-4000-8000-000000000002';
  expected_template_hash constant text :=
    '20e9758ef4b1e97b5a3c56867e22c1ddfdd4d8d1f2ba764e1e4cfccca466f47a';
  expected_schema_hash constant text :=
    'ca7e8552eef4ff2fc60915263f4427a9f47917b8a4d103991af85581d67aeede';
  previous_record app.ai_prompt_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
begin
  -- Both rows are locked, in id order for every caller, before either is read.
  perform 1
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id in (previous_prompt_id, prompt_id)
  order by prompt_row.id
  for update;

  select prompt_row.* into previous_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_prompt_id;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_persona'
    or prompt_record.version_number is distinct from 2
    or prompt_record.provider is distinct from 'openai'
    or prompt_record.model_default is distinct from 'gpt-5.6-luna'
    or prompt_record.reasoning_effort is distinct from 'low'
    or prompt_record.schema_hash is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.output_schema_json::text, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.prompt_template, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_template_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V2 prompt conflicts.';
  end if;

  if previous_record.id is null
    or previous_record.capability is distinct from 'autonomous_sourcing_persona'
    or previous_record.version_number is distinct from 1
    or previous_record.schema_hash is distinct from expected_schema_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V2 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_persona'
      and prompt_row.id not in (previous_prompt_id, prompt_id)
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing persona prompt is already active.';
  end if;

  -- A rerun finds the finished state: V2 is active, so V1 cannot be (one row of a
  -- capability is active at a time), and nothing changes.
  if prompt_record.activated_at is not null then
    return;
  end if;

  -- A retired V1 beside an inactive V2 is a stop an operator chose. Activating V2
  -- would turn the capability back on, so it is refused.
  if previous_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing persona V1 prompt is retired.';
  end if;

  -- Retirement is one-way and refused for a row that was never activated, so V1 is
  -- retired only where it is active. Where it never was, there is nothing to retire.
  if previous_record.activated_at is not null then
    update app.ai_prompt_versions as prompt_row
    set retired_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = previous_prompt_id;
  end if;

  update app.ai_prompt_versions as prompt_row
  set activated_at = pg_catalog.transaction_timestamp()
  where prompt_row.id = prompt_id;
end
$activate_autonomous_sourcing_persona_prompt_v2$;

do $activate_autonomous_sourcing_target_companies_prompt_v2$
declare
  previous_prompt_id constant uuid := 'a8000000-0000-4000-8000-000000000001';
  prompt_id constant uuid := 'a8000000-0000-4000-8000-000000000002';
  expected_template_hash constant text :=
    '2ff43e6cc18fd852243aa5a6b09f7fb2470f0b206de10a2c8cc6850bb7a8366c';
  expected_schema_hash constant text :=
    'aac2c56ab8e281cb51a0e306145eb29cda7c1142688d3fdde6492494acd1d7b5';
  previous_record app.ai_prompt_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
begin
  -- Both rows are locked, in id order for every caller, before either is read.
  perform 1
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id in (previous_prompt_id, prompt_id)
  order by prompt_row.id
  for update;

  select prompt_row.* into previous_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_prompt_id;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_target_companies'
    or prompt_record.version_number is distinct from 2
    or prompt_record.provider is distinct from 'openai'
    or prompt_record.model_default is distinct from 'gpt-6-sol'
    or prompt_record.reasoning_effort is distinct from 'medium'
    or prompt_record.schema_hash is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.output_schema_json::text, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.prompt_template, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_template_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V2 prompt conflicts.';
  end if;

  if previous_record.id is null
    or previous_record.capability is distinct from 'autonomous_sourcing_target_companies'
    or previous_record.version_number is distinct from 1
    or previous_record.schema_hash is distinct from expected_schema_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V2 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_target_companies'
      and prompt_row.id not in (previous_prompt_id, prompt_id)
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing target companies prompt is already active.';
  end if;

  -- A rerun finds the finished state: V2 is active, so V1 cannot be (one row of a
  -- capability is active at a time), and nothing changes.
  if prompt_record.activated_at is not null then
    return;
  end if;

  -- A retired V1 beside an inactive V2 is a stop an operator chose. Activating V2
  -- would turn the capability back on, so it is refused.
  if previous_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing target companies V1 prompt is retired.';
  end if;

  -- Retirement is one-way and refused for a row that was never activated, so V1 is
  -- retired only where it is active. Where it never was, there is nothing to retire.
  if previous_record.activated_at is not null then
    update app.ai_prompt_versions as prompt_row
    set retired_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = previous_prompt_id;
  end if;

  update app.ai_prompt_versions as prompt_row
  set activated_at = pg_catalog.transaction_timestamp()
  where prompt_row.id = prompt_id;
end
$activate_autonomous_sourcing_target_companies_prompt_v2$;

reset search_path;
reset role;
commit;
