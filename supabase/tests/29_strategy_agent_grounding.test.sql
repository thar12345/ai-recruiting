begin;

select plan(5);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260904090000'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'the Strategy grounding correction records its additive revision'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_proc function_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid = function_row.pronamespace
    join pg_catalog.pg_roles owner_row
      on owner_row.oid = function_row.proowner
    where namespace_row.nspname = 'private'
      and function_row.oid =
        'private.strategy_agent_grounding_json(uuid,jsonb,jsonb,text)'
          ::pg_catalog.regprocedure
      and owner_row.rolname = 'provena_migrator'
      and function_row.provolatile = 's'
      and not function_row.prosecdef
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_web', 'provena_worker',
      'provena_backup'
    ]) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.strategy_agent_grounding_json(uuid,jsonb,jsonb,text)',
      'EXECUTE'
    )
  ),
  'the corrected stable helper remains migrator-owned and runtime-private'
);

set local session_replication_role = 'replica';
set local role provena_migrator;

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
  '00000000-0000-4000-9000-000000003001',
  '00000000-0000-4000-9000-000000003002', 2, null, 'human_edit',
  '00000000-0000-4000-9000-000000003003',
  '00000000-0000-4000-9000-000000003004',
  '{
    "schemaVersion": 1,
    "root": {
      "id": "root",
      "kind": "all",
      "children": [{
        "id": "title",
        "kind": "text",
        "field": "current_title",
        "match": "phrase",
        "polarity": "include",
        "value": "Engineer"
      }]
    },
    "hardConstraints": []
  }'::jsonb,
  'Synthetic filters', 'Synthetic criteria', null, 'Same text.', null, null,
  '00000000-0000-4000-9000-000000003005', 2, 1, 1,
  'crust-person-search-2025-11-01.strategy-filters-v1',
  '00000000-0000-4000-9000-000000003006',
  '00000000-0000-4000-9000-000000003007',
  '00000000-0000-4000-9000-000000003008',
  '00000000-0000-4000-9000-000000003009',
  pg_catalog.repeat('a', 64), pg_catalog.repeat('b', 64),
  'direct_edit', '00000000-0000-4000-9000-000000003005'
);

insert into app.strategy_criteria (
  strategy_version_id, criterion_key, label, description, effect,
  weight_label, weight, ordinal, source_role_brain_item_key,
  hard_constraint_filter_ids
) values (
  '00000000-0000-4000-9000-000000003001', 'engineering_fit',
  'Engineering fit', 'Strong engineering experience.', 'positive',
  'high', 3, 0, null, array[]::text[]
);

insert into app.strategy_content_sources (
  strategy_version_id, block_kind, item_key, source_ordinal, source_kind,
  role_brain_version_id, role_brain_item_id, company_brain_version_id,
  company_brain_item_id, member_message_id, content_checksum
) values
  (
    '00000000-0000-4000-9000-000000003001', 'filter', 'title', 0,
    'human_reason', null, null, null, null, null,
    private.strategy_sha256('Same text.')
  ),
  (
    '00000000-0000-4000-9000-000000003001', 'criterion',
    'engineering_fit', 0, 'human_reason', null, null, null, null, null,
    private.strategy_sha256('Earlier criterion edit.')
  );

create temporary table corrected_grounding on commit drop as
select private.strategy_agent_grounding_json(
  '00000000-0000-4000-9000-000000003001',
  '{
    "schemaVersion": 1,
    "root": {
      "id": "root",
      "kind": "all",
      "children": [{
        "id": "title",
        "kind": "text",
        "field": "current_title",
        "match": "phrase",
        "polarity": "include",
        "value": "Engineer"
      }]
    },
    "hardConstraints": []
  }'::jsonb,
  '{
    "schemaVersion": 1,
    "items": [{
      "id": "engineering_fit",
      "label": "Engineering fit",
      "description": "Strong engineering experience.",
      "effect": "positive",
      "magnitude": 2,
      "weightLabel": "medium",
      "hardConstraintFilterIds": [],
      "ordinal": 0
    }]
  }'::jsonb,
  'Same text.'
) as grounding;

select is(
  (select grounding from corrected_grounding),
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'entries', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'block', 'filters',
        'itemKey', 'title',
        'sources', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'sourceKind', 'human_reason',
            'sourceKey', 'strategy_direct_edit_reason',
            'contentChecksum', private.strategy_sha256('Same text.')
          )
        )
      ),
      pg_catalog.jsonb_build_object(
        'block', 'criteria',
        'itemKey', 'engineering_fit',
        'sources', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'sourceKind', 'member_message',
            'sourceKey', 'strategy_agent_member_message',
            'contentChecksum', private.strategy_sha256('Same text.')
          )
        )
      )
    )
  ),
  'an unchanged direct-edit reason is preserved while the changed item cites the current Member message'
);

select ok(
  private.strategy_grounding_v1_is_valid(
    (select grounding from corrected_grounding),
    '{
      "schemaVersion": 1,
      "root": {
        "id": "root",
        "kind": "all",
        "children": [{
          "id": "title",
          "kind": "text",
          "field": "current_title",
          "match": "phrase",
          "polarity": "include",
          "value": "Engineer"
        }]
      },
      "hardConstraints": []
    }'::jsonb,
    '{
      "schemaVersion": 1,
      "items": [{
        "id": "engineering_fit",
        "label": "Engineering fit",
        "description": "Strong engineering experience.",
        "effect": "positive",
        "magnitude": 2,
        "weightLabel": "medium",
        "hardConstraintFilterIds": [],
        "ordinal": 0
      }]
    }'::jsonb
  ),
  'the corrected mixed-source grounding remains schema-valid'
);

select is(
  private.strategy_grounding_checksum(
    (select grounding from corrected_grounding)
  ),
  private.strategy_sha256(
    private.strategy_canonical_json(
      (select grounding from corrected_grounding)
    )
  ),
  'the corrected manifest checksum uses the canonical persisted grounding'
);

reset role;

select * from finish();
rollback;
