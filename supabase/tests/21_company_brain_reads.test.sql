begin;

select plan(23);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904000000'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'Company Brain reads record an additive schema revision'
);

create temporary table expected_company_brain_read_functions (
  signature text primary key
) on commit drop;

insert into expected_company_brain_read_functions (signature)
values
  ('private.load_company_identity(uuid,uuid,text)'),
  ('private.load_company_brain_state(uuid,uuid,uuid)'),
  ('private.load_company_roles(uuid,uuid,uuid)');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_company_brain_read_functions as expected
    join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.provolatile = 's'
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  3,
  'all A3 Company reads are stable empty-path migrator definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_company_brain_read_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_web', expected.signature, 'EXECUTE'
    )
  ),
  3,
  'the web runtime reaches all A3 Company reads'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_backup', 'provena_worker'
    ]) as role_names(role_name)
    cross join expected_company_brain_read_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches the A3 web reads'
);

select ok(
  not pg_catalog.has_table_privilege('provena_web', 'app.companies', 'SELECT')
  and not pg_catalog.has_table_privilege(
    'provena_web', 'app.company_brain_items', 'SELECT'
  )
  and not pg_catalog.has_table_privilege('provena_web', 'app.roles', 'SELECT'),
  'the web runtime receives no direct Company, Brain, or Role table reads'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000002201'),
  ('00000000-0000-4000-8000-000000002202');

set local role provena_migrator;

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values
  (
    '00000000-0000-4000-8000-000000002211',
    '00000000-0000-4000-8000-000000002201',
    'a3-company-read@example.com', 'A3 Company Reader', 'active', null
  ),
  (
    '00000000-0000-4000-8000-000000002212',
    '00000000-0000-4000-8000-000000002202',
    'a3-company-revoked@example.com', null, 'revoked',
    '2026-09-01 00:00:00+00'
  );

insert into app.companies (
  id, name, slug, status, time_zone, primary_domain,
  created_by_member_id, archived_at
)
values
  (
    '00000000-0000-4000-8000-000000002221', 'Read Company',
    'read-company', 'active', 'UTC', 'read-company.example',
    '00000000-0000-4000-8000-000000002211', null
  ),
  (
    '00000000-0000-4000-8000-000000002222', 'Rootless Company',
    'rootless-company', 'active', 'UTC', null,
    '00000000-0000-4000-8000-000000002211', null
  ),
  (
    '00000000-0000-4000-8000-000000002223', 'Archived Company',
    'archived-company-a3', 'archived', 'UTC', null,
    '00000000-0000-4000-8000-000000002211',
    '2026-09-01 00:00:00+00'
  );

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000002231',
  '00000000-0000-4000-8000-000000002221'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_at
)
values (
  '00000000-0000-4000-8000-000000002241',
  '00000000-0000-4000-8000-000000002231', 1, 'ai', 1,
  pg_catalog.repeat('a', 64),
  '{"what_they_do":true,"stage_and_funding":false,"competitor":false,"talent_source":false,"selling_point":false}'::jsonb,
  '2026-09-01 10:00:00+00'
);

insert into app.company_brain_items (
  id, company_brain_version_id, section, display_text, ordinal
)
values (
  '00000000-0000-4000-8000-000000002251',
  '00000000-0000-4000-8000-000000002241',
  'what_they_do', 'A persisted legacy statement.', 0
);

update app.company_brains
set current_version_id = '00000000-0000-4000-8000-000000002241'
where id = '00000000-0000-4000-8000-000000002231';

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, error_code, correlation_id,
  execution_attempt_count, trigger_kind, created_at
)
values (
  '00000000-0000-4000-8000-000000002261',
  'generate-company-brain-v1', 'interactive', 'company_brain',
  '00000000-0000-4000-8000-000000002231', 'pending', 1,
  'a3-read-pending', '{}', 'provider_timeout',
  '00000000-0000-4000-8000-000000002271', 1, 'initial',
  '2026-09-02 10:00:00+00'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id, created_at
)
values
  (
    '00000000-0000-4000-8000-000000002281',
    '00000000-0000-4000-8000-000000002221',
    'First Role', 'draft', null,
    '00000000-0000-4000-8000-000000002211',
    '2026-09-01 08:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000002282',
    '00000000-0000-4000-8000-000000002221',
    'Second Role', 'active', 'UTC',
    '00000000-0000-4000-8000-000000002211',
    '2026-09-01 09:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000002283',
    '00000000-0000-4000-8000-000000002222',
    'Other Company Role', 'draft', null,
    '00000000-0000-4000-8000-000000002211',
    '2026-09-01 07:00:00+00'
  );

