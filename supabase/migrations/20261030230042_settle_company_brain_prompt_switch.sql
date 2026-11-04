begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

do $prompt_switch_claim$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.claim_company_brain_generation_unfiltered(uuid,uuid,uuid,integer,text)'::pg_catalog.regprocedure
  );
  previous_query constant text := $query$  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'company_brain_generation'
    and prompt_row.provider = 'openai'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for share;$query$;
  current_query constant text := $query$  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'company_brain_generation'
    and prompt_row.provider = 'openai'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for share;

  -- A prompt retired while this read waits is removed from its old snapshot.
  -- A new statement sees the committed successor before failing configuration.
  if prompt_record.id is null then
    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'company_brain_generation'
      and prompt_row.provider = 'openai'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
    for share;
  end if;$query$;
begin
  if definition is null
    or pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, previous_query, '')
    ) <> pg_catalog.length(previous_query) then
    raise exception using errcode = '55000',
      message = 'Company Brain prompt claim does not match the reviewed predecessor.';
  end if;
  execute pg_catalog.replace(definition, previous_query, current_query);
end
$prompt_switch_claim$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261030230042', '20261030202059', null);

reset search_path;
reset role;
commit;
