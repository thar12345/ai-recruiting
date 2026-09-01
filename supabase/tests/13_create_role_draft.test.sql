begin;

select plan(34);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260901120000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'Draft Role creation records an additive schema revision'
);

select ok(
  (
    select function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.provolatile = 'v'
      and function_row.proconfig = array['search_path=""']::text[]
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.create_role_draft(uuid,uuid,uuid,text,text,text,text,text,'
      || 'smallint,uuid,uuid)'
    )
  ),
  'the Draft Role command is a volatile empty-path migrator definer'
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
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.create_role_draft(uuid,uuid,uuid,text,text,text,text,text,'
        || 'smallint,uuid,uuid)',
      'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches Draft Role creation'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.create_role_draft(uuid,uuid,uuid,text,text,text,text,text,'
      || 'smallint,uuid,uuid)',
    'EXECUTE'
  ),
  'only the guarded web runtime reaches Draft Role creation'
);

select ok(
  (
    select pg_catalog.bool_and(
      not pg_catalog.has_table_privilege(
        'provena_web',
        table_name,
        privilege_name
      )
    )
    from pg_catalog.unnest(
      array[
        'app.roles',
        'app.role_target_events',
        'app.role_brains',
        'app.job_description_versions',
        'app.idempotency_records',
        'app.audit_events'
      ]
    ) as table_names(table_name)
    cross join pg_catalog.unnest(
      array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']
    ) as privilege_names(privilege_name)
  ),
  'the command grants no direct write access to its durable records'
);

select is(
  (
    select pg_catalog.pg_get_expr(
      default_row.adbin,
      default_row.adrelid
    )
    from pg_catalog.pg_attrdef as default_row
    join pg_catalog.pg_attribute as attribute_row
      on attribute_row.attrelid = default_row.adrelid
      and attribute_row.attnum = default_row.adnum
    where default_row.adrelid = 'app.roles'::pg_catalog.regclass
      and attribute_row.attname = 'weekly_approval_target'
  ),
  '3',
  'new Roles default to the weekly target of three without rewriting rows'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000001301'),
  ('00000000-0000-4000-8000-000000001302'),
  ('00000000-0000-4000-8000-000000001303');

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
    '00000000-0000-4000-8000-000000001311',
    '00000000-0000-4000-8000-000000001301',
    'role-create@example.com',
    'Role Creator',
    'active',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001312',
    '00000000-0000-4000-8000-000000001302',
    'revoked-role-create@example.com',
    'Revoked Role Creator',
    'revoked',
    '2026-09-01 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001313',
    '00000000-0000-4000-8000-000000001303',
    'other-role-create@example.com',
    'Other Role Creator',
    'active',
    null
  );

insert into app.companies (
  id,
  name,
  slug,
  status,
  time_zone,
  created_by_member_id,
  archived_at
)
values
  (
    '00000000-0000-4000-8000-000000001321',
    'Role Create Company',
    'role-create-company',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000001311',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001322',
    'Archived Role Create Company',
    'archived-role-create-company',
    'archived',
    'America/Chicago',
    '00000000-0000-4000-8000-000000001311',
    '2026-09-01 00:00:00+00'
  );

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001312',
      '00000000-0000-4000-8000-000000001302',
      '00000000-0000-4000-8000-000000001321',
      'Forbidden Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001331',
      '00000000-0000-4000-8000-000000001341'
    ) as created
  ),
  'actor_forbidden',
  'a revoked Member cannot create a Role'
);

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001303',
      '00000000-0000-4000-8000-000000001321',
      'Mismatched Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001332',
      '00000000-0000-4000-8000-000000001342'
    ) as created
  ),
  'actor_forbidden',
  'a Member paired with another Auth user cannot create a Role'
);

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001329',
      'Missing Company Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001333',
      '00000000-0000-4000-8000-000000001343'
    ) as created
  ),
  'company_not_found',
  'an unknown Company fails closed without creating a Role'
);

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001329',
      'Missing Company Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001333',
      '00000000-0000-4000-8000-000000001343'
    ) as created
  ),
  'company_not_found',
  'the same failed request replays its terminal Company outcome'
);

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001329',
      'Changed Missing Company Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001333',
      '00000000-0000-4000-8000-000000001343'
    ) as created
  ),
  'idempotency_conflict',
  'a changed payload cannot reuse a terminal failure claim'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', idempotency_row.status,
      'resourceType', idempotency_row.resource_type,
      'resourceId', idempotency_row.resource_id,
      'response', idempotency_row.response_json,
      'completed', idempotency_row.completed_at is not null
    )
    from app.idempotency_records as idempotency_row
    where idempotency_row.scope = 'role.create_draft'
      and idempotency_row.idempotency_key
        = '00000000-0000-4000-8000-000000001333'
  ),
  '{
    "status": "failed",
    "resourceType": null,
    "resourceId": null,
    "response": {"outcome": "company_not_found"},
    "completed": true
  }'::jsonb,
  'a terminal Company failure retains a redacted completed claim'
);

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', created.outcome,
      'roleId', created.role_id,
      'companyId', created.company_id,
      'roleBrainId', created.role_brain_id,
      'jobDescriptionVersionId', created.job_description_version_id,
      'replayed', created.was_replayed
    )
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001322',
      'Archived Company Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001334',
      '00000000-0000-4000-8000-000000001344'
    ) as created
  ),
  '{
    "outcome": "company_inactive",
    "roleId": null,
    "companyId": null,
    "roleBrainId": null,
    "jobDescriptionVersionId": null,
    "replayed": false
  }'::jsonb,
  'an archived Company fails closed without exposing persisted identities'
);

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      E' \t\n', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001335',
      '00000000-0000-4000-8000-000000001345'
    ) as created
  ),
  'invalid_request',
  'a blank title is rejected at the protected boundary'
);

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      'Invalid Email Role', null, 'not-an-email', null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001336',
      '00000000-0000-4000-8000-000000001346'
    ) as created
  ),
  'invalid_request',
  'an invalid optional hiring-manager email is rejected'
);

