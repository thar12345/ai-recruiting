begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.normalize_strategy_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  normalized_reason text;
begin
  if p_reason is null then
    return null;
  end if;
  normalized_reason := pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.normalize(p_reason, 'NFC'),
      U&'[\0009-\000D\0020\0085\00A0\1680\2000-\200A\2028-\2029\202F\205F\3000]+',
      ' ',
      'g'
    )
  );
  if pg_catalog.char_length(normalized_reason) not between 1 and 500
    or normalized_reason ~ '[[:cntrl:]]' then
    return null;
  end if;
  return normalized_reason;
end
$function$;

create or replace function private.strategy_grounding_v1_is_valid(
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
  entry jsonb;
  source jsonb;
  expected_count integer;
begin
  if not private.strategy_criteria_v1_is_valid(p_criteria, p_filters)
    or not private.strategy_json_has_exact_keys(
      p_grounding, array['schemaVersion','entries']::text[]
    )
    or p_grounding -> 'schemaVersion' <> '1'::jsonb
    or pg_catalog.jsonb_typeof(p_grounding -> 'entries') <> 'array' then
    return false;
  end if;

  select pg_catalog.count(*)::integer into expected_count
  from (
    select 'filters'::text as block_kind, item_key
    from private.strategy_filter_leaf_ids(p_filters -> 'root')
    union all
    select 'filters', leaves.item_key
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      clause(value)
    cross join lateral private.strategy_filter_leaf_ids(clause.value) leaves
    union all
    select 'criteria', item.value ->> 'id'
    from pg_catalog.jsonb_array_elements(p_criteria -> 'items') item(value)
  ) expected;

  if pg_catalog.jsonb_array_length(p_grounding -> 'entries')
    <> expected_count then
    return false;
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_grounding -> 'entries')
      with ordinality as current_entry(value, ordinality)
    join pg_catalog.jsonb_array_elements(p_grounding -> 'entries')
      with ordinality as previous_entry(value, ordinality)
      on previous_entry.ordinality + 1 = current_entry.ordinality
    where previous_entry.value ->> 'block' = 'criteria'
        and current_entry.value ->> 'block' = 'filters'
      or (
        previous_entry.value ->> 'block' = current_entry.value ->> 'block'
        and (previous_entry.value ->> 'itemKey') collate "C"
          >= (current_entry.value ->> 'itemKey') collate "C"
      )
  ) then
    return false;
  end if;

  for entry in
    select item.value
    from pg_catalog.jsonb_array_elements(p_grounding -> 'entries') item(value)
  loop
    if not private.strategy_json_has_exact_keys(
      entry, array['block','itemKey','sources']::text[]
    )
      or entry ->> 'block' not in ('filters','criteria')
      or (entry ->> 'itemKey') !~ '^[a-z][a-z0-9_]{0,63}$'
      or pg_catalog.jsonb_typeof(entry -> 'sources') <> 'array'
      or pg_catalog.jsonb_array_length(entry -> 'sources') not between 1 and 20
    then
      return false;
    end if;
    for source in
      select item.value
      from pg_catalog.jsonb_array_elements(entry -> 'sources') item(value)
    loop
      if not private.strategy_json_has_exact_keys(
        source, array['sourceKind','sourceKey','contentChecksum']::text[]
      )
        or source ->> 'sourceKind' not in (
          'role_brain_item','company_brain_item','human_reason'
        )
        or source ->> 'contentChecksum' !~ '^[0-9a-f]{64}$'
        or (
          source ->> 'sourceKind' = 'role_brain_item'
          and source ->> 'sourceKey' !~ '^role_source_[0-9]{3}$'
        )
        or (
          source ->> 'sourceKind' = 'company_brain_item'
          and source ->> 'sourceKey' !~ '^company_source_[0-9]{3}$'
        )
        or (
          source ->> 'sourceKind' = 'human_reason'
          and source ->> 'sourceKey' <> 'strategy_direct_edit_reason'
        ) then
        return false;
      end if;
    end loop;
    if (
      select pg_catalog.count(*)
      from pg_catalog.jsonb_array_elements(entry -> 'sources') source(value)
    ) <> (
      select pg_catalog.count(distinct pg_catalog.jsonb_build_array(
        source.value ->> 'sourceKind', source.value ->> 'sourceKey',
        source.value ->> 'contentChecksum'
      ))
      from pg_catalog.jsonb_array_elements(entry -> 'sources') source(value)
    ) then
      return false;
    end if;
  end loop;

  if exists (
    select 1
    from (
      select 'filters'::text as block_kind, item_key
      from private.strategy_filter_leaf_ids(p_filters -> 'root')
      union all
      select 'filters', leaves.item_key
      from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
        clause(value)
      cross join lateral private.strategy_filter_leaf_ids(clause.value) leaves
      union all
      select 'criteria', item.value ->> 'id'
      from pg_catalog.jsonb_array_elements(p_criteria -> 'items') item(value)
    ) expected
    left join lateral (
      select pg_catalog.count(*) as matches
      from pg_catalog.jsonb_array_elements(p_grounding -> 'entries') entry(value)
      where entry.value ->> 'block' = expected.block_kind
        and entry.value ->> 'itemKey' = expected.item_key
    ) grounded on true
    where grounded.matches <> 1
  ) then
    return false;
  end if;
  return true;
exception when others then
  return false;
end
$function$;

create or replace function private.strategy_grounding_json_from_rows(
  p_strategy_version_id uuid
)
returns jsonb
language sql
stable
strict
set search_path = ''
as $function$
  with version_scope as (
    select version_row.role_brain_version_id,
      version_row.company_brain_version_id
    from app.strategy_versions as version_row
    where version_row.id = p_strategy_version_id
  ),
  role_aliases as (
    select item_row.id,
      'role_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'must_have','nice_to_have','anti_pattern','target_company',
            'target_background','salary_band','location_rule','seniority',
            'selling_point'
          ]::text[], item_row.section),
          item_row.ordinal, item_row.id
        )::text,
        3,
        '0'
      ) as source_key
    from app.role_brain_items as item_row
    cross join version_scope
    where item_row.role_brain_version_id
      = version_scope.role_brain_version_id
  ),
  company_aliases as (
    select item_row.id,
      'company_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'what_they_do','stage_and_funding','competitor','talent_source',
            'selling_point'
          ]::text[], item_row.section),
          item_row.ordinal, item_row.id
        )::text,
        3,
        '0'
      ) as source_key
    from app.company_brain_items as item_row
    cross join version_scope
    where item_row.company_brain_version_id
      = version_scope.company_brain_version_id
  ),
  entries as (
    select source_row.block_kind,
      source_row.item_key,
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'sourceKind', source_row.source_kind,
          'sourceKey', case source_row.source_kind
            when 'role_brain_item' then role_alias.source_key
            when 'company_brain_item' then company_alias.source_key
            else 'strategy_direct_edit_reason'
          end,
          'contentChecksum', source_row.content_checksum
        ) order by source_row.source_ordinal
      ) as sources
    from app.strategy_content_sources as source_row
    left join role_aliases as role_alias
      on role_alias.id = source_row.role_brain_item_id
    left join company_aliases as company_alias
      on company_alias.id = source_row.company_brain_item_id
    where source_row.strategy_version_id = p_strategy_version_id
    group by source_row.block_kind, source_row.item_key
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

create function private.strategy_direct_lineage_is_valid(
  p_strategy_version_id uuid
)
returns boolean
language plpgsql
stable
strict
set search_path = ''
as $function$
declare
  version_record app.strategy_versions%rowtype;
  parent_record app.strategy_versions%rowtype;
  parent_criteria jsonb;
  current_criteria jsonb;
  entry record;
  old_value jsonb;
  old_sources jsonb;
  new_sources jsonb;
  reason_checksum text;
