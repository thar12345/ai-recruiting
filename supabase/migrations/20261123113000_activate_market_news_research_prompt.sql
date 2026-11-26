-- Activate the reviewed market news research prompt.
--
-- 20261123072852 seeded `market_news_research` v1 inactive, so the daily door
-- stamps the day `prompt_unavailable` and queues no task. It is activated here,
-- once, in every environment.
-- Activation spends nothing on its own: the daily function runs only when the
-- workflows runtime holds `MARKET_REFRESH_ENABLED=1` and an OpenAI key, and each
-- task reserves its call against the day's market cap before the model is paid
-- for. With the gate off the function answers `configuration_unavailable`
-- without calling the door, and a queued task ends the same way without a call.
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
  if pg_catalog.to_regprocedure('private.enqueue_market_news_research(uuid)') is null
    or pg_catalog.to_regprocedure('private.begin_market_news_research(uuid,uuid)') is null
  then
    raise exception 'The market news research doors are missing.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123113000', '20261117030958', null);

do $activate_market_news_research_prompt_v1$
declare
  prompt_id constant uuid := 'aa000000-0000-4000-8000-000000000001';
  expected_template_hash constant text :=
    '0f775ea3a8fbece55fb1c3642f0312c3d9b909ed179971dbfe159a6d34fdeb37';
  expected_schema_hash constant text :=
    'cec88f2a8c00de9e75e8bc7725192d3f6c256fc657f9547d95242f02beba7775';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'market_news_research'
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
      message = 'The reviewed market news research V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed market news research V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'market_news_research'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another market news research prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_market_news_research_prompt_v1$;

reset search_path;
reset role;
commit;
