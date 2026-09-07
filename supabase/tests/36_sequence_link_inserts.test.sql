-- The sequence loader carries the two addresses the editor's toolbar inserts:
-- the Role's job description address when the job description arrived as a
-- URL, and the Company's stored domain.
--
-- Every assertion here is about what the loader projects and what it refuses
-- to project. Composing an address out of a bare domain is `@provena/domain`'s
-- job, not this function's, so nothing below expects a scheme on the domain.
begin;

select plan(15);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904160000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the link-insert loader records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The replaced function
-- ---------------------------------------------------------------------------

select is(
  (
    select function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || function_row.provolatile::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.load_campaign_sequence(uuid,uuid,uuid)'
    )
  ),
  'load_campaign_sequence:provena_migrator:true:s:search_path=""',
  'the replacement is a migrator-owned stable definer with no search path'
);

-- Dropping a function drops its grants, so the replacement's own grant is what
-- keeps the Outreach tab able to read at all.
select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_campaign_sequence(uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'the web runtime still executes the sequence loader'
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
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.load_campaign_sequence(uuid,uuid,uuid)',
      'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches the sequence loader'
);

select is(
  (
    select pg_catalog.array_agg(
      argument.name order by argument.ordinality
    )
    from pg_catalog.pg_proc as function_row
    cross join pg_catalog.unnest(function_row.proargnames)
      with ordinality as argument(name, ordinality)
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.load_campaign_sequence(uuid,uuid,uuid)'
    )
      and argument.ordinality > 3
  ),
  array[
    'outcome', 'campaign_id', 'campaign_status', 'lock_version',
    'current_version_id', 'launched_version_id', 'launched_at',
    'client_reviewed_version_id', 'client_reviewed_at',
    'client_reviewed_by_name', 'role_brain_approved', 'job_description_url',
    'company_domain', 'current_version_json', 'client_reviewed_version_json'
  ]::text[],
  'the loader returns both addresses beside everything it returned before'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000003601');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000003611',
  '00000000-0000-4000-8000-000000003601',
  'link-insert-fixture@example.com',
  'Link Insert CPL'
);

-- One Company with a domain and one without, so the two halves of the toolbar
-- can be absent independently of each other.
insert into app.companies (
  id, name, slug, primary_domain, time_zone, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000003621',
    'Link Insert Fixture',
    'link-insert-fixture',
    'warp.dev'::extensions.citext,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  ),
  (
    '00000000-0000-4000-8000-000000003622',
    'Domainless Fixture',
    'domainless-fixture',
    null,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  ),
  -- Create Role stores no blank domain, and the column permits one. A blank
  -- must read as an absent domain rather than as an empty insert.
  (
    '00000000-0000-4000-8000-000000003623',
    'Blank Domain Fixture',
    'blank-domain-fixture',
    '   '::extensions.citext,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  );

-- One Role per intake shape the loader distinguishes.
insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000003631',
    '00000000-0000-4000-8000-000000003621',
    'URL Job Description Role',
    'active'::app.role_status,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  ),
  (
    '00000000-0000-4000-8000-000000003632',
    '00000000-0000-4000-8000-000000003621',
    'Pasted Job Description Role',
    'active'::app.role_status,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  ),
  (
    '00000000-0000-4000-8000-000000003633',
    '00000000-0000-4000-8000-000000003622',
    'Domainless Role',
    'active'::app.role_status,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  ),
  (
    '00000000-0000-4000-8000-000000003634',
    '00000000-0000-4000-8000-000000003621',
    'Unreadable Job Description Role',
    'active'::app.role_status,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  ),
  (
    '00000000-0000-4000-8000-000000003635',
    '00000000-0000-4000-8000-000000003621',
    'Insecure Job Description Role',
    'active'::app.role_status,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  ),
  (
    '00000000-0000-4000-8000-000000003636',
    '00000000-0000-4000-8000-000000003623',
    'Blank Domain Role',
    'active'::app.role_status,
    'America/New_York',
    '00000000-0000-4000-8000-000000003611'
  );

