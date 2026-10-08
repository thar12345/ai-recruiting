-- F5: a Member approves a Role's exact current sourcing strategy version.
-- Approval is a pointer, not a boolean: any later version withdraws it by
-- arithmetic, with no separate write. Every guard, the no-op replay paths,
-- the run-active refusal and the immutable ledger are asserted here.
begin;

select plan(39);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260918134549'
      and revision.minimum_runtime_revision = '20260917042941'
      and revision.release_sha is null
  ),
  'the strategy approval revision is additive over the strategy/sourcing lane removal floor'
);

-- ---------------------------------------------------------------------------
-- The functions this migration installs
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
      order by function_row.proname
    )
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      pg_catalog.to_regprocedure('private.load_sourcing_workspace(uuid,uuid,uuid)'),
      pg_catalog.to_regprocedure(
        'private.set_sourcing_strategy_approval(uuid,uuid,uuid,bigint,uuid,boolean,uuid)'
      )
    )
  ),
  array[
    'load_sourcing_workspace:provena_migrator:true:search_path=""',
    'set_sourcing_strategy_approval:provena_migrator:true:search_path=""'
  ]::text[],
  'both doors are migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.load_sourcing_workspace(uuid,uuid,uuid)',
        'private.set_sourcing_strategy_approval(uuid,uuid,uuid,bigint,uuid,boolean,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime executes the workspace loader and the approval command'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.load_sourcing_workspace(uuid,uuid,uuid)',
        'private.set_sourcing_strategy_approval(uuid,uuid,uuid,bigint,uuid,boolean,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches either door'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'app.strategies', 'app.strategy_versions', 'app.strategy_approvals',
        'app.sourcing_runs'
      ]
    ) as table_names(table_name)
    cross join pg_catalog.unnest(
      array['provena_web', 'provena_worker']
    ) as role_names(role_name)
    where pg_catalog.has_table_privilege(
      role_names.role_name, table_names.table_name, 'SELECT'
    )
  ),
  0,
  'the strategy and sourcing run tables still have no runtime grants; only the guarded doors reach them'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000014101'),
  ('00000000-0000-4000-8000-000000014102');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014101',
  'sourcing-approval-fixture@example.com',
  'Sourcing Approver'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000014112',
  '00000000-0000-4000-8000-000000014102',
  'sourcing-approval-revoked@example.com',
  'Sourcing Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000014121',
  'Sourcing Approval Fixture',
  'sourcing-approval-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000014111'
);