begin
  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = p_strategy_version_id;
  if version_record.id is null
    or version_record.creation_channel <> 'direct_edit'
    or version_record.parent_version_id is null then
    return false;
  end if;
  select version_row.* into parent_record
  from app.strategy_versions as version_row
  where version_row.id = version_record.parent_version_id
    and version_row.strategy_id = version_record.strategy_id;
  if parent_record.id is null or parent_record.schema_version <> 2
    or version_record.role_id is distinct from parent_record.role_id
    or version_record.company_id is distinct from parent_record.company_id
    or version_record.role_brain_id is distinct from parent_record.role_brain_id
    or version_record.company_brain_id
      is distinct from parent_record.company_brain_id
    or version_record.role_brain_version_id
      is distinct from parent_record.role_brain_version_id
    or version_record.company_brain_version_id
      is distinct from parent_record.company_brain_version_id
    or version_record.mapping_contract_id
      is distinct from parent_record.mapping_contract_id
    or version_record.content_checksum = parent_record.content_checksum then
    return false;
  end if;
  reason_checksum := private.strategy_sha256(version_record.change_reason);
  parent_criteria := private.strategy_criteria_json_from_rows(parent_record.id);
  current_criteria := private.strategy_criteria_json_from_rows(version_record.id);

  for entry in
    select leaf.item_key, leaf.item_value
    from private.strategy_filter_leaf_map(version_record.filters_json) leaf
  loop
    select leaf.item_value into old_value
    from private.strategy_filter_leaf_map(parent_record.filters_json) leaf
    where leaf.item_key = entry.item_key;
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sourceOrdinal', source_row.source_ordinal,
      'sourceKind', source_row.source_kind,
      'roleBrainVersionId', source_row.role_brain_version_id,
      'roleBrainItemId', source_row.role_brain_item_id,
      'companyBrainVersionId', source_row.company_brain_version_id,
      'companyBrainItemId', source_row.company_brain_item_id,
      'contentChecksum', source_row.content_checksum
    ) order by source_row.source_ordinal) into new_sources
    from app.strategy_content_sources source_row
    where source_row.strategy_version_id = version_record.id
      and source_row.block_kind = 'filter'
      and source_row.item_key = entry.item_key;
    if old_value is not null and old_value = entry.item_value then
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceOrdinal', source_row.source_ordinal,
        'sourceKind', source_row.source_kind,
        'roleBrainVersionId', source_row.role_brain_version_id,
        'roleBrainItemId', source_row.role_brain_item_id,
        'companyBrainVersionId', source_row.company_brain_version_id,
        'companyBrainItemId', source_row.company_brain_item_id,
        'contentChecksum', source_row.content_checksum
      ) order by source_row.source_ordinal) into old_sources
      from app.strategy_content_sources source_row
      where source_row.strategy_version_id = parent_record.id
        and source_row.block_kind = 'filter'
        and source_row.item_key = entry.item_key;
      if new_sources is distinct from old_sources then return false; end if;
    elsif new_sources is distinct from pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'sourceOrdinal', 0,
        'sourceKind', 'human_reason',
        'roleBrainVersionId', null,
        'roleBrainItemId', null,
        'companyBrainVersionId', null,
        'companyBrainItemId', null,
        'contentChecksum', reason_checksum
      )
    ) then
      return false;
    end if;
    old_value := null;
    old_sources := null;
    new_sources := null;
  end loop;

  for entry in
    select item.value ->> 'id' as item_key, item.value as item_value
    from pg_catalog.jsonb_array_elements(current_criteria -> 'items') item(value)
  loop
    select item.value into old_value
    from pg_catalog.jsonb_array_elements(parent_criteria -> 'items') item(value)
    where item.value ->> 'id' = entry.item_key;
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sourceOrdinal', source_row.source_ordinal,
      'sourceKind', source_row.source_kind,
      'roleBrainVersionId', source_row.role_brain_version_id,
      'roleBrainItemId', source_row.role_brain_item_id,
      'companyBrainVersionId', source_row.company_brain_version_id,
      'companyBrainItemId', source_row.company_brain_item_id,
      'contentChecksum', source_row.content_checksum
    ) order by source_row.source_ordinal) into new_sources
    from app.strategy_content_sources source_row
    where source_row.strategy_version_id = version_record.id
      and source_row.block_kind = 'criterion'
      and source_row.item_key = entry.item_key;
    if old_value is not null and old_value = entry.item_value then
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceOrdinal', source_row.source_ordinal,
        'sourceKind', source_row.source_kind,
        'roleBrainVersionId', source_row.role_brain_version_id,
        'roleBrainItemId', source_row.role_brain_item_id,
        'companyBrainVersionId', source_row.company_brain_version_id,
        'companyBrainItemId', source_row.company_brain_item_id,
        'contentChecksum', source_row.content_checksum
      ) order by source_row.source_ordinal) into old_sources
      from app.strategy_content_sources source_row
      where source_row.strategy_version_id = parent_record.id
        and source_row.block_kind = 'criterion'
        and source_row.item_key = entry.item_key;
      if new_sources is distinct from old_sources then return false; end if;
    elsif new_sources is distinct from pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'sourceOrdinal', 0,
        'sourceKind', 'human_reason',
        'roleBrainVersionId', null,
        'roleBrainItemId', null,
        'companyBrainVersionId', null,
        'companyBrainItemId', null,
        'contentChecksum', reason_checksum
      )
    ) then
      return false;
    end if;
    old_value := null;
    old_sources := null;
    new_sources := null;
  end loop;
  return true;
exception when others then
  return false;
end
$function$;

alter table app.feedback_events
  add column strategy_edit_schema_version integer,
  add constraint feedback_events_strategy_edit_schema_check check (
    strategy_edit_schema_version is null
    or (
      kind = 'strategy_edit'::app.feedback_kind
      and strategy_edit_schema_version = 1
    )
  ),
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
        'strategy_direct_edit', 'strategy_agent_confirmation'
      )
      and pg_catalog.jsonb_typeof(structured_feedback_json) = 'object'
    )
  );

create unique index feedback_events_strategy_edit_v1_version_key
on app.feedback_events (strategy_version_id)
where kind = 'strategy_edit'::app.feedback_kind
  and strategy_edit_schema_version = 1
  and strategy_version_id is not null;

alter table app.strategy_content_sources
  drop constraint strategy_content_sources_brain_xor_check,
  add constraint strategy_content_sources_source_xor_check check (
    (
      source_kind = 'role_brain_item'
      and role_brain_version_id is not null
      and role_brain_item_id is not null
      and company_brain_version_id is null
      and company_brain_item_id is null
    )
    or (
      source_kind = 'company_brain_item'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is not null
      and company_brain_item_id is not null
    )
    or (
      source_kind = 'human_reason'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is null
      and company_brain_item_id is null
    )
  );

alter table app.strategy_versions
  add constraint strategy_versions_direct_edit_shape_check check (
    schema_version <> 2
    or creation_channel <> 'direct_edit'
    or (
      source = 'human_edit'::app.strategy_version_source
      and ai_run_id is null
      and initiated_by_member_id = created_by_member_id
      and change_reason = private.normalize_strategy_reason(change_reason)
    )
  );

create function private.strategy_filter_leaf_rows(p_node jsonb)
returns table (item_key text, item_value jsonb)
language plpgsql
immutable
set search_path = ''
as $function$
declare
  child jsonb;
begin
  if p_node ->> 'kind' in ('all','any') then
    for child in
      select entry.value
      from pg_catalog.jsonb_array_elements(p_node -> 'children') entry(value)
    loop
      return query select nested.item_key, nested.item_value
      from private.strategy_filter_leaf_rows(child) as nested;
    end loop;
  elsif p_node ->> 'kind' in ('same_employment','same_employment_hard') then
    return query select nested.item_key, nested.item_value
    from private.strategy_filter_leaf_rows(p_node -> 'predicate') as nested;
  else
    item_key := p_node ->> 'id';
    item_value := p_node;
    return next;
  end if;
end
$function$;

create function private.strategy_filter_leaf_map(p_filters jsonb)
returns table (item_key text, item_value jsonb)
language sql
immutable
set search_path = ''
as $function$
  select leaf.item_key, leaf.item_value
  from private.strategy_filter_leaf_rows(p_filters -> 'root') as leaf
  union all
  select leaf.item_key, leaf.item_value
  from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
    as clause(value)
  cross join lateral private.strategy_filter_leaf_rows(clause.value) as leaf
$function$;

create function private.strategy_remove_filter_node(
  p_node jsonb,
  p_item_key text
)
returns jsonb
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  rebuilt_children jsonb;
begin
  if p_node ->> 'kind' not in ('all','any') then
    return p_node;
  end if;
  select coalesce(pg_catalog.jsonb_agg(
    case
      when child.value ->> 'kind' in ('all','any')
        then private.strategy_remove_filter_node(child.value, p_item_key)
      else child.value
    end
    order by child.ordinality
  ) filter (where child.value ->> 'id' <> p_item_key), '[]'::jsonb)
  into rebuilt_children
  from pg_catalog.jsonb_array_elements(p_node -> 'children')
    with ordinality as child(value, ordinality);
  return pg_catalog.jsonb_set(p_node, '{children}', rebuilt_children, false);
end
$function$;

