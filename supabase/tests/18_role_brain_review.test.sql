begin;

select plan(32);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260902170007'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Role Brain review records an additive schema revision'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.edit_role_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)',
      'private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)',
      'private.load_role_brain_approval(uuid,uuid,uuid)'
    ]) as signature(value)
    join pg_catalog.pg_proc as function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  3,
  'all review functions are empty-path migrator security definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.edit_role_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)',
      'private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)',
      'private.load_role_brain_approval(uuid,uuid,uuid)'
    ]) as signature(value)
    where pg_catalog.has_function_privilege('provena_web', signature.value, 'EXECUTE')
  ),
  3,
  'web receives only the guarded A2 review commands'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.edit_role_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)',
    'EXECUTE'
  ),
  'worker receives no human review command'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_web', 'app.role_brain_versions', 'SELECT,INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_web', 'app.role_brain_approvals', 'SELECT,INSERT,UPDATE,DELETE'
  ),
  'web receives no direct Brain history mutation grant'
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000001801');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status)
values (
  '00000000-0000-4000-8000-000000001811',
  '00000000-0000-4000-8000-000000001801',
  'review-cpl@example.com',
  'Review CPL',
  'active'
);

insert into app.companies (id, name, slug, status, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000001821',
  'Review Company',
  'review-company',
  'active',
  '00000000-0000-4000-8000-000000001811'
);

insert into app.roles (
  id, company_id, title, status, weekly_approval_target, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001831',
  '00000000-0000-4000-8000-000000001821',
  'Review Role',
  'draft',
  3,
  '00000000-0000-4000-8000-000000001811'
);

insert into app.roles (
  id, company_id, title, status, weekly_approval_target, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001832',
  '00000000-0000-4000-8000-000000001821',
  'Pre-Brain Compatibility Role',
  'draft',
  3,
  '00000000-0000-4000-8000-000000001811'
);

select results_eq(
  $$select outcome, role_id, current_version_id,
      latest_approved_version_id, lock_version
    from private.load_role_brain_approval(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000001801',
      '00000000-0000-4000-8000-000000001832'
    )$$,
  $$values (
    'loaded'::text,
    '00000000-0000-4000-8000-000000001832'::uuid,
    null::uuid,
    null::uuid,
    0::bigint
  )$$,
  'a valid pre-Brain Role fails closed as unapproved instead of breaking its route'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000001841',
  '00000000-0000-4000-8000-000000001831'
);

insert into app.intake_transcripts (
  id, role_id, version_number, source_kind, raw_text, captured_at,
  content_checksum, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001851',
  '00000000-0000-4000-8000-000000001831',
  1,
  'granola_paste',
  'Synthetic review evidence.',
  '2026-09-02 12:00:00+00',
  pg_catalog.repeat('c', 64),
  '00000000-0000-4000-8000-000000001811'
);

insert into app.transcript_lines (
  id, transcript_id, line_number, text, content_checksum
) values
  (
    '00000000-0000-4000-8000-000000001852',
    '00000000-0000-4000-8000-000000001851',
    1,
    'TypeScript and distributed systems are required.',
    pg_catalog.repeat('d', 64)
  ),
  (
    '00000000-0000-4000-8000-000000001853',
    '00000000-0000-4000-8000-000000001851',
    2,
    'Go is useful.',
    pg_catalog.repeat('e', 64)
  );

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, transcript_id
) values (
  '00000000-0000-4000-8000-000000001861',
  '00000000-0000-4000-8000-000000001841',
  1,
  'ai',
  1,
  pg_catalog.repeat('f', 64),
  '{"must_have":"covered","nice_to_have":"covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}'::jsonb,
  '00000000-0000-4000-8000-000000001851'
);

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind
) values
  (
    '00000000-0000-4000-8000-000000001871',
    '00000000-0000-4000-8000-000000001861',
    'must_have:1',
    'must_have',
    'TypeScript',
    0,
    'ai_extracted'
  ),
  (
    '00000000-0000-4000-8000-000000001872',
    '00000000-0000-4000-8000-000000001861',
    'nice_to_have:1',
    'nice_to_have',
    'Go',
    0,
    'ai_extracted'
  );

