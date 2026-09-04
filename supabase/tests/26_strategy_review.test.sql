begin;

select plan(71);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904060001'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Strategy review records the additive schema revision'
);

select ok(
  (
    select is_nullable = 'YES' and column_default is null
    from information_schema.columns
    where table_schema = 'app' and table_name = 'feedback_events'
      and column_name = 'strategy_edit_schema_version'
  ),
  'the Feedback discriminator is nullable and has no writer default'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_indexes
    where schemaname = 'app'
      and indexname = 'feedback_events_strategy_edit_v1_version_key'
      and indexdef like '%UNIQUE%'
      and indexdef like '%strategy_edit_schema_version = 1%'
  ),
  'schema-tagged Strategy Feedback is unique per edited version'
);

select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      like '%human_reason%'
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid =
      'app.strategy_content_sources'::pg_catalog.regclass
      and constraint_row.conname =
        'strategy_content_sources_source_xor_check'
  ),
  'content-source XOR admits only the direct human-reason branch additively'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)',
      'private.approve_strategy(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'
    ]) signature(value)
    join pg_catalog.pg_proc function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.provolatile = 'v'
      and function_row.proconfig = array['search_path=""']::text[]
      and pg_catalog.has_function_privilege(
        'provena_web', signature.value, 'EXECUTE'
      )
  ),
  2,
  'the exact review command surface is web-only and safely defined'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.load_approved_strategy_for_sourcing(uuid)', 'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_approved_strategy_for_sourcing(uuid)', 'EXECUTE'
  ),
  'the approved Strategy snapshot is worker-only'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web',
    'private.lock_current_approved_strategy_for_sourcing(uuid,uuid,uuid,bigint,text,text,text,integer,integer)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.lock_current_approved_strategy_for_sourcing(uuid,uuid,uuid,bigint,text,text,text,integer,integer)',
    'EXECUTE'
  ),
  'the transactional A5 lock predicate has no direct runtime grant'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_web', 'app.strategy_versions', 'INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_web', 'app.feedback_events', 'INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_worker', 'app.strategy_approvals', 'INSERT,UPDATE,DELETE'
  ),
  'runtime roles retain default-deny direct Strategy review DML'
);

select ok(
  pg_catalog.to_regprocedure(
    'private.load_role_strategy_workspace(uuid,uuid,uuid)'
  ) is not null
  and pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_role_strategy_workspace(uuid,uuid,uuid)', 'EXECUTE'
  ),
  'the P2 workspace loader signature and grant remain unchanged'
);

select ok(
  (
    select function_row.prosrc
      like '%generate|generate_retry|edit|approve%'
    from pg_catalog.pg_proc function_row
    where function_row.oid =
      'private.validate_strategy_idempotency_terminal()'::pg_catalog.regprocedure
  ),
  'the poison-row fence enumerates the active A4 Member-command scopes'
);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

insert into auth.users (id)
values ('00000000-0000-4000-9000-000000002601');

set local role provena_migrator;

-- Keep this P3 regression focused on the review contract that existed at its
-- migration boundary. The transaction rollback restores P4's stricter agent
-- confirmation validator, which is covered by 27_strategy_agent.test.sql.
create or replace function private.validate_strategy_v2_version(
  p_strategy_version_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $function$
begin
  perform private.validate_strategy_v2_version_pre_agent(
    p_strategy_version_id
  );
end
$function$;

select is(
  private.normalize_strategy_reason(
    U&'\00A0  Geographic\000A\2003focus  \00A0'
  ),
  'Geographic focus',
  'reason normalization matches the Unicode whitespace contract'
);

insert into app.members (
  id, auth_user_id, email, display_name, status
) values (
  '00000000-0000-4000-9000-000000002611',
  '00000000-0000-4000-9000-000000002601',
  'strategy-review@example.com',
  'Strategy Reviewer',
  'active'
);

insert into app.companies (
  id, name, slug, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002621',
  'Strategy Review Company',
  'strategy-review-company',
  'active',
  'UTC',
  '00000000-0000-4000-9000-000000002611'
);

insert into app.roles (
  id, company_id, title, status, weekly_approval_target,
  created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002631',
  '00000000-0000-4000-9000-000000002621',
  'Strategy Review Engineer',
  'draft',
  3,
  '00000000-0000-4000-9000-000000002611'
);

set constraints all immediate;
select is(
  (select pg_catalog.count(*)::integer from app.strategies
    where role_id = '00000000-0000-4000-9000-000000002631'
      and company_id = '00000000-0000-4000-9000-000000002621'),
  1,
  'the inherited compatibility trigger supplies the scoped Strategy root'
);
set constraints all deferred;

insert into app.role_brains (id, role_id) values (
  '00000000-0000-4000-9000-000000002641',
  '00000000-0000-4000-9000-000000002631'
);
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002651',
  '00000000-0000-4000-9000-000000002641',
  1, 'human_edit', 1, pg_catalog.repeat('a', 64),
  '{
    "must_have":"covered",
    "nice_to_have":"not_covered",
    "anti_pattern":"not_covered",
    "target_company":"not_covered",
    "target_background":"not_covered",
    "salary_band":"not_covered",
    "location_rule":"not_covered",
    "seniority":"not_covered",
    "selling_point":"not_covered"
  }'::jsonb,
  '00000000-0000-4000-9000-000000002611'
);
insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text,
  structured_value_json, ordinal, origin_kind, created_by_member_id,
  evidence_exemption_reason
) values (
  '00000000-0000-4000-9000-000000002661',
  '00000000-0000-4000-9000-000000002651',
  'must_have:engineering', 'must_have',
  'Strong engineering experience.', null, 0, 'human_authored',
  '00000000-0000-4000-9000-000000002611',
  'Synthetic pgTAP fact.'
);
update app.role_brains
set current_version_id = '00000000-0000-4000-9000-000000002651'
where id = '00000000-0000-4000-9000-000000002641';