select is(
  (
    select pg_catalog.array_agg(created.outcome order by request.ordinal)
    from (
      values
        (1, 'https://cal.com.example.test/creator'),
        (2, 'https://cal.com'),
        (3, 'https://cal.com/'),
        (4, 'https://cal.com?user=creator')
    ) as request(ordinal, scheduling_url)
    cross join lateral private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      'Invalid Schedule Role', null, null, null,
      request.scheduling_url, 3::smallint,
      '00000000-0000-4000-8000-000000001337',
      '00000000-0000-4000-8000-000000001347'
    ) as created
  ),
  array[
    'invalid_request',
    'invalid_request',
    'invalid_request',
    'invalid_request'
  ]::text[],
  'scheduling rejects lookalike hosts and provider URLs without a user path'
);

select is(
  (
    select created.outcome
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      'Invalid Target Role', null, null, null, null, 51::smallint,
      '00000000-0000-4000-8000-000000001338',
      '00000000-0000-4000-8000-000000001348'
    ) as created
  ),
  'invalid_request',
  'a weekly target outside one through fifty is rejected'
);

select
  created.outcome,
  created.role_id,
  created.company_id,
  created.role_brain_id,
  coalesce(created.job_description_version_id::text, '')
    as job_description_version_id,
  created.was_replayed
from private.create_role_draft(
  '00000000-0000-4000-8000-000000001311',
  '00000000-0000-4000-8000-000000001301',
  '00000000-0000-4000-8000-000000001321',
  '  Minimal Draft Role  ',
  '   ',
  ' ',
  E' \n ',
  null,
  3::smallint,
  '00000000-0000-4000-8000-000000001339',
  '00000000-0000-4000-8000-000000001349'
) as created
\gset minimal_

reset role;

