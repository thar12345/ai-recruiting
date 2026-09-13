begin;

select plan(7);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260913160000'
      and minimum_runtime_revision = '20260908022000'
      and release_sha is null
  ),
  'ordinal-independent confirmation provenance records its additive revision'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.strategy_direct_grounding_json(uuid,jsonb,jsonb,text)',
      'private.strategy_agent_grounding_json(uuid,jsonb,jsonb,text)',
      'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)',
      'private.confirm_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid)',
      'private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid)',
      'private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid)'
    ]) as signature(value)
    cross join lateral (
      select pg_catalog.pg_get_functiondef(
        signature.value::pg_catalog.regprocedure
      ) as definition
    ) as function_body
    where (
        pg_catalog.length(function_body.definition)
        - pg_catalog.length(pg_catalog.replace(
          function_body.definition,
          'item.value - ''ordinal''' || pg_catalog.chr(10), ''
        ))
      ) / pg_catalog.length('item.value - ''ordinal''' || pg_catalog.chr(10)) = 2
      and pg_catalog.strpos(
        function_body.definition,
        '''criterion'', item.value ->> ''id'', item.value' || pg_catalog.chr(10)
      ) = 0
      and pg_catalog.strpos(
        function_body.definition,
        '''criterion'',item.value->>''id'',item.value' || pg_catalog.chr(10)
      ) = 0
  ),
  6,
  'both grounding manifests and every confirmation source-row writer compare Criteria without their ordinal'
);

select ok(
  pg_catalog.to_regprocedure(
    'private.pro_207_provenance_patch_function(pg_catalog.regprocedure,text,text)'
  ) is null,
  'the migration-only patch helper does not survive the migration'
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
  '00000000-0000-4000-9000-000000207001',
  '00000000-0000-4000-9000-000000207002', 2, null, 'human_edit',
  '00000000-0000-4000-9000-000000207003',
  '00000000-0000-4000-9000-000000207004',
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
  'Synthetic filters', 'Synthetic criteria', null, 'Earlier title edit.',
  null, null, '00000000-0000-4000-9000-000000207005', 2, 1, 1,
  'crust-person-search-2025-11-01.strategy-filters-v1',
  '00000000-0000-4000-9000-000000207006',
  '00000000-0000-4000-9000-000000207007',
  '00000000-0000-4000-9000-000000207008',
  '00000000-0000-4000-9000-000000207009',
  pg_catalog.repeat('a', 64), pg_catalog.repeat('b', 64),
  'direct_edit', '00000000-0000-4000-9000-000000207005'
);

insert into app.strategy_criteria (
  strategy_version_id, criterion_key, label, description, effect,
  weight_label, weight, ordinal, source_role_brain_item_key,
  hard_constraint_filter_ids
) values
  (
    '00000000-0000-4000-9000-000000207001', 'platform_leadership',
    'Platform leadership', 'Has led a platform team.', 'positive',
    'medium', 2, 0, null, array[]::text[]
  ),
  (
    '00000000-0000-4000-9000-000000207001', 'engineering_fit',
    'Engineering fit', 'Strong engineering experience.', 'positive',
    'high', 3, 1, null, array[]::text[]
  );

insert into app.strategy_content_sources (
  strategy_version_id, block_kind, item_key, source_ordinal, source_kind,
  role_brain_version_id, role_brain_item_id, company_brain_version_id,
  company_brain_item_id, member_message_id, content_checksum
) values
  (
    '00000000-0000-4000-9000-000000207001', 'filter', 'title', 0,
    'human_reason', null, null, null, null, null,
    private.strategy_sha256('Earlier title edit.')
  ),
  (
    '00000000-0000-4000-9000-000000207001', 'criterion',
    'platform_leadership', 0, 'human_reason', null, null, null, null, null,
    private.strategy_sha256('Earlier leadership edit.')
  ),
  (
    '00000000-0000-4000-9000-000000207001', 'criterion',
    'engineering_fit', 0, 'human_reason', null, null, null, null, null,
    private.strategy_sha256('Earlier criterion edit.')
  );