select is(
  (select outcome from private.approve_role_brain(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    0,
    '00000000-0000-4000-9000-000000002651',
    '00000000-0000-4000-9000-000000002671'
  )),
  'approved',
  'the synthetic Role Brain is exactly approved'
);

insert into app.company_brains (id, company_id) values (
  '00000000-0000-4000-9000-000000002642',
  '00000000-0000-4000-9000-000000002621'
);
insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002652',
  '00000000-0000-4000-9000-000000002642',
  1, 'human_edit', 2, pg_catalog.repeat('b', 64),
  '{
    "what_they_do":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."}
  }'::jsonb,
  '00000000-0000-4000-9000-000000002611'
);
update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002652'
where id = '00000000-0000-4000-9000-000000002642';

insert into app.strategy_versions (
  id, strategy_id, version_number, parent_version_id, source,
  role_brain_version_id, company_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, generation_prompt,
  change_reason, readable_diff_json, ai_run_id, created_by_member_id,
  schema_version, filters_schema_version, criteria_schema_version,
  mapping_contract_id, role_id, company_id, role_brain_id,
  company_brain_id, content_checksum, grounding_checksum,
  creation_channel, initiated_by_member_id
)
select
  '00000000-0000-4000-9000-000000002681', strategy_row.id, 1, null,
  'human_edit',
  '00000000-0000-4000-9000-000000002651',
  '00000000-0000-4000-9000-000000002652',
  '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"}]},"hardConstraints":[]}'::jsonb,
  private.render_strategy_filters_v1(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"}]},"hardConstraints":[]}'::jsonb
  ),
  private.render_strategy_criteria_v1(
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),
  null, 'Synthetic confirmed base.', null, null,
  '00000000-0000-4000-9000-000000002611',
  2, 1, 1, 'crust-person-search-2025-11-01.strategy-filters-v1',
  '00000000-0000-4000-9000-000000002631',
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002641',
  '00000000-0000-4000-9000-000000002642',
  private.strategy_content_checksum(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),
  private.strategy_grounding_checksum(
    '{"schemaVersion":1,"entries":[{"block":"filters","itemKey":"title","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"64b3bc4ba5175de482f578f0b94cbd850966cdab9f291f3809d8d9a7d52ad636"}]},{"block":"criteria","itemKey":"engineering_fit","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"64b3bc4ba5175de482f578f0b94cbd850966cdab9f291f3809d8d9a7d52ad636"}]}]}'::jsonb
  ),
  'agent_confirmed',
  '00000000-0000-4000-9000-000000002611'
from app.strategies strategy_row
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631';

insert into app.strategy_criteria (
  id, strategy_version_id, criterion_key, label, description, effect,
  weight_label, weight, ordinal, source_role_brain_item_key,
  hard_constraint_filter_ids
) values (
  '00000000-0000-4000-9000-000000002682',
  '00000000-0000-4000-9000-000000002681',
  'engineering_fit', 'Engineering fit', 'Strong engineering experience.',
  'positive', 'high', 3, 0, null, array[]::text[]
);
insert into app.strategy_content_sources (
  id, strategy_version_id, block_kind, item_key, source_ordinal,
  source_kind, role_brain_version_id, role_brain_item_id,
  company_brain_version_id, company_brain_item_id, content_checksum
) values
  (
    '00000000-0000-4000-9000-000000002683',
    '00000000-0000-4000-9000-000000002681',
    'filter', 'title', 0, 'role_brain_item',
    '00000000-0000-4000-9000-000000002651',
    '00000000-0000-4000-9000-000000002661', null, null,
    private.strategy_sha256('Strong engineering experience.')
  ),
  (
    '00000000-0000-4000-9000-000000002684',
    '00000000-0000-4000-9000-000000002681',
    'criterion', 'engineering_fit', 0, 'role_brain_item',
    '00000000-0000-4000-9000-000000002651',
    '00000000-0000-4000-9000-000000002661', null, null,
    private.strategy_sha256('Strong engineering experience.')
  );
update app.strategies strategy_row
set current_version_id = '00000000-0000-4000-9000-000000002681',
  lock_version = strategy_row.lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631';
set constraints all immediate;
set constraints all deferred;

select ok(
  private.strategy_v2_snapshot_is_supported(
    '00000000-0000-4000-9000-000000002681'
  ),
  'the synthetic exact-current schema-v2 base satisfies aggregate validation'
);

