begin;

select plan(41);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260901090000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'Role dashboard reads record an additive schema revision'
);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260906070000'
      and revision.minimum_runtime_revision = '20260904200000'
      and revision.release_sha is null
  ),
  'Role intake setup projection records the current schema revision'
);

create temporary table expected_role_dashboard_functions (
  signature text primary key
) on commit drop;

insert into expected_role_dashboard_functions (signature)
values
  ('private.load_roles_dashboard(uuid,uuid,text,timestamptz)'),
  ('private.load_role_identity(uuid,uuid,uuid)'),
  ('private.search_active_role_companies(uuid,uuid,text,integer)');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_role_dashboard_functions as expected
    join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.provolatile = 's'
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  3,
  'all Role dashboard reads are stable empty-path migrator definers'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup', 'provena_worker'
      ]
    ) as role_names(role_name)
    cross join expected_role_dashboard_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      expected.signature,
      'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches a Role dashboard read'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_role_dashboard_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_web',
      expected.signature,
      'EXECUTE'
    )
  ),
  3,
  'the web runtime reaches every guarded Role dashboard read'
);

select ok(
  not pg_catalog.has_table_privilege('provena_web', 'app.roles', 'SELECT')
    and not pg_catalog.has_table_privilege(
      'provena_web', 'app.candidate_state_events', 'SELECT'
    ),
  'the dashboard adds no direct runtime access to A-owned facts'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000001201'),
  ('00000000-0000-4000-8000-000000001202'),
  ('00000000-0000-4000-8000-000000001203');

set local role provena_migrator;

insert into app.members (
  id,
  auth_user_id,
  email,
  display_name,
  status,
  revoked_at
)
values
  (
    '00000000-0000-4000-8000-000000001211',
    '00000000-0000-4000-8000-000000001201',
    'role-dashboard@example.com',
    'Dashboard CPL',
    'active',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001212',
    '00000000-0000-4000-8000-000000001202',
    'revoked-dashboard@example.com',
    'Revoked CPL',
    'revoked',
    '2026-08-01 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001213',
    '00000000-0000-4000-8000-000000001203',
    'other-dashboard@example.com',
    'Other Dashboard CPL',
    'active',
    null
  );

insert into app.companies (
  id,
  name,
  slug,
  primary_domain,
  status,
  time_zone,
  created_by_member_id,
  archived_at
)
values
  (
    '00000000-0000-4000-8000-000000001221',
    'Metrics Company',
    'metrics-company',
    'metrics.example',
    'active',
    'America/Los_Angeles',
    '00000000-0000-4000-8000-000000001211',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001222',
    'Hidden Archived Company',
    'hidden-archived-company',
    'hidden.example',
    'archived',
    'America/Los_Angeles',
    '00000000-0000-4000-8000-000000001211',
    '2026-08-01 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001223',
    'Second Active Company',
    'second-active-company',
    'second-active.example',
    'active',
    'UTC',
    '00000000-0000-4000-8000-000000001211',
    null
  );

insert into app.roles (
  id,
  company_id,
  title,
  status,
  assigned_member_id,
  weekly_approval_target,
  time_zone,
  created_by_member_id,
  archived_at,
  paused_at
)
values
  (
    '00000000-0000-4000-8000-000000001231',
    '00000000-0000-4000-8000-000000001221',
    'Metric Role',
    'active',
    '00000000-0000-4000-8000-000000001211',
    5,
    'America/Los_Angeles',
    '00000000-0000-4000-8000-000000001211',
    null,
    null
  ),
  (
    '00000000-0000-4000-8000-000000001232',
    '00000000-0000-4000-8000-000000001221',
    'Paused Role',
    'paused',
    null,
    3,
    'Invalid/Legacy_Zone',
    '00000000-0000-4000-8000-000000001211',
    null,
    '2026-08-20 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001233',
    '00000000-0000-4000-8000-000000001221',
    'Draft Role',
    'draft',
    null,
    3,
    null,
    '00000000-0000-4000-8000-000000001211',
    null,
    null
  ),
  (
    '00000000-0000-4000-8000-000000001234',
    '00000000-0000-4000-8000-000000001221',
    'Archived Role',
    'archived',
    null,
    3,
    'America/Los_Angeles',
    '00000000-0000-4000-8000-000000001211',
    '2026-08-20 00:00:00+00',
    null
  );

insert into app.role_target_events (
  id,
  role_id,
  sequence_number,
  old_target,
  new_target,
  effective_at,
  actor_member_id
)
values
  (
    '00000000-0000-4000-8000-000000001235',
    '00000000-0000-4000-8000-000000001231',
    1,
    null,
    4,
    '2026-08-01 00:00:00+00',
    '00000000-0000-4000-8000-000000001211'
  ),
  (
    '00000000-0000-4000-8000-000000001236',
    '00000000-0000-4000-8000-000000001231',
    2,
    4,
    9,
    '2026-09-03 00:00:00+00',
    '00000000-0000-4000-8000-000000001211'
  );

insert into app.people (id, full_name)
values
  ('00000000-0000-4000-8000-000000001241', 'Approved This Week'),
  ('00000000-0000-4000-8000-000000001242', 'Pending Candidate'),
  ('00000000-0000-4000-8000-000000001243', 'Passed Candidate'),
  ('00000000-0000-4000-8000-000000001244', 'Approved Last Week'),
  ('00000000-0000-4000-8000-000000001245', 'Company Zone Fallback'),
  ('00000000-0000-4000-8000-000000001246', 'After As Of Approval'),
  ('00000000-0000-4000-8000-000000001247', 'Week End Approval');

-- The candidacy/current-event ownership edge is deferred, allowing the tip to
-- be named before its immutable event history is inserted below.
insert into app.candidacies (
  id,
  role_id,
  person_id,
  current_pipeline_state,
  current_state_event_id,
  surfaced_at
)
values
  (
    '00000000-0000-4000-8000-000000001251',
    '00000000-0000-4000-8000-000000001231',
    '00000000-0000-4000-8000-000000001241',
    'client_approved',
    '00000000-0000-4000-8000-000000001266',
    '2026-08-20 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001252',
    '00000000-0000-4000-8000-000000001231',
    '00000000-0000-4000-8000-000000001242',
    'submitted',
    '00000000-0000-4000-8000-000000001275',
    '2026-08-20 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001253',
    '00000000-0000-4000-8000-000000001231',
    '00000000-0000-4000-8000-000000001243',
    'client_passed',
    '00000000-0000-4000-8000-000000001286',
    '2026-08-20 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001254',
    '00000000-0000-4000-8000-000000001231',
    '00000000-0000-4000-8000-000000001244',
    'client_approved',
    '00000000-0000-4000-8000-000000001296',
    '2026-08-20 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001255',
    '00000000-0000-4000-8000-000000001232',
    '00000000-0000-4000-8000-000000001245',
    'client_approved',
    '00000000-0000-4000-8000-000000001306',
    '2026-08-20 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001256',
    '00000000-0000-4000-8000-000000001231',
    '00000000-0000-4000-8000-000000001246',
    'client_approved',
    '00000000-0000-4000-8000-000000001316',
    '2026-09-02 17:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001257',
    '00000000-0000-4000-8000-000000001231',
    '00000000-0000-4000-8000-000000001247',
    'client_approved',
    '00000000-0000-4000-8000-000000001326',
    '2026-09-07 02:00:00+00'
  );

insert into app.candidate_state_events (
  id,
  candidacy_id,
  sequence_number,
  role_id,
  company_id,
  from_state,
  to_state,
  actor_kind,
  source_type,
  reason,
  occurred_at
)
values
  -- Approved during the Los Angeles local week beginning Monday 31 August.
  ('00000000-0000-4000-8000-000000001261', '00000000-0000-4000-8000-000000001251', 1, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', null, 'surfaced', 'system', 'role-dashboard-pgtap', null, '2026-08-20 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001262', '00000000-0000-4000-8000-000000001251', 2, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'surfaced', 'cpl_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-21 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001263', '00000000-0000-4000-8000-000000001251', 3, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'cpl_approved', 'published', 'system', 'role-dashboard-pgtap', null, '2026-08-22 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001264', '00000000-0000-4000-8000-000000001251', 4, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'published', 'replied', 'system', 'role-dashboard-pgtap', null, '2026-08-23 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001265', '00000000-0000-4000-8000-000000001251', 5, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'replied', 'submitted', 'system', 'role-dashboard-pgtap', null, '2026-08-24 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001266', '00000000-0000-4000-8000-000000001251', 6, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'submitted', 'client_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-31 07:00:00+00'),
  -- Still pending from Thursday; Friday, Monday, Tuesday and Wednesday elapsed.
  ('00000000-0000-4000-8000-000000001271', '00000000-0000-4000-8000-000000001252', 1, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', null, 'surfaced', 'system', 'role-dashboard-pgtap', null, '2026-08-20 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001272', '00000000-0000-4000-8000-000000001252', 2, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'surfaced', 'cpl_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-21 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001273', '00000000-0000-4000-8000-000000001252', 3, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'cpl_approved', 'published', 'system', 'role-dashboard-pgtap', null, '2026-08-24 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001274', '00000000-0000-4000-8000-000000001252', 4, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'published', 'replied', 'system', 'role-dashboard-pgtap', null, '2026-08-26 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001275', '00000000-0000-4000-8000-000000001252', 5, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'replied', 'submitted', 'system', 'role-dashboard-pgtap', null, '2026-08-27 18:00:00+00'),
  -- Submitted, then passed: included in total but not pending.
  ('00000000-0000-4000-8000-000000001281', '00000000-0000-4000-8000-000000001253', 1, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', null, 'surfaced', 'system', 'role-dashboard-pgtap', null, '2026-08-20 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001282', '00000000-0000-4000-8000-000000001253', 2, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'surfaced', 'cpl_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-21 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001283', '00000000-0000-4000-8000-000000001253', 3, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'cpl_approved', 'published', 'system', 'role-dashboard-pgtap', null, '2026-08-22 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001284', '00000000-0000-4000-8000-000000001253', 4, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'published', 'replied', 'system', 'role-dashboard-pgtap', null, '2026-08-23 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001285', '00000000-0000-4000-8000-000000001253', 5, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'replied', 'submitted', 'system', 'role-dashboard-pgtap', null, '2026-08-24 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001286', '00000000-0000-4000-8000-000000001253', 6, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'submitted', 'client_passed', 'system', 'role-dashboard-pgtap', 'not a fit', '2026-08-25 00:00:00+00'),
  -- Sunday night in Los Angeles is outside the Monday-local approval week.
  ('00000000-0000-4000-8000-000000001291', '00000000-0000-4000-8000-000000001254', 1, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', null, 'surfaced', 'system', 'role-dashboard-pgtap', null, '2026-08-20 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001292', '00000000-0000-4000-8000-000000001254', 2, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'surfaced', 'cpl_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-21 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001293', '00000000-0000-4000-8000-000000001254', 3, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'cpl_approved', 'published', 'system', 'role-dashboard-pgtap', null, '2026-08-22 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001294', '00000000-0000-4000-8000-000000001254', 4, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'published', 'replied', 'system', 'role-dashboard-pgtap', null, '2026-08-23 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001295', '00000000-0000-4000-8000-000000001254', 5, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'replied', 'submitted', 'system', 'role-dashboard-pgtap', null, '2026-08-24 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001296', '00000000-0000-4000-8000-000000001254', 6, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'submitted', 'client_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-31 06:00:00+00'),
  -- The Role has an invalid legacy zone. This Sunday-night Los Angeles approval
  -- falls in the UTC week but outside the Company-local week, proving the valid
  -- Company zone wins before the final UTC fallback.
  ('00000000-0000-4000-8000-000000001301', '00000000-0000-4000-8000-000000001255', 1, '00000000-0000-4000-8000-000000001232', '00000000-0000-4000-8000-000000001221', null, 'surfaced', 'system', 'role-dashboard-pgtap', null, '2026-08-20 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001302', '00000000-0000-4000-8000-000000001255', 2, '00000000-0000-4000-8000-000000001232', '00000000-0000-4000-8000-000000001221', 'surfaced', 'cpl_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-21 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001303', '00000000-0000-4000-8000-000000001255', 3, '00000000-0000-4000-8000-000000001232', '00000000-0000-4000-8000-000000001221', 'cpl_approved', 'published', 'system', 'role-dashboard-pgtap', null, '2026-08-22 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001304', '00000000-0000-4000-8000-000000001255', 4, '00000000-0000-4000-8000-000000001232', '00000000-0000-4000-8000-000000001221', 'published', 'replied', 'system', 'role-dashboard-pgtap', null, '2026-08-23 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001305', '00000000-0000-4000-8000-000000001255', 5, '00000000-0000-4000-8000-000000001232', '00000000-0000-4000-8000-000000001221', 'replied', 'submitted', 'system', 'role-dashboard-pgtap', null, '2026-08-24 00:00:00+00'),
  ('00000000-0000-4000-8000-000000001306', '00000000-0000-4000-8000-000000001255', 6, '00000000-0000-4000-8000-000000001232', '00000000-0000-4000-8000-000000001221', 'submitted', 'client_approved', 'system', 'role-dashboard-pgtap', null, '2026-08-31 06:30:00+00'),
  -- Every event in this history is after the dashboard snapshot and ignored.
  ('00000000-0000-4000-8000-000000001311', '00000000-0000-4000-8000-000000001256', 1, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', null, 'surfaced', 'system', 'role-dashboard-pgtap', null, '2026-09-02 17:00:00+00'),
  ('00000000-0000-4000-8000-000000001312', '00000000-0000-4000-8000-000000001256', 2, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'surfaced', 'cpl_approved', 'system', 'role-dashboard-pgtap', null, '2026-09-02 18:00:00+00'),
  ('00000000-0000-4000-8000-000000001313', '00000000-0000-4000-8000-000000001256', 3, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'cpl_approved', 'published', 'system', 'role-dashboard-pgtap', null, '2026-09-02 19:00:00+00'),
  ('00000000-0000-4000-8000-000000001314', '00000000-0000-4000-8000-000000001256', 4, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'published', 'replied', 'system', 'role-dashboard-pgtap', null, '2026-09-02 20:00:00+00'),
  ('00000000-0000-4000-8000-000000001315', '00000000-0000-4000-8000-000000001256', 5, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'replied', 'submitted', 'system', 'role-dashboard-pgtap', null, '2026-09-02 21:00:00+00'),
  ('00000000-0000-4000-8000-000000001316', '00000000-0000-4000-8000-000000001256', 6, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'submitted', 'client_approved', 'system', 'role-dashboard-pgtap', null, '2026-09-03 00:00:00+00'),
  -- 07:00 UTC is exactly Monday midnight in Los Angeles and the old week's
  -- exclusive upper bound. It must not affect the 2 September snapshot.
  ('00000000-0000-4000-8000-000000001321', '00000000-0000-4000-8000-000000001257', 1, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', null, 'surfaced', 'system', 'role-dashboard-pgtap', null, '2026-09-07 02:00:00+00'),
  ('00000000-0000-4000-8000-000000001322', '00000000-0000-4000-8000-000000001257', 2, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'surfaced', 'cpl_approved', 'system', 'role-dashboard-pgtap', null, '2026-09-07 03:00:00+00'),
  ('00000000-0000-4000-8000-000000001323', '00000000-0000-4000-8000-000000001257', 3, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'cpl_approved', 'published', 'system', 'role-dashboard-pgtap', null, '2026-09-07 04:00:00+00'),
  ('00000000-0000-4000-8000-000000001324', '00000000-0000-4000-8000-000000001257', 4, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'published', 'replied', 'system', 'role-dashboard-pgtap', null, '2026-09-07 05:00:00+00'),
  ('00000000-0000-4000-8000-000000001325', '00000000-0000-4000-8000-000000001257', 5, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'replied', 'submitted', 'system', 'role-dashboard-pgtap', null, '2026-09-07 06:00:00+00'),
  ('00000000-0000-4000-8000-000000001326', '00000000-0000-4000-8000-000000001257', 6, '00000000-0000-4000-8000-000000001231', '00000000-0000-4000-8000-000000001221', 'submitted', 'client_approved', 'system', 'role-dashboard-pgtap', null, '2026-09-07 07:00:00+00');

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'active', loaded.active_count,
      'draft', loaded.draft_count,
      'archived', loaded.archived_count
    )
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'active',
      '2026-09-02 16:00:00+00'
    ) as loaded
    limit 1
  ),
  '{"active": 2, "draft": 1, "archived": 1}'::jsonb,
  'lifecycle counts treat paused as Active and keep the other tabs exact'
);

select is(
  (
    select pg_catalog.jsonb_object_agg(
      loaded.role_status,
      loaded.approved_this_week
    )
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'active',
      '2026-09-02 16:00:00+00'
    ) as loaded
    where loaded.role_id is not null
  ),
  '{"active": 1, "paused": 0}'::jsonb,
  'Active includes paused Roles and an invalid Role zone falls back to the valid Company zone before UTC'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'target', loaded.weekly_target,
      'approved', loaded.approved_this_week,
      'submitted', loaded.total_submitted,
      'pending', loaded.pending_count,
      'age', loaded.oldest_pending_business_days
    )
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'active',
      '2026-09-02 16:00:00+00'
    ) as loaded
    where loaded.role_id = '00000000-0000-4000-8000-000000001231'
  ),
  '{"target": 4, "approved": 1, "submitted": 4, "pending": 1, "age": 4}'::jsonb,
  'Health uses effective target history, the Role-local week, event tips, and weekday age'
);