create function private.strategy_remove_hard_clause(
  p_hard_constraints jsonb,
  p_item_key text
)
returns jsonb
language sql
immutable
strict
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(clause.value order by clause.ordinality)
    filter (where clause.value ->> 'id' <> p_item_key), '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(p_hard_constraints)
    with ordinality as clause(value, ordinality)
$function$;

create function private.strategy_correlated_hard_move_is_valid(
  p_old_filters jsonb,
  p_new_filters jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  candidate_count integer := 0;
begin
  if p_old_filters -> 'root' = p_new_filters -> 'root' then
    return true;
  end if;

  select pg_catalog.count(*)::integer into candidate_count
  from pg_catalog.jsonb_path_query(
    p_old_filters -> 'root',
    'strict $.** ? (@.kind == "same_employment")'::pg_catalog.jsonpath
  ) as old_group(value)
  join pg_catalog.jsonb_array_elements(
    p_new_filters -> 'hardConstraints'
  ) as new_clause(value)
    on new_clause.value ->> 'id' = old_group.value ->> 'id'
    and new_clause.value ->> 'kind' = 'same_employment_hard'
    and new_clause.value ->> 'scope' = old_group.value ->> 'scope'
    and new_clause.value -> 'predicate' = old_group.value -> 'predicate'
  where private.strategy_remove_filter_node(
      p_old_filters -> 'root', old_group.value ->> 'id'
    ) = p_new_filters -> 'root'
    and private.strategy_remove_hard_clause(
      p_new_filters -> 'hardConstraints', old_group.value ->> 'id'
    ) = p_old_filters -> 'hardConstraints';
  if candidate_count = 1 then
    return true;
  end if;

  select pg_catalog.count(*)::integer into candidate_count
  from pg_catalog.jsonb_array_elements(
    p_old_filters -> 'hardConstraints'
  ) as old_clause(value)
  join pg_catalog.jsonb_path_query(
    p_new_filters -> 'root',
    'strict $.** ? (@.kind == "same_employment")'::pg_catalog.jsonpath
  ) as new_group(value)
    on new_group.value ->> 'id' = old_clause.value ->> 'id'
    and new_group.value ->> 'scope' = old_clause.value ->> 'scope'
    and new_group.value -> 'predicate' = old_clause.value -> 'predicate'
  where old_clause.value ->> 'kind' = 'same_employment_hard'
    and private.strategy_remove_filter_node(
      p_new_filters -> 'root', new_group.value ->> 'id'
    ) = p_old_filters -> 'root'
    and private.strategy_remove_hard_clause(
      p_old_filters -> 'hardConstraints', new_group.value ->> 'id'
    ) = p_new_filters -> 'hardConstraints';
  return candidate_count = 1;
exception when others then
  return false;
end
$function$;

create function private.strategy_direct_change_is_valid(
  p_base_filters jsonb,
  p_base_criteria jsonb,
  p_change_kind text,
  p_new_filters jsonb,
  p_new_criteria jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if not private.strategy_filters_v1_is_valid(p_new_filters)
    or not private.strategy_criteria_v1_is_valid(
      p_new_criteria, p_new_filters
    ) then
    return false;
  end if;

  if p_base_filters = p_new_filters and p_base_criteria = p_new_criteria then
    return true;
  end if;

  if p_change_kind = 'filters' then
    return p_base_criteria = p_new_criteria
      and p_base_filters -> 'hardConstraints'
        = p_new_filters -> 'hardConstraints';
  elsif p_change_kind = 'criteria' then
    return p_base_filters = p_new_filters
      and not exists (
        select 1
        from (
          select item.value ->> 'id' as item_key,
            item.value ->> 'effect' as effect,
            item.value -> 'hardConstraintFilterIds' as hard_ids
          from pg_catalog.jsonb_array_elements(
            p_base_criteria -> 'items'
          ) item(value)
          where item.value ->> 'effect' = 'hard_exclude'
        ) old_hard
        full join (
          select item.value ->> 'id' as item_key,
            item.value ->> 'effect' as effect,
            item.value -> 'hardConstraintFilterIds' as hard_ids
          from pg_catalog.jsonb_array_elements(
            p_new_criteria -> 'items'
          ) item(value)
          where item.value ->> 'effect' = 'hard_exclude'
        ) new_hard using (item_key)
        where old_hard.item_key is null or new_hard.item_key is null
          or old_hard.effect is distinct from new_hard.effect
          or old_hard.hard_ids is distinct from new_hard.hard_ids
      );
  elsif p_change_kind = 'hard_exclusion_bundle' then
    return p_base_filters is distinct from p_new_filters
      and p_base_criteria is distinct from p_new_criteria
      and p_base_filters -> 'hardConstraints'
        is distinct from p_new_filters -> 'hardConstraints'
      and (
        select coalesce(pg_catalog.jsonb_agg(
          item.value - 'ordinal' order by item.ordinality
        ), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(p_base_criteria -> 'items')
          with ordinality as item(value, ordinality)
        where item.value ->> 'effect' = 'hard_exclude'
      ) is distinct from (
        select coalesce(pg_catalog.jsonb_agg(
          item.value - 'ordinal' order by item.ordinality
        ), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(p_new_criteria -> 'items')
          with ordinality as item(value, ordinality)
        where item.value ->> 'effect' = 'hard_exclude'
      )
      and private.strategy_correlated_hard_move_is_valid(
        p_base_filters, p_new_filters
      )
      and (
        select coalesce(pg_catalog.jsonb_agg(
          item.value - 'ordinal' order by item.ordinality
        ), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(p_base_criteria -> 'items')
          with ordinality as item(value, ordinality)
        where item.value ->> 'effect' <> 'hard_exclude'
      ) = (
        select coalesce(pg_catalog.jsonb_agg(
          item.value - 'ordinal' order by item.ordinality
        ), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(p_new_criteria -> 'items')
          with ordinality as item(value, ordinality)
        where item.value ->> 'effect' <> 'hard_exclude'
      );
  end if;
  return false;
exception when others then
  return false;
end
$function$;

create function private.validate_strategy_feedback_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  version_record app.strategy_versions%rowtype;
begin
  if new.strategy_edit_schema_version is null then
    return new;
  end if;
  if new.source_type = 'strategy_direct_edit' then
    select version_row.* into version_record
    from app.strategy_versions as version_row
    where version_row.id = new.strategy_version_id;
    if version_record.id is null
      or version_record.schema_version <> 2
      or version_record.creation_channel <> 'direct_edit'
      or new.company_id is distinct from version_record.company_id
      or new.role_id is distinct from version_record.role_id
      or new.source_id is distinct from version_record.id
      or new.actor_member_id is distinct from version_record.created_by_member_id
      or new.reason_text is distinct from version_record.change_reason
      or not private.strategy_json_has_exact_keys(
        new.structured_feedback_json,
        array[
          'schemaVersion','creationChannel','changeKind','changedBlocks',
          'baseStrategyVersionId','strategyVersionId'
        ]::text[]
      )
      or new.structured_feedback_json -> 'schemaVersion' <> '1'::jsonb
      or new.structured_feedback_json ->> 'creationChannel' <> 'direct_edit'
      or new.structured_feedback_json ->> 'changeKind' not in (
        'filters','criteria','hard_exclusion_bundle'
      )
      or (new.structured_feedback_json -> 'changedBlocks') is distinct from (
        case new.structured_feedback_json ->> 'changeKind'
          when 'filters' then '["filters"]'::jsonb
          when 'criteria' then '["criteria"]'::jsonb
          else '["filters","criteria"]'::jsonb
        end
      )
      or new.structured_feedback_json ->> 'baseStrategyVersionId'
        is distinct from version_record.parent_version_id::text
      or new.structured_feedback_json ->> 'strategyVersionId'
        is distinct from version_record.id::text then
      raise exception using errcode = '23514',
        message = 'Direct Strategy Feedback provenance is invalid.';
    end if;
  end if;
  return new;
end
$function$;

create trigger feedback_events_strategy_edit_v1_validate
before insert on app.feedback_events
for each row execute function private.validate_strategy_feedback_v1();

create or replace function private.validate_strategy_v2_version(
  p_strategy_version_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $function$
declare
  version_record app.strategy_versions%rowtype;
  criteria_json jsonb;
  grounding_json jsonb;
  expected_item_count integer;
  actual_item_count integer;
begin
  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = p_strategy_version_id;

  if version_record.id is null or version_record.schema_version = 1 then
    return;
  end if;

  if version_record.schema_version <> 2
    or version_record.filters_schema_version <> 1
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id
      <> 'crust-person-search-2025-11-01.strategy-filters-v1'
    or version_record.role_id is null
    or version_record.company_id is null
    or version_record.role_brain_id is null
    or version_record.company_brain_id is null
    or version_record.company_brain_version_id is null
    or version_record.content_checksum !~ '^[0-9a-f]{64}$'
    or version_record.grounding_checksum !~ '^[0-9a-f]{64}$'
    or version_record.generation_prompt is not null
    or (
      version_record.version_number = 1
      and version_record.parent_version_id is not null
    )
    or (
      version_record.version_number > 1
      and not exists (
        select 1
        from app.strategy_versions as parent_row
        where parent_row.id = version_record.parent_version_id
          and parent_row.strategy_id = version_record.strategy_id
          and parent_row.version_number = version_record.version_number - 1
      )
    ) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 version metadata is invalid.';
  end if;

  criteria_json := private.strategy_criteria_json_from_rows(
    version_record.id
  );
  if not private.strategy_criteria_v1_is_valid(
    criteria_json, version_record.filters_json
  )
    or version_record.filters_display_text is distinct from
      private.render_strategy_filters_v1(version_record.filters_json)
    or version_record.criteria_display_text is distinct from
      private.render_strategy_criteria_v1(criteria_json)
    or version_record.content_checksum is distinct from
      private.strategy_content_checksum(
        version_record.filters_json, criteria_json
      ) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 canonical content is invalid.';
  end if;

  select pg_catalog.count(*)::integer into expected_item_count
  from (
    select item_key
    from private.strategy_filter_leaf_ids(version_record.filters_json -> 'root')
    union all
    select leaves.item_key
    from pg_catalog.jsonb_array_elements(
      version_record.filters_json -> 'hardConstraints'
    ) clause(value)
    cross join lateral private.strategy_filter_leaf_ids(clause.value) leaves
    union all
    select item.value ->> 'id'
    from pg_catalog.jsonb_array_elements(criteria_json -> 'items') item(value)
  ) expected;

  select pg_catalog.count(*)::integer into actual_item_count
  from (
    select source_row.block_kind, source_row.item_key
    from app.strategy_content_sources as source_row
    where source_row.strategy_version_id = version_record.id
    group by source_row.block_kind, source_row.item_key
  ) actual;

  if actual_item_count <> expected_item_count
    or exists (
      select 1
      from app.strategy_content_sources as source_row
      where source_row.strategy_version_id = version_record.id
        and (
          source_row.source_kind not in (
            'role_brain_item','company_brain_item','human_reason'
          )
          or (
            source_row.source_kind = 'role_brain_item'
            and (
              source_row.role_brain_version_id is distinct from
                version_record.role_brain_version_id
              or source_row.content_checksum is distinct from (
                select private.strategy_sha256(item_row.display_text)
                from app.role_brain_items as item_row
                where item_row.id = source_row.role_brain_item_id
                  and item_row.role_brain_version_id
                    = source_row.role_brain_version_id
              )
            )
          )
          or (
            source_row.source_kind = 'company_brain_item'
            and (
              source_row.company_brain_version_id is distinct from
                version_record.company_brain_version_id
              or source_row.content_checksum is distinct from (
                select private.strategy_sha256(item_row.display_text)
                from app.company_brain_items as item_row
                where item_row.id = source_row.company_brain_item_id
                  and item_row.company_brain_version_id
                    = source_row.company_brain_version_id
              )
            )
          )
          or (
            source_row.source_kind = 'human_reason'
            and version_record.creation_channel <> 'direct_edit'
          )
        )
    )
    or exists (
      select 1
      from (
        select source_row.block_kind, source_row.item_key,
          pg_catalog.count(*) as source_count,
          pg_catalog.min(source_row.source_ordinal) as minimum_ordinal,
          pg_catalog.max(source_row.source_ordinal) as maximum_ordinal
        from app.strategy_content_sources as source_row
        where source_row.strategy_version_id = version_record.id
        group by source_row.block_kind, source_row.item_key
      ) grouped
      where grouped.minimum_ordinal <> 0
        or grouped.maximum_ordinal <> grouped.source_count - 1
    ) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 source coverage is invalid.';
  end if;

  grounding_json := private.strategy_grounding_json_from_rows(
    version_record.id
  );
  if not private.strategy_grounding_v1_is_valid(
    grounding_json, version_record.filters_json, criteria_json
  ) or version_record.grounding_checksum is distinct from
    private.strategy_grounding_checksum(grounding_json) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 grounding checksum is invalid.';
  end if;

  if version_record.creation_channel = 'brain_generation' and (
    version_record.source <> 'brain_generated'::app.strategy_version_source
    or version_record.ai_run_id is null
    or version_record.created_by_member_id is not null
    or version_record.change_reason is not null
    or exists (
      select 1 from app.strategy_content_sources source_row
      where source_row.strategy_version_id = version_record.id
        and source_row.source_kind not in (
          'role_brain_item','company_brain_item'
        )
    )
    or not private.strategy_generated_coordinates_are_grounded(
      version_record.filters_json,
      grounding_json,
      version_record.role_brain_version_id,
      version_record.company_brain_version_id
    )
    or not private.strategy_generated_anti_patterns_are_grounded(
      criteria_json,
      grounding_json,
      version_record.role_brain_version_id
    )
    or not exists (
      select 1
      from app.ai_runs as run_row
      join app.strategy_generation_jobs as detail_row
        on detail_row.job_run_id = run_row.job_run_id
        and detail_row.result_strategy_version_id = version_record.id
      where run_row.id = version_record.ai_run_id
        and run_row.capability = 'strategy_generation'
        and run_row.status = 'succeeded'::app.work_status
        and run_row.prompt_version_id = detail_row.prompt_version_id
        and detail_row.strategy_id = version_record.strategy_id
        and detail_row.requester_member_id
          = version_record.initiated_by_member_id
    )
  ) then
    raise exception using errcode = '23514',
      message = 'Generated Strategy provenance is invalid.';
  end if;

  if version_record.creation_channel = 'direct_edit' and (
    version_record.source <> 'human_edit'::app.strategy_version_source
    or version_record.ai_run_id is not null
    or version_record.created_by_member_id is null
    or version_record.initiated_by_member_id
      is distinct from version_record.created_by_member_id
    or version_record.change_reason is distinct from
      private.normalize_strategy_reason(version_record.change_reason)
    or not private.strategy_direct_lineage_is_valid(version_record.id)
    or not exists (
      select 1 from app.feedback_events feedback_row
      where feedback_row.strategy_version_id = version_record.id
        and feedback_row.kind = 'strategy_edit'::app.feedback_kind
        and feedback_row.strategy_edit_schema_version = 1
        and feedback_row.source_type = 'strategy_direct_edit'
        and feedback_row.source_id = version_record.id
        and feedback_row.actor_member_id = version_record.created_by_member_id
        and feedback_row.reason_text = version_record.change_reason
        and feedback_row.role_id = version_record.role_id
        and feedback_row.company_id = version_record.company_id
    )
  ) then
    raise exception using errcode = '23514',
      message = 'Direct Strategy edit provenance is invalid.';
  end if;
end
$function$;

create function private.strategy_v2_snapshot_is_supported(
  p_strategy_version_id uuid
)
returns boolean
language plpgsql
stable
strict
set search_path = ''
as $function$
begin
  perform private.validate_strategy_v2_version(p_strategy_version_id);
  return true;
exception when others then
  return false;
end
$function$;

create function private.strategy_direct_grounding_json(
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
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value
    from app.strategy_versions version_row
    cross join lateral private.strategy_filter_leaf_map(
      version_row.filters_json
    ) leaf
    where version_row.id = p_base_strategy_version_id
    union all
    select 'criterion', item.value ->> 'id', item.value
    from pg_catalog.jsonb_array_elements(
      private.strategy_criteria_json_from_rows(
        p_base_strategy_version_id
      ) -> 'items'
    ) item(value)
  ),
  new_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value
    from private.strategy_filter_leaf_map(p_new_filters) leaf
    union all
    select 'criterion', item.value ->> 'id', item.value
    from pg_catalog.jsonb_array_elements(p_new_criteria -> 'items') item(value)
  ),
  planned_sources as (
    select new_item.block_kind, new_item.item_key,
      source_row.source_ordinal, source_row.source_kind,
      source_row.role_brain_item_id, source_row.company_brain_item_id,
      source_row.content_checksum
    from new_items new_item
    join old_items old_item
      on old_item.block_kind = new_item.block_kind
      and old_item.item_key = new_item.item_key
      and old_item.item_value = new_item.item_value
    join app.strategy_content_sources source_row
      on source_row.strategy_version_id = p_base_strategy_version_id
      and source_row.block_kind = new_item.block_kind
      and source_row.item_key = new_item.item_key
    union all
    select new_item.block_kind, new_item.item_key, 0, 'human_reason',
      null::uuid, null::uuid, private.strategy_sha256(p_reason)
    from new_items new_item
    left join old_items old_item
      on old_item.block_kind = new_item.block_kind
      and old_item.item_key = new_item.item_key
    where old_item.item_key is null
      or old_item.item_value is distinct from new_item.item_value
  ),
  role_aliases as (
    select item_row.id,
      'role_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'must_have','nice_to_have','anti_pattern','target_company',
            'target_background','salary_band','location_rule','seniority',
            'selling_point'
          ]::text[], item_row.section), item_row.ordinal, item_row.id
        )::text, 3, '0'
      ) as source_key
    from app.role_brain_items item_row
    cross join version_scope
    where item_row.role_brain_version_id
      = version_scope.role_brain_version_id
  ),
  company_aliases as (
    select item_row.id,
      'company_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'what_they_do','stage_and_funding','competitor','talent_source',
            'selling_point'
          ]::text[], item_row.section), item_row.ordinal, item_row.id
        )::text, 3, '0'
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

