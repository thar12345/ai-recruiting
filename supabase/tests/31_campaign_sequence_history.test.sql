-- Every version a campaign has had, readable and restorable. The list is what
-- a CPL restores from, so what is asserted here is that it is complete, in the
-- right order, bounded where it says it is, and reachable by nobody but the
-- web deployable acting for an active Member on a Role it may see.
--
-- Restoring itself is not asserted here, because it is not a new command:
-- 30_campaign_sequence_persistence covers `save_campaign_sequence`, and a
-- restore is that command with `origin = 'restored'`. What this suite does
-- prove is that the version a restore reads its copy from is one this function
-- returned.
begin;

select plan(29);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904110000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the version history records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The function this migration installs
-- ---------------------------------------------------------------------------

select is(
  (
    select function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      -- `provolatile` is `"char"`, not text, and `text || "char"` has no
      -- unique operator; the cast is what picks one.
      || ':' || function_row.provolatile::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.load_campaign_sequence_versions(uuid,uuid,uuid,integer)'
    )
  ),
  'load_campaign_sequence_versions:provena_migrator:true:s:search_path=""',
  'the version list is a migrator-owned stable definer with an empty search path'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_campaign_sequence_versions(uuid,uuid,uuid,integer)',
    'EXECUTE'
  ),
  'the web runtime reads a Role''s version history'
);

-- A history is a screen, and only the web deployable renders one.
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
      'private.load_campaign_sequence_versions(uuid,uuid,uuid,integer)',
      'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches the version history'
);

select is(
  (
    select function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || function_row.provolatile::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.load_campaign_sequence_version(uuid,uuid,uuid,uuid)'
    )
  ),
  'load_campaign_sequence_version:provena_migrator:true:s:search_path=""',
  'the point loader is a migrator-owned stable definer with an empty search path'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_campaign_sequence_version(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'the web runtime may read an exact immutable version'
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
      'private.load_campaign_sequence_version(uuid,uuid,uuid,uuid)',
      'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches the exact version loader'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000004001'),
  ('00000000-0000-4000-8000-000000004002');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000004011',
  '00000000-0000-4000-8000-000000004001',
  'history-fixture@example.com',
  'History CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000004012',
  '00000000-0000-4000-8000-000000004002',
  'history-revoked@example.com',
  'History Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000004021',
  'History Fixture',
  'history-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000004011'
);

insert into app.roles (
  id, company_id, title, status, time_zone, archived_at, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000004021',
  role_title,
  role_status::app.role_status,
  'America/New_York',
  -- `roles_archive_check` ties the status to the instant it was archived.
  case when role_status = 'archived'
    then pg_catalog.transaction_timestamp()
  end,
  '00000000-0000-4000-8000-000000004011'
from (
  values
    ('00000000-0000-4000-8000-000000004031'::uuid, 'History Role', 'active'),
    ('00000000-0000-4000-8000-000000004032'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000004033'::uuid, 'Unopened Role', 'active')
) as fixture_roles(role_id, role_title, role_status);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000004071',
  '00000000-0000-4000-8000-000000004031'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000004072',
  '00000000-0000-4000-8000-000000004071',
  1, 'human_edit', 1, 'history-role-brain', '{}'::jsonb,
  '00000000-0000-4000-8000-000000004011'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000004072',
  latest_approved_version_id = '00000000-0000-4000-8000-000000004072'
where id = '00000000-0000-4000-8000-000000004071';

-- Three versions on one campaign: an empty version 1 of the kind
-- `setup_role_sending` created until 20260904080000, the copy a CPL wrote, and
-- the redraft that replaced it. The campaign points at the third, the client
-- signed off the second, and nothing has launched.
insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000004041',
  '00000000-0000-4000-8000-000000004021',
  '00000000-0000-4000-8000-000000004031',
  'draft',
  '00000000-0000-4000-8000-000000004053',
  '00000000-0000-4000-8000-000000004011'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, restored_from_version_id, content_hash
)
values
  (
    '00000000-0000-4000-8000-000000004051',
    '00000000-0000-4000-8000-000000004041',
    '00000000-0000-4000-8000-000000004021',
    1, 1, '00000000-0000-4000-8000-000000004011', 'cpl_edited', null,
    private.campaign_sequence_content_hash('[]'::jsonb)
  ),
  (
    '00000000-0000-4000-8000-000000004052',
    '00000000-0000-4000-8000-000000004041',
    '00000000-0000-4000-8000-000000004021',
    2, 1, '00000000-0000-4000-8000-000000004011', 'agent_drafted', null,
    private.campaign_sequence_content_hash(
      '[{"dayOffset":0,"subject":"quick one","body":"<p>Opening.</p>"},
        {"dayOffset":3,"body":"<p>Following up.</p>"}]'::jsonb
    )
  ),
  (
    '00000000-0000-4000-8000-000000004053',
    '00000000-0000-4000-8000-000000004041',
    '00000000-0000-4000-8000-000000004021',
    3, 1, '00000000-0000-4000-8000-000000004011', 'cpl_edited', null,
    private.campaign_sequence_content_hash(
      '[{"dayOffset":0,"subject":"a redraft","body":"<p>Redrafted.</p>"},
        {"dayOffset":5,"body":"<p>Redrafted follow-up.</p>"}]'::jsonb
    )
  );