select is(
  (
    select loaded.role_title
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'draft',
      '2026-09-02 16:00:00+00'
    ) as loaded
  ),
  'Draft Role',
  'the Draft filter returns only Draft Roles'
);

select is(
  (
    select loaded.role_title
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'archived',
      '2026-09-02 16:00:00+00'
    ) as loaded
  ),
  'Archived Role',
  'the Archived filter returns only Archived Roles'
);

select is(
  (
    select loaded.outcome
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001212',
      '00000000-0000-4000-8000-000000001202',
      'active',
      '2026-09-02 16:00:00+00'
    ) as loaded
  ),
  'actor_forbidden',
  'a revoked Member reads no dashboard facts'
);

select is(
  (
    select loaded.outcome
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001203',
      'active',
      '2026-09-02 16:00:00+00'
    ) as loaded
  ),
  'actor_forbidden',
  'a Member paired with another Auth user reads no dashboard facts'
);

select is(
  (
    select loaded.outcome
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'unknown',
      '2026-09-02 16:00:00+00'
    ) as loaded
  ),
  'invalid_request',
  'an unknown lifecycle filter fails closed before returning rows'
);

select is(
  (
    select loaded.outcome
    from private.load_roles_dashboard(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      null,
      '2026-09-02 16:00:00+00'
    ) as loaded
  ),
  'invalid_request',
  'a null lifecycle filter fails closed before returning rows'
);