create or replace function private.validate_strategy_idempotency_terminal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.scope ~ (
      '^strategy\.(generate|generate_retry|edit|approve):'
      || '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-'
      || '[89ab][0-9a-f]{3}-[0-9a-f]{12}:'
      || '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-'
      || '[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    )
    and exists (
      select 1
      from app.idempotency_records as record_row
      where record_row.id = new.id and record_row.status = 'processing'
    ) then
    raise exception using errcode = '23514',
      message = 'A4 idempotency claims cannot commit while processing.';
  end if;
  return null;
end
$function$;

create function private.edit_strategy(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_current_version_id uuid,
  p_expected_content_checksum text,
  p_expected_root_lock_version bigint,
  p_change_kind text,
  p_replacement_filters jsonb,
  p_replacement_criteria jsonb,
  p_reason text,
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
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  base_version app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_version app.company_brain_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_reason text;
  request_scope text;
  request_hash text;
  base_criteria jsonb;
  new_filters jsonb;
  new_criteria jsonb;
  new_content_checksum text;
  new_grounding jsonb;
  new_grounding_checksum text;
  created_version_id uuid := pg_catalog.gen_random_uuid();
  created_feedback_id uuid := pg_catalog.gen_random_uuid();
  created_version_number integer;
  changed_blocks jsonb;
  response jsonb;
  new_claim boolean := false;
begin
  normalized_reason := private.normalize_strategy_reason(p_reason);
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_expected_current_version_id is null
    or p_expected_content_checksum is null
    or p_expected_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_root_lock_version is null
    or p_expected_root_lock_version < 0
    or p_change_kind is null
    or p_change_kind not in ('filters','criteria','hard_exclusion_bundle')
    or normalized_reason is null
    or p_idempotency_key is null or p_correlation_id is null then
    return query select case when normalized_reason is null
      then 'invalid_reason' else 'idempotency_conflict' end,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  if (p_change_kind = 'filters' and (
      p_replacement_filters is null or p_replacement_criteria is not null
    )) or (p_change_kind = 'criteria' and (
      p_replacement_filters is not null or p_replacement_criteria is null
    )) or (p_change_kind = 'hard_exclusion_bundle' and (
      p_replacement_filters is null or p_replacement_criteria is null
    )) then
    return query select 'invalid_content'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'forbidden'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = role_record.company_id;
  if strategy_record.id is null then
    return query select 'not_found'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;

  request_scope := 'strategy.edit:' || actor_record.id::text
    || ':' || strategy_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'action', 'edit_strategy',
      'actorMemberId', p_actor_member_id,
      'actorAuthUserId', p_actor_auth_user_id,
      'roleId', p_role_id,
      'strategyId', strategy_record.id,
      'expectedCurrentVersionId', p_expected_current_version_id,
      'expectedContentChecksum', p_expected_content_checksum,
      'expectedRootLockVersion', p_expected_root_lock_version,
      'changeKind', p_change_kind,
      'replacementFilters', p_replacement_filters,
      'replacementCriteria', p_replacement_criteria,
      'reason', normalized_reason
    )
  ));

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  select company_row.* into company_record
  from app.companies company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for share;
  if actor_record.id is null then
    return query select 'forbidden'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  if company_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null or role_record.id is null
    or role_record.status = 'archived' or role_record.archived_at is not null
  then
    return query select 'inactive'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;

  delete from app.idempotency_records expired
  where expired.scope = request_scope
    and expired.idempotency_key = p_idempotency_key::text
    and expired.expires_at <= pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope, idempotency_key) do nothing
  returning * into idempotency_record;
  new_claim := idempotency_record.id is not null;

  if not new_claim then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope = request_scope
      and record_row.idempotency_key = p_idempotency_key::text
    for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.response_json is null then
      return query select 'idempotency_conflict'::text,
        null::uuid, null::uuid, null::integer, null::uuid,
        null::text, null::text, null::bigint, false;
      return;
    end if;
    response := idempotency_record.response_json;
    if response ->> 'outcome' = 'no_change'
      and idempotency_record.resource_id is null then
      return query select 'no_change'::text,
        null::uuid, null::uuid, null::integer, null::uuid,
        null::text, null::text, null::bigint, true;
      return;
    end if;
    if idempotency_record.resource_type <> 'strategy_version'
      or idempotency_record.resource_id is null
      or not exists (
        select 1 from app.strategy_versions version_row
        join app.feedback_events feedback_row
          on feedback_row.strategy_version_id = version_row.id
          and feedback_row.strategy_edit_schema_version = 1
        where version_row.id = idempotency_record.resource_id
          and version_row.strategy_id = strategy_record.id
          and version_row.role_id = role_record.id
          and version_row.company_id = company_record.id
          and feedback_row.id = (response ->> 'feedbackEventId')::uuid
      ) then
      return query select 'idempotency_conflict'::text,
        null::uuid, null::uuid, null::integer, null::uuid,
        null::text, null::text, null::bigint, false;
      return;
    end if;
    return query select 'replayed'::text,
      (response ->> 'strategyId')::uuid,
      (response ->> 'strategyVersionId')::uuid,
      (response ->> 'strategyVersionNumber')::integer,
      (response ->> 'feedbackEventId')::uuid,
      response ->> 'contentChecksum', response ->> 'groundingChecksum',
      (response ->> 'strategyRootLockVersion')::bigint, true;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains brain_row
  where brain_row.role_id = role_record.id for update;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.company_id = company_record.id for update;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.id = strategy_record.id
    and strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id for update;
  if strategy_record.current_version_id is distinct from
      p_expected_current_version_id
    or strategy_record.lock_version is distinct from
      p_expected_root_lock_version then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'stale'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  select version_row.* into base_version
  from app.strategy_versions version_row
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;
  if base_version.id is null
    or base_version.content_checksum is distinct from
      p_expected_content_checksum then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'stale'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  if base_version.schema_version <> 2
    or base_version.filters_schema_version <> 1
    or base_version.criteria_schema_version <> 1
    or base_version.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'
    or not private.strategy_v2_snapshot_is_supported(base_version.id) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'unsupported_schema'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  select version_row.* into role_version
  from app.role_brain_versions version_row
  where version_row.id = role_brain_record.current_version_id;
  select version_row.* into company_version
  from app.company_brain_versions version_row
  where version_row.id = company_brain_record.current_version_id;
  if role_brain_record.id is null or company_brain_record.id is null
    or role_brain_record.current_version_id is distinct from
      base_version.role_brain_version_id
    or role_brain_record.latest_approved_version_id is distinct from
      role_brain_record.current_version_id
    or role_version.schema_version <> 1
    or company_brain_record.current_version_id is distinct from
      base_version.company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(company_version.id)
  then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'upstream_stale'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;

  base_criteria := private.strategy_criteria_json_from_rows(base_version.id);
  new_filters := case p_change_kind
    when 'criteria' then base_version.filters_json
    else p_replacement_filters end;
  new_criteria := case p_change_kind
    when 'filters' then base_criteria
    else p_replacement_criteria end;
  if not private.strategy_direct_change_is_valid(
    base_version.filters_json, base_criteria, p_change_kind,
    new_filters, new_criteria
  ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'invalid_content'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  new_content_checksum := private.strategy_content_checksum(
    new_filters, new_criteria
  );
  if new_content_checksum = base_version.content_checksum then
    update app.idempotency_records record_row
    set status = 'completed', resource_type = null, resource_id = null,
      response_json = pg_catalog.jsonb_build_object(
        'outcome', 'no_change', 'strategyId', strategy_record.id
      ), completed_at = pg_catalog.transaction_timestamp()
    where record_row.id = idempotency_record.id;
    return query select 'no_change'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;

  new_grounding := private.strategy_direct_grounding_json(
    base_version.id, new_filters, new_criteria, normalized_reason
  );
  if not private.strategy_grounding_v1_is_valid(
    new_grounding, new_filters, new_criteria
  ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'invalid_content'::text,
      null::uuid, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::bigint, false;
    return;
  end if;
  new_grounding_checksum := private.strategy_grounding_checksum(new_grounding);
  created_version_number := base_version.version_number + 1;
  changed_blocks := case p_change_kind
    when 'filters' then '["filters"]'::jsonb
    when 'criteria' then '["criteria"]'::jsonb
    else '["filters","criteria"]'::jsonb end;

  insert into app.strategy_versions (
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
      'schemaVersion', 1, 'changeKind', p_change_kind,
      'changedBlocks', changed_blocks
    ), null, actor_record.id, 2, 1, 1,
    'crust-person-search-2025-11-01.strategy-filters-v1',
    role_record.id, company_record.id, base_version.role_brain_id,
    base_version.company_brain_id, new_content_checksum,
    new_grounding_checksum, 'direct_edit', actor_record.id
  );

  insert into app.strategy_criteria (
    strategy_version_id, criterion_key, label, description, effect,
    weight_label, weight, ordinal, source_role_brain_item_key,
    hard_constraint_filter_ids
  )
  select created_version_id, item.value ->> 'id',
    item.value ->> 'label', item.value ->> 'description',
    item.value ->> 'effect', item.value ->> 'weightLabel',
    case when item.value -> 'magnitude' = 'null'::jsonb then null
      else (item.value ->> 'magnitude')::numeric end,
    (item.value ->> 'ordinal')::integer, null,
    array(select value from pg_catalog.jsonb_array_elements_text(
      item.value -> 'hardConstraintFilterIds'
    ) entry(value) order by value collate "C")
  from pg_catalog.jsonb_array_elements(new_criteria -> 'items') item(value);

  with old_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value
    from private.strategy_filter_leaf_map(base_version.filters_json) leaf
    union all
    select 'criterion', item.value ->> 'id', item.value
    from pg_catalog.jsonb_array_elements(base_criteria -> 'items') item(value)
  ), new_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value
    from private.strategy_filter_leaf_map(new_filters) leaf
    union all
    select 'criterion', item.value ->> 'id', item.value
    from pg_catalog.jsonb_array_elements(new_criteria -> 'items') item(value)
  )
  insert into app.strategy_content_sources (
    strategy_version_id, block_kind, item_key, source_ordinal, source_kind,
    role_brain_version_id, role_brain_item_id,
    company_brain_version_id, company_brain_item_id, content_checksum
  )
  select created_version_id, new_item.block_kind, new_item.item_key,
    source_row.source_ordinal, source_row.source_kind,
    source_row.role_brain_version_id, source_row.role_brain_item_id,
    source_row.company_brain_version_id, source_row.company_brain_item_id,
    source_row.content_checksum
  from new_items new_item
  join old_items old_item
    on old_item.block_kind = new_item.block_kind
    and old_item.item_key = new_item.item_key
    and old_item.item_value = new_item.item_value
  join app.strategy_content_sources source_row
    on source_row.strategy_version_id = base_version.id
    and source_row.block_kind = new_item.block_kind
    and source_row.item_key = new_item.item_key
  union all
  select created_version_id, new_item.block_kind, new_item.item_key,
    0, 'human_reason', null, null, null, null,
    private.strategy_sha256(normalized_reason)
  from new_items new_item
  left join old_items old_item
    on old_item.block_kind = new_item.block_kind
    and old_item.item_key = new_item.item_key
  where old_item.item_key is null
    or old_item.item_value is distinct from new_item.item_value;

  insert into app.feedback_events (
    id, company_id, role_id, candidacy_id, submission_id,
    strategy_version_id, kind, reason_code, reason_text,
    structured_feedback_json, actor_kind, actor_member_id,
    actor_person_id, external_actor_id, actor_provider_connection_id,
    occurred_at, source_type, source_id, strategy_edit_schema_version
  ) values (
    created_feedback_id, company_record.id, role_record.id, null, null,
    created_version_id, 'strategy_edit', null, normalized_reason,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'creationChannel', 'direct_edit',
      'changeKind', p_change_kind, 'changedBlocks', changed_blocks,
      'baseStrategyVersionId', base_version.id,
      'strategyVersionId', created_version_id
    ), 'member', actor_record.id, null, null, null,
    pg_catalog.transaction_timestamp(), 'strategy_direct_edit',
    created_version_id, 1
  );

  perform private.validate_strategy_v2_version(created_version_id);
  update app.strategies strategy_row
  set current_version_id = created_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id;

  update app.idempotency_records record_row
  set status = 'completed', resource_type = 'strategy_version',
    resource_id = created_version_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'strategyId', strategy_record.id,
      'strategyVersionId', created_version_id,
      'strategyVersionNumber', created_version_number,
      'feedbackEventId', created_feedback_id,
      'contentChecksum', new_content_checksum,
      'groundingChecksum', new_grounding_checksum,
      'strategyRootLockVersion', strategy_record.lock_version + 1
    ), completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    request_id, correlation_id, before_json, after_json, occurred_at
  ) values (
    'strategy.edited', 'strategy_version', created_version_id,
    'member', actor_record.id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'baseStrategyVersionId', base_version.id,
      'contentChecksum', base_version.content_checksum,
      'rootLockVersion', strategy_record.lock_version
    ),
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'strategyVersionId', created_version_id,
      'strategyVersionNumber', created_version_number,
      'feedbackEventId', created_feedback_id,
      'contentChecksum', new_content_checksum,
      'groundingChecksum', new_grounding_checksum,
      'rootLockVersion', strategy_record.lock_version + 1,
      'changeKind', p_change_kind, 'changedBlocks', changed_blocks
    ), pg_catalog.transaction_timestamp()
  );

  return query select 'created'::text, strategy_record.id,
    created_version_id, created_version_number, created_feedback_id,
    new_content_checksum, new_grounding_checksum,
    strategy_record.lock_version + 1, false;