insert into app.feedback_events (
  id, company_id, role_id, strategy_version_id, kind, reason_text,
  actor_kind, actor_member_id, occurred_at, source_type, source_id
) values (
  '00000000-0000-4000-9000-000000002685',
  '00000000-0000-4000-9000-000000002621',
  '00000000-0000-4000-9000-000000002631',
  '00000000-0000-4000-9000-000000002681',
  'strategy_edit', 'Grandfathered untagged Strategy feedback.',
  'member', '00000000-0000-4000-9000-000000002611',
  pg_catalog.transaction_timestamp(), 'legacy_strategy_edit',
  '00000000-0000-4000-9000-000000002681'
);
select is(
  (select strategy_edit_schema_version from app.feedback_events
    where id = '00000000-0000-4000-9000-000000002685'),
  null,
  'grandfathered Strategy Feedback remains discriminator-null and untouched'
);

select content_checksum as p3_base_content_checksum
from app.strategy_versions
where id = '00000000-0000-4000-9000-000000002681'
\gset

set local role provena_worker;
select results_eq(
  $$select outcome, content_checksum, filters_json
    from private.load_approved_strategy_for_sourcing(
      '00000000-0000-4000-9000-000000002631'
    )$$,
  $$values ('role_or_company_inactive'::text, null::text, null::jsonb)$$,
  'Draft Role readiness is inactive and returns no Strategy content'
);

set local role provena_web;
select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    '00000000-0000-4000-9000-000000002681',
    :'p3_base_content_checksum',
    1, 'filters',
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[]}'::jsonb,
    null, E'  Refine\tthe\nengineering title.  ',
    '00000000-0000-4000-9000-000000002691',
    '00000000-0000-4000-9000-000000002692'
  )),
  'created',
  'a Draft Role permits one exact normalized direct edit'
);

set local role provena_migrator;
select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions
    where strategy_id = (select id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')),
  2,
  'the edit appends exactly one immutable version'
);
select is(
  (select pg_catalog.count(*)::integer from app.feedback_events
    where strategy_edit_schema_version = 1),
  1,
  'the edit appends exactly one schema-tagged Feedback Event'
);
select results_eq(
  $$select source_type, reason_text, actor_member_id, source_id,
      structured_feedback_json ->> 'changeKind'
    from app.feedback_events where strategy_edit_schema_version = 1$$,
  $$values (
    'strategy_direct_edit'::text,
    'Refine the engineering title.'::text,
    '00000000-0000-4000-9000-000000002611'::uuid,
    (select current_version_id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631'),
    'filters'::text
  )$$,
  'Feedback carries exact direct source, normalized reason, actor, and version'
);
select results_eq(
  $$select source_kind, source_ordinal, content_checksum
    from app.strategy_content_sources
    where strategy_version_id = (select current_version_id
      from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')
      and block_kind = 'filter' and item_key = 'title'$$,
  $$values (
    'human_reason'::text, 0,
    private.strategy_sha256('Refine the engineering title.')
  )$$,
  'the changed leaf receives exactly the reason checksum lineage'
);
select results_eq(
  $$select source_kind, role_brain_item_id, content_checksum
    from app.strategy_content_sources
    where strategy_version_id = (select current_version_id
      from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')
      and block_kind = 'criterion' and item_key = 'engineering_fit'$$,
  $$values (
    'role_brain_item'::text,
    '00000000-0000-4000-9000-000000002661'::uuid,
    private.strategy_sha256('Strong engineering experience.')
  )$$,
  'a byte-stable Criterion copies its exact ordered source lineage'
);
select results_eq(
  $$select creation_channel, initiated_by_member_id, created_by_member_id,
      change_reason, ai_run_id
    from app.strategy_versions
    where id = (select current_version_id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')$$,
  $$values (
    'direct_edit'::text,
    '00000000-0000-4000-9000-000000002611'::uuid,
    '00000000-0000-4000-9000-000000002611'::uuid,
    'Refine the engineering title.'::text,
    null::uuid
  )$$,
  'the direct version stores exact human channel provenance'
);
select ok(
  not exists (
    select 1 from app.audit_events
    where action = 'strategy.edited'
      and (before_json::text like '%Refine%'
        or after_json::text like '%Refine%')
  ),
  'the edit audit is redacted from the private reason and content'
);

select strategy_row.current_version_id as p3_edit_version_id,
  current.content_checksum as p3_edit_content_checksum,
  current.filters_json::text as p3_edit_filters_json,
  private.strategy_criteria_json_from_rows(current.id)::text
    as p3_edit_criteria_json,
  strategy_row.lock_version as p3_edit_lock_version
from app.strategies strategy_row
join app.strategy_versions current
  on current.id = strategy_row.current_version_id
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631'
\gset

set local role provena_web;
select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    '00000000-0000-4000-9000-000000002681',
    :'p3_base_content_checksum',
    1, 'filters',
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[]}'::jsonb,
    null, E'  Refine\tthe\nengineering title.  ',
    '00000000-0000-4000-9000-000000002691',
    '00000000-0000-4000-9000-000000002699'
  )),
  'replayed',
  'an exact edit idempotency replay returns the stored aggregate'
);

set local role provena_migrator;
select is(
  (select pg_catalog.count(*)::integer from app.feedback_events
    where strategy_edit_schema_version = 1),
  1,
  'edit replay creates no duplicate Feedback Event'
);

