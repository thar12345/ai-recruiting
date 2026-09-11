begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- A retry keeps its original prompt and compiler contract. Once that prompt is
-- retired, a fresh Member request can use the active prompt without rewriting
-- the terminal attempt or changing either approved Brain.
do $patch$
declare
  definition text;
  marker text;
  replacement text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.request_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)'
      ::pg_catalog.regprocedure
  );
  marker := $old$  elsif existing_job.status in ('failed','dead_lettered') then$old$;
  replacement := $new$  elsif existing_job.status in ('failed','dead_lettered')
    and not exists (
      select 1 from app.ai_prompt_versions as terminal_prompt
      where terminal_prompt.id = existing_detail.prompt_version_id
        and terminal_prompt.retired_at is not null
    ) then$new$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy request retirement marker mismatch';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);

  definition := pg_catalog.pg_get_functiondef(
    'private.load_role_strategy_workspace(uuid,uuid,uuid)'::pg_catalog.regprocedure
  );
  marker := $old$      generation_matches_current :=
        ($old$;
  replacement := $new$      generation_matches_current :=
        not (
          generation_record.status in ('failed','dead_lettered')
          and exists (
            select 1 from app.ai_prompt_versions as terminal_prompt
            where terminal_prompt.id = generation_detail.prompt_version_id
              and terminal_prompt.retired_at is not null
          )
        ) and (
        ($new$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace retirement marker mismatch';
  end if;
  definition := pg_catalog.replace(definition, marker, replacement);
  marker := $old$            is not distinct from company_brain_record.current_version_id
        );$old$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace current-basis marker mismatch';
  end if;
  definition := pg_catalog.replace(definition, marker,
    $new$            is not distinct from company_brain_record.current_version_id
        ));$new$);

  marker := '        select exact_job.status';
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace terminal projection marker mismatch';
  end if;
  definition := pg_catalog.replace(definition, marker,
    '        select exact_job.status, exact_detail.prompt_version_id');
  marker := $old$      where latest_exact.status in ('failed','dead_lettered')$old$;
  replacement := $new$      where latest_exact.status in ('failed','dead_lettered')
        and not exists (
          select 1 from app.ai_prompt_versions as terminal_prompt
          where terminal_prompt.id = latest_exact.prompt_version_id
            and terminal_prompt.retired_at is not null
        )$new$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace terminal eligibility marker mismatch';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260910192241', '20260908022000', null);

reset role;
commit;
