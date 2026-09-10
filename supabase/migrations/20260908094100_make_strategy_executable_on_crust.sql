-- A5-04: preserve historical Filters V1 while making newly reviewed Strategy
-- content executable by the reviewed Crust Person Search V2 mapping.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260908094100', '20260908022000', null);

create function private.strategy_contract_pair_is_supported(
  p_filters_schema_version integer,
  p_mapping_contract_id text
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select (p_filters_schema_version, p_mapping_contract_id) in (
    (1, 'crust-person-search-2025-11-01.strategy-filters-v1'),
    (2, 'crust-person-search-2025-11-01.strategy-filters-v2')
  )
$function$;

create function private.strategy_prompt_mapping_contract_id(
  p_prompt_version_id uuid
)
returns text
language sql
stable
parallel safe
set search_path = ''
as $function$
  select case
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.provider = 'testkit'
      and prompt_row.model_default = 'strategy-generator-fake'
      and prompt_row.prompt_template in (
        'Synthetic local-only Strategy prompt.',
        'Synthetic browser-only Strategy prompt.'
      )
      and prompt_row.schema_hash =
        'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.provider = 'testkit'
      and prompt_row.model_default = 'strategy-agent-fake'
      and prompt_row.prompt_template in (
        'Synthetic local-only Strategy agent prompt.',
        'Synthetic browser-only Strategy agent prompt.'
      )
      and prompt_row.schema_hash =
        'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.version_number between 1 and 6
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_generation'
      and prompt_row.version_number = 7
      then 'crust-person-search-2025-11-01.strategy-filters-v2'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.version_number between 1 and 2
      then 'crust-person-search-2025-11-01.strategy-filters-v1'
    when prompt_row.capability = 'strategy_agent_response'
      and prompt_row.version_number = 3
      then 'crust-person-search-2025-11-01.strategy-filters-v2'
    else null
  end
  from app.ai_prompt_versions prompt_row
  where prompt_row.id = p_prompt_version_id
$function$;

-- This translation is validation-only. It lets the frozen V1 validator remain
-- the authority for every unchanged rule while treating description as the
-- existing current-employment text operand under Filters V2.
create function private.strategy_filters_v2_as_v1(p_value jsonb)
returns jsonb
language plpgsql
immutable
strict
parallel safe
set search_path = ''
as $function$
declare
  result jsonb;
begin
  if pg_catalog.jsonb_typeof(p_value) = 'array' then
    select coalesce(
      pg_catalog.jsonb_agg(
        private.strategy_filters_v2_as_v1(item.value)
        order by item.ordinality
      ),
      '[]'::jsonb
    ) into result
    from pg_catalog.jsonb_array_elements(p_value)
      with ordinality as item(value, ordinality);
    return result;
  elsif pg_catalog.jsonb_typeof(p_value) = 'object' then
    select coalesce(
      pg_catalog.jsonb_object_agg(
        item.key,
        case
          when item.key = 'field'
            and item.value = '"current_role_description"'::jsonb
            then '"current_title"'::jsonb
          else private.strategy_filters_v2_as_v1(item.value)
        end
      ),
      '{}'::jsonb
    ) into result
    from pg_catalog.jsonb_each(p_value) as item(key, value);
    return result;
  end if;
  return p_value;
end
$function$;

create function private.strategy_filters_v2_is_valid(p_filters jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  translated jsonb;
begin
  if not private.strategy_json_has_exact_keys(
    p_filters, array['schemaVersion','root','hardConstraints']::text[]
  ) or p_filters -> 'schemaVersion' <> '2'::jsonb then
    return false;
  end if;
  translated := pg_catalog.jsonb_set(
    private.strategy_filters_v2_as_v1(p_filters),
    '{schemaVersion}',
    '1'::jsonb
  );
  return private.strategy_filters_v1_is_valid(translated);
exception when others then
  return false;
end
$function$;

create function private.strategy_criteria_v2_is_valid(
  p_criteria jsonb,
  p_filters jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  translated jsonb;
begin
  if not private.strategy_filters_v2_is_valid(p_filters) then
    return false;
  end if;
  translated := pg_catalog.jsonb_set(
    private.strategy_filters_v2_as_v1(p_filters),
    '{schemaVersion}',
    '1'::jsonb
  );
  return private.strategy_criteria_v1_is_valid(p_criteria, translated);
exception when others then
  return false;
end
$function$;

create function private.strategy_supported_content_is_valid(
  p_filters jsonb,
  p_criteria jsonb,
  p_filters_schema_version integer,
  p_criteria_schema_version integer,
  p_mapping_contract_id text
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select p_criteria_schema_version = 1
    and private.strategy_contract_pair_is_supported(
      p_filters_schema_version, p_mapping_contract_id
    )
    and case p_filters_schema_version
      when 1 then private.strategy_criteria_v1_is_valid(p_criteria, p_filters)
      when 2 then private.strategy_criteria_v2_is_valid(p_criteria, p_filters)
      else false
    end
$function$;

-- Grounding V1 is still the immutable manifest contract. Dispatch only its
-- nested Filters validation so V1 history retains byte-for-byte semantics.
alter function private.strategy_grounding_v1_is_valid(jsonb,jsonb,jsonb)
  rename to strategy_grounding_v1_historical_is_valid;

create function private.strategy_grounding_v1_is_valid(
  p_grounding jsonb,
  p_filters jsonb,
  p_criteria jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  translated jsonb;
begin
  if p_filters -> 'schemaVersion' = '1'::jsonb then
    return private.strategy_grounding_v1_historical_is_valid(
      p_grounding, p_filters, p_criteria
    );
  elsif p_filters -> 'schemaVersion' = '2'::jsonb
    and private.strategy_criteria_v2_is_valid(p_criteria, p_filters) then
    translated := pg_catalog.jsonb_set(
      private.strategy_filters_v2_as_v1(p_filters),
      '{schemaVersion}',
      '1'::jsonb
    );
    return private.strategy_grounding_v1_historical_is_valid(
      p_grounding, translated, p_criteria
    );
  end if;
  return false;
exception when others then
  return false;
end
$function$;

alter function private.strategy_content_checksum(jsonb,jsonb)
  rename to strategy_content_checksum_v1;

create function private.strategy_content_checksum(
  p_filters jsonb,
  p_criteria jsonb
)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select case p_filters ->> 'schemaVersion'
    when '1' then private.strategy_content_checksum_v1(p_filters, p_criteria)
    when '2' then private.strategy_sha256(
      private.strategy_canonical_json(
        pg_catalog.jsonb_build_object(
          'content', pg_catalog.jsonb_build_object(
            'criteria', p_criteria,
            'filters', p_filters
          ),
          'mappingContractId',
            'crust-person-search-2025-11-01.strategy-filters-v2',
          'schemaVersion', 2
        )
      )
    )
    else null
  end
$function$;

alter table app.strategy_versions
  drop constraint strategy_versions_v2_shape_check,
  add constraint strategy_versions_v2_shape_check check (
    schema_version = 1
    or (
      private.strategy_contract_pair_is_supported(
        filters_schema_version, mapping_contract_id
      )
      and criteria_schema_version = 1
      and role_id is not null
      and company_id is not null
      and role_brain_id is not null
      and company_brain_id is not null
      and company_brain_version_id is not null
      and content_checksum ~ '^[0-9a-f]{64}$'
      and grounding_checksum ~ '^[0-9a-f]{64}$'
      and creation_channel in (
        'brain_generation', 'direct_edit', 'agent_confirmed',
        'compatibility_review'
      )
      and initiated_by_member_id is not null
      and generation_prompt is null
      and (
        (
          creation_channel = 'brain_generation'
          and source = 'brain_generated'::app.strategy_version_source
          and ai_run_id is not null
          and created_by_member_id is null
          and change_reason is null
        )
        or (
          creation_channel in (
            'direct_edit', 'agent_confirmed', 'compatibility_review'
          )
          and source = 'human_edit'::app.strategy_version_source
          and created_by_member_id is not null
          and change_reason is not null
        )
      )
    )
  );

alter table app.feedback_events
  drop constraint feedback_events_strategy_edit_v1_shape_check,
  add constraint feedback_events_strategy_edit_v1_shape_check check (
    strategy_edit_schema_version is null
    or (
      candidacy_id is null
      and submission_id is null
      and strategy_version_id is not null
      and reason_code is null
      and reason_text = private.normalize_strategy_reason(reason_text)
      and actor_kind = 'member'::app.actor_kind
      and actor_member_id is not null
      and actor_person_id is null
      and external_actor_id is null
      and actor_provider_connection_id is null
      and source_type in (
        'strategy_direct_edit', 'strategy_agent_confirmation',
        'strategy_compatibility_review'
      )
      and pg_catalog.jsonb_typeof(structured_feedback_json) = 'object'
    )
  );

-- Existing writer bodies carry the old literal pair. Make their support
-- predicates shared without rewriting the reviewed transactional bodies.
do $patch_strategy_writers$
declare
  function_definition text;
  original_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$base_version.schema_version <> 2
    or base_version.filters_schema_version <> 1
    or base_version.criteria_schema_version <> 1
    or base_version.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$base_version.schema_version <> 2
    or base_version.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      base_version.filters_schema_version,
      base_version.mapping_contract_id
    )$new$
  );
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.approve_strategy(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$version_record.schema_version <> 2
    or version_record.filters_schema_version <> 1
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$version_record.schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      version_record.filters_schema_version,
      version_record.mapping_contract_id
    )$new$
  );
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.strategy_readiness_snapshot(uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$version_record.schema_version <> 2
      or version_record.filters_schema_version is distinct from 1
      or version_record.criteria_schema_version is distinct from 1
      or version_record.mapping_contract_id is distinct from
        'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$version_record.schema_version <> 2
      or version_record.criteria_schema_version is distinct from 1
      or not private.strategy_contract_pair_is_supported(
        version_record.filters_schema_version,
        version_record.mapping_contract_id
      )$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch strategy_readiness_snapshot';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.validate_strategy_v2_version_pre_agent(uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$version_record.schema_version <> 2
    or version_record.filters_schema_version <> 1
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id
      <> 'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$version_record.schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      version_record.filters_schema_version,
      version_record.mapping_contract_id
    )$new$
  );
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.validate_strategy_v2_version(uuid)'::pg_catalog.regprocedure
  ) into function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$version_record.schema_version <> 2
    or version_record.filters_schema_version <> 1
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$version_record.schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      version_record.filters_schema_version,
      version_record.mapping_contract_id
    )$new$
  );
  execute function_definition;
