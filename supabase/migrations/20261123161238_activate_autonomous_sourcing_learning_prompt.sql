-- Activate the reviewed autonomous sourcing learning prompt.
--
-- 20261121232126 seeded `autonomous_sourcing_learning` v1 inactive, so the enqueue
-- door queues no learning run and the learning agent is never called. It is
-- activated here, once, in every environment.
-- Activation spends nothing on its own: a run is queued only for a Role whose
-- switch is on, whose Role Brain is approved and whose decisions reach a trigger,
-- and it reaches a provider only when the workflows runtime also holds the OpenAI
-- key. Every attempt holds its reserve against the Role's monthly cap before the
-- model is paid for, a run makes at most two attempts, and one active run at a
-- time exists for a Role. A workflows runtime without the key answers every run
-- `configuration_unavailable`, which costs nothing, and the Role is not queued
-- again for six hours. Until a run completes, the Role's learnings stay as they
-- are, and the judge reads them as before.
--
-- The row's content is immutable and is re-verified by digest before its
-- lifecycle moves, so a database whose v1 differs from the reviewed seed
-- refuses the migration instead of activating unreviewed text. Re-running the
-- activation over an already active v1 changes nothing. A retired v1, which is
-- a capability an operator stopped, or another active version of the capability
-- is refused: retirement is one-way, and neither is turned back on here.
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
    'private.enqueue_due_autonomous_sourcing_learning_runs(integer,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.claim_autonomous_sourcing_learning_run(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_learning_attempt(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_learning_attempt(uuid,uuid,text,text,integer,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure(
      'private.complete_autonomous_sourcing_learning_run(uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure(
      'private.fail_autonomous_sourcing_learning_run(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.dead_letter_autonomous_sourcing_learning_run(uuid)') is null
  then
    raise exception 'The autonomous sourcing learning doors are missing.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123161238', '20261117030958', null);

do $activate_autonomous_sourcing_learning_prompt_v1$
declare
  prompt_id constant uuid := 'a9000000-0000-4000-8000-000000000001';
  expected_template_hash constant text :=
    '234f9e8e68390e6fc11015a6f4b6c63af11b731e31bcac13539817f9f82fd786';
  expected_schema_hash constant text :=
    'f058fa1fc7eed0e4837347816ffccb9df21a1df0da6ab609d1d3a926fc7c28ed';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_learning'
    or prompt_record.version_number is distinct from 1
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
      message = 'The reviewed autonomous sourcing learning V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing learning V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_learning'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing learning prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_autonomous_sourcing_learning_prompt_v1$;

reset search_path;
reset role;
commit;