-- One Role per state the command distinguishes, plus the Main Role the
-- write sequence below drives through every transition.
insert into app.roles (
  id, company_id, title, status, time_zone, archived_at, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000014121',
  role_title,
  role_status::app.role_status,
  'America/New_York',
  case when role_status = 'archived'
    then pg_catalog.transaction_timestamp()
  end,
  '00000000-0000-4000-8000-000000014111'
from (
  values
    ('00000000-0000-4000-8000-000000014131'::uuid, 'No Strategy Role', 'active'),
    ('00000000-0000-4000-8000-000000014132'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000014133'::uuid, 'Unapproved Role', 'active'),
    ('00000000-0000-4000-8000-000000014134'::uuid, 'Empty Spec Role', 'active'),
    ('00000000-0000-4000-8000-000000014135'::uuid, 'Main Role', 'active')
) as fixture_roles(role_id, role_title, role_status);

insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    (
      '00000000-0000-4000-8000-000000014141'::uuid,
      '00000000-0000-4000-8000-000000014131'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014142'::uuid,
      '00000000-0000-4000-8000-000000014132'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014143'::uuid,
      '00000000-0000-4000-8000-000000014133'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014144'::uuid,
      '00000000-0000-4000-8000-000000014134'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014145'::uuid,
      '00000000-0000-4000-8000-000000014135'::uuid
    )
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-approval-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000014111'
from (
  values
    (
      '00000000-0000-4000-8000-000000014151'::uuid,
      '00000000-0000-4000-8000-000000014141'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014152'::uuid,
      '00000000-0000-4000-8000-000000014142'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014153'::uuid,
      '00000000-0000-4000-8000-000000014143'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014154'::uuid,
      '00000000-0000-4000-8000-000000014144'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014155'::uuid,
      '00000000-0000-4000-8000-000000014145'::uuid
    )
) as fixture_versions(version_id, brain_id);

-- Every Brain but the Unapproved one's is approved: its current version
-- stands with no `latest_approved_version_id` at all.
update app.role_brains as brain_row
set
  current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000014141'::uuid,
      '00000000-0000-4000-8000-000000014151'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014142'::uuid,
      '00000000-0000-4000-8000-000000014152'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014144'::uuid,
      '00000000-0000-4000-8000-000000014154'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000014145'::uuid,
      '00000000-0000-4000-8000-000000014155'::uuid
    )
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000014153'
where id = '00000000-0000-4000-8000-000000014143';

-- PRO-326: a thread exists before its first version. The No Strategy and
-- Unapproved Roles each have one blank thread.
insert into app.strategies (id, role_id)
values
  ('00000000-0000-4000-8000-000000014163', '00000000-0000-4000-8000-000000014131'),
  ('00000000-0000-4000-8000-000000014164', '00000000-0000-4000-8000-000000014133');

-- The Empty Spec Role's strategy has a current version with no filters.
insert into app.strategies (id, role_id, current_version_id)
values (
  '00000000-0000-4000-8000-000000014161',
  '00000000-0000-4000-8000-000000014134',
  '00000000-0000-4000-8000-000000014171'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000014171',
  '00000000-0000-4000-8000-000000014161',
  1,
  'brain_generated'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000014154',
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters selected',
  'No ranking criteria yet',
  null
);

-- The Main Role's strategy has one non-empty current version; the write
-- sequence below drives it through approve, edit, withdraw and re-approve.
insert into app.strategies (id, role_id, current_version_id)
values (
  '00000000-0000-4000-8000-000000014162',
  '00000000-0000-4000-8000-000000014135',
  '00000000-0000-4000-8000-000000014172'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000014172',
  '00000000-0000-4000-8000-000000014162',
  1,
  'brain_generated'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000014155',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'No ranking criteria yet',
  null
);

-- ---------------------------------------------------------------------------
-- Who may approve or withdraw
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014112',
      '00000000-0000-4000-8000-000000014102',
      '00000000-0000-4000-8000-000000014135',
      0, '00000000-0000-4000-8000-000000014172', true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot approve a Role''s strategy'
);

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from (
      values
        ('01_null_approved', null::boolean, '00000000-0000-4000-8000-000000014172'::uuid, '00000000-0000-4000-8000-0000000141f1'::uuid),
        ('02_null_correlation', true, '00000000-0000-4000-8000-000000014172'::uuid, null::uuid),
        ('03_null_expected_version', true, null::uuid, '00000000-0000-4000-8000-0000000141f1'::uuid)
    ) as refusal(label, approved, expected_version, correlation)
    cross join lateral private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      0, refusal.expected_version, refusal.approved, refusal.correlation
    ) as refused
  ),
  array[
    '01_null_approved:invalid_request',
    '02_null_correlation:invalid_request',
    '03_null_expected_version:invalid_request'
  ]::text[],
  'a request missing any operand is refused before anything is written'
);

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-0000000141ff',
      0, '00000000-0000-4000-8000-000000014172', true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'role_not_found',
  'a Role that does not exist has no strategy to approve'
);

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014132',
      null, '00000000-0000-4000-8000-0000000141f1'::uuid, true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'role_locked',
  'an archived Role cannot have its strategy approved'
);

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014133',
      null, '00000000-0000-4000-8000-0000000141f1'::uuid, true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'role_brain_not_approved',
  'no version is approved against a Role Brain nobody approved'
);

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014131',
      null, '00000000-0000-4000-8000-0000000141f1'::uuid, true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'conflict',
  'a blank thread has nothing to approve'
);

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      0, '00000000-0000-4000-8000-0000000141fe', true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'conflict',
  'a version that is no longer current is refused, not approved'
);

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      99, '00000000-0000-4000-8000-000000014172', true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'conflict',
  'a stale lock version is refused'
);