end
$patch_strategy_writers$;

-- Patch the reviewed A4 transaction bodies in place so historical V1 jobs keep
-- their pinned contract while V7/V3 and exact V2 bases use the additive pair.
do $patch_strategy_v2_writers$
declare
  function_definition text;
  original_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.strategy_direct_change_is_valid(jsonb,jsonb,text,jsonb,jsonb)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$if not private.strategy_filters_v1_is_valid(p_new_filters)
    or not private.strategy_criteria_v1_is_valid(
      p_new_criteria, p_new_filters
    ) then$old$,
    $new$if p_new_filters -> 'schemaVersion'
      is distinct from p_base_filters -> 'schemaVersion'
    or not private.strategy_supported_content_is_valid(
      p_new_filters, p_new_criteria,
      (p_new_filters ->> 'schemaVersion')::integer, 1,
      case p_new_filters ->> 'schemaVersion'
        when '1' then
          'crust-person-search-2025-11-01.strategy-filters-v1'
        when '2' then
          'crust-person-search-2025-11-01.strategy-filters-v2'
        else ''
      end
    ) then$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch strategy_direct_change_is_valid';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.validate_strategy_v2_version_pre_agent(uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$if not private.strategy_criteria_v1_is_valid(
    criteria_json, version_record.filters_json
  )$old$,
    $new$if not private.strategy_supported_content_is_valid(
    version_record.filters_json, criteria_json,
    version_record.filters_schema_version,
    version_record.criteria_schema_version,
    version_record.mapping_contract_id
  )$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch validate_strategy_v2_version';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1',
    role_record.id$old$,
    $new$base_version.mapping_contract_id,
    role_record.id$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch edit_strategy metadata';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$or not private.strategy_criteria_v1_is_valid(criteria_json, filters_json)$old$,
    $new$or not private.strategy_supported_content_is_valid(
      filters_json, criteria_json,
      case private.strategy_prompt_mapping_contract_id(
        detail_record.prompt_version_id
      )
        when 'crust-person-search-2025-11-01.strategy-filters-v1' then 1
        when 'crust-person-search-2025-11-01.strategy-filters-v2' then 2
        else 0
      end,
      1,
      coalesce(private.strategy_prompt_mapping_contract_id(
        detail_record.prompt_version_id
      ), '')
    )$new$
  );
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$private.strategy_prompt_mapping_contract_id(
      detail_record.prompt_version_id
    )$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch complete_strategy_generation';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.complete_strategy_agent_turn(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$or not private.strategy_filters_v1_is_valid(effective_filters)
      or not private.strategy_criteria_v1_is_valid(
        effective_criteria,effective_filters
      )$old$,
    $new$or not private.strategy_supported_content_is_valid(
        effective_filters, effective_criteria,
        base_version.filters_schema_version,
        base_version.criteria_schema_version,
        base_version.mapping_contract_id
      )$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch complete_strategy_agent_turn';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.validate_strategy_change_proposal()'::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$or not private.strategy_filters_v1_is_valid(effective_filters)
    or not private.strategy_criteria_v1_is_valid(
      effective_criteria, effective_filters
    )$old$,
    $new$or not private.strategy_supported_content_is_valid(
      effective_filters, effective_criteria,
      base_version.filters_schema_version,
      base_version.criteria_schema_version,
      base_version.mapping_contract_id
    )$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch validate_strategy_change_proposal';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.confirm_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$or not private.strategy_filters_v1_is_valid(new_filters)
    or not private.strategy_criteria_v1_is_valid(new_criteria,new_filters)$old$,
    $new$or not private.strategy_supported_content_is_valid(
      new_filters, new_criteria,
      base_version.filters_schema_version,
      base_version.criteria_schema_version,
      base_version.mapping_contract_id
    )$new$
  );
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1',
    role_record.id$old$,
    $new$base_version.mapping_contract_id,
    role_record.id$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch confirm_strategy_change_proposal';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.request_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$private.strategy_prompt_mapping_contract_id(prompt_record.id)$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch request_strategy_generation';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.claim_strategy_generation(uuid,uuid,text,uuid,uuid,integer)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$private.strategy_prompt_mapping_contract_id(prompt_record.id)$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch claim_strategy_generation';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.retry_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for key share;$old$,
    $new$select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  join app.strategy_generation_jobs as predecessor_prompt_detail
    on predecessor_prompt_detail.job_run_id = p_terminal_job_id
    and predecessor_prompt_detail.prompt_version_id = prompt_row.id
    and predecessor_prompt_detail.prompt_schema_hash = prompt_row.schema_hash
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for key share of prompt_row;$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not pin generation retry prompt';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.validate_strategy_ai_run_provenance()'::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$private.strategy_prompt_mapping_contract_id(prompt_row.id)$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch generation AI provenance';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.submit_strategy_agent_message(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,text,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$or version_record.schema_version <> 2
    or version_record.role_brain_version_id is distinct from role_version.id$old$,
    $new$or version_record.schema_version <> 2
    or private.strategy_prompt_mapping_contract_id(prompt_record.id)
      is distinct from version_record.mapping_contract_id
    or version_record.role_brain_version_id is distinct from role_version.id$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch submit_strategy_agent_message';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.claim_strategy_agent_turn(uuid,uuid,text,uuid,uuid,integer)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$private.strategy_prompt_mapping_contract_id(prompt_record.id)$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch claim_strategy_agent_turn';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.retry_strategy_agent_turn(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$select prompt_row.* into prompt_record
  from app.ai_prompt_versions prompt_row
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null for key share;$old$,
    $new$select prompt_row.* into prompt_record
  from app.ai_prompt_versions prompt_row
  join app.strategy_agent_turns predecessor_prompt_detail
    on predecessor_prompt_detail.job_run_id = p_terminal_job_id
    and predecessor_prompt_detail.prompt_version_id = prompt_row.id
    and predecessor_prompt_detail.prompt_schema_hash = prompt_row.schema_hash
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for key share of prompt_row;$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not pin agent retry prompt';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.validate_strategy_agent_ai_run_provenance()'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    $old$'crust-person-search-2025-11-01.strategy-filters-v1'$old$,
    $new$private.strategy_prompt_mapping_contract_id(prompt_row.id)$new$
  );
  if function_definition = original_definition then
    raise exception 'A5-04 could not patch agent AI provenance';
  end if;
  execute function_definition;
end
$patch_strategy_v2_writers$;

create function private.normalize_strategy_v2_metadata()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.schema_version = 2 and new.filters_json -> 'schemaVersion' = '2'::jsonb
  then
    new.filters_schema_version := 2;
    new.criteria_schema_version := 1;
    new.mapping_contract_id :=
      'crust-person-search-2025-11-01.strategy-filters-v2';
  end if;
  return new;
end
$function$;

create trigger strategy_versions_normalize_v2_metadata
before insert on app.strategy_versions
for each row execute function private.normalize_strategy_v2_metadata();

