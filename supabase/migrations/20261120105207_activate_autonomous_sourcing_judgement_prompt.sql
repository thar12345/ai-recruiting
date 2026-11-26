-- Activate the reviewed autonomous sourcing judgement prompt.
--
-- 20261120034822 seeded `autonomous_sourcing_judgement` v1 inactive, so a cycle
-- ends at its second step with `judge_prompt_unavailable` before any lookup,
-- persona or search is paid for. It is activated here, once, in every
-- environment, after the persona prompt's own activation.
-- Activation spends nothing on its own: a cycle starts only when a Member
-- switches a Role on, and it reaches a provider only when the workflows runtime
-- also holds the OpenAI and Exa keys. A cycle pins the active version once, so
-- every batch of that cycle reads the same row.
--
-- The row's content is immutable and is re-verified by digest before its
-- lifecycle moves, so a database whose v1 differs from the reviewed seed
-- refuses the migration instead of activating unreviewed text. Re-running the
-- activation over an already active v1 changes nothing. A retired v1, or
-- another active version of the capability, is refused: retirement is one-way
-- and a successor is its own reviewed activation.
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
    'private.pin_autonomous_sourcing_judgement_prompt(uuid)') is null then
    raise exception 'The autonomous sourcing judgement prompt gate is missing.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261120105207', '20261117030958', null);

do $activate_autonomous_sourcing_judgement_prompt_v1$
declare
  prompt_id constant uuid := 'a7000000-0000-4000-8000-000000000001';
  expected_template_hash constant text :=
    '41d2884414384274a164db957afce0257ebfa096178dcb71057fde75005a58be';
  expected_schema_hash constant text :=
    '4c6cb6f72c54974d700fdce34ae7fdc0b5df01e0160e6ad3ae91e19f18b900f5';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_judgement'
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
      message = 'The reviewed autonomous sourcing judgement V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing judgement V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_judgement'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing judgement prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_autonomous_sourcing_judgement_prompt_v1$;

reset search_path;
reset role;
commit;