insert into app.job_description_versions (
  id, role_id, version_number, source_kind, source_url, pasted_text,
  effective_text, fetch_status, fetch_error_code, fetched_at,
  content_checksum, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000003641',
    '00000000-0000-4000-8000-000000003631',
    1,
    'url',
    'https://warp.dev/careers/senior-sdr',
    null,
    'One senior SDR.',
    'succeeded'::app.work_status,
    null,
    pg_catalog.transaction_timestamp(),
    'link-insert-fixture-checksum',
    '00000000-0000-4000-8000-000000003611'
  ),
  (
    '00000000-0000-4000-8000-000000003642',
    '00000000-0000-4000-8000-000000003632',
    1,
    'pasted_text',
    null,
    'One senior SDR, pasted.',
    'One senior SDR, pasted.',
    'succeeded'::app.work_status,
    null,
    pg_catalog.transaction_timestamp(),
    'link-insert-fixture-checksum',
    '00000000-0000-4000-8000-000000003611'
  ),
  -- The address is what the CPL typed at intake. A page Provena could not read
  -- is still the page a candidate should be sent to, so the insert stands.
  (
    '00000000-0000-4000-8000-000000003644',
    '00000000-0000-4000-8000-000000003634',
    1,
    'url',
    'https://warp.dev/careers/unreadable',
    null,
    null,
    'failed'::app.work_status,
    'fetch_unavailable',
    null,
    null,
    '00000000-0000-4000-8000-000000003611'
  ),
  -- Create Role refuses anything but `https://` and `source_url` is immutable,
  -- so a row like this can only be written here. It is the backstop the loader
  -- exists to hold: an insert must never produce copy the save command would
  -- then refuse by name against a link the CPL never typed.
  (
    '00000000-0000-4000-8000-000000003645',
    '00000000-0000-4000-8000-000000003635',
    1,
    'url',
    'http://warp.dev/careers/senior-sdr',
    null,
    'One senior SDR.',
    'succeeded'::app.work_status,
    null,
    pg_catalog.transaction_timestamp(),
    'link-insert-fixture-checksum',
    '00000000-0000-4000-8000-000000003611'
  );

update app.roles as role_row
set current_job_description_id = pointed.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000003631'::uuid,
      '00000000-0000-4000-8000-000000003641'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003632'::uuid,
      '00000000-0000-4000-8000-000000003642'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003634'::uuid,
      '00000000-0000-4000-8000-000000003644'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003635'::uuid,
      '00000000-0000-4000-8000-000000003645'::uuid
    )
) as pointed(role_id, version_id)
where role_row.id = pointed.role_id;

-- The loader is called as its owner for the rest of the file: it is revoked
-- from `public`, so the session role cannot execute it and the assertions
-- below would fail on a permission rather than on what they are about.

-- ---------------------------------------------------------------------------
-- What the loader projects
-- ---------------------------------------------------------------------------

select is(
  (
    select loaded.job_description_url
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003631'
    ) as loaded
  ),
  'https://warp.dev/careers/senior-sdr',
  'a Role whose job description arrived as a URL carries its address'
);

select is(
  (
    select loaded.company_domain
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003631'
    ) as loaded
  ),
  'warp.dev',
  'the Company''s domain is carried bare, without a scheme'
);

select ok(
  (
    select loaded.job_description_url is null
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003632'
    ) as loaded
  ),
  'a pasted job description has no address to insert'
);

select is(
  (
    select loaded.job_description_url
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003634'
    ) as loaded
  ),
  'https://warp.dev/careers/unreadable',
  'an address Provena could not read is still an address to insert'
);

select ok(
  (
    select loaded.company_domain is null
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003633'
    ) as loaded
  ),
  'a Company with no stored domain offers no domain to insert'
);

-- The Roles above have no campaign at all, which is the state a Role reaches
-- the editor in. Both addresses are carried there too: the toolbar is offered
-- before the first version is written.
select is(
  (
    select loaded.outcome
      || ':' || (loaded.campaign_id is null)::text
      || ':' || (loaded.job_description_url is not null)::text
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003631'
    ) as loaded
  ),
  'loaded:true:true',
  'a Role whose campaign is not open still carries its addresses'
);

select ok(
  (
    select loaded.job_description_url is null
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003635'
    ) as loaded
  ),
  'an address that is not https is not offered as an insert'
);

select ok(
  (
    select loaded.company_domain is null
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-000000003636'
    ) as loaded
  ),
  'a blank stored domain offers nothing rather than an empty insert'
);

-- ---------------------------------------------------------------------------
-- The doors the loader already had
-- ---------------------------------------------------------------------------

select is(
  (
    select loaded.outcome
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003631'
    ) as loaded
  ),
  'actor_forbidden',
  'a mismatched Member and auth identity still reads nothing'
);

select is(
  (
    select loaded.outcome
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003611',
      '00000000-0000-4000-8000-000000003601',
      '00000000-0000-4000-8000-00000000ffff'
    ) as loaded
  ),
  'role_not_found',
  'a Role that does not exist still reads as absent'
);

select * from finish();

rollback;