create function private.strategy_capability_value_checks_v1()
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('field', item.field, 'support', item.support)
    order by item.ordinality
  )
  from (values
    (1, 'any_company_domain', 'unverified'),
    (2, 'any_company_industry', 'unverified'),
    (3, 'any_company_name', 'unverified'),
    (4, 'any_title', 'unverified'),
    (5, 'current_company_domain', 'documented'),
    (6, 'current_company_headcount', 'not_applicable'),
    (7, 'current_company_industry', 'documented'),
    (8, 'current_company_name', 'documented'),
    (9, 'current_company_type', 'documented'),
    (10, 'current_role_description', 'not_applicable'),
    (11, 'current_role_is_primary', 'not_applicable'),
    (12, 'current_role_tenure', 'not_applicable'),
    (13, 'current_title', 'documented'),
    (14, 'headline', 'documented'),
    (15, 'past_company_domain', 'unverified'),
    (16, 'past_company_industry', 'unverified'),
    (17, 'past_company_name', 'documented'),
    (18, 'past_title', 'documented'),
    (19, 'person_city', 'documented'),
    (20, 'person_country', 'documented'),
    (21, 'person_location', 'not_applicable'),
    (22, 'person_region', 'documented'),
    (23, 'profile_summary', 'not_applicable'),
    (24, 'skill', 'documented')
  ) as item(ordinality, field, support)
$function$;

create function private.strategy_capability_response_evidence_v1(
  p_endpoint jsonb
)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'field', required.field,
      'availability', coalesce(
        (
          select evidence.value ->> 'availability'
          from pg_catalog.jsonb_array_elements(
            coalesce(p_endpoint -> 'fields', '[]'::jsonb)
          ) as evidence(value)
          where evidence.value ->> 'field' = required.field
          limit 1
        ),
        'unknown'
      )
    ) order by required.ordinality
  )
  from (values
    (1, 'crustdata_person_id'),
    (2, 'basic_profile.name'),
    (3, 'basic_profile.headline'),
    (4, 'basic_profile.current_title'),
    (5, 'basic_profile.location'),
    (6, 'professional_network.profile_picture_permalink'),
    (7, 'social_handles.professional_network_identifier.profile_url'),
    (8, 'experience.employment_details.current'),
    (9, 'experience.employment_details.past'),
    (10, 'education.schools'),
    (11, 'experience.employment_details.current.description'),
    (12, 'experience.employment_details.past.description')
  ) as required(ordinality, field)
$function$;

create function private.current_strategy_capability_context(
  p_captured_at timestamptz
)
returns jsonb
language plpgsql
stable
strict
set search_path = ''
as $function$
declare
  connection_record app.provider_connections%rowtype;
  observation jsonb;
  endpoint jsonb;
  status_value text := 'not_configured';
begin
  select connection_row.* into connection_record
  from app.provider_connections as connection_row
  where connection_row.provider = 'crust'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global';

  observation := connection_record.config_json -> 'crustAccountObservationV1';
  if not private.crust_account_observation_valid(observation) then
    observation := null;
  end if;
  endpoint := observation #> '{endpoints,search}';
  if observation is not null then
    if endpoint ->> 'access' = 'denied' then
      status_value := 'denied';
    elsif private.crust_discovery_timestamp(observation -> 'expiresAt')
        <= p_captured_at then
      status_value := 'stale';
    elsif observation ->> 'globalStatus' = 'connected'
      and endpoint ->> 'access' = 'granted'
      and endpoint -> 'effectiveRateLimitRpm' <> 'null'::jsonb
      and (endpoint ->> 'effectiveRateLimitRpm')::numeric > 0
      and observation -> 'creditsRemaining' <> '0'::jsonb then
      status_value := 'available';
    elsif observation ->> 'globalErrorCode' = 'provider_not_configured' then
      status_value := 'not_configured';
    else
      status_value := 'unavailable';
    end if;
  elsif connection_record.id is not null then
    status_value := 'unavailable';
  end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'capturedAt', private.enrichment_timestamp(p_captured_at),
    'provider', 'crust',
    'target', pg_catalog.jsonb_build_object(
      'apiVersion', '2025-11-01',
      'compilerContractId', 'strategy-crustdata-compiler-v2',
      'filtersSchemaVersion', 2,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v2',
      'preflightPolicyVersion', 2
    ),
    'search', pg_catalog.jsonb_build_object(
      'status', status_value,
      'endpointAccess', coalesce(endpoint ->> 'access', 'unknown'),
      'observedAt', coalesce(observation -> 'observedAt', 'null'::jsonb),
      'expiresAt', coalesce(observation -> 'expiresAt', 'null'::jsonb),
      'creditsRemaining', coalesce(
        observation -> 'creditsRemaining', 'null'::jsonb
      ),
      'effectiveRateLimitRpm', coalesce(
        endpoint -> 'effectiveRateLimitRpm', 'null'::jsonb
      ),
      'tokenLimitRpm', coalesce(
        observation -> 'tokenLimitRpm', 'null'::jsonb
      ),
      'selectedResponseFields', '[
        "crustdata_person_id",
        "basic_profile.name",
        "basic_profile.headline",
        "basic_profile.current_title",
        "basic_profile.location",
        "professional_network.profile_picture_permalink",
        "social_handles.professional_network_identifier.profile_url",
        "experience.employment_details.current",
        "experience.employment_details.past",
        "education.schools"
      ]'::jsonb
    ),
    'responseEvidence',
      private.strategy_capability_response_evidence_v1(endpoint),
    'valueCheckSupport', private.strategy_capability_value_checks_v1()
  );
end
$function$;

create function private.strategy_capability_context_v1_is_valid(
  p_context jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  captured_at timestamptz;
  observed_at timestamptz;
  expires_at timestamptz;
  search_value jsonb;
begin
  if not private.enrichment_json_keys(
    p_context,
    array[
      'schemaVersion','capturedAt','provider','target','search',
      'responseEvidence','valueCheckSupport'
    ]::text[]
  ) or p_context -> 'schemaVersion' <> '1'::jsonb
    or p_context ->> 'provider' <> 'crust'
    or p_context -> 'target' <> '{
      "apiVersion":"2025-11-01",
      "compilerContractId":"strategy-crustdata-compiler-v2",
      "filtersSchemaVersion":2,
      "mappingContractId":"crust-person-search-2025-11-01.strategy-filters-v2",
      "preflightPolicyVersion":2
    }'::jsonb
    or p_context -> 'valueCheckSupport'
      <> private.strategy_capability_value_checks_v1()
    or pg_catalog.jsonb_typeof(p_context -> 'responseEvidence') <> 'array'
    or pg_catalog.jsonb_array_length(p_context -> 'responseEvidence') <> 12
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_context -> 'responseEvidence')
        with ordinality as evidence(value, ordinality)
      join (values
        (1, 'crustdata_person_id'),
        (2, 'basic_profile.name'),
        (3, 'basic_profile.headline'),
        (4, 'basic_profile.current_title'),
        (5, 'basic_profile.location'),
        (6, 'professional_network.profile_picture_permalink'),
        (7, 'social_handles.professional_network_identifier.profile_url'),
        (8, 'experience.employment_details.current'),
        (9, 'experience.employment_details.past'),
        (10, 'education.schools'),
        (11, 'experience.employment_details.current.description'),
        (12, 'experience.employment_details.past.description')
      ) expected(ordinality, field) using (ordinality)
      where not private.enrichment_json_keys(
          evidence.value, array['field','availability']::text[]
        )
        or evidence.value ->> 'field' <> expected.field
        or evidence.value ->> 'availability' not in (
          'enabled','disabled','unknown'
        )
    ) then
    return false;
  end if;

  captured_at := private.crust_discovery_timestamp(p_context -> 'capturedAt');
  search_value := p_context -> 'search';
  if captured_at is null
    or not private.enrichment_json_keys(
      search_value,
      array[
        'status','endpointAccess','observedAt','expiresAt','creditsRemaining',
        'effectiveRateLimitRpm','tokenLimitRpm','selectedResponseFields'
      ]::text[]
    )
    or search_value ->> 'status' not in (
      'available','denied','not_configured','stale','unavailable'
    )
    or search_value ->> 'endpointAccess' not in ('granted','denied','unknown')
    or search_value -> 'selectedResponseFields' <> '[
      "crustdata_person_id",
      "basic_profile.name",
      "basic_profile.headline",
      "basic_profile.current_title",
      "basic_profile.location",
      "professional_network.profile_picture_permalink",
      "social_handles.professional_network_identifier.profile_url",
      "experience.employment_details.current",
      "experience.employment_details.past",
      "education.schools"
    ]'::jsonb
    or (
      search_value -> 'creditsRemaining' <> 'null'::jsonb
      and not private.enrichment_json_number(
        search_value -> 'creditsRemaining', 9007199254740991, false
      )
    )
    or (
      search_value -> 'effectiveRateLimitRpm' <> 'null'::jsonb
      and not private.enrichment_json_number(
        search_value -> 'effectiveRateLimitRpm', 9007199254740991, true
      )
    )
    or (
      search_value -> 'tokenLimitRpm' <> 'null'::jsonb
      and not private.enrichment_json_number(
        search_value -> 'tokenLimitRpm', 9007199254740991, true
      )
    ) then
    return false;
  end if;
  if search_value -> 'observedAt' <> 'null'::jsonb then
    observed_at := private.crust_discovery_timestamp(
      search_value -> 'observedAt'
    );
  end if;
  if search_value -> 'expiresAt' <> 'null'::jsonb then
    expires_at := private.crust_discovery_timestamp(
      search_value -> 'expiresAt'
    );
  end if;
  if (observed_at is null) <> (expires_at is null)
    or (observed_at is not null and expires_at <= observed_at)
    or (
      search_value ->> 'status' = 'available'
      and (
        search_value ->> 'endpointAccess' <> 'granted'
        or observed_at is null
        or expires_at <= captured_at
        or search_value -> 'effectiveRateLimitRpm' = 'null'::jsonb
        or (search_value ->> 'effectiveRateLimitRpm')::numeric <= 0
        or search_value -> 'creditsRemaining' = '0'::jsonb
      )
    )
    or (
      search_value ->> 'status' = 'denied'
      and search_value ->> 'endpointAccess' <> 'denied'
    ) then
    return false;
  end if;
  return true;