-- ---------------------------------------------------------------------------
-- Approving version one
-- ---------------------------------------------------------------------------

select
  approved.outcome as v1_outcome,
  approved.lock_version as v1_lock_version,
  approved.latest_approved_version_id as v1_pointer
from private.set_sourcing_strategy_approval(
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014101',
  '00000000-0000-4000-8000-000000014135',
  0, '00000000-0000-4000-8000-000000014172', true,
  '00000000-0000-4000-8000-0000000141f1'
) as approved
\gset

select is(
  :'v1_outcome'::text || ':' || :'v1_lock_version'::text
    || ':' || :'v1_pointer'::text,
  'approved:1:00000000-0000-4000-8000-000000014172',
  'approving the current version sets the pointer and bumps the lock'
);

select is(
  (
    select pg_catalog.count(*)::integer
      || ':' || (pg_catalog.count(*) filter (
        where approval_row.approved_by_member_id
          = '00000000-0000-4000-8000-000000014111'
          and approval_row.approved_at is not null
      ))::text
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id
      = '00000000-0000-4000-8000-000000014172'
  ),
  '1:1',
  'exactly one ledger row is written, naming the approving Member and a timestamp'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.action = 'sourcing.strategy_approved'
      and audit_row.resource_id = '00000000-0000-4000-8000-000000014172'
      and audit_row.member_id = '00000000-0000-4000-8000-000000014111'
  ),
  1,
  'the approval is audited against the exact version'
);

select is(
  (
    select loaded.outcome
      || ':' || (loaded.approval_json ->> 'versionId')
      || ':' || (loaded.approval_json ->> 'versionNumber')
      || ':' || (loaded.approval_json ->> 'approvedByName')
      || ':' || loaded.run_active::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135'
    ) as loaded
  ),
  'loaded:00000000-0000-4000-8000-000000014172:1:Sourcing Approver:false',
  'the workspace read reports who approved which version, and that no search is active'
);

-- ---------------------------------------------------------------------------
-- Re-submitting the same, still-current approval is a no-op
-- ---------------------------------------------------------------------------

select is(
  (
    select noop.outcome || ':' || noop.lock_version::text
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      1, '00000000-0000-4000-8000-000000014172', true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as noop
  ),
  'approved:1',
  'approving an already-approved current version changes nothing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id
      = '00000000-0000-4000-8000-000000014172'
  ),
  1,
  'the no-op re-approval writes no second ledger row'
);

-- ---------------------------------------------------------------------------
-- An edit moves the current pointer; approval withdraws by arithmetic
-- ---------------------------------------------------------------------------

select
  edited.outcome as edit_outcome,
  edited.version_id as edit_version_id,
  edited.lock_version as edit_lock_version
from private.save_sourcing_strategy_edit(
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014101',
  '00000000-0000-4000-8000-000000014135',
  1, '00000000-0000-4000-8000-000000014172',
  '{"filters":[{"field":"current_title","mode":"include","values":["Head of Sales"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'Current title includes Head of Sales', 'No ranking criteria yet',
  'Changed the title filter',
  'sourcing-approval-first-edit',
  '00000000-0000-4000-8000-0000000141f1'
) as edited
\gset

select is(
  :'edit_outcome'::text || ':' || :'edit_lock_version'::text,
  'saved:2',
  'the human edit appends a new version and bumps the same lock'
);