select is(
  (
    select loaded.role_title
    from private.load_role_identity(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      '00000000-0000-4000-8000-000000001231'
    ) as loaded
  ),
  'Metric Role',
  'a stored Role resolves to its real identity'
);

select is(
  (
    select loaded.weekly_approval_target
    from private.load_role_identity(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      '00000000-0000-4000-8000-000000001231'
    ) as loaded
  ),
  5::smallint,
  'a stored Role projects its persisted intake setup'
);

select is(
  (
    select loaded.outcome
    from private.load_role_identity(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      '00000000-0000-4000-8000-000000001299'
    ) as loaded
  ),
  'not_found',
  'an unknown Role is distinguishable from an unavailable database'
);

select is(
  (
    select loaded.outcome
    from private.load_role_identity(
      '00000000-0000-4000-8000-000000001212',
      '00000000-0000-4000-8000-000000001202',
      '00000000-0000-4000-8000-000000001231'
    ) as loaded
  ),
  'actor_forbidden',
  'a revoked Member reads no Role identity'
);

select is(
  (
    select loaded.outcome
    from private.load_role_identity(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001203',
      '00000000-0000-4000-8000-000000001231'
    ) as loaded
  ),
  'actor_forbidden',
  'a Member paired with another active Auth user reads no Role identity'
);