exception when others then
  return false;
end
$function$;

alter table app.strategy_generation_jobs
  add column capability_context_schema_version integer,
  add column capability_context_json jsonb,
  add column capability_context_checksum text,
  add constraint strategy_generation_jobs_capability_context_check check (
    (
      capability_context_schema_version is null
      and capability_context_json is null
      and capability_context_checksum is null
    ) or (
      capability_context_schema_version = 1
      and private.strategy_capability_context_v1_is_valid(
        capability_context_json
      )
      and capability_context_checksum = private.strategy_sha256(
        private.strategy_canonical_json(capability_context_json)
      )
    )
  );

alter table app.strategy_agent_turns
  add column capability_context_schema_version integer,
  add column capability_context_json jsonb,
  add column capability_context_checksum text,
  add constraint strategy_agent_turns_capability_context_check check (
    (
      capability_context_schema_version is null
      and capability_context_json is null
      and capability_context_checksum is null
    ) or (
      capability_context_schema_version = 1
      and private.strategy_capability_context_v1_is_valid(
        capability_context_json
      )
      and capability_context_checksum = private.strategy_sha256(
        private.strategy_canonical_json(capability_context_json)
      )
    )
  );

create function private.pin_strategy_capability_context()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  pinned_context jsonb;
  pinned_schema_version integer;
  pinned_checksum text;
begin
  if new.predecessor_job_run_id is not null then
    if tg_table_name = 'strategy_generation_jobs' then
      select predecessor.capability_context_schema_version,
        predecessor.capability_context_json,
        predecessor.capability_context_checksum
      into pinned_schema_version, pinned_context, pinned_checksum
      from app.strategy_generation_jobs as predecessor
      where predecessor.job_run_id = new.predecessor_job_run_id;
    else
      select predecessor.capability_context_schema_version,
        predecessor.capability_context_json,
        predecessor.capability_context_checksum
      into pinned_schema_version, pinned_context, pinned_checksum
      from app.strategy_agent_turns as predecessor
      where predecessor.job_run_id = new.predecessor_job_run_id;
    end if;
    new.capability_context_schema_version := pinned_schema_version;
    new.capability_context_json := pinned_context;
    new.capability_context_checksum := pinned_checksum;
    return new;
  end if;

  pinned_context := private.current_strategy_capability_context(
    pg_catalog.transaction_timestamp()
  );
  new.capability_context_schema_version := 1;
  new.capability_context_json := pinned_context;
  new.capability_context_checksum := private.strategy_sha256(
    private.strategy_canonical_json(pinned_context)
  );
  return new;
end
$function$;

create trigger strategy_generation_jobs_pin_capability_context
before insert on app.strategy_generation_jobs
for each row execute function private.pin_strategy_capability_context();

create trigger strategy_agent_turns_pin_capability_context
before insert on app.strategy_agent_turns
for each row execute function private.pin_strategy_capability_context();

create function private.protect_strategy_capability_context()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if row(
    new.capability_context_schema_version,
    new.capability_context_json,
    new.capability_context_checksum
  ) is distinct from row(
    old.capability_context_schema_version,
    old.capability_context_json,
    old.capability_context_checksum
  ) then
    raise exception using errcode = '55000',
      message = 'Pinned Strategy capability context is immutable.';
  end if;
  return new;
end
$function$;

create trigger strategy_generation_jobs_capability_context_immutable
before update on app.strategy_generation_jobs
for each row execute function private.protect_strategy_capability_context();

create trigger strategy_agent_turns_capability_context_immutable
before update on app.strategy_agent_turns
for each row execute function private.protect_strategy_capability_context();

alter function private.load_strategy_generation_input(uuid,uuid)
  rename to load_strategy_generation_input_pre_a5_04;

create function private.load_strategy_generation_input(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  input_json jsonb,
  capability_context_json jsonb,
  capability_context_checksum text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  loaded record;
  detail_record app.strategy_generation_jobs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prior.* into loaded
  from private.load_strategy_generation_input_pre_a5_04(
    p_job_id, p_claim_token
  ) as prior;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = p_job_id;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = detail_record.prompt_version_id
    and prompt_row.schema_hash = detail_record.prompt_schema_hash;
  -- Capability discovery is useful evidence for both generations. It does not
  -- choose the output contract: the immutable prompt/output-schema pin does.
  if loaded.outcome = 'loaded'
    and private.strategy_prompt_mapping_contract_id(prompt_record.id) =
      'crust-person-search-2025-11-01.strategy-filters-v2' then
    loaded.input_json := pg_catalog.jsonb_set(
      loaded.input_json,
      '{strategy,mappingContractId}',
      '"crust-person-search-2025-11-01.strategy-filters-v2"'::jsonb
    );
  end if;
  return query select loaded.outcome, loaded.input_json,
    case when loaded.outcome = 'loaded'
      then detail_record.capability_context_json else null end,
    case when loaded.outcome = 'loaded'
      then detail_record.capability_context_checksum else null end;
end
$function$;

alter function private.load_strategy_agent_input(uuid,uuid)
  rename to load_strategy_agent_input_pre_a5_04;

create function private.load_strategy_agent_input(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  input_json jsonb,
  input_envelope_checksum text,
  capability_context_json jsonb,
  capability_context_checksum text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  loaded record;
  turn_record app.strategy_agent_turns%rowtype;
begin
  select prior.* into loaded
  from private.load_strategy_agent_input_pre_a5_04(
    p_job_id, p_claim_token
  ) as prior;
  select detail_row.* into turn_record
  from app.strategy_agent_turns as detail_row
  where detail_row.job_run_id = p_job_id;
  return query select loaded.outcome, loaded.input_json,
    loaded.input_envelope_checksum,
    case when loaded.outcome = 'loaded'
      then turn_record.capability_context_json else null end,
    case when loaded.outcome = 'loaded'
      then turn_record.capability_context_checksum else null end;
end
$function$;

create function private.strategy_filter_leaf_context_rows(
  p_node jsonb,
  p_path text[] default array[]::text[]
)
returns table (item_key text, item_value jsonb, context_path text[])
language plpgsql
immutable
set search_path = ''
as $function$
declare
  child jsonb;
  next_path text[];
begin
  if p_node ->> 'kind' in ('all','any') then
    next_path := p_path || (
      (p_node ->> 'kind') || ':' || (p_node ->> 'id')
    );
    for child in
      select item.value
      from pg_catalog.jsonb_array_elements(p_node -> 'children') item(value)
    loop
      return query select nested.item_key, nested.item_value,
        nested.context_path
      from private.strategy_filter_leaf_context_rows(
        child, next_path
      ) as nested;
    end loop;
  elsif p_node ->> 'kind' in ('same_employment','same_employment_hard') then
    next_path := p_path || (
      (p_node ->> 'kind') || ':' || (p_node ->> 'scope') || ':'
        || (p_node ->> 'id')
    );
    return query select nested.item_key, nested.item_value,
      nested.context_path
    from private.strategy_filter_leaf_context_rows(
      p_node -> 'predicate', next_path
    ) as nested;
  else
    item_key := p_node ->> 'id';
    item_value := p_node;
    context_path := p_path;
    return next;
  end if;
end
$function$;

create function private.strategy_filter_item_context_map(p_filters jsonb)
returns table (item_key text, item_value jsonb, context_path text[])
language plpgsql
immutable
set search_path = ''
as $function$
declare
  clause jsonb;
begin
  return query select nested.item_key, nested.item_value,
    nested.context_path
  from private.strategy_filter_leaf_context_rows(
    p_filters -> 'root', array['root']::text[]
  ) as nested;
  for clause in
    select item.value
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      as item(value)
  loop
    return query select nested.item_key, nested.item_value,
      nested.context_path
    from private.strategy_filter_leaf_context_rows(
      clause,
      array['hard:' || (clause ->> 'id')]::text[]
    ) as nested;
  end loop;
end
$function$;

create function private.strategy_compatibility_grounding_json(
  p_base_strategy_version_id uuid,
  p_new_filters jsonb,
  p_new_criteria jsonb,
  p_reason text
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  with version_scope as (
    select version_row.role_brain_version_id,
      version_row.company_brain_version_id
    from app.strategy_versions version_row
    where version_row.id = p_base_strategy_version_id
  ),
  old_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value,
      leaf.context_path
    from app.strategy_versions version_row
    cross join lateral private.strategy_filter_item_context_map(
      version_row.filters_json
    ) leaf
    where version_row.id = p_base_strategy_version_id
    union all
    select 'criterion', item.value ->> 'id', item.value, array[]::text[]
    from pg_catalog.jsonb_array_elements(
      private.strategy_criteria_json_from_rows(
        p_base_strategy_version_id
      ) -> 'items'
    ) item(value)
  ),
  new_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value,
      leaf.context_path
    from private.strategy_filter_item_context_map(p_new_filters) leaf
    union all
    select 'criterion', item.value ->> 'id', item.value, array[]::text[]
    from pg_catalog.jsonb_array_elements(p_new_criteria -> 'items') item(value)
  ),
  planned_sources as (
    select new_item.block_kind, new_item.item_key,
      source_row.source_ordinal, source_row.source_kind,
      source_row.role_brain_item_id, source_row.company_brain_item_id,
      source_row.member_message_id, source_row.content_checksum
    from new_items new_item
    join old_items old_item
      on old_item.block_kind = new_item.block_kind
      and old_item.item_key = new_item.item_key
      and old_item.item_value = new_item.item_value
      and old_item.context_path = new_item.context_path
    join app.strategy_content_sources source_row
      on source_row.strategy_version_id = p_base_strategy_version_id
      and source_row.block_kind = new_item.block_kind
      and source_row.item_key = new_item.item_key
    union all
    select new_item.block_kind, new_item.item_key, 0, 'human_reason',
      null::uuid, null::uuid, null::uuid,
      private.strategy_sha256(p_reason)
    from new_items new_item
    left join old_items old_item
      on old_item.block_kind = new_item.block_kind
      and old_item.item_key = new_item.item_key
      and old_item.item_value = new_item.item_value
      and old_item.context_path = new_item.context_path
    where old_item.item_key is null
  ),
  role_aliases as (
    select item_row.id,
      private.strategy_role_brain_source_key(
        item_row.role_brain_version_id, item_row.id
      ) as source_key
    from app.role_brain_items item_row
    cross join version_scope
    where item_row.role_brain_version_id = version_scope.role_brain_version_id
  ),
  company_aliases as (
    select item_row.id,
      private.strategy_company_brain_source_key(
        item_row.company_brain_version_id, item_row.id
      ) as source_key
    from app.company_brain_items item_row
    cross join version_scope
    where item_row.company_brain_version_id
      = version_scope.company_brain_version_id
  ),
  entries as (
    select planned.block_kind, planned.item_key,
      pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceKind', planned.source_kind,
        'sourceKey', case planned.source_kind
          when 'role_brain_item' then role_alias.source_key
          when 'company_brain_item' then company_alias.source_key
          when 'member_message' then 'strategy_agent_member_message'
          else 'strategy_direct_edit_reason'
        end,
        'contentChecksum', planned.content_checksum
      ) order by planned.source_ordinal) as sources
    from planned_sources planned
    left join role_aliases role_alias
      on role_alias.id = planned.role_brain_item_id
    left join company_aliases company_alias
      on company_alias.id = planned.company_brain_item_id
    group by planned.block_kind, planned.item_key
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'entries', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'block', case entries.block_kind
          when 'filter' then 'filters' else 'criteria' end,
        'itemKey', entries.item_key,
        'sources', entries.sources
      ) order by case entries.block_kind when 'filter' then 0 else 1 end,
        entries.item_key collate "C"
    ), '[]'::jsonb)
  )
  from entries
