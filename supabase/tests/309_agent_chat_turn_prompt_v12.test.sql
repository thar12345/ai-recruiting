begin;

select plan(7);

select is(
  (select id from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 12),
  'd1000000-0000-4000-8000-000000000012'::uuid,
  'version 12 has its own prompt id');

select ok(
  (select activated_at is not null and retired_at is null
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 12),
  'version 12 is active and available to chat turns');

select is(
  (select count(*)::integer from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null),
  1,
  'chat has exactly one active prompt');

select is(
  (select pg_catalog.jsonb_build_array(provider, model_default, reasoning_effort, output_schema_json)
    from app.ai_prompt_versions where capability = 'agent_chat_turn' and version_number = 12),
  (select pg_catalog.jsonb_build_array(provider, model_default, reasoning_effort, output_schema_json)
    from app.ai_prompt_versions where capability = 'agent_chat_turn' and version_number = 11),
  'version 12 keeps version 11 transport, model, effort and schema');

select is(
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions
    where capability = 'agent_chat_turn' and version_number = 12),
  'f525899351fd71c9e13eb4869ca1053c1d8e9041718839f9f8d82fca83229d01',
  'version 12 stores the reviewed prompt text');

select ok(
  exists (
    select 1 from app.schema_revisions where revision = '20261118015625'
      and minimum_runtime_revision = '20261117030958' and release_sha is null
  ),
  'the inactive seed preserves the runtime floor');

select ok(
  exists (
    select 1 from app.schema_revisions where revision = '20261118022803'
      and minimum_runtime_revision = '20261117030958' and release_sha is null
  ),
  'activation preserves the runtime floor');

select * from finish();
rollback;
