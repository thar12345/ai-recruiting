-- F2: the Sourcing tab reads a Role's stored strategy, and removing a chip
-- appends an immutable human_edit version. Every outcome of both doors is
-- asserted here.
begin;

select plan(32);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260917213106'
      and revision.minimum_runtime_revision = '20260917042941'
      and revision.release_sha is null
  ),
  'sourcing workspace persistence records an additive schema revision'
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
        'private.save_sourcing_strategy_edit(uuid,uuid,uuid,bigint,uuid,jsonb,'
        || 'text,text,text,text,uuid)'
      )
    )
  ),
  array[
    'load_sourcing_workspace:provena_migrator:true:search_path=""',
    'save_sourcing_strategy_edit:provena_migrator:true:search_path=""'
  ]::text[],
  'both doors are migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.load_sourcing_workspace(uuid,uuid,uuid)',
        'private.save_sourcing_strategy_edit(uuid,uuid,uuid,bigint,uuid,jsonb,'
        || 'text,text,text,text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime executes the workspace loader and the edit command'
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
        'private.save_sourcing_strategy_edit(uuid,uuid,uuid,bigint,uuid,jsonb,'
        || 'text,text,text,text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches either sourcing door'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array['app.strategies', 'app.strategy_versions']
    ) as table_names(table_name)
    cross join pg_catalog.unnest(
      array['provena_web', 'provena_worker']
    ) as role_names(role_name)
    where pg_catalog.has_table_privilege(
      role_names.role_name, table_names.table_name, 'SELECT'
    )
  ),
  0,
  'the strategy tables still have no runtime grants; only the guarded doors reach them'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000013801'),
  ('00000000-0000-4000-8000-000000013802');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000013811',
  '00000000-0000-4000-8000-000000013801',
  'sourcing-fixture@example.com',
  'Sourcing CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000013812',
  '00000000-0000-4000-8000-000000013802',
  'sourcing-revoked@example.com',
  'Sourcing Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000013821',
  'Sourcing Fixture',
  'sourcing-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000013811'
);

-- One Role per state the command distinguishes.
insert into app.roles (
  id, company_id, title, status, time_zone, archived_at, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000013821',
  role_title,
  role_status::app.role_status,
  'America/New_York',
  case when role_status = 'archived'
    then pg_catalog.transaction_timestamp()
  end,
  '00000000-0000-4000-8000-000000013811'
from (
  values
    ('00000000-0000-4000-8000-000000013831'::uuid, 'No Strategy Role', 'active'),
    ('00000000-0000-4000-8000-000000013832'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000013833'::uuid, 'Unapproved Role', 'active'),
    ('00000000-0000-4000-8000-000000013834'::uuid, 'Edited Role', 'active')
) as fixture_roles(role_id, role_title, role_status);

-- Every Role but the Unapproved one has an approved Brain version.
insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    (
      '00000000-0000-4000-8000-000000013841'::uuid,
      '00000000-0000-4000-8000-000000013831'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000013842'::uuid,
      '00000000-0000-4000-8000-000000013832'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000013843'::uuid,
      '00000000-0000-4000-8000-000000013833'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000013844'::uuid,
      '00000000-0000-4000-8000-000000013834'::uuid
    )
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000013811'
from (
  values
    (
      '00000000-0000-4000-8000-000000013851'::uuid,
      '00000000-0000-4000-8000-000000013841'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000013852'::uuid,
      '00000000-0000-4000-8000-000000013842'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000013854'::uuid,
      '00000000-0000-4000-8000-000000013844'::uuid
    )
) as fixture_versions(version_id, brain_id);

update app.role_brains as brain_row
set
  current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000013841'::uuid,
      '00000000-0000-4000-8000-000000013851'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000013842'::uuid,
      '00000000-0000-4000-8000-000000013852'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000013844'::uuid,
      '00000000-0000-4000-8000-000000013854'::uuid
    )
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

-- The Edited Role's Brain has moved on since it was last approved: a second,
-- newer, unapproved version is its current one.
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000013855',
  '00000000-0000-4000-8000-000000013844',
  2,
  'human_edit'::app.brain_version_source,
  1,
  'sourcing-fixture-checksum-2',
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000013811'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000013855'
where id = '00000000-0000-4000-8000-000000013844';

-- PRO-326: a Role's chat is a thread, and a thread exists before its first
-- turn. The No Strategy and Unapproved Roles each have one blank thread (no
-- version yet); the Archived Role has none, which the 4-argument reader
-- reports as an empty strategy.
insert into app.strategies (id, role_id)
values
  ('00000000-0000-4000-8000-000000013862', '00000000-0000-4000-8000-000000013831'),
  ('00000000-0000-4000-8000-000000013863', '00000000-0000-4000-8000-000000013833');

-- A strategy root and its first version, standing in for F3's future agent
-- turn: the fixture writes it directly the way `outreach-fixture.ts` writes
-- sequence rows for a slice it does not own.
insert into app.strategies (
  id, role_id, current_version_id, latest_approved_version_id
)
values (
  '00000000-0000-4000-8000-000000013861',
  '00000000-0000-4000-8000-000000013834',
  '00000000-0000-4000-8000-000000013871',
  null
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000013871',
  '00000000-0000-4000-8000-000000013861',
  1,
  'brain_generated'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000013854',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'No ranking criteria yet',
  null
);

-- ---------------------------------------------------------------------------
-- Reading the workspace
-- ---------------------------------------------------------------------------

select is(
  (
    select loaded.outcome
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013812',
      '00000000-0000-4000-8000-000000013802',
      '00000000-0000-4000-8000-000000013831'
    ) as loaded
  ),
  'actor_forbidden',
  'a revoked Member cannot read a Role''s strategy'
);