select ok(
  :'minimal_outcome' = 'created'
    and :'minimal_company_id'::uuid
      = '00000000-0000-4000-8000-000000001321'::uuid
    and :'minimal_role_id'::uuid is not null
    and :'minimal_role_brain_id'::uuid is not null
    and :'minimal_job_description_version_id' = ''
    and not :'minimal_was_replayed'::boolean,
  'a minimal request returns the new durable identities once'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'title', role_row.title,
      'status', role_row.status,
      'companyId', role_row.company_id,
      'assigneeId', role_row.assigned_member_id,
      'creatorId', role_row.created_by_member_id,
      'timeZone', role_row.time_zone,
      'target', role_row.weekly_approval_target,
      'managerName', role_row.hiring_manager_name,
      'managerEmail', role_row.hiring_manager_email,
      'schedule', role_row.scheduling_url,
      'jobDescriptionId', role_row.current_job_description_id
    )
    from app.roles as role_row
    where role_row.id = :'minimal_role_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'title', 'Minimal Draft Role',
    'status', 'draft',
    'companyId', '00000000-0000-4000-8000-000000001321'::uuid,
    'assigneeId', '00000000-0000-4000-8000-000000001311'::uuid,
    'creatorId', '00000000-0000-4000-8000-000000001311'::uuid,
    'timeZone', 'America/New_York',
    'target', 3,
    'managerName', null,
    'managerEmail', null,
    'schedule', null,
    'jobDescriptionId', null
  ),
  'the minimal Draft copies Company time, assigns the creator, and stores blanks as null'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'sequence', target_event.sequence_number,
      'old', target_event.old_target,
      'new', target_event.new_target,
      'actor', target_event.actor_member_id,
      'reason', target_event.reason
    )
    from app.role_target_events as target_event
    where target_event.role_id = :'minimal_role_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'sequence', 1,
    'old', null,
    'new', 3,
    'actor', '00000000-0000-4000-8000-000000001311'::uuid,
    'reason', 'initial_role_target'
  ),
  'Draft creation starts the target event log at sequence one'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.role_brains as role_brain_row
    where role_brain_row.id = :'minimal_role_brain_id'::uuid
      and role_brain_row.role_id = :'minimal_role_id'::uuid
      and role_brain_row.current_version_id is null
      and role_brain_row.latest_approved_version_id is null
  ),
  1,
  'Draft creation creates one empty Role Brain root'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.job_description_versions as version_row
    where version_row.role_id = :'minimal_role_id'::uuid
  ),
  0,
  'a minimal Draft creates no placeholder job-description version'
);

set local role provena_web;

select
  replayed.outcome,
  replayed.role_id,
  replayed.company_id,
  replayed.role_brain_id,
  coalesce(replayed.job_description_version_id::text, '')
    as job_description_version_id,
  replayed.was_replayed
from private.create_role_draft(
  '00000000-0000-4000-8000-000000001311',
  '00000000-0000-4000-8000-000000001301',
  '00000000-0000-4000-8000-000000001321',
  'Minimal Draft Role', null, null, null, null, 3::smallint,
  '00000000-0000-4000-8000-000000001339',
  '00000000-0000-4000-8000-000000001359'
) as replayed
\gset replay_

select is(
  pg_catalog.jsonb_build_object(
    'outcome', :'replay_outcome',
    'roleId', :'replay_role_id'::uuid,
    'companyId', :'replay_company_id'::uuid,
    'roleBrainId', :'replay_role_brain_id'::uuid,
    'jobDescriptionVersionId', nullif(
      :'replay_job_description_version_id',
      ''
    ),
    'replayed', :'replay_was_replayed'::boolean
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'minimal_role_id'::uuid,
    'companyId', '00000000-0000-4000-8000-000000001321'::uuid,
    'roleBrainId', :'minimal_role_brain_id'::uuid,
    'jobDescriptionVersionId', null,
    'replayed', true
  ),
  'the same idempotency key and canonical payload replays every original identity'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', created.outcome,
      'roleId', created.role_id,
      'companyId', created.company_id,
      'roleBrainId', created.role_brain_id,
      'jobDescriptionVersionId', created.job_description_version_id,
      'replayed', created.was_replayed
    )
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      'Changed Draft Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001339',
      '00000000-0000-4000-8000-000000001359'
    ) as created
  ),
  '{
    "outcome": "idempotency_conflict",
    "roleId": null,
    "companyId": null,
    "roleBrainId": null,
    "jobDescriptionVersionId": null,
    "replayed": false
  }'::jsonb,
  'a changed payload conflicts without returning any persisted identity'
);

reset role;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'roles', pg_catalog.count(*) filter (
        where role_row.title = 'Minimal Draft Role'
      ),
      'claims', (
        select pg_catalog.count(*)
        from app.idempotency_records as idempotency_row
        where idempotency_row.scope = 'role.create_draft'
          and idempotency_row.idempotency_key
            = '00000000-0000-4000-8000-000000001339'
          and idempotency_row.status = 'completed'
      ),
      'audits', (
        select pg_catalog.count(*)
        from app.audit_events as audit_row
        where audit_row.resource_id = :'minimal_role_id'::uuid
          and audit_row.action = 'role.draft_created'
      )
    )
    from app.roles as role_row
  ),
  '{"roles": 1, "claims": 1, "audits": 1}'::jsonb,
  'replay and conflict leave one Role, one completed claim, and one audit'
);

set local role provena_web;