insert into app.campaign_steps (
  id, campaign_version_id, position, day_offset,
  subject_template, body_template, template_variables_json
)
values
  (
    '00000000-0000-4000-8000-000000004061',
    '00000000-0000-4000-8000-000000004052',
    1, 0, 'quick one', '<p>Opening.</p>', '["{first_name}"]'::jsonb
  ),
  (
    '00000000-0000-4000-8000-000000004062',
    '00000000-0000-4000-8000-000000004052',
    2, 3, null, '<p>Following up.</p>', '[]'::jsonb
  ),
  (
    '00000000-0000-4000-8000-000000004063',
    '00000000-0000-4000-8000-000000004053',
    1, 0, 'a redraft', '<p>Redrafted.</p>', '[]'::jsonb
  ),
  (
    '00000000-0000-4000-8000-000000004064',
    '00000000-0000-4000-8000-000000004053',
    2, 5, null, '<p>Redrafted follow-up.</p>', '[]'::jsonb
  );

update app.campaigns
set client_reviewed_version_id = '00000000-0000-4000-8000-000000004052',
    client_reviewed_by_member_id = '00000000-0000-4000-8000-000000004011',
    client_reviewed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000004041';

-- ---------------------------------------------------------------------------
-- Who may read a history
-- ---------------------------------------------------------------------------

select is(
  (
    select listed.outcome
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004012',
      '00000000-0000-4000-8000-000000004002',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed
  ),
  'actor_forbidden',
  'a revoked Member cannot read a Role''s version history'
);

-- The pair is checked, not the identifier: a Member row and an auth identity
-- that do not belong together are two facts about different people.
select is(
  (
    select listed.outcome
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004002',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed
  ),
  'actor_forbidden',
  'a Member identifier paired with someone else''s auth identity is refused'
);

select is(
  (
    select listed.outcome
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004032',
      51
    ) as listed
  ),
  'role_not_found',
  'an archived Role has no version history to read'
);

select is(
  (
    select listed.outcome
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-0000000040ff',
      51
    ) as listed
  ),
  'role_not_found',
  'a Role nobody has a record of has no version history to read'
);

-- ---------------------------------------------------------------------------
-- What the list says
-- ---------------------------------------------------------------------------

select is(
  (
    select listed.outcome
      || ':' || pg_catalog.jsonb_array_length(listed.versions_json)::text
      || ':' || (
        listed.current_version_id
          = '00000000-0000-4000-8000-000000004053'::uuid
      )::text
      || ':' || (
        listed.client_reviewed_version_id
          = '00000000-0000-4000-8000-000000004052'::uuid
      )::text
      || ':' || (listed.launched_version_id is null)::text
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed
  ),
  'loaded:3:true:true:true',
  'the list carries every version and the pointers that mark which rows they are'
);

-- Newest first, and by version number rather than by insertion: the sheet
-- reads the list in the order it arrives.
select is(
  (
    select pg_catalog.array_agg(
      (version.value ->> 'versionNumber')::integer
      order by version.ordinality
    )
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json)
      with ordinality as version(value, ordinality)
  ),
  array[3, 2, 1],
  'the versions arrive newest first'
);