$function$;

create function private.strategy_compatibility_proposal_checksum(
  p_base_strategy_version_id uuid,
  p_base_content_checksum text,
  p_after_state jsonb,
  p_warnings jsonb
)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'afterState', p_after_state,
      'baseContentChecksum', p_base_content_checksum,
      'baseStrategyVersionId', p_base_strategy_version_id,
      'proposalSchemaVersion', 1,
      'targetFiltersSchemaVersion', 2,
      'targetMappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v2',
      'warnings', p_warnings
    )
  ))
$function$;

create function private.load_strategy_compatibility_review_base(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  criteria_json jsonb;
  grounding_json jsonb;
  outcome_value text;
begin
  if not exists (
    select 1 from app.members member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'forbidden'
    );
  end if;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  select company_row.* into company_record
  from app.companies company_row where company_row.id = role_record.company_id;
  if role_record.id is null or company_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'not_found'
    );
  elsif role_record.status = 'archived' or role_record.archived_at is not null
    or company_record.status <> 'active'
    or company_record.archived_at is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'inactive'
    );
  end if;

  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id;
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;
  if strategy_record.id is null or version_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'strategy_missing'
    );
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains brain_row where brain_row.role_id = role_record.id;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.company_id = company_record.id;
  if role_brain_record.current_version_id is distinct from
      version_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id is distinct from
      role_brain_record.current_version_id
    or company_brain_record.current_version_id is distinct from
      version_record.company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(
      company_brain_record.current_version_id
    ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'upstream_stale'
    );
  end if;
  if version_record.schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      version_record.filters_schema_version,
      version_record.mapping_contract_id
    )
    or not private.strategy_v2_snapshot_is_supported(version_record.id) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'unsupported_schema'
    );
  end if;

  outcome_value := case
    when version_record.filters_schema_version = 1
      then 'loaded'
    else 'already_supported'
  end;
  criteria_json := private.strategy_criteria_json_from_rows(version_record.id);
  grounding_json := private.strategy_grounding_json_from_rows(version_record.id);
  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', outcome_value,
    'roleId', role_record.id,
    'companyId', company_record.id,
    'strategyId', strategy_record.id,
    'strategyVersionId', version_record.id,
    'strategyVersionNumber', version_record.version_number,
    'strategyRootLockVersion', strategy_record.lock_version,
    'contentChecksum', version_record.content_checksum,
    'groundingChecksum', version_record.grounding_checksum,
    'filtersSchemaVersion', version_record.filters_schema_version,
    'criteriaSchemaVersion', version_record.criteria_schema_version,
    'mappingContractId', version_record.mapping_contract_id,
    'roleBrainVersionId', version_record.role_brain_version_id,
    'companyBrainVersionId', version_record.company_brain_version_id,
    'content', pg_catalog.jsonb_build_object(
      'filters', version_record.filters_json,
      'criteria', criteria_json
    ),
    'grounding', grounding_json
  );
end
$function$;

