begin;

select plan(9);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260831235929'
      and revision.minimum_runtime_revision = '20260827114317'
  ),
  'company page reads record an additive schema revision'
);

create temporary table expected_company_read_functions (
  signature text primary key
) on commit drop;

insert into expected_company_read_functions (signature)
values
  ('private.load_company_overview(uuid,uuid,text)'),
  ('private.load_company_sending_infrastructure(uuid,uuid,uuid)');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_company_read_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.proconfig = array['search_path=""']::text[]
      and function_row.prosecdef
  ),
  2,
  'both company reads are security-definer empty-path migrator routines'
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
    cross join expected_company_read_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches a company read'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000000a01'),
  ('00000000-0000-4000-8000-000000000a02');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000000a11',
  '00000000-0000-4000-8000-000000000a01',
  'company-read@example.com',
  'Company CPL'
);

insert into app.members (id, auth_user_id, email, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000000a12',
  '00000000-0000-4000-8000-000000000a02',
  'revoked-company-read@example.com',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000000a21',
  'Register Fixture',
  'register-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000000a11'
);

-- companies_archive_check pairs the status with the timestamp, the same way the
-- suppression revoke fields are paired, so an archived fixture must set both.
insert into app.companies (
  id, name, slug, status, time_zone, created_by_member_id, archived_at
)
values (
  '00000000-0000-4000-8000-000000000a22',
  'Archived Fixture',
  'archived-fixture',
  'archived',
  'America/New_York',
  '00000000-0000-4000-8000-000000000a11',
  pg_catalog.transaction_timestamp()
);

select is(
  (
    select loaded.company_name
    from private.load_company_overview(
      '00000000-0000-4000-8000-000000000a11',
      '00000000-0000-4000-8000-000000000a01',
      'register-fixture'
    ) as loaded
  ),
  'Register Fixture',
  'an active Company resolves from its slug'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_company_overview(
      '00000000-0000-4000-8000-000000000a11',
      '00000000-0000-4000-8000-000000000a01',
      'archived-fixture'
    )
  ),
  0,
  'an archived Company does not resolve'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_company_overview(
      '00000000-0000-4000-8000-000000000a12',
      '00000000-0000-4000-8000-000000000a02',
      'register-fixture'
    )
  ),
  0,
  'a revoked Member resolves no Company'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_company_overview(
      '00000000-0000-4000-8000-000000000a11',
      '00000000-0000-4000-8000-000000000a02',
      'register-fixture'
    )
  ),
  0,
  'a member id paired with another auth user resolves nothing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_company_sending_infrastructure(
      '00000000-0000-4000-8000-000000000a11',
      '00000000-0000-4000-8000-000000000a01',
      '00000000-0000-4000-8000-000000000a21'
    )
  ),
  0,
  'a Company with no sending domain has an empty register'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_company_sending_infrastructure(
      '00000000-0000-4000-8000-000000000a12',
      '00000000-0000-4000-8000-000000000a02',
      '00000000-0000-4000-8000-000000000a21'
    )
  ),
  0,
  'a revoked Member reads no register'
);

select * from finish();

rollback;