insert into app.role_brain_item_evidence (
  role_brain_item_id, transcript_line_id, supporting_excerpt
) values
  (
    '00000000-0000-4000-8000-000000001871',
    '00000000-0000-4000-8000-000000001852',
    'TypeScript and distributed systems are required.'
  ),
  (
    '00000000-0000-4000-8000-000000001872',
    '00000000-0000-4000-8000-000000001853',
    'Go is useful.'
  );

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000001861'
where id = '00000000-0000-4000-8000-000000001841';

create temporary table review_snapshot (value jsonb not null) on commit drop;
insert into review_snapshot values (
  '[
    {"section":"must_have","coverage":"covered","items":[{"sourceItemId":"00000000-0000-4000-8000-000000001871","displayText":"TypeScript and distributed systems","evidenceLineIds":["00000000-0000-4000-8000-000000001852"],"evidenceExemptionReason":null}]},
    {"section":"nice_to_have","coverage":"covered","items":[{"sourceItemId":"00000000-0000-4000-8000-000000001872","displayText":"Go","evidenceLineIds":["00000000-0000-4000-8000-000000001853"],"evidenceExemptionReason":null}]},
    {"section":"anti_pattern","coverage":"not_covered","items":[]},
    {"section":"target_company","coverage":"not_covered","items":[]},
    {"section":"target_background","coverage":"not_covered","items":[]},
    {"section":"salary_band","coverage":"not_covered","items":[]},
    {"section":"location_rule","coverage":"not_covered","items":[]},
    {"section":"seniority","coverage":"not_covered","items":[]},
    {"section":"selling_point","coverage":"not_covered","items":[]}
  ]'::jsonb
);

select is(
  (
    select outcome from private.load_role_brain_approval(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000001801',
      '00000000-0000-4000-8000-000000001831'
    )
  ),
  'loaded',
  'the active Member can load the narrow approval snapshot'
);

select is(
  (
    select outcome from private.load_role_brain_approval(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000009999',
      '00000000-0000-4000-8000-000000001831'
    )
  ),
  'actor_forbidden',
  'a mismatched Member/auth pair fails closed'
);

create temporary table first_edit on commit drop as
select * from private.edit_role_brain(
  '00000000-0000-4000-8000-000000001811',
  '00000000-0000-4000-8000-000000001801',
  '00000000-0000-4000-8000-000000001831',
  0,
  '00000000-0000-4000-8000-000000001861',
  (select value from review_snapshot),
  '00000000-0000-4000-8000-000000001881',
  '00000000-0000-4000-8000-000000001891'
);

select is((select outcome from first_edit), 'created',
  'a complete edit creates a new immutable version');

select is(
  (select pg_catalog.count(*)::integer from app.role_brain_versions
    where role_brain_id = '00000000-0000-4000-8000-000000001841'),
  2,
  'the edit appends exactly one version'
);

select is(
  (select parent_version_id from app.role_brain_versions
    where id = (select version_id from first_edit)),
  '00000000-0000-4000-8000-000000001861'::uuid,
  'the edited version points to its exact parent'
);

select results_eq(
  $$select display_text, origin_kind, parent_item_id
    from app.role_brain_items
    where role_brain_version_id = (select version_id from first_edit)
      and section = 'must_have'$$,
  $$values (
    'TypeScript and distributed systems'::text,
    'human_authored'::text,
    '00000000-0000-4000-8000-000000001871'::uuid
  )$$,
  'a changed item becomes human-authored with parent lineage'
);