select is(
  (
    select (strategy_row.current_version_id = :'edit_version_id'::uuid)::text
      || ':' || (
        strategy_row.latest_approved_version_id
        = '00000000-0000-4000-8000-000000014172'::uuid
      )::text
    from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-000000014162'
  ),
  'true:true',
  'the edit moves the current pointer while the approval pointer stands, so the two now disagree'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id
      = '00000000-0000-4000-8000-000000014172'
  ),
  1,
  'the edit itself writes no approval row'
);

select is(
  (
    select refused.outcome
      || ':' || refused.latest_approved_version_id::text
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      2, :'edit_version_id'::uuid, false,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'withdrawn:00000000-0000-4000-8000-000000014172',
  'undoing while the approval is already stale is a no-op that touches nothing'
);

-- ---------------------------------------------------------------------------
-- Approving the new version, then an explicit withdraw
-- ---------------------------------------------------------------------------

select
  approved2.outcome as v2_outcome,
  approved2.lock_version as v2_lock_version
from private.set_sourcing_strategy_approval(
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014101',
  '00000000-0000-4000-8000-000000014135',
  2, :'edit_version_id'::uuid, true,
  '00000000-0000-4000-8000-0000000141f1'
) as approved2
\gset

select is(
  :'v2_outcome'::text || ':' || :'v2_lock_version'::text,
  'approved:3',
  'approving the edited version sets a fresh pointer and bumps the lock again'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id = :'edit_version_id'::uuid
  ),
  1,
  'the second version gets its own ledger row'
);

select approval_row.id as v2_approval_id
from app.strategy_approvals as approval_row
where approval_row.strategy_version_id = :'edit_version_id'::uuid
\gset

select is(
  (
    select withdrawn.outcome
      || ':' || (withdrawn.latest_approved_version_id is null)::text
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      3, :'edit_version_id'::uuid, false,
      '00000000-0000-4000-8000-0000000141f1'
    ) as withdrawn
  ),
  'withdrawn:true',
  'an explicit withdraw at the approved version nulls the pointer'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id = :'edit_version_id'::uuid
  ),
  1,
  'withdraw leaves the immutable ledger row standing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.action = 'sourcing.strategy_approval_withdrawn'
      and audit_row.resource_id = :'edit_version_id'::uuid
  ),
  1,
  'the withdrawal is audited too'
);

-- ---------------------------------------------------------------------------
-- Re-approving the same version keeps the first ledger row
-- ---------------------------------------------------------------------------

select
  reapproved.outcome as reapprove_outcome,
  reapproved.lock_version as reapprove_lock_version
from private.set_sourcing_strategy_approval(
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014101',
  '00000000-0000-4000-8000-000000014135',
  4, :'edit_version_id'::uuid, true,
  '00000000-0000-4000-8000-0000000141f1'
) as reapproved
\gset

select is(
  :'reapprove_outcome'::text || ':' || :'reapprove_lock_version'::text,
  'approved:5',
  're-approving the same version succeeds and bumps the lock'
);

select is(
  (
    select pg_catalog.count(*)::integer
      || ':' || (
        (select approval_row.id
          from app.strategy_approvals as approval_row
          where approval_row.strategy_version_id = :'edit_version_id'::uuid
        ) = :'v2_approval_id'::uuid
      )::text
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id = :'edit_version_id'::uuid
  ),
  '1:true',
  're-approval keeps the original ledger row rather than writing a second one'
);

-- ---------------------------------------------------------------------------
-- Undo is refused while a search is active on this Role
-- ---------------------------------------------------------------------------

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000014182',
  'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
  '00000000-0000-4000-8000-000000014181', 'processing'::app.work_status, 1,
  '00000000-0000-4000-8000-000000014183', '{}'::jsonb,
  '00000000-0000-4000-8000-0000000141f2'
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id
)
values (
  '00000000-0000-4000-8000-000000014181',
  '00000000-0000-4000-8000-000000014135',
  '00000000-0000-4000-8000-000000014162',
  1,
  'crust_search'::app.run_source,
  :'edit_version_id'::uuid,
  '00000000-0000-4000-8000-000000014155',
  300,
  'running'::app.run_status,
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014182',
  '00000000-0000-4000-8000-0000000141f2'
);