end
$function$;

create function private.approve_strategy(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_current_version_id uuid,
  p_expected_content_checksum text,
  p_expected_root_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  approval_id uuid,
  strategy_version_id uuid,
  strategy_version_number integer,
  strategy_root_lock_version bigint,
  approved_at timestamptz,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_version app.company_brain_versions%rowtype;
  approval_record app.strategy_approvals%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  response jsonb;
  created_approval_id uuid := pg_catalog.gen_random_uuid();
  approval_time timestamptz := pg_catalog.transaction_timestamp();
  returned_root_lock bigint;
  new_claim boolean := false;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_expected_current_version_id is null
    or p_expected_content_checksum is null
    or p_expected_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_root_lock_version is null
    or p_expected_root_lock_version < 0
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'idempotency_conflict'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'forbidden'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = role_record.company_id;
  if strategy_record.id is null then
    return query select 'not_found'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;

  request_scope := 'strategy.approve:' || actor_record.id::text
    || ':' || strategy_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'action', 'approve_strategy',
      'actorMemberId', p_actor_member_id,
      'actorAuthUserId', p_actor_auth_user_id,
      'roleId', p_role_id, 'strategyId', strategy_record.id,
      'expectedCurrentVersionId', p_expected_current_version_id,
      'expectedContentChecksum', p_expected_content_checksum,
      'expectedRootLockVersion', p_expected_root_lock_version
    )
  ));

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  select company_row.* into company_record
  from app.companies company_row
  where company_row.id = role_record.company_id for share;
  select role_row.* into role_record
  from app.roles role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for share;
  if actor_record.id is null then
    return query select 'forbidden'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;
  if company_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null or role_record.id is null
    or role_record.status = 'archived' or role_record.archived_at is not null
  then
    return query select 'inactive'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;

  delete from app.idempotency_records expired
  where expired.scope = request_scope
    and expired.idempotency_key = p_idempotency_key::text
    and expired.expires_at <= pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope, idempotency_key) do nothing
  returning * into idempotency_record;
  new_claim := idempotency_record.id is not null;

  if not new_claim then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope = request_scope
      and record_row.idempotency_key = p_idempotency_key::text
    for update;
    response := idempotency_record.response_json;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'strategy_approval'
      or idempotency_record.resource_id is null
      or response is null
      or not exists (
        select 1 from app.strategy_approvals approval_row
        where approval_row.id = idempotency_record.resource_id
          and approval_row.strategy_id = strategy_record.id
          and approval_row.role_id = role_record.id
          and approval_row.company_id = company_record.id
      ) then
      return query select 'idempotency_conflict'::text,
        null::uuid, null::uuid, null::uuid, null::integer,
        null::bigint, null::timestamptz, false;
      return;
    end if;
    return query select 'replayed'::text,
      (response ->> 'strategyId')::uuid,
      (response ->> 'approvalId')::uuid,
      (response ->> 'strategyVersionId')::uuid,
      (response ->> 'strategyVersionNumber')::integer,
      (response ->> 'strategyRootLockVersion')::bigint,
      (response ->> 'approvedAt')::timestamptz, true;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains brain_row
  where brain_row.role_id = role_record.id for update;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.company_id = company_record.id for update;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.id = strategy_record.id
    and strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id for update;
  if strategy_record.current_version_id is distinct from
      p_expected_current_version_id
    or strategy_record.lock_version is distinct from
      p_expected_root_lock_version then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'stale'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;
  if version_record.id is null
    or version_record.content_checksum is distinct from
      p_expected_content_checksum then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'stale'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;
  if version_record.schema_version <> 2
    or version_record.filters_schema_version <> 1
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'
    or not private.strategy_v2_snapshot_is_supported(version_record.id) then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'unsupported_schema'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;
  select version_row.* into role_version
  from app.role_brain_versions version_row
  where version_row.id = role_brain_record.current_version_id;
  select version_row.* into company_version
  from app.company_brain_versions version_row
  where version_row.id = company_brain_record.current_version_id;
  if role_brain_record.id is null or company_brain_record.id is null
    or role_brain_record.current_version_id is distinct from
      version_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id is distinct from
      role_brain_record.current_version_id
    or role_version.schema_version <> 1
    or company_brain_record.current_version_id is distinct from
      version_record.company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(company_version.id)
  then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'upstream_stale'::text,
      null::uuid, null::uuid, null::uuid, null::integer,
      null::bigint, null::timestamptz, false;
    return;
  end if;

  select approval_row.* into approval_record
  from app.strategy_approvals approval_row
  where approval_row.strategy_version_id = version_record.id;
  if approval_record.id is not null then
    if approval_record.approval_schema_version <> 2
      or approval_record.strategy_id is distinct from strategy_record.id
      or approval_record.role_id is distinct from role_record.id
      or approval_record.company_id is distinct from company_record.id
      or approval_record.strategy_content_checksum
        is distinct from version_record.content_checksum
      or strategy_record.latest_approved_version_id
        is distinct from version_record.id then
      delete from app.idempotency_records where id = idempotency_record.id;
      return query select 'stale'::text,
        null::uuid, null::uuid, null::uuid, null::integer,
        null::bigint, null::timestamptz, false;
      return;
    end if;
    returned_root_lock := strategy_record.lock_version;
    update app.idempotency_records record_row
    set status = 'completed', resource_type = 'strategy_approval',
      resource_id = approval_record.id,
      response_json = pg_catalog.jsonb_build_object(
        'outcome', 'replayed', 'strategyId', strategy_record.id,
        'approvalId', approval_record.id,
        'strategyVersionId', version_record.id,
        'strategyVersionNumber', version_record.version_number,
        'strategyRootLockVersion', returned_root_lock,
        'approvedAt', approval_record.approved_at
      ), completed_at = pg_catalog.transaction_timestamp()
    where record_row.id = idempotency_record.id;
    return query select 'replayed'::text, strategy_record.id,
      approval_record.id, version_record.id, version_record.version_number,
      returned_root_lock, approval_record.approved_at, true;
    return;
  end if;

  insert into app.strategy_approvals (
    id, strategy_version_id, approved_by_member_id, approved_at,
    approval_schema_version, strategy_id, role_id, company_id,
    strategy_content_checksum
  ) values (
    created_approval_id, version_record.id, actor_record.id, approval_time,
    2, strategy_record.id, role_record.id, company_record.id,
    version_record.content_checksum
  ) returning * into approval_record;
  update app.strategies strategy_row
  set latest_approved_version_id = version_record.id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id;
  returned_root_lock := strategy_record.lock_version + 1;

  update app.idempotency_records record_row
  set status = 'completed', resource_type = 'strategy_approval',
    resource_id = approval_record.id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'strategyId', strategy_record.id,
      'approvalId', approval_record.id,
      'strategyVersionId', version_record.id,
      'strategyVersionNumber', version_record.version_number,
      'strategyRootLockVersion', returned_root_lock,
      'approvedAt', approval_record.approved_at
    ), completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    request_id, correlation_id, after_json, occurred_at
  ) values (
    'strategy.approved', 'strategy_approval', approval_record.id,
    'member', actor_record.id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'strategyVersionId', version_record.id,
      'strategyVersionNumber', version_record.version_number,
      'approvalId', approval_record.id,
      'contentChecksum', version_record.content_checksum,
      'rootLockVersion', returned_root_lock
    ), pg_catalog.transaction_timestamp()
  );

  return query select 'created'::text, strategy_record.id,
    approval_record.id, version_record.id, version_record.version_number,
    returned_root_lock, approval_record.approved_at, false;