select is(
  (
    select loaded.outcome
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-0000000138ff'
    ) as loaded
  ),
  'role_not_found',
  'a Role that does not exist has no strategy to read'
);

select is(
  (
    select loaded.outcome
      || ':' || (loaded.strategy_id is null)::text
      || ':' || (loaded.turns_json)::text
      || ':' || (loaded.latest_run_json is null)::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013831'
    ) as loaded
  ),
  'loaded:false:[]:true',
  'a Role whose only thread is blank loads as an empty strategy, not an error'
);

select is(
  (
    select loaded.outcome
      || ':' || (loaded.strategy_id is null)::text
      || ':' || (loaded.turns_json)::text
      || ':' || (loaded.threads_json)::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013832',
      null::uuid
    ) as loaded
  ),
  'loaded:true:[]:[]',
  'a Role with no thread at all loads as an empty workspace through the thread reader'
);

select is(
  (
    select loaded.outcome
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013832'
    ) as loaded
  ),
  'thread_required',
  'the rolling-compatibility reader refuses a Role with no thread rather than guessing'
);

select is(
  (
    select loaded.outcome || ':' || loaded.role_brain_approved::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013832',
      null::uuid
    ) as loaded
  ),
  'loaded:true',
  'an archived Role still loads, read-only'
);

select is(
  (
    select loaded.role_brain_approved
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013833'
    ) as loaded
  ),
  false,
  'a Role whose Brain is still a draft says so'
);

select is(
  (
    select loaded.role_brain_approved
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834'
    ) as loaded
  ),
  false,
  'a Brain edited after its last approval reads as not approved'
);

select is(
  (
    select loaded.outcome
      || ':' || loaded.lock_version::text
      || ':' || (loaded.current_version_json ->> 'source')
      || ':' || coalesce(loaded.current_version_json ->> 'createdByName', '')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834'
    ) as loaded
  ),
  'loaded:0:brain_generated:',
  'an existing strategy loads its current version, and a source-less author reads as null'
);

-- ---------------------------------------------------------------------------
-- Who may edit
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013812',
      '00000000-0000-4000-8000-000000013802',
      '00000000-0000-4000-8000-000000013834',
      0, '00000000-0000-4000-8000-000000013871',
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-forbidden',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot edit a Role''s strategy'
);

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from (
      values
        ('01_spec_not_object', '"not-an-object"'::jsonb),
        ('02_filters_not_array', '{"filters":{},"ranking":[],"sort":"stable"}'::jsonb),
        ('03_ranking_not_array', '{"filters":[],"ranking":{},"sort":"stable"}'::jsonb),
        ('04_sort_not_string', '{"filters":[],"ranking":[],"sort":1}'::jsonb)
    ) as refusal(label, spec)
    cross join lateral private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834',
      0, '00000000-0000-4000-8000-000000013871',
      refusal.spec,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-invalid-' || refusal.label,
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  array[
    '01_spec_not_object:invalid_request',
    '02_filters_not_array:invalid_request',
    '03_ranking_not_array:invalid_request',
    '04_sort_not_string:invalid_request'
  ]::text[],
  'a spec this door cannot describe is refused before anything is written'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834',
      0, '00000000-0000-4000-8000-000000013871',
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', '   ',
      'sourcing-blank-reason',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'invalid_request',
  'a blank change reason is refused, mirroring the human-edit check the table itself enforces'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-0000000138ff',
      null, null,
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-no-role',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'role_not_found',
  'a Role that does not exist has nothing to edit'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013832',
      null, null,
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-archived',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'role_locked',
  'an archived Role is readable but not editable'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013833',
      null, null,
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-unapproved',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'role_brain_not_approved',
  'no version is written against a Role Brain nobody approved'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013831',
      null, null,
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-no-root',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'conflict',
  'a human edit needs a base version; a Role with no strategy root refuses as a conflict'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834',
      0, '00000000-0000-4000-8000-000000013871',
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-stale-brain',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'role_brain_not_approved',
  'a Brain edited after its last approval refuses the edit until it is approved again'
);