create function private.load_strategy_execution_readiness(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  approval_record app.strategy_approvals%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  criteria_json jsonb;
  grounding_json jsonb;
  capability_context jsonb;
  capability_checksum text;
  outcome_value text;
  blockers jsonb := '[]'::jsonb;
  missing_evidence jsonb := '[]'::jsonb;
begin
  if not exists (
    select 1 from app.members member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'forbidden'
    );
  end if;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  select company_row.* into company_record
  from app.companies company_row where company_row.id = role_record.company_id;
  if role_record.id is null or company_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'not_found'
    );
  elsif role_record.status = 'archived' or role_record.archived_at is not null
    or company_record.status <> 'active'
    or company_record.archived_at is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outcome', 'inactive'
    );
  end if;

  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id;
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;
  if strategy_record.id is null or version_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'outcome', 'strategy_missing',
      'roleId', role_record.id,
      'companyId', company_record.id,
      'blockers', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'code', 'strategy_missing', 'field', null
        )
      ),
      'expectedMissingEvidence', '[]'::jsonb
    );
  end if;

  criteria_json := private.strategy_criteria_json_from_rows(version_record.id);
  grounding_json := private.strategy_grounding_json_from_rows(version_record.id);
  capability_context := private.current_strategy_capability_context(
    pg_catalog.transaction_timestamp()
  );
  capability_checksum := private.strategy_sha256(
    private.strategy_canonical_json(capability_context)
  );
  select brain_row.* into role_brain_record
  from app.role_brains brain_row where brain_row.role_id = role_record.id;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.company_id = company_record.id;
  select approval_row.* into approval_record
  from app.strategy_approvals approval_row
  where approval_row.strategy_version_id = version_record.id
    and approval_row.strategy_id = strategy_record.id;

  if version_record.schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      version_record.filters_schema_version,
      version_record.mapping_contract_id
    )
    or not private.strategy_v2_snapshot_is_supported(version_record.id) then
    outcome_value := 'unsupported_schema';
    blockers := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code', 'strategy_schema_unsupported', 'field', 'strategy'
    ));
  elsif version_record.filters_schema_version = 1 then
    outcome_value := 'repair_required';
    blockers := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code', 'strategy_requires_compatibility_review',
      'field', 'filters'
    ));
  elsif role_brain_record.current_version_id is distinct from
      version_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id is distinct from
      role_brain_record.current_version_id
    or company_brain_record.current_version_id is distinct from
      version_record.company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(
      company_brain_record.current_version_id
    ) then
    outcome_value := 'upstream_stale';
    blockers := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code', 'strategy_upstream_stale', 'field', 'strategy'
    ));
  elsif strategy_record.latest_approved_version_id
      is distinct from version_record.id
    or approval_record.id is null
    or approval_record.strategy_content_checksum
      is distinct from version_record.content_checksum then
    outcome_value := 'unapproved';
    blockers := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code', 'strategy_unapproved', 'field', 'strategy'
    ));
  elsif capability_context #>> '{search,status}' <> 'available' then
    outcome_value := 'account_unavailable';
    blockers := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code', 'crust_search_' || (
        capability_context #>> '{search,status}'
      ),
      'field', 'provider'
    ));
  else
    outcome_value := 'ready';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'field', evidence.value ->> 'field',
    'availability', evidence.value ->> 'availability'
  ) order by evidence.ordinality), '[]'::jsonb)
  into missing_evidence
  from pg_catalog.jsonb_array_elements(
    capability_context -> 'responseEvidence'
  ) with ordinality as evidence(value, ordinality)
  where evidence.value ->> 'availability' <> 'enabled';

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', outcome_value,
    'asOfDateUtc', (
      pg_catalog.transaction_timestamp() at time zone 'UTC'
    )::date,
    'exactVersionId', version_record.id,
    'roleActive', role_record.status = 'active'
      and role_record.archived_at is null,
    'upstreamCurrent', role_brain_record.current_version_id is not distinct from
        version_record.role_brain_version_id
      and role_brain_record.latest_approved_version_id is not distinct from
        role_brain_record.current_version_id
      and company_brain_record.current_version_id is not distinct from
        version_record.company_brain_version_id
      and private.strategy_company_brain_version_is_ready(
        company_brain_record.current_version_id
      ),
    'approved', strategy_record.latest_approved_version_id is not distinct from
        version_record.id
      and approval_record.id is not null
      and approval_record.strategy_content_checksum is not distinct from
        version_record.content_checksum,
    'accountContext', capability_context,
    'indexedValueChecks', '[]'::jsonb,
    'roleId', role_record.id,
    'companyId', company_record.id,
    'strategyId', strategy_record.id,
    'strategyVersionId', version_record.id,
    'strategyVersionNumber', version_record.version_number,
    'strategyRootLockVersion', strategy_record.lock_version,
    'contentChecksum', version_record.content_checksum,
    'groundingChecksum', version_record.grounding_checksum,
    'filtersSchemaVersion', version_record.filters_schema_version,
    'criteriaSchemaVersion', version_record.criteria_schema_version,
    'mappingContractId', version_record.mapping_contract_id,
    'roleBrainVersionId', version_record.role_brain_version_id,
    'companyBrainVersionId', version_record.company_brain_version_id,
    'approvalId', approval_record.id,
    'approvedAt', approval_record.approved_at,
    'content', pg_catalog.jsonb_build_object(
      'filters', version_record.filters_json,
      'criteria', criteria_json
    ),
    'grounding', grounding_json,
    'capabilityContext', capability_context,
    'capabilityContextChecksum', capability_checksum,
    'blockers', blockers,
    'expectedMissingEvidence', missing_evidence
  );
end
$function$;