end
$function$;

create function private.strategy_readiness_snapshot(p_role_id uuid)
returns table (
  outcome text,
  role_id uuid,
  company_id uuid,
  strategy_id uuid,
  strategy_version_id uuid,
  strategy_root_lock_version bigint,
  content_checksum text,
  grounding_checksum text,
  filters_schema_version integer,
  criteria_schema_version integer,
  filters_json jsonb,
  criteria_json jsonb,
  grounding_json jsonb,
  mapping_contract_id text,
  role_brain_version_id uuid,
  company_brain_version_id uuid,
  approval_id uuid,
  approved_at timestamptz
)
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
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  approval_record app.strategy_approvals%rowtype;
  returned_outcome text;
  company_has_legacy boolean := false;
  criteria_content jsonb;
  grounding_content jsonb;
begin
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  select company_row.* into company_record
  from app.companies company_row where company_row.id = role_record.company_id;
  select brain_row.* into role_brain_record
  from app.role_brains brain_row where brain_row.role_id = role_record.id;
  select version_row.* into role_version
  from app.role_brain_versions version_row
  where version_row.id = role_brain_record.current_version_id;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.company_id = company_record.id;
  select version_row.* into company_version
  from app.company_brain_versions version_row
  where version_row.id = company_brain_record.current_version_id;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id;
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;
  select approval_row.* into approval_record
  from app.strategy_approvals approval_row
  where approval_row.strategy_version_id = version_record.id
    and approval_row.approval_schema_version = 2;

  if company_version.id is not null then
    select exists (
      select 1
      from pg_catalog.jsonb_each(company_version.section_coverage_json)
        section(name, value)
      where section.value ->> 'provenance' = 'legacy_unverified'
    ) or exists (
      select 1 from app.company_brain_items item_row
      where item_row.company_brain_version_id = company_version.id
        and item_row.origin_kind = 'legacy_unverified'
    ) into company_has_legacy;
  end if;

  returned_outcome := case
    when role_record.id is null or company_record.id is null
      or role_record.status <> 'active'
      or role_record.archived_at is not null
      or company_record.status <> 'active'
      or company_record.archived_at is not null
      then 'role_or_company_inactive'
    when role_version.schema_version is distinct from 1
      then 'role_brain_schema_unsupported'
    when role_brain_record.current_version_id is null
      or role_brain_record.latest_approved_version_id
        is distinct from role_brain_record.current_version_id
      then 'role_brain_not_approved'
    when company_brain_record.id is null or company_version.id is null
      then 'company_brain_missing'
    when company_version.schema_version is distinct from 2
      or not private.company_brain_v2_manifest_is_valid(
        company_version.section_coverage_json
      ) then 'company_brain_schema_unsupported'
    when company_has_legacy then 'company_brain_legacy_unverified'
    when strategy_record.id is null or version_record.id is null
      then 'strategy_missing'
    when version_record.schema_version <> 2
      or version_record.filters_schema_version is distinct from 1
      or version_record.criteria_schema_version is distinct from 1
      or version_record.mapping_contract_id is distinct from
        'crust-person-search-2025-11-01.strategy-filters-v1'
      or version_record.content_checksum !~ '^[0-9a-f]{64}$'
      or version_record.grounding_checksum !~ '^[0-9a-f]{64}$'
      or not private.strategy_v2_snapshot_is_supported(version_record.id)
      then 'strategy_schema_unsupported'
    when strategy_record.latest_approved_version_id
        is distinct from version_record.id
      or approval_record.id is null
      or approval_record.strategy_id is distinct from strategy_record.id
      or approval_record.role_id is distinct from role_record.id
      or approval_record.company_id is distinct from company_record.id
      or approval_record.strategy_content_checksum
        is distinct from version_record.content_checksum
      then 'strategy_unapproved'
    when version_record.role_brain_version_id
        is distinct from role_brain_record.current_version_id
      or version_record.company_brain_version_id
        is distinct from company_brain_record.current_version_id
      then 'strategy_upstream_stale'
    else 'ready'
  end;

  if returned_outcome <> 'ready' then
    return query select returned_outcome,
      null::uuid, null::uuid, null::uuid, null::uuid, null::bigint,
      null::text, null::text, null::integer, null::integer,
      null::jsonb, null::jsonb, null::jsonb, null::text,
      null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  criteria_content := private.strategy_criteria_json_from_rows(
    version_record.id
  );
  grounding_content := private.strategy_grounding_json_from_rows(
    version_record.id
  );
  return query select 'ready'::text, role_record.id, company_record.id,
    strategy_record.id, version_record.id, strategy_record.lock_version,
    version_record.content_checksum, version_record.grounding_checksum,
    version_record.filters_schema_version,
    version_record.criteria_schema_version, version_record.filters_json,
    criteria_content, grounding_content, version_record.mapping_contract_id,
    version_record.role_brain_version_id,
    version_record.company_brain_version_id, approval_record.id,
    approval_record.approved_at;