select is(
  (
    select loaded.company_name
    from private.search_active_role_companies(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'metrics.example',
      20
    ) as loaded
  ),
  'Metrics Company',
  'Company search matches an active primary domain'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.search_active_role_companies(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      '',
      1
    ) as loaded
    where loaded.company_id is not null
  ),
  1,
  'Company search never exceeds its requested result bound'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.search_active_role_companies(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      'hidden',
      20
    ) as loaded
    where loaded.company_id is not null
  ),
  0,
  'Company search never returns an archived Company'
);

select is(
  (
    select loaded.outcome
    from private.search_active_role_companies(
      '00000000-0000-4000-8000-000000001212',
      '00000000-0000-4000-8000-000000001202',
      '',
      20
    ) as loaded
  ),
  'actor_forbidden',
  'a revoked Member cannot enumerate Companies'
);

select is(
  (
    select loaded.outcome
    from private.search_active_role_companies(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001203',
      '',
      20
    ) as loaded
  ),
  'actor_forbidden',
  'a Member paired with another active Auth user cannot enumerate Companies'
);

select is(
  (
    select loaded.outcome
    from private.search_active_role_companies(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      '',
      0
    ) as loaded
  ),
  'invalid_request',
  'an invalid Company search bound fails closed'
);

select is(
  (
    select loaded.outcome
    from private.search_active_role_companies(
      '00000000-0000-4000-8000-000000001211',
      '00000000-0000-4000-8000-000000001201',
      '',
      null
    ) as loaded
  ),
  'invalid_request',
  'a null Company search bound fails closed'
);

