begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Activate the reviewed native-cited prompt only after compatible runtimes
-- serve. Template, schema, model and effort remain byte-identical to v8.
-- The existing runtime floor supports this prompt; activation is additive.
do $activate_company_brain_v8$
declare
  previous_record app.ai_prompt_versions%rowtype;
  reviewed_record app.ai_prompt_versions%rowtype;
  activated_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select prompt_row.* into previous_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a3000000-0000-4000-8000-000000000001'::uuid
    and prompt_row.capability = 'company_brain_generation'
    and prompt_row.version_number = 1
  for update;

  select prompt_row.* into reviewed_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'a3000000-0000-4000-8000-000000000008'::uuid
    and prompt_row.capability = 'company_brain_generation'
    and prompt_row.version_number = 8
  for update;

  if previous_record.id is null
    or previous_record.provider <> 'openai'
    or previous_record.model_default <> 'gpt-5.6-luna'
    or previous_record.reasoning_effort is not null
    or previous_record.activated_at is null
    or previous_record.retired_at is not null then
    raise exception using errcode = '55000',
      message = 'Company Brain activation requires the reviewed active v1 prompt.';
  end if;

  if reviewed_record.id is null
    or reviewed_record.provider <> 'openai'
    or reviewed_record.model_default <> 'gpt-6-astra'
    or reviewed_record.reasoning_effort is distinct from 'high'
    or reviewed_record.activated_at is not null
    or reviewed_record.retired_at is not null
    or reviewed_record.schema_hash <> 'd7497c1d6cc05c9f1ad2cf2f442c77b92cc757c722065e7a965c26e91b01676a'
    or pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      reviewed_record.output_schema_json::text, 'UTF8'), 'sha256'), 'hex') <> 'd7497c1d6cc05c9f1ad2cf2f442c77b92cc757c722065e7a965c26e91b01676a'
    or pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      reviewed_record.prompt_template, 'UTF8'), 'sha256'), 'hex') <> '67b1d11ee41150708cba345235023d60624331e579d3e58ac9c03dde7bc1d164' then
    raise exception using errcode = '23514',
      message = 'Company Brain activation requires the exact reviewed inactive v8 prompt.';
  end if;

  if exists (
    select 1 from app.ai_runs as run_row
    where run_row.capability = 'company_brain_generation'
      and run_row.status = 'processing'
  ) then
    raise exception using errcode = '55000',
      message = 'Company Brain runs must finish before prompt activation.';
  end if;

  update app.ai_prompt_versions
  set retired_at = activated_value
  where id = previous_record.id;

  update app.ai_prompt_versions
  set activated_at = activated_value
  where id = reviewed_record.id;
end
$activate_company_brain_v8$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261030230359', '20261030202059', null);

reset search_path;
reset role;
commit;
