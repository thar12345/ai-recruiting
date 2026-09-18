-- TRI-12: activate the reviewed submission note prompt.
--
-- Migration 2 seeded `triage_submission_note` v1 inactive, so a Submit note
-- draft request was refused as `prompt_unavailable` and wrote no job. Phase
-- 2's acceptance stories prove Submit end to end against this exact prompt, so
-- it is activated here, once, in every environment. Activation spends nothing
-- on its own: a request also needs a stored profile snapshot for the
-- candidate, which nothing in V1 produces for a replied candidate, and
-- `generate-message-draft-v1` fails a claimed job closed as
-- `configuration_unavailable` unless the workflows runtime also has
-- `TRIAGE_CLASSIFIER_ENABLED=1` and an OpenAI key.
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
values('20260917090000','20260917042941',null);

do $activate_triage_submission_note_prompt_v1$
declare
  prompt_id constant uuid := 'b7000000-0000-4000-8000-000000000002';
  expected_template_hash constant text :=
    'd4dbec7d40a620655d823ab9a62873f99ad32c78b69756c2974725bbdd93b63f';
  expected_schema_hash constant text :=
    'ab4511614bfbc8e9832f95ad245e9f418a05f5de44241214777b2644a0a5f774';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'triage_submission_note'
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
      message = 'The reviewed Triage submission note V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed Triage submission note V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'triage_submission_note'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another Triage submission note prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_triage_submission_note_prompt_v1$;

reset search_path;
reset role;
commit;
