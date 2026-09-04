begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $strategy_agent_grounding_preflight$
begin
  if pg_catalog.to_regprocedure(
    'private.strategy_agent_grounding_json(uuid,jsonb,jsonb,text)'
  ) is null then
    raise exception using errcode = '23514',
      message = 'The Strategy agent grounding function is unavailable.';
  end if;
end
$strategy_agent_grounding_preflight$;

create or replace function private.strategy_agent_grounding_json(
  p_base_strategy_version_id uuid,
  p_new_filters jsonb,
  p_new_criteria jsonb,
  p_member_message text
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
      source_row.member_message_id, source_row.content_checksum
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
    select new_item.block_kind, new_item.item_key, 0, 'member_message',
      null::uuid, null::uuid, null::uuid,
      private.strategy_sha256(p_member_message)
    from new_items new_item
    left join old_items old_item
      on old_item.block_kind = new_item.block_kind
      and old_item.item_key = new_item.item_key
    where old_item.item_key is null
      or old_item.item_value is distinct from new_item.item_value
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

revoke all privileges on function
  private.strategy_agent_grounding_json(uuid,jsonb,jsonb,text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
) values (
  '20260904090000',
  '20260827114317',
  null
);

reset search_path;
reset role;
commit;