select is(
  (
    select version.value - 'versionId'
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json) as version
    where (version.value ->> 'versionNumber')::integer = 2
  ) #- '{createdAt}' #- '{steps,0,stepId}' #- '{steps,1,stepId}',
  '{"origin": "agent_drafted", "steps": [
      {"body": "<p>Opening.</p>", "subject": "quick one", "position": 1,
       "dayOffset": 0, "variables": ["{first_name}"]},
      {"body": "<p>Following up.</p>", "subject": null, "position": 2,
       "dayOffset": 3, "variables": []}
    ],
    "authorName": "History CPL", "versionNumber": 2,
    "roleBrainVersionId": null, "companyBrainVersionId": null,
    "jobDescriptionVersionId": null}'::jsonb,
  'a version carries where it came from, who wrote it and the copy it holds'
);

-- The steps are what a restore writes forward, so they arrive in position
-- order rather than in whatever order the rows came back.
select is(
  (
    select pg_catalog.array_agg(
      (step.value ->> 'position')::integer order by step.ordinality
    )
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json) as version,
    pg_catalog.jsonb_array_elements(version.value -> 'steps')
      with ordinality as step(value, ordinality)
    where (version.value ->> 'versionNumber')::integer = 3
  ),
  array[1, 2],
  'a version''s steps arrive in position order'
);

-- `setup_role_sending` created an empty version 1 until 20260904080000 and
-- those rows are immutable. A version that holds no copy is still a version.
select is(
  (
    select version.value -> 'steps'
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json) as version
    where (version.value ->> 'versionNumber')::integer = 1
  ),
  '[]'::jsonb,
  'a version holding no copy is listed carrying no steps, not left out'
);

-- ---------------------------------------------------------------------------
-- A Role whose campaign has not been opened
-- ---------------------------------------------------------------------------

select is(
  (
    select listed.outcome
      || ':' || listed.versions_json::text
      || ':' || (listed.campaign_id is null)::text
      || ':' || (listed.current_version_id is null)::text
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004033',
      51
    ) as listed
  ),
  'loaded:[]:true:true',
  'a Role whose campaign has not been opened reads as no versions, not as a fault'
);

-- ---------------------------------------------------------------------------
-- The bound
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.jsonb_array_length(listed.versions_json)
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      2
    ) as listed
  ),
  2,
  'the caller''s limit bounds the list'
);

-- The caller asks for one more than it shows, which is how it knows to say
-- that older versions are still stored.
select is(
  (
    select pg_catalog.array_agg(
      (version.value ->> 'versionNumber')::integer
      order by version.ordinality
    )
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      2
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json)
      with ordinality as version(value, ordinality)
  ),
  array[3, 2],
  'a bounded list keeps the newest versions rather than an arbitrary two'
);

-- The bound is this function's own protection, not a request the caller may
-- set aside, so a nonsensical limit is answered within it rather than refused.
select is(
  (
    select pg_catalog.jsonb_array_length(listed.versions_json)
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      0
    ) as listed
  ),
  1,
  'a limit of zero is raised to one rather than refused'
);

select is(
  (
    select pg_catalog.jsonb_array_length(listed.versions_json)
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      -5
    ) as listed
  ),
  1,
  'a negative limit is raised to one rather than returning nothing'
);

select is(
  (
    select pg_catalog.jsonb_array_length(listed.versions_json)
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      null
    ) as listed
  ),
  3,
  'an absent limit falls back to the bound rather than to everything'
);

-- ---------------------------------------------------------------------------
-- The list and the single-version loader agree
-- ---------------------------------------------------------------------------

-- The adapter maps a listed version with the same reader it uses for the
-- current one, so the two documents have to have the same shape. If they ever
-- drift, this is the assertion that says so.
select is(
  (
    select pg_catalog.array_agg(key.value order by key.value)
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json) as version,
    pg_catalog.jsonb_object_keys(version.value) as key(value)
    where (version.value ->> 'versionNumber')::integer = 3
  ),
  (
    select pg_catalog.array_agg(key.value order by key.value)
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031'
    ) as loaded,
    pg_catalog.jsonb_object_keys(loaded.current_version_json) as key(value)
  ),
  'a listed version is the same document the single-version loader returns'
);

select is(
  (
    select version.value
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      51
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json) as version
    where (version.value ->> 'versionNumber')::integer = 3
  ),
  (
    select loaded.current_version_json
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031'
    ) as loaded
  ),
  'the current version reads identically whichever door it came through'
);