create function private.validate_strategy_compatibility_version(
  p_strategy_version_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $function$
declare
  version_record app.strategy_versions%rowtype;
  parent_record app.strategy_versions%rowtype;
  criteria_json jsonb;
  grounding_json jsonb;
  expected_grounding jsonb;
  feedback_record app.feedback_events%rowtype;
begin
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = p_strategy_version_id;
  if version_record.id is null
    or version_record.creation_channel <> 'compatibility_review' then
    return;
  end if;
  select version_row.* into parent_record
  from app.strategy_versions version_row
  where version_row.id = version_record.parent_version_id
    and version_row.strategy_id = version_record.strategy_id;
  select feedback_row.* into feedback_record
  from app.feedback_events feedback_row
  where feedback_row.strategy_version_id = version_record.id
    and feedback_row.kind = 'strategy_edit'::app.feedback_kind;
  criteria_json := private.strategy_criteria_json_from_rows(version_record.id);
  grounding_json := private.strategy_grounding_json_from_rows(
    version_record.id
  );
  expected_grounding := private.strategy_compatibility_grounding_json(
    parent_record.id,
    version_record.filters_json,
    criteria_json,
    version_record.change_reason
  );

  if version_record.schema_version <> 2
    or version_record.filters_schema_version <> 2
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v2'
    or version_record.source <> 'human_edit'::app.strategy_version_source
    or version_record.ai_run_id is not null
    or version_record.created_by_member_id is null
    or version_record.initiated_by_member_id
      is distinct from version_record.created_by_member_id
    or version_record.change_reason is distinct from
      private.normalize_strategy_reason(version_record.change_reason)
    or parent_record.id is null
    or parent_record.schema_version <> 2
    or parent_record.filters_schema_version <> 1
    or parent_record.criteria_schema_version <> 1
    or parent_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'
    or version_record.version_number <> parent_record.version_number + 1
    or version_record.role_id is distinct from parent_record.role_id
    or version_record.company_id is distinct from parent_record.company_id
    or version_record.role_brain_id is distinct from parent_record.role_brain_id
    or version_record.company_brain_id
      is distinct from parent_record.company_brain_id
    or version_record.role_brain_version_id
      is distinct from parent_record.role_brain_version_id
    or version_record.company_brain_version_id
      is distinct from parent_record.company_brain_version_id
    or not private.strategy_supported_content_is_valid(
      version_record.filters_json,
      criteria_json,
      version_record.filters_schema_version,
      version_record.criteria_schema_version,
      version_record.mapping_contract_id
    )
    or version_record.filters_display_text is distinct from
      private.render_strategy_filters_v1(version_record.filters_json)
    or version_record.criteria_display_text is distinct from
      private.render_strategy_criteria_v1(criteria_json)
    or version_record.content_checksum is distinct from
      private.strategy_content_checksum(
        version_record.filters_json, criteria_json
      )
    or grounding_json is distinct from expected_grounding
    or not private.strategy_grounding_v1_is_valid(
      grounding_json, version_record.filters_json, criteria_json
    )
    or version_record.grounding_checksum is distinct from
      private.strategy_grounding_checksum(grounding_json)
    or feedback_record.id is null
    or feedback_record.company_id is distinct from version_record.company_id
    or feedback_record.role_id is distinct from version_record.role_id
    or feedback_record.strategy_version_id is distinct from version_record.id
    or feedback_record.strategy_edit_schema_version <> 1
    or feedback_record.source_type <> 'strategy_compatibility_review'
    or feedback_record.source_id is distinct from version_record.id
    or feedback_record.actor_member_id
      is distinct from version_record.created_by_member_id
    or feedback_record.reason_text is distinct from version_record.change_reason
    or not private.strategy_json_has_exact_keys(
      feedback_record.structured_feedback_json,
      array[
        'schemaVersion','creationChannel','changedBlocks',
        'baseStrategyVersionId','strategyVersionId','proposalChecksum',
        'warnings','warningAcknowledged'
      ]::text[]
    )
    or feedback_record.structured_feedback_json -> 'schemaVersion'
      <> '1'::jsonb
    or feedback_record.structured_feedback_json ->> 'creationChannel'
      <> 'compatibility_review'
    or feedback_record.structured_feedback_json ->> 'baseStrategyVersionId'
      <> parent_record.id::text
    or feedback_record.structured_feedback_json ->> 'strategyVersionId'
      <> version_record.id::text then
    raise exception using errcode = '23514',
      message = 'Compatibility-reviewed Strategy provenance is invalid.';
  end if;
end
$function$;

alter function private.validate_strategy_v2_version(uuid)
  rename to validate_strategy_v2_version_pre_a5_04;

create function private.validate_strategy_v2_version(
  p_strategy_version_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $function$
begin
  if exists (
    select 1 from app.strategy_versions version_row
    where version_row.id = p_strategy_version_id
      and version_row.creation_channel = 'compatibility_review'
  ) then
    perform private.validate_strategy_compatibility_version(
      p_strategy_version_id
    );
  else
    perform private.validate_strategy_v2_version_pre_a5_04(
      p_strategy_version_id
    );
  end if;
end
$function$;

create function private.confirm_strategy_compatibility_review(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_base_version_id uuid,
  p_expected_content_checksum text,
  p_expected_filters_schema_version integer,
  p_expected_mapping_contract_id text,
  p_expected_root_lock_version bigint,
  p_expected_role_brain_version_id uuid,
  p_expected_company_brain_version_id uuid,
  p_after_state jsonb,
  p_target_filters_schema_version integer,
  p_target_mapping_contract_id text,
  p_warnings jsonb,
  p_reason text,
  p_warning_acknowledged boolean,
  p_proposal_checksum text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  strategy_version_id uuid,
  strategy_version_number integer,
  feedback_event_id uuid,
  content_checksum text,
  grounding_checksum text,
  strategy_root_lock_version bigint,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  base_version app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_reason text;
  request_scope text;
  request_hash text;
  calculated_proposal_checksum text;
  new_filters jsonb;
  new_criteria jsonb;
  new_content_checksum text;
  new_grounding jsonb;
  new_grounding_checksum text;
  changed_blocks jsonb;
  warning_codes jsonb;
  response jsonb;
  created_version_id uuid := pg_catalog.gen_random_uuid();
  created_feedback_id uuid := pg_catalog.gen_random_uuid();
  created_version_number integer;
begin
  normalized_reason := private.normalize_strategy_reason(p_reason);
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_expected_base_version_id is null
    or p_expected_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_filters_schema_version is distinct from 1
    or p_expected_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v1'
    or p_expected_root_lock_version is null
    or p_expected_root_lock_version < 0
    or p_expected_role_brain_version_id is null
    or p_expected_company_brain_version_id is null
    or normalized_reason is null
    or normalized_reason is distinct from p_reason
    or p_warning_acknowledged is null
    or p_proposal_checksum !~ '^[0-9a-f]{64}$'
    or p_idempotency_key is null or p_correlation_id is null
    or p_target_filters_schema_version is distinct from 2
    or p_target_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v2'
    or not private.strategy_json_has_exact_keys(
      p_after_state, array['filters','criteria']::text[]
    )
    or pg_catalog.jsonb_typeof(p_warnings) <> 'array'
    or pg_catalog.jsonb_array_length(p_warnings) > 1
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_warnings) warning(value)
      where not private.strategy_json_has_exact_keys(
        warning.value, array['code','filterIds']::text[]
      )
        or warning.value ->> 'code' <>
          'current_role_description_correlation_changed'
        or pg_catalog.jsonb_typeof(warning.value -> 'filterIds') <> 'array'
        or pg_catalog.jsonb_array_length(warning.value -> 'filterIds')
          not between 1 and 40
        or exists (
          select 1
          from pg_catalog.jsonb_array_elements_text(
            warning.value -> 'filterIds'
          ) filter_id(value)
          where filter_id.value !~ '^[a-z][a-z0-9_]{0,63}$'
        )
    ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;

  calculated_proposal_checksum :=
    private.strategy_compatibility_proposal_checksum(
      p_expected_base_version_id, p_expected_content_checksum,
      p_after_state, p_warnings
    );
  if calculated_proposal_checksum is distinct from p_proposal_checksum then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  select company_row.* into company_record
  from app.companies company_row where company_row.id = role_record.company_id;
  if role_record.id is null or company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  elsif role_record.status = 'archived' or role_record.archived_at is not null
    or company_record.status <> 'active'
    or company_record.archived_at is not null then
    return query select 'inactive'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id;
  if strategy_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;

  request_scope := 'strategy.compatibility_review:' || actor_record.id::text
    || ':' || role_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'action', 'confirm_strategy_compatibility_review',
      'actorMemberId', p_actor_member_id,
      'actorAuthUserId', p_actor_auth_user_id,
      'roleId', p_role_id,
      'proposalChecksum', p_proposal_checksum,
      'reason', normalized_reason,
      'warningAcknowledged', p_warning_acknowledged
    )
  ));
  delete from app.idempotency_records expired
  where expired.scope = request_scope
    and expired.idempotency_key = p_idempotency_key::text
    and expired.expires_at <= pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records(
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict(scope, idempotency_key) do nothing
  returning * into idempotency_record;
  if idempotency_record.id is null then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope = request_scope
      and record_row.idempotency_key = p_idempotency_key::text
    for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'strategy_version'
      or idempotency_record.response_json is null then
      return query select 'idempotency_conflict'::text, null::uuid,
        null::uuid, null::integer, null::uuid, null::text, null::text,
        null::bigint, false;
      return;
    end if;
    response := idempotency_record.response_json;
    return query select 'replayed'::text,
      (response ->> 'strategyId')::uuid,
      (response ->> 'strategyVersionId')::uuid,
      (response ->> 'strategyVersionNumber')::integer,
      (response ->> 'feedbackEventId')::uuid,
      response ->> 'contentChecksum', response ->> 'groundingChecksum',
      (response ->> 'strategyRootLockVersion')::bigint, true;
    return;
  end if;

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  select role_row.* into role_record
  from app.roles role_row
  where role_row.id = p_role_id for share;
  select company_row.* into company_record
  from app.companies company_row
  where company_row.id = role_record.company_id for share;
  select brain_row.* into role_brain_record
  from app.role_brains brain_row where brain_row.role_id = role_record.id
  for update;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.company_id = company_record.id for update;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id for update;
  select version_row.* into base_version
  from app.strategy_versions version_row
  where version_row.id = p_expected_base_version_id
    and version_row.strategy_id = strategy_record.id;

  if actor_record.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  elsif company_record.status <> 'active'
    or company_record.archived_at is not null
    or role_record.status = 'archived' or role_record.archived_at is not null
  then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'inactive'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  elsif base_version.id is null
    or strategy_record.current_version_id
      is distinct from p_expected_base_version_id
    or strategy_record.lock_version
      is distinct from p_expected_root_lock_version
    or base_version.content_checksum
      is distinct from p_expected_content_checksum
    or base_version.filters_schema_version
      is distinct from p_expected_filters_schema_version
    or base_version.mapping_contract_id
      is distinct from p_expected_mapping_contract_id then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'stale'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  elsif role_brain_record.current_version_id
      is distinct from p_expected_role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from p_expected_role_brain_version_id
    or company_brain_record.current_version_id
      is distinct from p_expected_company_brain_version_id
    or base_version.role_brain_version_id
      is distinct from p_expected_role_brain_version_id
    or base_version.company_brain_version_id
      is distinct from p_expected_company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(
      p_expected_company_brain_version_id
    ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'upstream_stale'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  elsif base_version.schema_version <> 2
    or base_version.criteria_schema_version <> 1
    or not private.strategy_contract_pair_is_supported(
      base_version.filters_schema_version, base_version.mapping_contract_id
    )
    or not private.strategy_v2_snapshot_is_supported(base_version.id) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'unsupported_schema'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  elsif base_version.filters_schema_version = 2 then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'already_supported'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;

  new_filters := p_after_state -> 'filters';
  new_criteria := p_after_state -> 'criteria';
  changed_blocks := '["filters"]'::jsonb;
  select coalesce(
    pg_catalog.jsonb_agg(warning.value ->> 'code'), '[]'::jsonb
  ) into warning_codes
  from pg_catalog.jsonb_array_elements(p_warnings) warning(value);
  if not private.strategy_supported_content_is_valid(
      new_filters, new_criteria, 2, 1,
      'crust-person-search-2025-11-01.strategy-filters-v2'
    )
    or new_criteria is distinct from
      private.strategy_criteria_json_from_rows(base_version.id)
    or (
      pg_catalog.jsonb_array_length(p_warnings) > 0
      and not p_warning_acknowledged
    ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select case
      when pg_catalog.jsonb_array_length(p_warnings) > 0
        and not p_warning_acknowledged
        then 'warning_acknowledgement_required'
      else 'invalid_content'
    end, null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;

  new_content_checksum := private.strategy_content_checksum(
    new_filters, new_criteria
  );
  if new_content_checksum = base_version.content_checksum then
    update app.idempotency_records record_row
    set status = 'completed', resource_type = null, resource_id = null,
      response_json = pg_catalog.jsonb_build_object('outcome', 'no_change'),
      completed_at = pg_catalog.transaction_timestamp()
    where record_row.id = idempotency_record.id;
    return query select 'no_change'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;

  created_version_number := base_version.version_number + 1;
  new_grounding := private.strategy_compatibility_grounding_json(
    base_version.id, new_filters, new_criteria, normalized_reason
  );
  if not private.strategy_grounding_v1_is_valid(
    new_grounding, new_filters, new_criteria
  ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'invalid_content'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::text, null::text, null::bigint, false;
    return;
  end if;
  new_grounding_checksum := private.strategy_grounding_checksum(new_grounding);

  insert into app.strategy_versions(
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, generation_prompt,
    change_reason, readable_diff_json, ai_run_id, created_by_member_id,
    schema_version, filters_schema_version, criteria_schema_version,
    mapping_contract_id, role_id, company_id, role_brain_id,
    company_brain_id, content_checksum, grounding_checksum,
    creation_channel, initiated_by_member_id
  ) values (
    created_version_id, strategy_record.id, created_version_number,
    base_version.id, 'human_edit', base_version.role_brain_version_id,
    base_version.company_brain_version_id, new_filters,
    private.render_strategy_filters_v1(new_filters),
    private.render_strategy_criteria_v1(new_criteria), null,
    normalized_reason,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'changedBlocks', changed_blocks,
      'warningCodes', warning_codes,
      'proposalChecksum', p_proposal_checksum
    ),
    null, actor_record.id, 2, 2, 1,
    'crust-person-search-2025-11-01.strategy-filters-v2',
    role_record.id, company_record.id, base_version.role_brain_id,
    base_version.company_brain_id, new_content_checksum,
    new_grounding_checksum, 'compatibility_review', actor_record.id
  );

  insert into app.strategy_criteria(
    strategy_version_id, criterion_key, label, description, effect,
    weight_label, weight, ordinal, source_role_brain_item_key,
    hard_constraint_filter_ids
  )
  select created_version_id, item.value ->> 'id', item.value ->> 'label',
    item.value ->> 'description', item.value ->> 'effect',
    item.value ->> 'weightLabel',
    case when item.value -> 'magnitude' = 'null'::jsonb
      then null else (item.value ->> 'magnitude')::numeric end,
    (item.value ->> 'ordinal')::integer, null,
    array(
      select hard.value
      from pg_catalog.jsonb_array_elements_text(
        item.value -> 'hardConstraintFilterIds'
      ) hard(value)
      order by hard.value collate "C"
    )
  from pg_catalog.jsonb_array_elements(new_criteria -> 'items') item(value);

  with old_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value,
      leaf.context_path
    from private.strategy_filter_item_context_map(
      base_version.filters_json
    ) leaf
    union all
    select 'criterion', item.value ->> 'id', item.value, array[]::text[]
    from pg_catalog.jsonb_array_elements(
      private.strategy_criteria_json_from_rows(base_version.id) -> 'items'
    ) item(value)
  ), new_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value,
      leaf.context_path
    from private.strategy_filter_item_context_map(new_filters) leaf
    union all
    select 'criterion', item.value ->> 'id', item.value, array[]::text[]
    from pg_catalog.jsonb_array_elements(new_criteria -> 'items') item(value)
  )
  insert into app.strategy_content_sources(
    strategy_version_id, block_kind, item_key, source_ordinal, source_kind,
    role_brain_version_id, role_brain_item_id,
    company_brain_version_id, company_brain_item_id, member_message_id,
    content_checksum
  )
  select created_version_id, new_item.block_kind, new_item.item_key,
    source_row.source_ordinal, source_row.source_kind,
    source_row.role_brain_version_id, source_row.role_brain_item_id,
    source_row.company_brain_version_id, source_row.company_brain_item_id,
    source_row.member_message_id, source_row.content_checksum
  from new_items new_item
  join old_items old_item
    on old_item.block_kind = new_item.block_kind
    and old_item.item_key = new_item.item_key
    and old_item.item_value = new_item.item_value
    and old_item.context_path = new_item.context_path
  join app.strategy_content_sources source_row
    on source_row.strategy_version_id = base_version.id
    and source_row.block_kind = new_item.block_kind
    and source_row.item_key = new_item.item_key
  union all
  select created_version_id, new_item.block_kind, new_item.item_key,
    0, 'human_reason', null, null, null, null, null,
    private.strategy_sha256(normalized_reason)
  from new_items new_item
  left join old_items old_item
    on old_item.block_kind = new_item.block_kind
    and old_item.item_key = new_item.item_key
    and old_item.item_value = new_item.item_value
    and old_item.context_path = new_item.context_path
  where old_item.item_key is null;

  insert into app.feedback_events(
    id, company_id, role_id, candidacy_id, submission_id,
    strategy_version_id, kind, reason_code, reason_text,
    structured_feedback_json, actor_kind, actor_member_id,
    actor_person_id, external_actor_id, actor_provider_connection_id,
    occurred_at, source_type, source_id, strategy_edit_schema_version
  ) values (
    created_feedback_id, company_record.id, role_record.id, null, null,
    created_version_id, 'strategy_edit', null, normalized_reason,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'creationChannel', 'compatibility_review',
      'changedBlocks', changed_blocks,
      'baseStrategyVersionId', base_version.id,
      'strategyVersionId', created_version_id,
      'proposalChecksum', p_proposal_checksum,
      'warnings', p_warnings,
      'warningAcknowledged', p_warning_acknowledged
    ),
    'member', actor_record.id, null, null, null,
    pg_catalog.transaction_timestamp(),
    'strategy_compatibility_review', created_version_id, 1
  );

  perform private.validate_strategy_v2_version(created_version_id);
  update app.strategies strategy_row
  set current_version_id = created_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id;

  response := pg_catalog.jsonb_build_object(
    'outcome', 'created',
    'strategyId', strategy_record.id,
    'strategyVersionId', created_version_id,
    'strategyVersionNumber', created_version_number,
    'feedbackEventId', created_feedback_id,
    'contentChecksum', new_content_checksum,
    'groundingChecksum', new_grounding_checksum,
    'strategyRootLockVersion', strategy_record.lock_version + 1
  );
  update app.idempotency_records record_row
  set status = 'completed', resource_type = 'strategy_version',
    resource_id = created_version_id, response_json = response,
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;
  insert into app.audit_events(
    action, resource_type, resource_id, actor_kind, member_id,
    request_id, correlation_id, before_json, after_json, occurred_at
  ) values (
    'strategy.compatibility_review_confirmed', 'strategy_version',
    created_version_id, 'member', actor_record.id, p_idempotency_key,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'strategyVersionId', base_version.id,
      'contentChecksum', base_version.content_checksum,
      'rootLockVersion', strategy_record.lock_version
    ),
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'strategyVersionId', created_version_id,
      'contentChecksum', new_content_checksum,
      'rootLockVersion', strategy_record.lock_version + 1,
      'proposalChecksum', p_proposal_checksum
    ),
    pg_catalog.transaction_timestamp()
  );
  return query select 'created'::text, strategy_record.id,
    created_version_id, created_version_number, created_feedback_id,
    new_content_checksum, new_grounding_checksum,
    strategy_record.lock_version + 1, false;
