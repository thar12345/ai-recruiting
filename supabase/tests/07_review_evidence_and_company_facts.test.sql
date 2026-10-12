begin;

select plan(19);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260830224500'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'review evidence and company facts record an additive schema revision'
);

-- PRD V1-INT-14.
select is(
  (
    select attribute_default.adsrc
    from (
      select
        pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid) as adsrc
      from pg_catalog.pg_attrdef as default_row
      inner join pg_catalog.pg_attribute as attribute
        on attribute.attrelid = default_row.adrelid
        and attribute.attnum = default_row.adnum
      inner join pg_catalog.pg_class as relation
        on relation.oid = default_row.adrelid
      inner join pg_catalog.pg_namespace as namespace
        on namespace.oid = relation.relnamespace
      where namespace.nspname = 'app'
        and relation.relname = 'roles'
        and attribute.attname = 'weekly_approval_target'
    ) as attribute_default
  ),
  '3',
  'the weekly approval target defaults to three'
);

-- PRD V1-TRI-2: the Auto-reply label is gone, not merely unused.
select is(
  (
    select pg_catalog.array_agg(
      label.enumlabel::text order by label.enumsortorder
    )
    from pg_catalog.pg_type as enum_type
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = enum_type.typnamespace
    inner join pg_catalog.pg_enum as label
      on label.enumtypid = enum_type.oid
    where namespace.nspname = 'app'
      and enum_type.typname = 'reply_label'
  ),
  array['interested', 'not_interested', 'other'],
  'reply labels are the three surviving categories'
);

-- PRD V1-TRI-22/23.
select is(
  (
    select pg_catalog.array_agg(
      label.enumlabel::text order by label.enumsortorder
    )
    from pg_catalog.pg_type as enum_type
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = enum_type.typnamespace
    inner join pg_catalog.pg_enum as label
      on label.enumtypid = enum_type.oid
    where namespace.nspname = 'app'
      and enum_type.typname = 'feedback_kind'
  ),
  array[
    'cpl_rejection',
    'client_pass',
    'strategy_edit',
    'reply_label_correction',
    'manual_note',
    'triage_decline',
    'candidate_not_interested',
    'copy_redraft',
    'draft_regenerate',
    'cpl_approval'
  ],
  'feedback kinds cover triage decline, candidate-stated refusal and an approval reason'
);

-- PRD V1-INT-26/27.
select is(
  (
    select pg_catalog.array_agg(
      label.enumlabel::text order by label.enumsortorder
    )
    from pg_catalog.pg_type as enum_type
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = enum_type.typnamespace
    inner join pg_catalog.pg_enum as label
      on label.enumtypid = enum_type.oid
    where namespace.nspname = 'app'
      and enum_type.typname = 'company_fact_source'
  ),
  array['crunchbase', 'web_research', 'member'],
  'company facts distinguish provider, research, and member provenance'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relkind = 'r'
      and relation.relname in ('person_highlights', 'company_profile_facts')
  ),
  2,
  'the review evidence and company fact tables exist'
);

-- New product tables join the default-deny baseline rather than opting out of it.
select is(
  (
    select pg_catalog.array_agg(
      relation.relname::text order by relation.relname collate pg_catalog."C"
    )
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname in ('person_highlights', 'company_profile_facts')
      and relation.relrowsecurity
  ),
  array['company_profile_facts', 'person_highlights'],
  'row level security is enabled on both new tables'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    cross join lateral (
      values ('provena_web'), ('provena_worker')
    ) as runtime_role(role_name)
    cross join lateral (
      values ('select'), ('insert'), ('update'), ('delete')
    ) as privilege(privilege_name)
    where namespace.nspname = 'app'
      and relation.relname in ('person_highlights', 'company_profile_facts')
      and pg_catalog.has_table_privilege(
        runtime_role.role_name,
        relation.oid,
        privilege.privilege_name
      )
  ),
  0,
  'runtime roles hold no privilege on the new tables until a slice grants one'
);

select is(
  (
    select pg_catalog.array_agg(
      policy.polname::text order by policy.polname collate pg_catalog."C"
    )
    from pg_catalog.pg_policy as policy
    inner join pg_catalog.pg_class as relation
      on relation.oid = policy.polrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname in ('person_highlights', 'company_profile_facts')
  ),
  array['company_profile_facts_backup_select', 'person_highlights_backup_select'],
  'only the backup read policy exists on the new tables'
);

-- PRD V1-REV-13: a highlight that cannot name its source field cannot be stored.
select is(
  (
    select attribute.attnotnull
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_class as relation
      on relation.oid = attribute.attrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'person_highlights'
      and attribute.attname = 'source_field'
  ),
  true,
  'a standout signal must name the profile field it came from'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_constraint as constraint_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = constraint_row.conrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'person_highlights'
      and constraint_row.contype = 'f'
  ),
  3,
  'highlights reference their person, their snapshot, and the run that produced them'
);

-- PRD V1-REV-11/12: review evidence is snapshot-scoped, never a live call.
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_class as relation
      on relation.oid = attribute.attrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'person_profile_snapshots'
      and attribute.attname in ('photo_url', 'evidence_scope')
      and not attribute.attisdropped
  ),
  2,
  'profile snapshots carry a photo and the scope of evidence they hold'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = constraint_row.conrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'person_profile_snapshots'
      and constraint_row.conname = 'person_profile_snapshots_evidence_scope_check'
  ),
  'evidence scope is constrained to search, profile enrich, or import'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_class as relation
      on relation.oid = attribute.attrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'people'
      and attribute.attname = 'photo_url'
      and not attribute.attisdropped
  ),
  'the person record carries a profile photo'
);

-- PRD V1-OUT-28: the reviewed version is a pointer, so an edit invalidates it.
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_class as relation
      on relation.oid = attribute.attrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'campaigns'
      and attribute.attname in (
        'client_reviewed_version_id',
        'client_reviewed_by_member_id',
        'client_reviewed_at'
      )
      and not attribute.attisdropped
  ),
  3,
  'a campaign records who marked which sequence version client-reviewed, and when'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = constraint_row.conrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'campaigns'
      and constraint_row.conname
        = 'campaigns_launch_requires_client_review_check'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%launched_version_id%'
  ),
  'a launched campaign must have the launched version itself client-reviewed'
);

-- PRD V1-TRI-6: suppression is the difference, so the outcome is explicit.
select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = constraint_row.conrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'replies'
      and constraint_row.conname = 'replies_close_outcome_check'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%not_interested%'
  ),
  'a closed reply records whether it was submitted, declined, or refused'
);

-- PRD V1-TRI-23: a candidate-stated reason is attributed to the candidate.
select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = constraint_row.conrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'feedback_events'
      and constraint_row.conname
        = 'feedback_events_candidate_reason_source_check'
  ),
  'a candidate refusal is recorded as the candidate speaking, not the operator'
);

-- PRD V1-INT-27: one row per company per source, so a purge is one delete.
select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = constraint_row.conrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'company_profile_facts'
      and constraint_row.conname = 'company_profile_facts_company_source_key'
      and constraint_row.contype = 'u'
  ),
  'company facts are unique per company and source, so provider data purges cleanly'
);

select * from finish();

rollback;