-- The history sheet remains bounded, while a restore holding an immutable
-- version identifier can point-read and restore anything the Role owns.
create temporary table overflow_versions on commit drop as
select pg_catalog.gen_random_uuid() as id, version_number
from pg_catalog.generate_series(4, 53) as version_number;

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
select
  overflow.id,
  '00000000-0000-4000-8000-000000004041',
  '00000000-0000-4000-8000-000000004021',
  overflow.version_number,
  1,
  '00000000-0000-4000-8000-000000004011',
  'cpl_edited',
  private.campaign_sequence_content_hash(pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'dayOffset', 0, 'subject', 'Version ' || overflow.version_number::text,
      'body', '<p>Opening ' || overflow.version_number::text || '.</p>'
    ),
    pg_catalog.jsonb_build_object(
      'dayOffset', 3,
      'body', '<p>Follow-up ' || overflow.version_number::text || '.</p>'
    )
  ))
from overflow_versions as overflow;

insert into app.campaign_steps (
  campaign_version_id, position, day_offset, subject_template,
  body_template, template_variables_json
)
select
  overflow.id,
  step.position::smallint,
  case step.position when 1 then 0 else 3 end::smallint,
  case step.position when 1 then 'Version ' || overflow.version_number::text end,
  case step.position
    when 1 then '<p>Opening ' || overflow.version_number::text || '.</p>'
    else '<p>Follow-up ' || overflow.version_number::text || '.</p>'
  end,
  '[]'::jsonb
from overflow_versions as overflow
cross join pg_catalog.generate_series(1, 2) as step(position);

update app.campaigns as campaign_row
set current_version_id = overflow.id
from overflow_versions as overflow
where campaign_row.id = '00000000-0000-4000-8000-000000004041'
  and overflow.version_number = 53;

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_campaign_sequence_versions(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031', 50
    ) as listed,
    pg_catalog.jsonb_array_elements(listed.versions_json) as version
    where version.value ->> 'id' = '00000000-0000-4000-8000-000000004052'
  ),
  0,
  'the bounded newest-fifty list omits version two after enough later saves'
);

select is(
  (
    select loaded.outcome || ':' || (loaded.version_json ->> 'versionNumber')
    from private.load_campaign_sequence_version(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004031',
      '00000000-0000-4000-8000-000000004052'
    ) as loaded
  ),
  'loaded:2',
  'an immutable version beyond the newest fifty remains point-readable'
);

select is(
  (
    select loaded.outcome
    from private.load_campaign_sequence_version(
      '00000000-0000-4000-8000-000000004012',
      '00000000-0000-4000-8000-000000004002',
      '00000000-0000-4000-8000-000000004031',
      '00000000-0000-4000-8000-000000004052'
    ) as loaded
  ),
  'actor_forbidden',
  'the exact loader keeps the active Member-pair authorization gate'
);

select is(
  (
    select loaded.outcome
    from private.load_campaign_sequence_version(
      '00000000-0000-4000-8000-000000004011',
      '00000000-0000-4000-8000-000000004001',
      '00000000-0000-4000-8000-000000004033',
      '00000000-0000-4000-8000-000000004052'
    ) as loaded
  ),
  'version_not_found',
  'a version identifier cannot cross its Role boundary'
);

create temporary table restored_overflow_version on commit drop as
select restored.*
from app.campaigns as campaign_row
cross join lateral private.load_campaign_sequence_version(
  '00000000-0000-4000-8000-000000004011',
  '00000000-0000-4000-8000-000000004001',
  '00000000-0000-4000-8000-000000004031',
  '00000000-0000-4000-8000-000000004052'
) as loaded
cross join lateral private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000004011',
  '00000000-0000-4000-8000-000000004001',
  '00000000-0000-4000-8000-000000004031',
  campaign_row.lock_version,
  campaign_row.current_version_id,
  loaded.version_json -> 'steps',
  'restored',
  '00000000-0000-4000-8000-000000004052',
  null,
  'restore-version-outside-history-window',
  '00000000-0000-4000-8000-0000000040f1'
) as restored
where campaign_row.id = '00000000-0000-4000-8000-000000004041';

select is(
  (
    select restored.outcome || ':' || restored.version_number::text
      || ':' || version_row.restored_from_version_id::text
    from restored_overflow_version as restored
    join app.campaign_versions as version_row on version_row.id = restored.version_id
  ),
  'saved:54:00000000-0000-4000-8000-000000004052',
  'a version outside the history window restores by appending through the one save path'
);

select finish();

rollback;