-- The edited Brain version is approved, which is what reopens the door.
update app.role_brains
set latest_approved_version_id = '00000000-0000-4000-8000-000000013855'
where id = '00000000-0000-4000-8000-000000013844';

-- ---------------------------------------------------------------------------
-- The first human edit
-- ---------------------------------------------------------------------------

select
  saved.outcome as first_outcome,
  saved.strategy_id as first_strategy_id,
  saved.version_id as first_version_id,
  saved.version_number as first_version_number,
  saved.lock_version as first_lock_version
from private.save_sourcing_strategy_edit(
  '00000000-0000-4000-8000-000000013811',
  '00000000-0000-4000-8000-000000013801',
  '00000000-0000-4000-8000-000000013834',
  0, '00000000-0000-4000-8000-000000013871',
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters selected', 'No ranking criteria yet',
  'Removed the last filter chip',
  'sourcing-first-edit',
  '00000000-0000-4000-8000-0000000138f1'
) as saved
\gset

select is(
  :'first_outcome'::text || ':' || :'first_version_number'::text
    || ':' || :'first_lock_version'::text,
  'saved:2:1',
  'the human edit appends version two and takes the strategy''s first lock'
);

select is(
  (
    select version_row.source::text
      || ':' || version_row.created_by_member_id::text
      || ':' || version_row.change_reason
      || ':' || version_row.parent_version_id::text
      || ':' || version_row.role_brain_version_id::text
    from app.strategy_versions as version_row
    where version_row.id = :'first_version_id'::uuid
  ),
  'human_edit:00000000-0000-4000-8000-000000013811:Removed the last filter chip'
    || ':00000000-0000-4000-8000-000000013871:00000000-0000-4000-8000-000000013855',
  'the saved row is a human edit that names the Member, the reason, its parent and the pinned Brain version'
);

select is(
  (
    select (strategy_row.latest_approved_version_id is null)::text
      || ':' || (strategy_row.current_version_id = :'first_version_id'::uuid)::text
    from app.strategies as strategy_row
    where strategy_row.id = :'first_strategy_id'::uuid
  ),
  'true:true',
  'the approval pointer is untouched; only the current pointer moves'
);

-- ---------------------------------------------------------------------------
-- Replaying, and losing a race
-- ---------------------------------------------------------------------------

select is(
  (
    select replayed.outcome || ':' || replayed.version_number::text
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834',
      0, '00000000-0000-4000-8000-000000013871',
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'a different text entirely', 'so is this',
      'a different reason',
      'sourcing-first-edit',
      '00000000-0000-4000-8000-0000000138f1'
    ) as replayed
  ),
  'replayed:2',
  'a retried edit answers with the version it already wrote, regardless of what was reposted'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategy_versions as version_row
    where version_row.strategy_id = :'first_strategy_id'::uuid
  ),
  2,
  'the replay appended no further version'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834',
      0, '00000000-0000-4000-8000-000000013871',
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-stale-lock',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'conflict',
  'a save against a stale lock version is refused'
);

select is(
  (
    select refused.outcome
    from private.save_sourcing_strategy_edit(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834',
      1, '00000000-0000-4000-8000-000000013871',
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'No filters', 'No ranking', 'Removed a filter',
      'sourcing-stale-pointer',
      '00000000-0000-4000-8000-0000000138f1'
    ) as refused
  ),
  'conflict',
  'a save against a version that is no longer current is refused'
);

-- ---------------------------------------------------------------------------
-- Reading it back
-- ---------------------------------------------------------------------------

select is(
  (
    select loaded.outcome
      || ':' || (loaded.current_version_id = :'first_version_id'::uuid)::text
      || ':' || (loaded.current_version_json ->> 'filtersDisplayText')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013811',
      '00000000-0000-4000-8000-000000013801',
      '00000000-0000-4000-8000-000000013834'
    ) as loaded
  ),
  'loaded:true:No filters selected',
  'the loader reads the version the human edit wrote'
);

-- ---------------------------------------------------------------------------
-- Versions are product history
-- ---------------------------------------------------------------------------

select throws_ok(
  $$update app.strategy_versions
    set change_reason = 'rewritten'
    where id = '00000000-0000-4000-8000-000000013871'$$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'a strategy version cannot be rewritten after the fact'
);

select throws_ok(
  $$delete from app.strategy_versions
    where id = '00000000-0000-4000-8000-000000013871'$$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'a strategy version cannot be deleted'
);

select finish();

rollback;