set local role provena_web;
select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    :'p3_edit_version_id'::uuid,
    :'p3_edit_content_checksum',
    2, 'filters',
    :'p3_edit_filters_json'::jsonb,
    null, 'Keep this exact reviewed title.',
    '00000000-0000-4000-9000-000000002693',
    '00000000-0000-4000-9000-000000002694'
  )),
  'no_change',
  'a normalized direct no-op is controlled without a business mutation'
);
select is(
  (select replayed from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    :'p3_edit_version_id'::uuid,
    :'p3_edit_content_checksum',
    2, 'filters',
    :'p3_edit_filters_json'::jsonb,
    null, 'Keep this exact reviewed title.',
    '00000000-0000-4000-9000-000000002693',
    '00000000-0000-4000-9000-000000002695'
  )),
  true,
  'the no-op terminal response is itself replayable'
);

set local role provena_migrator;
select is(
  (select pg_catalog.count(*)::integer from app.audit_events
    where action = 'strategy.edited'),
  1,
  'no-op and replay create no audit claiming another edit'
);

set local role provena_web;
select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    :'p3_edit_version_id'::uuid,
    pg_catalog.repeat('a', 64), 2, 'filters',
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Staff Engineer"}]},"hardConstraints":[]}'::jsonb,
    null, '   ',
    '00000000-0000-4000-9000-000000002696',
    '00000000-0000-4000-9000-000000002697'
  )),
  'invalid_reason',
  'an empty normalized reason fails before claiming idempotency'
);

set local role provena_migrator;
select is(
  (select pg_catalog.count(*)::integer from app.idempotency_records
    where idempotency_key =
      '00000000-0000-4000-9000-000000002696'),
  0,
  'invalid reason creates no idempotency row'
);

set local role provena_web;
select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    '00000000-0000-4000-9000-000000002681',
    :'p3_base_content_checksum',
    1, 'filters',
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Staff Engineer"}]},"hardConstraints":[]}'::jsonb,
    null, 'Try a stale edit.',
    '00000000-0000-4000-9000-000000002698',
    '00000000-0000-4000-9000-000000002690'
  )),
  'stale',
  'a stale exact base loses without a partial edit'
);

select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    :'p3_edit_version_id'::uuid,
    :'p3_edit_content_checksum',
    2, 'hard_exclusion_bundle',
    :'p3_edit_filters_json'::jsonb,
    :'p3_edit_criteria_json'::jsonb,
    'Reviewed the linked exclusions without changes.',
    '00000000-0000-4000-9000-000000002700',
    '00000000-0000-4000-9000-000000002709'
  )),
  'no_change',
  'an exact hard-exclusion bundle no-op is controlled and replayable'
);

set local role provena_migrator;
select ok(
  private.strategy_correlated_hard_move_is_valid(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"location","kind":"set","field":"person_country","polarity":"include","values":["Canada"]},{"id":"employment","kind":"same_employment","scope":"current","predicate":{"id":"employment_predicate","kind":"all","children":[{"id":"employment_title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"},{"id":"employment_company","kind":"set","field":"current_company_type","polarity":"include","values":["Private"]}]}}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"location","kind":"set","field":"person_country","polarity":"include","values":["Canada"]}]},"hardConstraints":[{"id":"employment","kind":"same_employment_hard","scope":"current","predicate":{"id":"employment_predicate","kind":"all","children":[{"id":"employment_title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"},{"id":"employment_company","kind":"set","field":"current_company_type","polarity":"include","values":["Private"]}]},"hardLeafIds":["employment_title"]}]}'::jsonb
  ),
  'one exact same-scope employment predicate may move atomically'
);
select ok(
  not private.strategy_correlated_hard_move_is_valid(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"location","kind":"set","field":"person_country","polarity":"include","values":["Canada"]},{"id":"employment","kind":"same_employment","scope":"current","predicate":{"id":"employment_predicate","kind":"all","children":[{"id":"employment_title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"},{"id":"employment_company","kind":"set","field":"current_company_type","polarity":"include","values":["Private"]}]}}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"location","kind":"set","field":"person_country","polarity":"include","values":["Canada"]}]},"hardConstraints":[{"id":"employment","kind":"same_employment_hard","scope":"current","predicate":{"id":"employment_predicate","kind":"all","children":[{"id":"employment_title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"},{"id":"employment_company","kind":"set","field":"current_company_type","polarity":"include","values":["Private"]}]},"hardLeafIds":["employment_title"]}]}'::jsonb
  ),
  'a correlated move cannot rewrite a predicate while changing its scope'
);
select ok(
  not private.strategy_direct_change_is_valid(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0},{"id":"location_fit","label":"Location fit","description":"Located in the target market.","effect":"positive","magnitude":2,"weightLabel":"medium","hardConstraintFilterIds":[],"ordinal":1}]}'::jsonb,
    'hard_exclusion_bundle',
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[{"id":"hard_intern","kind":"text","field":"current_title","match":"phrase","polarity":"exclude","value":"Intern"}]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"location_fit","label":"Location fit","description":"Located in the target market.","effect":"positive","magnitude":2,"weightLabel":"medium","hardConstraintFilterIds":[],"ordinal":0},{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":1},{"id":"exclude_intern","label":"Exclude interns","description":"Candidates currently titled Intern are excluded.","effect":"hard_exclude","magnitude":null,"weightLabel":null,"hardConstraintFilterIds":["hard_intern"],"ordinal":2}]}'::jsonb
  ),
  'a hard bundle cannot reorder unrelated readable Criteria'
);
select ok(
  private.strategy_direct_change_is_valid(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[{"id":"hard_intern","kind":"text","field":"current_title","match":"phrase","polarity":"exclude","value":"Intern"}]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0},{"id":"exclude_intern","label":"Exclude interns","description":"Candidates currently titled Intern are excluded.","effect":"hard_exclude","magnitude":null,"weightLabel":null,"hardConstraintFilterIds":["hard_intern"],"ordinal":1},{"id":"location_fit","label":"Location fit","description":"Located in the target market.","effect":"positive","magnitude":2,"weightLabel":"medium","hardConstraintFilterIds":[],"ordinal":2}]}'::jsonb,
    'hard_exclusion_bundle',
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0},{"id":"location_fit","label":"Location fit","description":"Located in the target market.","effect":"positive","magnitude":2,"weightLabel":"medium","hardConstraintFilterIds":[],"ordinal":1}]}'::jsonb
  ),
  'hard-Criterion removal may reindex otherwise stable readable Criteria'
);