select is(
  (
    select loaded.outcome || ':' || loaded.company_name || ':'
      || loaded.company_status || ':' || loaded.primary_domain
    from private.load_company_identity(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002201', 'read-company'
    ) as loaded
  ),
  'loaded:Read Company:active:read-company.example',
  'identity returns persisted active Company truth and its primary domain'
);

select is(
  (
    select loaded.outcome
    from private.load_company_identity(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002201', 'missing-company'
    ) as loaded
  ),
  'not_found',
  'a missing Company is explicit not-found'
);

select is(
  (
    select loaded.outcome
    from private.load_company_identity(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002201', 'archived-company-a3'
    ) as loaded
  ),
  'not_found',
  'an archived Company is not exposed'
);

select is(
  (
    select loaded.outcome
    from private.load_company_identity(
      '00000000-0000-4000-8000-000000002212',
      '00000000-0000-4000-8000-000000002202', 'read-company'
    ) as loaded
  ),
  'actor_forbidden',
  'a revoked Member is denied explicitly'
);

select is(
  (
    select loaded.outcome
    from private.load_company_identity(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002202', 'read-company'
    ) as loaded
  ),
  'actor_forbidden',
  'a mismatched active-Member pair is denied'
);

create temporary table loaded_a3_brain on commit drop as
select * from private.load_company_brain_state(
  '00000000-0000-4000-8000-000000002211',
  '00000000-0000-4000-8000-000000002201',
  '00000000-0000-4000-8000-000000002221'
);

select is((select outcome from loaded_a3_brain), 'loaded',
  'the active Company Brain state loads');
select is((select company_brain_id from loaded_a3_brain),
  '00000000-0000-4000-8000-000000002231'::uuid,
  'the Brain root stays scoped to the requested Company');
select is((select current_version_json ->> 'schemaVersion' from loaded_a3_brain),
  '1', 'the current version schema remains explicit');
select is((select current_version_json -> 'items' -> 0 ->> 'text' from loaded_a3_brain),
  'A persisted legacy statement.', 'stored Brain text is returned without fixture substitution');
select is((select current_version_json -> 'items' -> 0 ->> 'stableKey' from loaded_a3_brain),
  null, 'legacy item lineage remains explicitly unavailable');
select is((select latest_job_json ->> 'status' from loaded_a3_brain),
  'pending', 'the latest logical research state is returned independently');
select is((select latest_job_json ->> 'executionAttemptCount' from loaded_a3_brain),
  '1', 'retry derivation receives the bounded attempt count');
select ok(
  (select latest_job_json ? 'errorCode' from loaded_a3_brain)
    and not (select latest_job_json ? 'errorDetail' from loaded_a3_brain)
    and not (select current_version_json ? 'contentChecksum' from loaded_a3_brain),
  'the projection omits raw errors and internal checksums'
);

select is(
  (
    select loaded.outcome || ':' || coalesce(loaded.company_brain_id::text, 'none')
    from private.load_company_brain_state(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002201',
      '00000000-0000-4000-8000-000000002222'
    ) as loaded
  ),
  'loaded:none',
  'a rootless active Company loads as not-started instead of borrowing content'
);

select is(
  (
    select loaded.outcome
    from private.load_company_brain_state(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002201',
      '00000000-0000-4000-8000-000000002223'
    ) as loaded
  ),
  'not_found',
  'archived Company Brain state is unavailable'
);

select is(
  (
    select pg_catalog.string_agg(loaded.role_title, ',' order by loaded.role_created_at)
    from private.load_company_roles(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002201',
      '00000000-0000-4000-8000-000000002221'
    ) as loaded
  ),
  'First Role,Second Role',
  'Roles are exact Company-scoped rows in deterministic creation order'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_company_roles(
      '00000000-0000-4000-8000-000000002211',
      '00000000-0000-4000-8000-000000002201',
      '00000000-0000-4000-8000-000000002222'
    ) as loaded
    where loaded.role_id is null and loaded.outcome = 'loaded'
  ),
  0,
  'a Company with one Role never receives another Company role or an empty sentinel'
);

select is(
  (
    select loaded.outcome
    from private.load_company_roles(
      '00000000-0000-4000-8000-000000002212',
      '00000000-0000-4000-8000-000000002202',
      '00000000-0000-4000-8000-000000002221'
    ) as loaded
  ),
  'actor_forbidden',
  'revoked Members cannot list Company Roles'
);

select * from finish();

rollback;