-- Removing the first Criterion moves engineering_fit from ordinal 1 to 0.
create temporary table moved_criterion_grounding on commit drop as
select
  private.strategy_direct_grounding_json(
    '00000000-0000-4000-9000-000000207001',
    (select filters_json from app.strategy_versions
      where id = '00000000-0000-4000-9000-000000207001'),
    '{
      "schemaVersion": 1,
      "items": [{
        "id": "engineering_fit",
        "label": "Engineering fit",
        "description": "Strong engineering experience.",
        "effect": "positive",
        "magnitude": 3,
        "weightLabel": "high",
        "hardConstraintFilterIds": [],
        "ordinal": 0
      }]
    }'::jsonb,
    'Remove the leadership criterion.'
  ) as direct_grounding,
  private.strategy_agent_grounding_json(
    '00000000-0000-4000-9000-000000207001',
    (select filters_json from app.strategy_versions
      where id = '00000000-0000-4000-9000-000000207001'),
    '{
      "schemaVersion": 1,
      "items": [{
        "id": "engineering_fit",
        "label": "Engineering fit",
        "description": "Strong engineering experience.",
        "effect": "positive",
        "magnitude": 3,
        "weightLabel": "high",
        "hardConstraintFilterIds": [],
        "ordinal": 0
      }]
    }'::jsonb,
    'Drop the leadership criterion.'
  ) as agent_grounding,
  private.strategy_agent_grounding_json(
    '00000000-0000-4000-9000-000000207001',
    (select filters_json from app.strategy_versions
      where id = '00000000-0000-4000-9000-000000207001'),
    '{
      "schemaVersion": 1,
      "items": [{
        "id": "engineering_fit",
        "label": "Engineering fit",
        "description": "Principal-level engineering experience.",
        "effect": "positive",
        "magnitude": 3,
        "weightLabel": "high",
        "hardConstraintFilterIds": [],
        "ordinal": 0
      }]
    }'::jsonb,
    'Drop leadership and raise the engineering bar.'
  ) as changed_agent_grounding;

select is(
  (select direct_grounding from moved_criterion_grounding),
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'entries', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'block', 'filters', 'itemKey', 'title',
        'sources', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'sourceKind', 'human_reason',
          'sourceKey', 'strategy_direct_edit_reason',
          'contentChecksum', private.strategy_sha256('Earlier title edit.')
        ))
      ),
      pg_catalog.jsonb_build_object(
        'block', 'criteria', 'itemKey', 'engineering_fit',
        'sources', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'sourceKind', 'human_reason',
          'sourceKey', 'strategy_direct_edit_reason',
          'contentChecksum', private.strategy_sha256('Earlier criterion edit.')
        ))
      )
    )
  ),
  'a direct edit keeps the sources of a Criterion that only moved'
);

select is(
  (select agent_grounding from moved_criterion_grounding),
  (select direct_grounding from moved_criterion_grounding),
  'an agent confirmation keeps a moved Criterion''s prior direct-edit reason'
);

select is(
  (
    select entry.value -> 'sources'
    from moved_criterion_grounding grounding_row
    cross join lateral pg_catalog.jsonb_array_elements(
      grounding_row.changed_agent_grounding -> 'entries'
    ) as entry(value)
    where entry.value ->> 'itemKey' = 'engineering_fit'
  ),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sourceKind', 'member_message',
    'sourceKey', 'strategy_agent_member_message',
    'contentChecksum', private.strategy_sha256(
      'Drop leadership and raise the engineering bar.'
    )
  )),
  'a Criterion that moved and changed content cites the confirming Member message'
);

select ok(
  private.strategy_grounding_v1_is_valid(
    (select agent_grounding from moved_criterion_grounding),
    (select filters_json from app.strategy_versions
      where id = '00000000-0000-4000-9000-000000207001'),
    '{
      "schemaVersion": 1,
      "items": [{
        "id": "engineering_fit",
        "label": "Engineering fit",
        "description": "Strong engineering experience.",
        "effect": "positive",
        "magnitude": 3,
        "weightLabel": "high",
        "hardConstraintFilterIds": [],
        "ordinal": 0
      }]
    }'::jsonb
  ),
  'the preserved manifest remains schema-valid for the renumbered Criteria'
);

reset role;

select * from finish();
rollback;