end
$function$;

create or replace function private.validate_strategy_idempotency_terminal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.scope ~ '^strategy\.(generate|generate_retry|edit|approve|agent_message|agent_retry|proposal_reject|proposal_confirm|compatibility_review):'
    and exists (
      select 1
      from app.idempotency_records record_row
      where record_row.id = new.id and record_row.status = 'processing'
    ) then
    raise exception using errcode = '23514',
      message = 'A4/A5 Strategy idempotency claims cannot commit while processing.';
  end if;
  return null;
end
$function$;

comment on function private.strategy_filters_v2_is_valid(jsonb) is
  'Closed Filters V2 validator. It adds current-role description to current-employment correlation and preserves every V1 rule.';
comment on function private.load_strategy_compatibility_review_base(uuid,uuid,uuid) is
  'Active-Member-pair checked exact-current base read for the server-only compatibility planner.';
comment on function private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid) is
  'Append-only compatibility confirmation over a server-computed complete after-state and exact Strategy/Brain locks.';
comment on function private.load_strategy_execution_readiness(uuid,uuid,uuid) is
  'Active-Member-pair checked Strategy/Crust readiness projection; it never estimates provider candidate counts.';

revoke all privileges on function
  private.strategy_contract_pair_is_supported(integer,text),
  private.strategy_prompt_mapping_contract_id(uuid),
  private.strategy_filters_v2_as_v1(jsonb),
  private.strategy_filters_v2_is_valid(jsonb),
  private.strategy_criteria_v2_is_valid(jsonb,jsonb),
  private.strategy_supported_content_is_valid(jsonb,jsonb,integer,integer,text),
  private.strategy_grounding_v1_historical_is_valid(jsonb,jsonb,jsonb),
  private.strategy_content_checksum_v1(jsonb,jsonb),
  private.strategy_capability_value_checks_v1(),
  private.strategy_capability_response_evidence_v1(jsonb),
  private.current_strategy_capability_context(timestamp with time zone),
  private.strategy_capability_context_v1_is_valid(jsonb),
  private.pin_strategy_capability_context(),
  private.protect_strategy_capability_context(),
  private.strategy_filter_leaf_context_rows(jsonb,text[]),
  private.strategy_filter_item_context_map(jsonb),
  private.strategy_compatibility_grounding_json(uuid,jsonb,jsonb,text),
  private.strategy_compatibility_proposal_checksum(uuid,text,jsonb,jsonb),
  private.validate_strategy_compatibility_version(uuid),
  private.load_strategy_generation_input_pre_a5_04(uuid,uuid),
  private.load_strategy_agent_input_pre_a5_04(uuid,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

revoke all privileges on function
  private.load_strategy_generation_input(uuid,uuid),
  private.load_strategy_agent_input(uuid,uuid),
  private.load_strategy_compatibility_review_base(uuid,uuid,uuid),
  private.load_strategy_execution_readiness(uuid,uuid,uuid),
  private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_strategy_generation_input(uuid,uuid),
  private.load_strategy_agent_input(uuid,uuid)
to provena_worker;

grant execute on function
  private.load_strategy_compatibility_review_base(uuid,uuid,uuid),
  private.load_strategy_execution_readiness(uuid,uuid,uuid),
  private.confirm_strategy_compatibility_review(uuid,uuid,uuid,uuid,text,integer,text,bigint,uuid,uuid,jsonb,integer,text,jsonb,text,boolean,text,uuid,uuid)
to provena_web;

reset search_path;
reset role;
commit;