select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.update_role_scheduling_url(uuid,uuid,uuid,text,text,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.update_role_scheduling_url(uuid,uuid,uuid,text,text,uuid)', 'EXECUTE'),
  'only the web runtime can update a Role scheduling link'
);

select is((select outcome from private.update_role_scheduling_url(
  '00000000-0000-4000-8000-000000001212',
  '00000000-0000-4000-8000-000000001202',
  '00000000-0000-4000-8000-000000001231', null,
  'https://cal.com/ari/interview', '00000000-0000-4000-8000-000000001261'
)), 'actor_forbidden', 'a revoked Member cannot edit a scheduling link');

select is((select outcome from private.update_role_scheduling_url(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001203',
  '00000000-0000-4000-8000-000000001231', null,
  'https://cal.com/ari/interview', '00000000-0000-4000-8000-000000001262'
)), 'actor_forbidden', 'a mismatched Auth pairing cannot edit a scheduling link');

select is((select outcome from private.update_role_scheduling_url(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  '00000000-0000-4000-8000-000000001231', null,
  'https://cal.com.evil.example/interview', '00000000-0000-4000-8000-000000001263'
)), 'invalid_request', 'the database rejects a lookalike scheduling host');

select is((select outcome from private.update_role_scheduling_url(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  '00000000-0000-4000-8000-000000001234', null,
  'https://cal.com/ari/interview', '00000000-0000-4000-8000-000000001264'
)), 'not_found', 'an archived Role cannot gain a scheduling link');