set local role provena_web;
select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    :'p3_edit_version_id'::uuid,
    :'p3_edit_content_checksum',
    2, 'hard_exclusion_bundle',
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[{"id":"hard_intern","kind":"text","field":"current_title","match":"phrase","polarity":"exclude","value":"Intern"}]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0},{"id":"exclude_intern","label":"Exclude interns","description":"Candidates currently titled Intern are excluded.","effect":"hard_exclude","magnitude":null,"weightLabel":null,"hardConstraintFilterIds":["hard_intern"],"ordinal":1}]}'::jsonb,
    'Exclude current interns mechanically.',
    '00000000-0000-4000-9000-000000002701',
    '00000000-0000-4000-9000-000000002702'
  )),
  'created',
  'the explicit hard-exclusion bundle changes both blocks atomically'
);

set local role provena_migrator;
select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions
    where strategy_id = (select id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')),
  3,
  'the hard bundle still appends only one version'
);
select results_eq(
  $$select effect, hard_constraint_filter_ids
    from app.strategy_criteria
    where strategy_version_id = (select current_version_id
      from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')
      and effect = 'hard_exclude'$$,
  $$values ('hard_exclude'::text, array['hard_intern']::text[])$$,
  'the readable hard Criterion exactly covers the mechanical hard leaf'
);
select is(
  (select pg_catalog.count(*)::integer
    from app.strategy_content_sources
    where strategy_version_id = (select current_version_id
      from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')
      and source_kind = 'human_reason'
      and content_checksum = private.strategy_sha256(
        'Exclude current interns mechanically.'
      )),
  2,
  'only the new hard leaf and Criterion receive the bundle reason lineage'
);

select strategy_row.id as p3_strategy_id,
  strategy_row.current_version_id as p3_hard_version_id,
  current.content_checksum as p3_hard_content_checksum,
  current.grounding_checksum as p3_hard_grounding_checksum,
  strategy_row.lock_version as p3_hard_lock_version
from app.strategies strategy_row
join app.strategy_versions current
  on current.id = strategy_row.current_version_id
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631'
\gset

set local role provena_web;
select ok(
  (select outcome = 'created'
      and strategy_version_number = 3
      and strategy_root_lock_version = 4
      and not replayed
    from private.approve_strategy(
      '00000000-0000-4000-9000-000000002611',
      '00000000-0000-4000-9000-000000002601',
      '00000000-0000-4000-9000-000000002631',
      :'p3_hard_version_id'::uuid,
      :'p3_hard_content_checksum',
      3,
      '00000000-0000-4000-9000-000000002703',
      '00000000-0000-4000-9000-000000002704'
    )),
  'exact current approval is append-only and advances only the root lock'
);

set local role provena_migrator;
select results_eq(
  $$select approval_schema_version, strategy_id, role_id, company_id,
      strategy_content_checksum
    from app.strategy_approvals
    where strategy_version_id = (select current_version_id
      from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')$$,
  $$select 2, strategy_row.id, strategy_row.role_id, strategy_row.company_id,
      current.content_checksum
    from app.strategies strategy_row
    join app.strategy_versions current
      on current.id = strategy_row.current_version_id
    where strategy_row.role_id =
      '00000000-0000-4000-9000-000000002631'$$,
  'approval copies the exact immutable scope and content checksum'
);

set local role provena_worker;
select is(
  (select outcome from private.load_approved_strategy_for_sourcing(
    '00000000-0000-4000-9000-000000002631'
  )),
  'role_or_company_inactive',
  'approval alone does not activate a Draft Role for A5'
);

set local role provena_migrator;
update app.roles role_row
set status = 'active', time_zone = 'UTC',
  activated_at = pg_catalog.transaction_timestamp(),
  lock_version = role_row.lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where role_row.id = '00000000-0000-4000-9000-000000002631';

set local role provena_worker;
select ok(
  (select outcome = 'ready'
      and role_id = '00000000-0000-4000-9000-000000002631'::uuid
      and company_id = '00000000-0000-4000-9000-000000002621'::uuid
      and strategy_version_id = :'p3_hard_version_id'::uuid
      and strategy_root_lock_version = 4
      and filters_schema_version = 1
      and criteria_schema_version = 1
      and mapping_contract_id =
        'crust-person-search-2025-11-01.strategy-filters-v1'
      and filters_json is not null
      and criteria_json is not null
      and grounding_json is not null
    from private.load_approved_strategy_for_sourcing(
      '00000000-0000-4000-9000-000000002631'
    )),
  'active exact approval returns the full immutable A5 snapshot'
);

set local role provena_migrator;
select is(
  (select outcome from private.lock_current_approved_strategy_for_sourcing(
    '00000000-0000-4000-9000-000000002631',
    (select id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631'),
    (select current_version_id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631'),
    4,
    (select current.content_checksum from app.strategies strategy_row
      join app.strategy_versions current
        on current.id = strategy_row.current_version_id
      where strategy_row.role_id =
        '00000000-0000-4000-9000-000000002631'),
    (select current.grounding_checksum from app.strategies strategy_row
      join app.strategy_versions current
        on current.id = strategy_row.current_version_id
      where strategy_row.role_id =
        '00000000-0000-4000-9000-000000002631'),
    'crust-person-search-2025-11-01.strategy-filters-v1', 1, 1
  )),
  'ready',
  'the internal locking helper accepts every exact compiler expectation'
);
select results_eq(
  $$select outcome, content_checksum, filters_json
    from private.lock_current_approved_strategy_for_sourcing(
      '00000000-0000-4000-9000-000000002631',
      (select id from app.strategies
        where role_id = '00000000-0000-4000-9000-000000002631'),
      (select current_version_id from app.strategies
        where role_id = '00000000-0000-4000-9000-000000002631'),
      99,
      (select current.content_checksum from app.strategies strategy_row
        join app.strategy_versions current
          on current.id = strategy_row.current_version_id
        where strategy_row.role_id =
          '00000000-0000-4000-9000-000000002631'),
      (select current.grounding_checksum from app.strategies strategy_row
        join app.strategy_versions current
          on current.id = strategy_row.current_version_id
        where strategy_row.role_id =
          '00000000-0000-4000-9000-000000002631'),
      'crust-person-search-2025-11-01.strategy-filters-v1', 1, 1
    )$$,
  $$values ('expected_snapshot_mismatch'::text, null::text, null::jsonb)$$,
  'a locking expectation mismatch returns no content'
);

set local role provena_web;
select ok(
  (select outcome = 'replayed'
      and strategy_root_lock_version = 4
      and replayed
    from private.approve_strategy(
      '00000000-0000-4000-9000-000000002611',
      '00000000-0000-4000-9000-000000002601',
      '00000000-0000-4000-9000-000000002631',
      :'p3_hard_version_id'::uuid,
      :'p3_hard_content_checksum',
      4,
      '00000000-0000-4000-9000-000000002705',
      '00000000-0000-4000-9000-000000002706'
    )),
  'an already-approved exact current version replays without relocking'
);

select is(
  (select outcome from private.edit_strategy(
    '00000000-0000-4000-9000-000000002611',
    '00000000-0000-4000-9000-000000002601',
    '00000000-0000-4000-9000-000000002631',
    :'p3_hard_version_id'::uuid,
    :'p3_hard_content_checksum',
    4, 'criteria', null,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Principal-level engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0},{"id":"exclude_intern","label":"Exclude interns","description":"Candidates currently titled Intern are excluded.","effect":"hard_exclude","magnitude":null,"weightLabel":null,"hardConstraintFilterIds":["hard_intern"],"ordinal":1}]}'::jsonb,
    'Require principal-level engineering evidence.',
    '00000000-0000-4000-9000-000000002707',
    '00000000-0000-4000-9000-000000002708'
  )),
  'created',
  'editing an approved Strategy appends a new unapproved current version'
);

set local role provena_worker;
select results_eq(
  $$select outcome, strategy_id, content_checksum, grounding_json
    from private.load_approved_strategy_for_sourcing(
      '00000000-0000-4000-9000-000000002631'
    )$$,
  $$values (
    'strategy_unapproved'::text, null::uuid, null::text, null::jsonb
  )$$,
  'a later edit immediately relocks A5 and leaks no stale approved content'
);

set local role provena_web;
select results_eq(
  $$select outcome, workspace_json ->> 'state'
    from private.load_role_strategy_workspace(
      '00000000-0000-4000-9000-000000002611',
      '00000000-0000-4000-9000-000000002601',
      '00000000-0000-4000-9000-000000002631'
    )$$,
  $$values ('ready'::text, 'changed_unreviewed'::text)$$,
  'the unchanged P2 loader parses the P3 direct version as changed/unreviewed'
);

set local role provena_migrator;
select throws_ok(
  $$insert into app.feedback_events (
      company_id, role_id, strategy_version_id, kind, reason_text,
      structured_feedback_json, actor_kind, actor_member_id, occurred_at,
      source_type, source_id, strategy_edit_schema_version
    )
    select version_row.company_id, version_row.role_id, version_row.id,
      'strategy_edit', version_row.change_reason,
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'creationChannel', 'direct_edit',
        'changeKind', 'criteria', 'changedBlocks', '["criteria"]'::jsonb,
        'baseStrategyVersionId', version_row.parent_version_id,
        'strategyVersionId', version_row.id
      ), 'member', version_row.created_by_member_id,
      pg_catalog.transaction_timestamp(), 'strategy_direct_edit',
      version_row.id, 1
    from app.strategy_versions version_row
    where version_row.id = (select current_version_id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')$$,
  '23505',
  null,
  'the partial unique index prevents a second A4 Feedback Event/version'
);

select throws_ok(
  $$insert into app.feedback_events (
      company_id, role_id, strategy_version_id, kind, reason_text,
      structured_feedback_json, actor_kind, actor_member_id, occurred_at,
      source_type, source_id, strategy_edit_schema_version
    ) values (
      '00000000-0000-4000-9000-000000002621',
      '00000000-0000-4000-9000-000000002631',
      '00000000-0000-4000-9000-000000002681',
      'strategy_edit', 'Mismatched direct provenance.',
      '{"schemaVersion":1,"creationChannel":"direct_edit","changeKind":"filters","changedBlocks":["filters"],"baseStrategyVersionId":null,"strategyVersionId":"00000000-0000-4000-9000-000000002681"}'::jsonb,
      'member', '00000000-0000-4000-9000-000000002611',
      pg_catalog.transaction_timestamp(), 'strategy_direct_edit',
      '00000000-0000-4000-9000-000000002681', 1
    )$$,
  '23514',
  'Direct Strategy Feedback provenance is invalid.',
  'tagged Feedback cannot attach direct semantics to a non-direct version'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategy_approvals
    where approval_schema_version = 2),
  1,
  'approval replay creates no duplicate append-only approval row'
);
select is(
  (select pg_catalog.count(*)::integer from app.audit_events
    where action = 'strategy.approved'),
  1,
  'approval replay creates no duplicate audit event'
);
select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions
    where strategy_id = (select id from app.strategies
      where role_id = '00000000-0000-4000-9000-000000002631')),
  4,
  'the full edit-approve-edit path creates exactly one version per edit'
);
select is(
  (select pg_catalog.count(*)::integer from app.feedback_events
    where strategy_edit_schema_version = 1),
  3,
  'the full path creates exactly one tagged Feedback Event per direct edit'
);
select is(
  (select lock_version from app.strategies
    where role_id = '00000000-0000-4000-9000-000000002631'),
  5::bigint,
  'only three edits and one new approval advance the Strategy root lock'
);
select ok(
  not exists (
    select 1 from app.idempotency_records record_row
    where record_row.scope like 'strategy.%'
      and record_row.status = 'processing'
  ),
  'every P3 idempotency claim is terminal or removed before commit'
);
select ok(
  not pg_catalog.has_function_privilege(
    'anon',
    'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'authenticated',
    'private.approve_strategy(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)',
    'EXECUTE'
  ),
  'Supabase API roles cannot bypass the dedicated runtime logins'
);
select ok(
  (
    select pg_catalog.pg_get_triggerdef(trigger_row.oid)
      like '%DEFERRABLE INITIALLY DEFERRED%'
    from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid =
      'app.strategy_versions'::pg_catalog.regclass
      and trigger_row.tgname = 'strategy_versions_v2_aggregate_valid'
      and not trigger_row.tgisinternal
  ),
  'direct version, source, and Feedback closure retains commit-time validation'
);

