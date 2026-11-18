begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- The chat-first route and the saved-brief tools use the v12 transport as-is.
do $activate_agent_chat$
declare
  reviewed_id constant uuid := 'd1000000-0000-4000-8000-000000000012';
  reviewed_schema constant text := 'd1874b41b9a5a78e546eb77941bd40a9d6d6bf8b99afa5e3a7f52b1ab5fbefff';
  reviewed_template constant text := 'f525899351fd71c9e13eb4869ca1053c1d8e9041718839f9f8d82fca83229d01';
  reviewed app.ai_prompt_versions%rowtype;
begin
  select prompt.* into reviewed
  from app.ai_prompt_versions as prompt
  where prompt.id = reviewed_id and prompt.capability = 'agent_chat_turn'
    and prompt.version_number = 12
  for update;

  if reviewed.id is null
    or reviewed.provider is distinct from 'openai'
    or reviewed.model_default is distinct from 'gpt-6-sol'
    or reviewed.reasoning_effort is distinct from 'low'
    or reviewed.retired_at is not null
    or reviewed.schema_hash is distinct from reviewed_schema
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(reviewed.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
      is distinct from reviewed_schema
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(reviewed.prompt_template, 'UTF8'), 'sha256'), 'hex')
      is distinct from reviewed_template then
    raise exception using errcode = '23514',
      message = 'Chat rollout requires the exact reviewed version 12 prompt.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt
    where prompt.capability = 'agent_chat_turn' and prompt.id <> reviewed_id
      and prompt.activated_at is not null and prompt.retired_at is null
  ) then
    raise exception using errcode = '55000',
      message = 'Chat rollout found a different active prompt.';
  end if;

  update app.ai_prompt_versions
  set activated_at = pg_catalog.transaction_timestamp()
  where id = reviewed_id and activated_at is null;
end
$activate_agent_chat$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261118022803', '20261117030958', null);

reset search_path;
reset role;
commit;