select *
from private.create_role_draft(
  '00000000-0000-4000-8000-000000001311',
  '00000000-0000-4000-8000-000000001301',
  '00000000-0000-4000-8000-000000001321',
  '  Optional Draft Role  ',
  '  Hiring Manager  ',
  ' MANAGER@EXAMPLE.COM ',
  E'\n  Build reliable systems.  \n',
  ' https://cal.com/hiring-manager ',
  7::smallint,
  '00000000-0000-4000-8000-000000001350',
  '00000000-0000-4000-8000-000000001360'
) as created
\gset optional_

reset role;

select ok(
  :'optional_outcome' = 'created'
    and :'optional_role_id'::uuid is not null
    and :'optional_role_brain_id'::uuid is not null
    and :'optional_job_description_version_id'::uuid is not null
    and not :'optional_was_replayed'::boolean,
  'valid optional input returns the Role, Brain, and pasted-JD identities'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'title', role_row.title,
      'managerName', role_row.hiring_manager_name,
      'managerEmail', role_row.hiring_manager_email,
      'schedule', role_row.scheduling_url,
      'target', role_row.weekly_approval_target,
      'pointer', role_row.current_job_description_id
    )
    from app.roles as role_row
    where role_row.id = :'optional_role_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'title', 'Optional Draft Role',
    'managerName', 'Hiring Manager',
    'managerEmail', 'manager@example.com',
    'schedule', 'https://cal.com/hiring-manager',
    'target', 7,
    'pointer', :'optional_job_description_version_id'::uuid
  ),
  'valid optional Role fields normalize and round-trip'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'version', version_row.version_number,
      'source', version_row.source_kind,
      'pasted', version_row.pasted_text,
      'effective', version_row.effective_text,
      'status', version_row.fetch_status,
      'fetched', version_row.fetched_at is not null,
      'checksum', version_row.content_checksum ~ '^[0-9a-f]{64}$',
      'creator', version_row.created_by_member_id
    )
    from app.job_description_versions as version_row
    where version_row.id = :'optional_job_description_version_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'version', 1,
    'source', 'pasted_text',
    'pasted', 'Build reliable systems.',
    'effective', 'Build reliable systems.',
    'status', 'succeeded',
    'fetched', true,
    'checksum', true,
    'creator', '00000000-0000-4000-8000-000000001311'::uuid
  ),
  'pasted JD version one is complete, checksummed, and current'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.resource_id = :'optional_role_id'::uuid
      and audit_row.action = 'role.draft_created'
      and audit_row.member_id
        = '00000000-0000-4000-8000-000000001311'::uuid
      and audit_row.correlation_id
        = '00000000-0000-4000-8000-000000001360'::uuid
      and audit_row.before_json is null
      and audit_row.after_json = pg_catalog.jsonb_build_object(
        'companyId', '00000000-0000-4000-8000-000000001321'::uuid,
        'status', 'draft',
        'weeklyTarget', 7,
        'hasPastedJobDescription', true
      )
  )
    and exists (
      select 1
      from app.idempotency_records as idempotency_row
      where idempotency_row.scope = 'role.create_draft'
        and idempotency_row.idempotency_key
          = '00000000-0000-4000-8000-000000001350'
        and idempotency_row.request_hash ~ '^[0-9a-f]{64}$'
        and idempotency_row.status = 'completed'
        and idempotency_row.resource_type = 'role'
        and idempotency_row.resource_id = :'optional_role_id'::uuid
        and not (
          idempotency_row.response_json::text
            ~* 'Hiring Manager|manager@example[.]com|Build reliable systems'
        )
    ),
  'audit and idempotency records retain correlation and IDs without intake PII'
);

set local role provena_migrator;

insert into app.job_description_versions (
  id,
  role_id,
  version_number,
  source_kind,
  pasted_text,
  effective_text,
  fetch_status,
  fetched_at,
  content_checksum,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000001371',
  :'optional_role_id'::uuid,
  2,
  'pasted_text',
  'Later replacement text.',
  'Later replacement text.',
  'succeeded'::app.work_status,
  pg_catalog.transaction_timestamp(),
  pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to('Later replacement text.', 'UTF8')
    ),
    'hex'
  ),
  '00000000-0000-4000-8000-000000001311'
);