create function pg_temp.strategy_readiness_failure_is_exact(
  p_role_id uuid,
  p_expected_outcome text
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select coalesce((
    select snapshot.outcome = p_expected_outcome
      and pg_catalog.num_nonnulls(
        snapshot.role_id,
        snapshot.company_id,
        snapshot.strategy_id,
        snapshot.strategy_version_id,
        snapshot.strategy_root_lock_version,
        snapshot.content_checksum,
        snapshot.grounding_checksum,
        snapshot.filters_schema_version,
        snapshot.criteria_schema_version,
        snapshot.filters_json,
        snapshot.criteria_json,
        snapshot.grounding_json,
        snapshot.mapping_contract_id,
        snapshot.role_brain_version_id,
        snapshot.company_brain_version_id,
        snapshot.approval_id,
        snapshot.approved_at
      ) = 0
    from private.load_approved_strategy_for_sourcing(p_role_id) snapshot
  ), false)
$function$;

select strategy_row.current_version_id as p3_truth_strategy_version_id,
  current.content_checksum as p3_truth_content_checksum
from app.strategies strategy_row
join app.strategy_versions current
  on current.id = strategy_row.current_version_id
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631'
\gset

insert into app.strategy_approvals (
  id, strategy_version_id, approved_by_member_id, approved_at,
  approval_schema_version, strategy_id, role_id, company_id,
  strategy_content_checksum
)
select '00000000-0000-4000-9000-000000002791', current.id,
  '00000000-0000-4000-9000-000000002611',
  pg_catalog.transaction_timestamp(), 2, strategy_row.id,
  strategy_row.role_id, strategy_row.company_id, current.content_checksum
from app.strategies strategy_row
join app.strategy_versions current
  on current.id = strategy_row.current_version_id
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631';
update app.strategies strategy_row
set latest_approved_version_id = strategy_row.current_version_id,
  lock_version = strategy_row.lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631';

insert into app.roles (
  id, company_id, title, status, weekly_approval_target,
  created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002632',
  '00000000-0000-4000-9000-000000002621',
  'Inactive readiness fixture', 'draft', 3,
  '00000000-0000-4000-9000-000000002611'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
)
select '00000000-0000-4000-9000-000000002751',
  base.role_brain_id, 2, base.id, 'human_edit', 2,
  pg_catalog.repeat('c', 64), base.section_coverage_json,
  '00000000-0000-4000-9000-000000002611'
from app.role_brain_versions base
where base.id = '00000000-0000-4000-9000-000000002651';

insert into app.company_brain_versions (
  id, company_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
)
select '00000000-0000-4000-9000-000000002752',
  base.company_brain_id, 2, base.id, 'human_edit', 2,
  pg_catalog.repeat('c', 64), base.section_coverage_json,
  '00000000-0000-4000-9000-000000002611'
from app.company_brain_versions base
where base.id = '00000000-0000-4000-9000-000000002652';

insert into app.company_brain_versions (
  id, company_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002753',
  '00000000-0000-4000-9000-000000002642', 3,
  '00000000-0000-4000-9000-000000002752', 'human_edit', 1,
  pg_catalog.repeat('d', 64), '{}'::jsonb,
  '00000000-0000-4000-9000-000000002611'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002754',
  '00000000-0000-4000-9000-000000002642', 4,
  '00000000-0000-4000-9000-000000002753', 'human_edit', 2,
  pg_catalog.repeat('e', 64),
  '{
    "what_they_do":{"coverage":"unknown","provenance":"legacy_unverified","researched_at":null,"human_edit_reason":null},
    "stage_and_funding":{"coverage":"unknown","provenance":"legacy_unverified","researched_at":null,"human_edit_reason":null},
    "competitor":{"coverage":"unknown","provenance":"legacy_unverified","researched_at":null,"human_edit_reason":null},
    "talent_source":{"coverage":"unknown","provenance":"legacy_unverified","researched_at":null,"human_edit_reason":null},
    "selling_point":{"coverage":"unknown","provenance":"legacy_unverified","researched_at":null,"human_edit_reason":null}
  }'::jsonb,
  '00000000-0000-4000-9000-000000002611'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, parent_version_id, source,
  role_brain_version_id, company_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, schema_version
)
select '00000000-0000-4000-9000-000000002781',
  strategy_row.id, 5, strategy_row.current_version_id, 'human_edit',
  '00000000-0000-4000-9000-000000002651',
  '00000000-0000-4000-9000-000000002652', '{}'::jsonb,
  'Synthetic legacy Filters.', 'Synthetic legacy Criteria.',
  'Synthetic legacy Strategy.',
  '00000000-0000-4000-9000-000000002611', 1