select results_eq(
  $$select stable_key, origin_kind, parent_item_id
    from app.role_brain_items
    where role_brain_version_id = (select version_id from first_edit)
      and section = 'nice_to_have'$$,
  $$values (
    'nice_to_have:1'::text,
    'ai_extracted'::text,
    '00000000-0000-4000-8000-000000001872'::uuid
  )$$,
  'an unchanged item preserves its AI origin and stable key'
);

select is(
  (select pg_catalog.count(*)::integer
    from app.role_brain_items as item_row
    join app.role_brain_item_evidence as evidence_row
      on evidence_row.role_brain_item_id = item_row.id
    where item_row.role_brain_version_id = (select version_id from first_edit)),
  2,
  'the edit preserves selected same-Role evidence'
);

select is(
  (select latest_approved_version_id from app.role_brains
    where id = '00000000-0000-4000-8000-000000001841'),
  null::uuid,
  'an edit never approves itself'
);

select results_eq(
  $$select before_json ->> 'versionId', after_json -> 'changedSections'
    from app.audit_events where action = 'role_brain.edited'$$,
  $$values (
    '00000000-0000-4000-8000-000000001861'::text,
    '["must_have"]'::jsonb
  )$$,
  'the edit audit records only identifiers and changed section names'
);

select is(
  (
    select outcome from private.edit_role_brain(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000001801',
      '00000000-0000-4000-8000-000000001831',
      0,
      '00000000-0000-4000-8000-000000001861',
      (select value from review_snapshot),
      '00000000-0000-4000-8000-000000001882',
      '00000000-0000-4000-8000-000000001892'
    )
  ),
  'stale',
  'a concurrent stale edit writes nothing'
);

select is(
  (
    select outcome from private.edit_role_brain(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000001801',
      '00000000-0000-4000-8000-000000001831',
      0,
      '00000000-0000-4000-8000-000000001861',
      (select value from review_snapshot),
      '00000000-0000-4000-8000-000000001881',
      '00000000-0000-4000-8000-000000001891'
    )
  ),
  'replayed',
  'an identical edit request replays after the pointer advances'
);

select is(
  (select pg_catalog.count(*)::integer from app.role_brain_versions
    where role_brain_id = '00000000-0000-4000-8000-000000001841'),
  2,
  'edit replay leaves one logical child version'
);

create temporary table approval on commit drop as
select * from private.approve_role_brain(
  '00000000-0000-4000-8000-000000001811',
  '00000000-0000-4000-8000-000000001801',
  '00000000-0000-4000-8000-000000001831',
  1,
  (select version_id from first_edit),
  '00000000-0000-4000-8000-000000001893'
);

select is((select outcome from approval), 'approved',
  'approval succeeds for the exact complete current version');

select is(
  (select latest_approved_version_id from app.role_brains
    where id = '00000000-0000-4000-8000-000000001841'),
  (select version_id from first_edit),
  'approval advances the pointer to the exact version'
);

select is(
  (select lock_version from app.role_brains
    where id = '00000000-0000-4000-8000-000000001841'),
  2::bigint,
  'edit and approval each advance the optimistic lock'
);

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000001801',
      '00000000-0000-4000-8000-000000001831',
      1,
      (select version_id from first_edit),
      '00000000-0000-4000-8000-000000001894'
    )
  ),
  'replayed',
  'repeated approval of the same current version is idempotent'
);

select is(
  (select pg_catalog.count(*)::integer from app.role_brain_approvals),
  1,
  'approval replay appends no duplicate approval'
);