select is(
  (
    select refused.outcome
      || ':' || (
        refused.latest_approved_version_id = :'edit_version_id'::uuid
      )::text
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      5, :'edit_version_id'::uuid, false,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'run_active:true',
  'undo is refused while a search is active, and the pointer is untouched'
);

update app.sourcing_runs
set status = 'completed'::app.run_status,
  completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000014181';

select is(
  (
    select withdrawn.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135',
      5, :'edit_version_id'::uuid, false,
      '00000000-0000-4000-8000-0000000141f1'
    ) as withdrawn
  ),
  'withdrawn',
  'undo succeeds once the run is terminal'
);

-- ---------------------------------------------------------------------------
-- Approving an empty spec is refused
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014134',
      null, '00000000-0000-4000-8000-000000014171'::uuid, true,
      '00000000-0000-4000-8000-0000000141f1'
    ) as refused
  ),
  'strategy_empty',
  'a version with no filters cannot be approved'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id
      = '00000000-0000-4000-8000-000000014171'
  ),
  0,
  'refusing an empty spec writes nothing'
);

-- ---------------------------------------------------------------------------
-- An unchanged chat turn keeps approval, because the current version never
-- moves: a null spec is a clarifying question that appends nothing.
-- ---------------------------------------------------------------------------

select
  reapproved2.outcome as reapprove2_outcome,
  reapproved2.lock_version as reapprove2_lock_version
from private.set_sourcing_strategy_approval(
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014101',
  '00000000-0000-4000-8000-000000014135',
  6, :'edit_version_id'::uuid, true,
  '00000000-0000-4000-8000-0000000141f1'
) as reapproved2
\gset

select is(
  :'reapprove2_outcome'::text,
  'approved',
  'the version is approved again ahead of the chat-turn check'
);

create temporary table approval_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000014111',
  '00000000-0000-4000-8000-000000014101',
  '00000000-0000-4000-8000-000000014135',
  'Anything else I should consider?',
  'sourcing-approval-unchanged-turn',
  '00000000-0000-4000-8000-0000000141f1'
) as created;

create temporary table approval_turn_claim on commit drop as
select claimed.*
from approval_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

create temporary table approval_turn_completion on commit drop as
select completed.*
from approval_turn_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb,
  'Nothing else comes to mind for this pool.',
  null::text, null::text,
  '[]'::jsonb,
  '{"reply":"ok","assumptions":[],"spec":null}'::jsonb,
  10, 5, 0, null::jsonb, '[]'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from approval_turn_completion as completed),
  'unchanged',
  'a clarifying-question turn settles as unchanged and moves no pointer'
);

select is(
  (
    select loaded.outcome
      || ':' || (loaded.current_version_id = :'edit_version_id'::uuid)::text
      || ':' || (
        loaded.latest_approved_version_id = :'edit_version_id'::uuid
      )::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000014111',
      '00000000-0000-4000-8000-000000014101',
      '00000000-0000-4000-8000-000000014135'
    ) as loaded
  ),
  'loaded:true:true',
  'an unchanged turn keeps approval, because the current version it left standing is still the approved one'
);

-- ---------------------------------------------------------------------------
-- Approval rows are product history
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$update app.strategy_approvals
      set approved_by_member_id = '00000000-0000-4000-8000-000000014112'
      where strategy_version_id = %L$$,
    '00000000-0000-4000-8000-000000014172'
  ),
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'an approval row cannot be reassigned to a different Member'
);

select throws_ok(
  format(
    $$delete from app.strategy_approvals
      where strategy_version_id = %L$$,
    '00000000-0000-4000-8000-000000014172'
  ),
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'an approval row cannot be deleted'
);

select finish();

rollback;