select is((select outcome from private.update_role_scheduling_url(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  '00000000-0000-4000-8000-000000001231', null,
  'https://cal.com/ari/interview', '00000000-0000-4000-8000-000000001265'
)), 'updated', 'an active Member adds a valid scheduling link');

select is((select outcome from private.update_role_scheduling_url(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  '00000000-0000-4000-8000-000000001231', null,
  'https://cal.com/ari/other', '00000000-0000-4000-8000-000000001266'
)), 'conflict', 'a stale expected link cannot overwrite the current one');

set local role postgres;

select is((select scheduling_url from app.roles where id =
  '00000000-0000-4000-8000-000000001231'),
  'https://cal.com/ari/interview', 'the Role stores the link for later intro reads');

select ok(exists(select 1 from app.audit_events where
  action = 'role.scheduling_url_updated' and resource_id =
  '00000000-0000-4000-8000-000000001231' and
  after_json::text !~ 'cal[.]com'),
  'the scheduling edit has an attributed audit without copying the URL');

select ok(exists(select 1 from app.schema_revisions where revision =
  '20261002090000' and minimum_runtime_revision = '20261002070000'),
  'effective weekly approvals record an additive schema revision');

-- The first approval remains an immutable state event. A later marked
-- correction changes the effective state, so it must leave the weekly tally.
set local role provena_migrator;
insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id, from_state,
  to_state, actor_kind, source_type, reason, occurred_at
) values (
  '00000000-0000-4000-8000-000000001267',
  '00000000-0000-4000-8000-000000001251', 7,
  '00000000-0000-4000-8000-000000001231',
  '00000000-0000-4000-8000-000000001221',
  'client_approved', 'client_passed', 'system',
  'role-dashboard-pgtap', 'synthetic client correction',
  '2026-09-02 17:00:00+00'
);
update app.candidacies set current_pipeline_state='client_passed',
  current_state_event_id='00000000-0000-4000-8000-000000001267'