create temporary table second_snapshot (value jsonb not null) on commit drop;
insert into second_snapshot
select pg_catalog.jsonb_agg(
  pg_catalog.jsonb_build_object(
    'section', section.value,
    'coverage', case when section.value in ('must_have', 'nice_to_have', 'selling_point')
      then 'covered' else 'not_covered' end,
    'items', case
      when section.value = 'must_have' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'sourceItemId', (
            select item_row.id from app.role_brain_items as item_row
            where item_row.role_brain_version_id = (select version_id from first_edit)
              and item_row.section = 'must_have'
          ),
          'displayText', 'TypeScript, Go, and distributed systems',
          'evidenceLineIds', pg_catalog.jsonb_build_array(
            '00000000-0000-4000-8000-000000001852'
          ),
          'evidenceExemptionReason', null
        )
      )
      when section.value = 'nice_to_have' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'sourceItemId', (
            select item_row.id from app.role_brain_items as item_row
            where item_row.role_brain_version_id = (select version_id from first_edit)
              and item_row.section = 'nice_to_have'
          ),
          'displayText', 'Go',
          'evidenceLineIds', pg_catalog.jsonb_build_array(
            '00000000-0000-4000-8000-000000001853'
          ),
          'evidenceExemptionReason', null
        )
      )
      when section.value = 'selling_point' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'sourceItemId', null,
          'displayText', 'High ownership',
          'evidenceLineIds', '[]'::jsonb,
          'evidenceExemptionReason', 'Confirmed outside the transcript.'
        )
      )
      else '[]'::jsonb end
  ) order by section.ordinal
)
from pg_catalog.unnest(array[
  'must_have', 'nice_to_have', 'anti_pattern', 'target_company',
  'target_background', 'salary_band', 'location_rule', 'seniority',
  'selling_point'
]) with ordinality as section(value, ordinal);

create temporary table second_edit on commit drop as
select * from private.edit_role_brain(
  '00000000-0000-4000-8000-000000001811',
  '00000000-0000-4000-8000-000000001801',
  '00000000-0000-4000-8000-000000001831',
  2,
  (select version_id from first_edit),
  (select value from second_snapshot),
  '00000000-0000-4000-8000-000000001883',
  '00000000-0000-4000-8000-000000001895'
);

select is((select outcome from second_edit), 'created',
  'an edit after approval creates another unapproved version');

select results_eq(
  $$select current_version_id, latest_approved_version_id
    from app.role_brains where id = '00000000-0000-4000-8000-000000001841'$$,
  $$values (
    (select version_id from second_edit),
    (select version_id from first_edit)
  )$$,
  'a later edit relocks by preserving the old approval pointer'
);

select results_eq(
  $$select origin_kind, created_by_member_id, evidence_exemption_reason
    from app.role_brain_items
    where role_brain_version_id = (select version_id from second_edit)
      and section = 'selling_point'$$,
  $$values (
    'human_authored'::text,
    '00000000-0000-4000-8000-000000001811'::uuid,
    'Confirmed outside the transcript.'::text
  )$$,
  'a source-free human fact records its author and explicit exemption'
);

select results_eq(
  $$select current_version_id, latest_approved_version_id, lock_version
    from private.load_role_brain_approval(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000001801',
      '00000000-0000-4000-8000-000000001831'
    )$$,
  $$values (
    (select version_id from second_edit),
    (select version_id from first_edit),
    3::bigint
  )$$,
  'the public snapshot exposes the stale approval operand without other facts'
);

select throws_ok(
  $$update app.role_brain_versions set version_number = 99
    where id = '00000000-0000-4000-8000-000000001861'$$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'review never weakens immutable Brain history'
);

select ok(
  not exists (
    select 1 from app.audit_events
    where action in ('role_brain.edited', 'role_brain.approved')
      and (coalesce(before_json::text, '') || coalesce(after_json::text, ''))
        like '%High ownership%'
  ),
  'review audits contain no Brain item text'
);

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000001811',
      '00000000-0000-4000-8000-000000001801',
      '00000000-0000-4000-8000-000000001831',
      3,
      (select version_id from first_edit),
      '00000000-0000-4000-8000-000000001896'
    )
  ),
  'stale',
  'an older approved version cannot be reapproved after a later edit'
);

select is(
  (select status::text from app.roles
    where id = '00000000-0000-4000-8000-000000001831'),
  'draft',
  'Brain approval never activates the Role lifecycle'
);

select * from finish();

rollback;