from app.strategies strategy_row
where strategy_row.role_id = '00000000-0000-4000-9000-000000002631';

select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002632',
    'role_or_company_inactive'
  ),
  'inactive readiness is contentless in the protected SQL projection'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-9000-000000002751',
  latest_approved_version_id = '00000000-0000-4000-9000-000000002751',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002641';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'role_brain_schema_unsupported'
  ),
  'unsupported Role Brain schema is contentless in SQL'
);
update app.role_brains
set current_version_id = '00000000-0000-4000-9000-000000002651',
  latest_approved_version_id = '00000000-0000-4000-9000-000000002651',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002641';

update app.role_brains
set latest_approved_version_id = null,
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002641';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'role_brain_not_approved'
  ),
  'unapproved Role Brain is contentless in SQL'
);
update app.role_brains
set latest_approved_version_id = '00000000-0000-4000-9000-000000002651',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002641';

update app.company_brains
set current_version_id = null,
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'company_brain_missing'
  ),
  'missing Company Brain is contentless in SQL'
);
update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002652',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';

update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002753',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'company_brain_schema_unsupported'
  ),
  'unsupported Company Brain schema is contentless in SQL'
);
update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002652',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';

update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002754',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'company_brain_legacy_unverified'
  ),
  'legacy-unverified Company Brain is contentless in SQL'
);
update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002652',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';