end
$function$;

create function private.load_approved_strategy_for_sourcing(p_role_id uuid)
returns table (
  outcome text,
  role_id uuid,
  company_id uuid,
  strategy_id uuid,
  strategy_version_id uuid,
  strategy_root_lock_version bigint,
  content_checksum text,
  grounding_checksum text,
  filters_schema_version integer,
  criteria_schema_version integer,
  filters_json jsonb,
  criteria_json jsonb,
  grounding_json jsonb,
  mapping_contract_id text,
  role_brain_version_id uuid,
  company_brain_version_id uuid,
  approval_id uuid,
  approved_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select snapshot.*
  from private.strategy_readiness_snapshot(p_role_id) snapshot
$function$;

create function private.lock_current_approved_strategy_for_sourcing(
  p_role_id uuid,
  p_expected_strategy_id uuid,
  p_expected_strategy_version_id uuid,
  p_expected_strategy_root_lock_version bigint,
  p_expected_content_checksum text,
  p_expected_grounding_checksum text,
  p_expected_mapping_contract_id text,
  p_expected_filters_schema_version integer,
  p_expected_criteria_schema_version integer
)
returns table (
  outcome text,
  role_id uuid,
  company_id uuid,
  strategy_id uuid,
  strategy_version_id uuid,
  strategy_root_lock_version bigint,
  content_checksum text,
  grounding_checksum text,
  filters_schema_version integer,
  criteria_schema_version integer,
  filters_json jsonb,
  criteria_json jsonb,
  grounding_json jsonb,
  mapping_contract_id text,
  role_brain_version_id uuid,
  company_brain_version_id uuid,
  approval_id uuid,
  approved_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  discovered_company_id uuid;
  discovered_strategy_id uuid;
  snapshot_record record;
begin
  select role_row.company_id into discovered_company_id
  from app.roles role_row where role_row.id = p_role_id;
  select strategy_row.id into discovered_strategy_id
  from app.strategies strategy_row
  where strategy_row.role_id = p_role_id
    and strategy_row.company_id = discovered_company_id;

  perform 1 from app.companies company_row
  where company_row.id = discovered_company_id for update;
  perform 1 from app.roles role_row
  where role_row.id = p_role_id
    and role_row.company_id = discovered_company_id for update;
  perform 1 from app.role_brains brain_row
  where brain_row.role_id = p_role_id for update;
  perform 1 from app.company_brains brain_row
  where brain_row.company_id = discovered_company_id for update;
  perform 1 from app.strategies strategy_row
  where strategy_row.id = discovered_strategy_id
    and strategy_row.role_id = p_role_id
    and strategy_row.company_id = discovered_company_id for update;

  select snapshot.* into snapshot_record
  from private.strategy_readiness_snapshot(p_role_id) snapshot;
  if snapshot_record.outcome <> 'ready' then
    return query select snapshot_record.outcome::text,
      null::uuid, null::uuid, null::uuid, null::uuid, null::bigint,
      null::text, null::text, null::integer, null::integer,
      null::jsonb, null::jsonb, null::jsonb, null::text,
      null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;
  if p_expected_strategy_id is null
    or p_expected_strategy_version_id is null
    or p_expected_strategy_root_lock_version is null
    or p_expected_content_checksum is null
    or p_expected_grounding_checksum is null
    or p_expected_mapping_contract_id is null
    or p_expected_filters_schema_version is null
    or p_expected_criteria_schema_version is null
    or snapshot_record.strategy_id is distinct from p_expected_strategy_id
    or snapshot_record.strategy_version_id
      is distinct from p_expected_strategy_version_id
    or snapshot_record.strategy_root_lock_version
      is distinct from p_expected_strategy_root_lock_version
    or snapshot_record.content_checksum
      is distinct from p_expected_content_checksum
    or snapshot_record.grounding_checksum
      is distinct from p_expected_grounding_checksum
    or snapshot_record.mapping_contract_id
      is distinct from p_expected_mapping_contract_id
    or snapshot_record.filters_schema_version
      is distinct from p_expected_filters_schema_version
    or snapshot_record.criteria_schema_version
      is distinct from p_expected_criteria_schema_version then
    return query select 'expected_snapshot_mismatch'::text,
      null::uuid, null::uuid, null::uuid, null::uuid, null::bigint,
      null::text, null::text, null::integer, null::integer,
      null::jsonb, null::jsonb, null::jsonb, null::text,
      null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;
  return query select snapshot_record.outcome::text,
    snapshot_record.role_id::uuid, snapshot_record.company_id::uuid,
    snapshot_record.strategy_id::uuid,
    snapshot_record.strategy_version_id::uuid,
    snapshot_record.strategy_root_lock_version::bigint,
    snapshot_record.content_checksum::text,
    snapshot_record.grounding_checksum::text,
    snapshot_record.filters_schema_version::integer,
    snapshot_record.criteria_schema_version::integer,
    snapshot_record.filters_json::jsonb,
    snapshot_record.criteria_json::jsonb,
    snapshot_record.grounding_json::jsonb,
    snapshot_record.mapping_contract_id::text,
    snapshot_record.role_brain_version_id::uuid,
    snapshot_record.company_brain_version_id::uuid,
    snapshot_record.approval_id::uuid,
    snapshot_record.approved_at::timestamptz;
end
$function$;

revoke all privileges on function
  private.normalize_strategy_reason(text),
  private.strategy_grounding_v1_is_valid(jsonb,jsonb,jsonb),
  private.strategy_grounding_json_from_rows(uuid),
  private.strategy_direct_lineage_is_valid(uuid),
  private.strategy_filter_leaf_rows(jsonb),
  private.strategy_filter_leaf_map(jsonb),
  private.strategy_remove_filter_node(jsonb,text),
  private.strategy_remove_hard_clause(jsonb,text),
  private.strategy_correlated_hard_move_is_valid(jsonb,jsonb),
  private.strategy_direct_change_is_valid(jsonb,jsonb,text,jsonb,jsonb),
  private.validate_strategy_feedback_v1(),
  private.validate_strategy_v2_version(uuid),
  private.strategy_v2_snapshot_is_supported(uuid),
  private.strategy_direct_grounding_json(uuid,jsonb,jsonb,text),
  private.validate_strategy_idempotency_terminal(),
  private.strategy_readiness_snapshot(uuid),
  private.edit_strategy(
    uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid
  ),
  private.approve_strategy(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid),
  private.load_approved_strategy_for_sourcing(uuid),
  private.lock_current_approved_strategy_for_sourcing(
    uuid,uuid,uuid,bigint,text,text,text,integer,integer
  )
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.edit_strategy(
    uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid
  ),
  private.approve_strategy(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)
to provena_web;

grant execute on function private.load_approved_strategy_for_sourcing(uuid)
to provena_worker;

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260904060000', '20260827114317', null);

reset search_path;
reset role;

commit;
