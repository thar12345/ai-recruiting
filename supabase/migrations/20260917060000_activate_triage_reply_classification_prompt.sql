-- TRI-07: activate the reviewed reply classification prompt.
--
-- Migration 1 seeded `reply_classification` v1 inactive, so intake with the
-- classifier gate on recorded `prompt_unavailable` and created no job. Phase
-- 1's acceptance stories prove the classifier path end to end against this
-- exact prompt, so it is activated here, once, in every environment.
-- Activation spends nothing on its own: a job is requested only when the
-- workflows runtime also has `TRIAGE_CLASSIFIER_ENABLED=1` and an OpenAI key,
-- and without both intake still records `not_enabled`.
--
-- The row's content is immutable and is re-verified by digest before its
-- lifecycle moves, so a database whose v1 differs from the reviewed seed
-- refuses the migration instead of activating unreviewed text. Re-running the
-- activation over an already active v1 changes nothing. A retired v1, or
-- another active version of the capability, is refused: retirement is one-way
-- and a successor is its own reviewed activation.
--
-- No function, table or grant changes, so neither runtime needs this revision
-- and the stored floor stays where migration 2 left it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260917060000','20260917042941',null);

do $activate_reply_classification_prompt_v1$
declare
  prompt_id constant uuid := 'b7000000-0000-4000-8000-000000000001';
  expected_template_hash constant text :=
    'ac54962f2ed968c68b2882add8be4cd6c9cf77329589d11e62fe40bbee3b7e94';
  expected_schema_hash constant text :=
    '8f379d5c9c2a7ff5264fb32425879e192513f58b90c319dea1d9153f984cd064';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'reply_classification'
    or prompt_record.version_number is distinct from 1
    or prompt_record.provider is distinct from 'openai'
    or prompt_record.model_default is distinct from 'gpt-5.6-luna'
    or prompt_record.schema_hash is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.output_schema_json::text, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.prompt_template, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_template_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed reply classification V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed reply classification V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'reply_classification'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another reply classification prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_reply_classification_prompt_v1$;

reset search_path;
reset role;
commit;