update app.strategies
set current_version_id = null,
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where role_id = '00000000-0000-4000-9000-000000002631';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'strategy_missing'
  ),
  'missing current Strategy is contentless in SQL'
);
update app.strategies
set current_version_id = :'p3_truth_strategy_version_id'::uuid,
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where role_id = '00000000-0000-4000-9000-000000002631';

update app.strategies
set current_version_id = '00000000-0000-4000-9000-000000002781',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where role_id = '00000000-0000-4000-9000-000000002631';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'strategy_schema_unsupported'
  ),
  'unsupported Strategy schema is contentless in SQL'
);
update app.strategies
set current_version_id = :'p3_truth_strategy_version_id'::uuid,
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where role_id = '00000000-0000-4000-9000-000000002631';

update app.strategies
set latest_approved_version_id = :'p3_hard_version_id'::uuid,
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where role_id = '00000000-0000-4000-9000-000000002631';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'strategy_unapproved'
  ),
  'unapproved current Strategy is contentless in SQL'
);
update app.strategies
set latest_approved_version_id = :'p3_truth_strategy_version_id'::uuid,
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where role_id = '00000000-0000-4000-9000-000000002631';

update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002752',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';
select ok(
  pg_temp.strategy_readiness_failure_is_exact(
    '00000000-0000-4000-9000-000000002631',
    'strategy_upstream_stale'
  ),
  'upstream-stale Strategy is contentless in SQL'
);
update app.company_brains
set current_version_id = '00000000-0000-4000-9000-000000002652',
  lock_version = lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-9000-000000002642';

select * from finish();
rollback;
