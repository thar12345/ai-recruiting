-- PRO-178: an exact-current Strategy stays regenerable when a newer
-- `strategy_generation` prompt is active, or when its Filters contract is older
-- than the execution contract that prompt targets. One rule is shared by the
-- Member request command and the workspace read so the screen offers exactly
-- the request the command accepts.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912110000', '20260908022000', null);

-- The prompt that generated a version's lineage is the prompt of its nearest
-- `brain_generation` ancestor, the version itself included. Direct edits,
-- confirmed agent, expansion and feedback changes and compatibility reviews
-- inherit it from the generated version they descend from. A lineage with no
-- generated ancestor has no known prompt and so never equals the active one.
create function private.strategy_version_generation_prompt_id(
  p_strategy_version_id uuid
)
returns uuid
language sql
stable
set search_path = ''
as $function$
  with recursive lineage (
    id, strategy_id, parent_version_id, creation_channel, ai_run_id, depth
  ) as (
    select version_row.id, version_row.strategy_id,
      version_row.parent_version_id, version_row.creation_channel,
      version_row.ai_run_id, 0
    from app.strategy_versions as version_row
    where version_row.id = p_strategy_version_id
    union all
    select parent_row.id, parent_row.strategy_id,
      parent_row.parent_version_id, parent_row.creation_channel,
      parent_row.ai_run_id, lineage.depth + 1
    from lineage
    join app.strategy_versions as parent_row
      on parent_row.id = lineage.parent_version_id
      and parent_row.strategy_id = lineage.strategy_id
    where lineage.creation_channel is distinct from 'brain_generation'
  )
  select run_row.prompt_version_id
  from lineage
  join app.ai_runs as run_row
    on run_row.id = lineage.ai_run_id
    and run_row.capability = 'strategy_generation'
  where lineage.creation_channel = 'brain_generation'
  order by lineage.depth
  limit 1
$function$;

-- `contract_superseded` requires the active prompt to target the execution
-- contract `private.sourcing_strategy_snapshot` admits, so regenerating under
-- an unchanged prompt that still emits an older contract is never offered.
create function private.strategy_regeneration_reason(
  p_generation_prompt_version_id uuid,
  p_active_prompt_version_id uuid,
  p_filters_schema_version integer,
  p_mapping_contract_id text
)
returns text
language sql
stable
set search_path = ''
as $function$
  select case
    when p_active_prompt_version_id is null then null
    when p_generation_prompt_version_id
      is distinct from p_active_prompt_version_id
      then 'prompt_superseded'
    when (p_filters_schema_version, p_mapping_contract_id)
        is distinct from (
          3, 'crust-person-search-2025-11-01.strategy-filters-v3'
        )
      and private.strategy_prompt_mapping_contract_id(
        p_active_prompt_version_id
      ) = 'crust-person-search-2025-11-01.strategy-filters-v3'
      then 'contract_superseded'
    else null
  end
$function$;

create function private.strategy_version_regeneration_reason(
  p_strategy_version_id uuid,
  p_active_prompt_version_id uuid
)
returns text
language sql
stable
set search_path = ''
as $function$
  select private.strategy_regeneration_reason(
    private.strategy_version_generation_prompt_id(version_row.id),
    p_active_prompt_version_id,
    version_row.filters_schema_version,
    version_row.mapping_contract_id
  )
  from app.strategy_versions as version_row
  where version_row.id = p_strategy_version_id
    and version_row.schema_version = 2
$function$;

revoke all privileges on function
  private.strategy_version_generation_prompt_id(uuid),
  private.strategy_regeneration_reason(uuid, uuid, integer, text),
  private.strategy_version_regeneration_reason(uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- Reviewed function bodies are patched in place so every untouched line keeps
-- its reviewed bytes. A marker that does not occur exactly once aborts.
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
  marker := $old$    if base_version.schema_version = 2
      and base_version.role_brain_version_id = role_version.id
      and base_version.company_brain_version_id = company_version.id then$old$;
  replacement := $new$    if base_version.schema_version = 2
      and base_version.role_brain_version_id = role_version.id
      and base_version.company_brain_version_id = company_version.id
      and private.strategy_version_regeneration_reason(
        base_version.id, prompt_record.id
      ) is null then$new$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy request regeneration marker mismatch';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);

  definition := pg_catalog.pg_get_functiondef(
    'private.load_role_strategy_workspace(uuid,uuid,uuid)'::pg_catalog.regprocedure
  );

  marker := $old$  expected_base_snapshot_checksum text;
begin$old$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace declaration marker mismatch';
  end if;
  definition := pg_catalog.replace(definition, marker,
    $new$  expected_base_snapshot_checksum text;
  regeneration_reason text;
begin$new$);

  marker := $old$  generation_eligible := company_record.status = 'active'$old$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace eligibility marker mismatch';
  end if;
  definition := pg_catalog.replace(definition, marker,
    $new$  if upstream_current then
    regeneration_reason := private.strategy_version_regeneration_reason(
      current_version.id,
      (
        select active_prompt.id
        from app.ai_prompt_versions as active_prompt
        where active_prompt.capability = 'strategy_generation'
          and active_prompt.activated_at is not null
          and active_prompt.retired_at is null
      )
    );
  end if;
  generation_eligible := company_record.status = 'active'$new$);

  marker := $old$    and not upstream_current
$old$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace upstream marker mismatch';
  end if;
  definition := pg_catalog.replace(definition, marker,
    $new$    and (not upstream_current or regeneration_reason is not null)
$new$);

  marker := $old$      'generationEligible', generation_eligible
    );$old$;
  if (pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  )) <> pg_catalog.length(marker) then
    raise exception 'Strategy workspace projection marker mismatch';
  end if;
  execute pg_catalog.replace(definition, marker,
    $new$      'generationEligible', generation_eligible,
      'regenerationReason', regeneration_reason
    );$new$);
end
$patch$;

reset search_path;
reset role;
commit;
