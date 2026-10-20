-- Activation alone performs no AI call or email send. Runtime gates and the
-- Member's draft request remain required. Verify the reviewed seed before
-- moving its one-way lifecycle; a different or retired version fails closed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261020142140', '20261019064524', null);

do $activate_triage_reply_draft_prompt_v1$
declare
  prompt_id constant uuid := 'b7000000-0000-4000-8000-000000000003';
  expected_template_hash constant text :=
    'a9ea8a02c6b7ab39740c8a3471fd099ca57a182b96cf23a18974cf311cbc7d77';
  expected_schema_hash constant text :=
    'ab4511614bfbc8e9832f95ad245e9f418a05f5de44241214777b2644a0a5f774';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'triage_reply_draft'
    or prompt_record.version_number is distinct from 1
    or prompt_record.provider is distinct from 'openai'
    or prompt_record.model_default is distinct from 'gpt-5.6-luna'
    or prompt_record.reasoning_effort is not null
    or prompt_record.schema_hash is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.output_schema_json::text, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.prompt_template, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_template_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed Triage reply draft V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed Triage reply draft V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'triage_reply_draft'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another Triage reply draft prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_triage_reply_draft_prompt_v1$;

reset search_path;
reset role;
commit;