where id='00000000-0000-4000-8000-000000001251';

select is((select approved_this_week from private.load_roles_dashboard(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  'active', '2026-09-02 18:00:00+00'
) where role_id='00000000-0000-4000-8000-000000001231'), 0::bigint,
  'Approve corrected to Pass drops the current weekly approval count');

insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id, from_state,
  to_state, actor_kind, source_type, reason, occurred_at
) values (
  '00000000-0000-4000-8000-000000001268',
  '00000000-0000-4000-8000-000000001251', 8,
  '00000000-0000-4000-8000-000000001231',
  '00000000-0000-4000-8000-000000001221',
  'client_passed', 'client_approved', 'system',
  'role-dashboard-pgtap', 'synthetic client correction',
  '2026-09-02 19:00:00+00'
);
update app.candidacies set current_pipeline_state='client_approved',
  current_state_event_id='00000000-0000-4000-8000-000000001268'
where id='00000000-0000-4000-8000-000000001251';

select is((select approved_this_week from private.load_roles_dashboard(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  'active', '2026-09-02 20:00:00+00'
) where role_id='00000000-0000-4000-8000-000000001231'), 1::bigint,
  'a later correction back to Approve restores one approval, never two');

insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id, from_state,
  to_state, actor_kind, source_type, reason, occurred_at
) values (
  '00000000-0000-4000-8000-000000001269',
  '00000000-0000-4000-8000-000000001251', 9,
  '00000000-0000-4000-8000-000000001231',
  '00000000-0000-4000-8000-000000001221',
  'client_approved', 'introduced', 'system',
  'role-dashboard-pgtap', null,
  '2026-09-02 21:00:00+00'
);
update app.candidacies set current_pipeline_state='introduced',
  current_state_event_id='00000000-0000-4000-8000-000000001269'
where id='00000000-0000-4000-8000-000000001251';

select is((select approved_this_week from private.load_roles_dashboard(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  'active', '2026-09-02 22:00:00+00'
) where role_id='00000000-0000-4000-8000-000000001231'), 1::bigint,
  'an introduced candidate retains its effective approval count');

select is((select approved_this_week from private.load_roles_dashboard(
  '00000000-0000-4000-8000-000000001211',
  '00000000-0000-4000-8000-000000001201',
  'active', '2026-09-02 16:00:00+00'
) where role_id='00000000-0000-4000-8000-000000001231'), 1::bigint,
  'a historical snapshot still counts approval before later corrections');

select * from finish();

rollback;