update app.roles as role_row
set current_job_description_id = '00000000-0000-4000-8000-000000001371'
where role_row.id = :'optional_role_id'::uuid;

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', replayed.outcome,
      'roleId', replayed.role_id,
      'companyId', replayed.company_id,
      'roleBrainId', replayed.role_brain_id,
      'jobDescriptionVersionId', replayed.job_description_version_id,
      'replayed', replayed.was_replayed
    )
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      'Optional Draft Role',
      'Hiring Manager',
      'manager@example.com',
      'Build reliable systems.',
      'https://cal.com/hiring-manager',
      7::smallint,
      '00000000-0000-4000-8000-000000001350',
      '00000000-0000-4000-8000-000000001361'
    ) as replayed
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'optional_role_id'::uuid,
    'companyId', '00000000-0000-4000-8000-000000001321'::uuid,
    'roleBrainId', :'optional_role_brain_id'::uuid,
    'jobDescriptionVersionId',
      :'optional_job_description_version_id'::uuid,
    'replayed', true
  ),
  'replay returns the original JD identity after the current pointer advances'
);

reset role;
set local role provena_migrator;

select throws_ok(
  pg_catalog.format(
    'update app.job_description_versions set pasted_text = %L where id = %L',
    'Changed source',
    :'optional_job_description_version_id'::uuid
  ),
  '55000',
  'job description version source fields are immutable',
  'the persisted pasted JD remains immutable'
);

create function private.__fail_role_create_audit_for_test()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.action = 'role.draft_created' then
    raise exception using
      errcode = 'P0001',
      message = 'forced Draft Role audit failure';
  end if;
  return new;
end
$function$;

create trigger __fail_role_create_audit_for_test
before insert on app.audit_events
for each row
execute function private.__fail_role_create_audit_for_test();

reset role;
set local role provena_web;

select throws_ok(
  $atomic_failure$
    select *
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      'Atomic Failure Role', null, null, 'Atomic source', null, 3::smallint,
      '00000000-0000-4000-8000-000000001351',
      '00000000-0000-4000-8000-000000001361'
    )
  $atomic_failure$,
  'P0001',
  'forced Draft Role audit failure',
  'a late transaction failure is reported to the caller'
);

reset role;
set local role provena_migrator;
drop trigger __fail_role_create_audit_for_test on app.audit_events;
drop function private.__fail_role_create_audit_for_test();
reset role;

select is(
  pg_catalog.jsonb_build_object(
    'roles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.title = 'Atomic Failure Role'
    ),
    'claims', (
      select pg_catalog.count(*)
      from app.idempotency_records as idempotency_row
      where idempotency_row.scope = 'role.create_draft'
        and idempotency_row.idempotency_key
          = '00000000-0000-4000-8000-000000001351'
    ),
    'targets', (
      select pg_catalog.count(*)
      from app.role_target_events as target_event
      join app.roles as role_row on role_row.id = target_event.role_id
      where role_row.title = 'Atomic Failure Role'
    ),
    'brains', (
      select pg_catalog.count(*)
      from app.role_brains as brain_row
      join app.roles as role_row on role_row.id = brain_row.role_id
      where role_row.title = 'Atomic Failure Role'
    ),
    'jobDescriptions', (
      select pg_catalog.count(*)
      from app.job_description_versions as version_row
      join app.roles as role_row on role_row.id = version_row.role_id
      where role_row.title = 'Atomic Failure Role'
    )
  ),
  '{
    "roles": 0,
    "claims": 0,
    "targets": 0,
    "brains": 0,
    "jobDescriptions": 0
  }'::jsonb,
  'a late failure rolls back the claim and every Draft Role record atomically'
);

set local role provena_migrator;

update app.companies as company_row
set
  status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where company_row.id = '00000000-0000-4000-8000-000000001321';

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', replayed.outcome,
      'roleId', replayed.role_id,
      'companyId', replayed.company_id,
      'roleBrainId', replayed.role_brain_id,
      'jobDescriptionVersionId', replayed.job_description_version_id,
      'replayed', replayed.was_replayed
    )
    from private.create_role_draft(
      '00000000-0000-4000-8000-000000001311',
      '00000000-0000-4000-8000-000000001301',
      '00000000-0000-4000-8000-000000001321',
      'Minimal Draft Role', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001339',
      '00000000-0000-4000-8000-000000001369'
    ) as replayed
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'minimal_role_id'::uuid,
    'companyId', '00000000-0000-4000-8000-000000001321'::uuid,
    'roleBrainId', :'minimal_role_brain_id'::uuid,
    'jobDescriptionVersionId', null,
    'replayed', true
  ),
  'replay returns the original identities after the Company is archived'
);

reset role;
select * from finish();

rollback;
