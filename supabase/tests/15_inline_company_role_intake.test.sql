begin;

select plan(31);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260901180000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'inline Company Role intake records an additive schema revision'
);

select ok(
  (
    select pg_catalog.count(*) = 2
      and pg_catalog.bool_and(
        function_row.proowner = 'provena_migrator'::pg_catalog.regrole
        and function_row.prosecdef
        and function_row.proconfig = array['search_path=""']::text[]
        and (
          (function_row.proname
              = 'preflight_create_role_draft_with_company'
            and function_row.provolatile = 's')
          or (function_row.proname
              = 'create_role_draft_with_company_and_job_description'
            and function_row.provolatile = 'v')
        )
      )
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      pg_catalog.to_regprocedure(
        'private.preflight_create_role_draft_with_company(uuid,uuid,text,'
        || 'uuid,text,text,text,text,text,text,text,text,smallint,uuid,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.create_role_draft_with_company_and_job_description('
        || 'uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,'
        || 'text,smallint,uuid,uuid)'
      )
    )
  ),
  'inline Company wrappers are empty-path migrator definers with safe volatility'
);

select ok(
  (
    select pg_catalog.count(*) = 6
      and pg_catalog.bool_and(
        function_row.proowner = 'provena_migrator'::pg_catalog.regrole
        and not function_row.prosecdef
        and function_row.provolatile = 'i'
        and function_row.proconfig = array['search_path=""']::text[]
      )
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      pg_catalog.to_regprocedure(
        'private.inline_company_name_identity(text)'
      ),
      pg_catalog.to_regprocedure('private.inline_company_slug(text)'),
      pg_catalog.to_regprocedure(
        'private.inline_company_collision_slug(text)'
      ),
      pg_catalog.to_regprocedure(
        'private.inline_company_final_slug(text)'
      ),
      pg_catalog.to_regprocedure(
        'private.inline_company_role_request_hash(uuid,text,text,text,text,'
        || 'text,text,text,text,smallint)'
      ),
      pg_catalog.to_regprocedure(
        'private.normalize_inline_company_role_intent(uuid,text,uuid,text,'
        || 'text,text,text,text,text,text,text,smallint,uuid,uuid)'
      )
    )
  ),
  'normalization, slugging, and hashing helpers are immutable invoker functions'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.preflight_create_role_draft_with_company(uuid,uuid,text,uuid,'
      || 'text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE'
  )
  and not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup', 'provena_worker'
      ]
    ) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.preflight_create_role_draft_with_company(uuid,uuid,text,'
        || 'uuid,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
      'EXECUTE'
    )
  )
  and not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup', 'provena_worker', 'provena_web'
      ]
    ) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.create_role_draft_with_company_and_job_description(uuid,'
        || 'uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,'
        || 'smallint,uuid,uuid)',
      'EXECUTE'
    )
  ),
  'only the web runtime may preflight; the inner creation door has no runtime grant'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_backup',
        'provena_worker'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.inline_company_name_identity(text)',
        'private.inline_company_slug(text)',
        'private.inline_company_collision_slug(text)',
        'private.inline_company_final_slug(text)',
        'private.inline_company_role_request_hash(uuid,text,text,text,text,'
          || 'text,text,text,text,smallint)',
        'private.normalize_inline_company_role_intent(uuid,text,uuid,text,'
          || 'text,text,text,text,text,text,text,smallint,uuid,uuid)'
      ]
    ) as function_names(function_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      function_names.function_name,
      'EXECUTE'
    )
  ),
  'runtime roles cannot invoke inline Company internals directly'
);

set local role provena_migrator;

select ok(
  private.inline_company_slug('Acme Labs') = 'acme-labs'
  and private.inline_company_slug('東京')
    = private.inline_company_slug('東京')
  and private.inline_company_slug('東京')
    <> private.inline_company_slug('Москва')
  and private.inline_company_slug('Москва')
    = private.inline_company_slug('МОСКВА')
  and private.inline_company_slug('東京 Acme') <> 'acme'
  and private.inline_company_slug('A B')
    <> private.inline_company_slug('A+B')
  and private.inline_company_slug('Duplicate Company')
    = private.inline_company_slug('DUPLICATE COMPANY')
  and private.inline_company_slug(
    pg_catalog.repeat('a', 90) || 'x'
  ) <> private.inline_company_slug(
    pg_catalog.repeat('a', 90) || 'y'
  )
  and pg_catalog.char_length(
    private.inline_company_slug(pg_catalog.repeat('a', 90) || 'x')
  ) <= 80,
  'slugs stay stable while Unicode and truncated-name loss receives a hash suffix'
);

reset role;

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000001501'),
  ('00000000-0000-4000-8000-000000001502');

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
    '00000000-0000-4000-8000-000000001511',
    '00000000-0000-4000-8000-000000001501',
    'inline-company-role@example.com',
    'Inline Company Role Creator',
    'active',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001512',
    '00000000-0000-4000-8000-000000001502',
    'revoked-inline-company-role@example.com',
    'Revoked Inline Company Role Creator',
    'revoked',
    '2026-09-01 00:00:00+00'
  );

insert into app.companies (
  id,
  name,
  slug,
  status,
  created_by_member_id,
  archived_at
)
values
  (
    '00000000-0000-4000-8000-000000001521',
    'Duplicate Company',
    'duplicate-company',
    'active',
    '00000000-0000-4000-8000-000000001511',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001522',
    'Archived Company',
    'archived-company',
    'archived',
    '00000000-0000-4000-8000-000000001511',
    '2026-09-01 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001523',
    'Existing Wrapper Company',
    'existing-wrapper-company',
    'active',
    '00000000-0000-4000-8000-000000001511',
    null
  );

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft_with_company(
      '00000000-0000-4000-8000-000000001512',
      '00000000-0000-4000-8000-000000001502',
      'new', null, 'Forbidden Company', null,
      'Forbidden Inline Role', null, null, 'none', null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001531',
      '00000000-0000-4000-8000-000000001541'
    ) as preflight
  ),
  'actor_forbidden',
  'inline Company preflight binds an active Member and Auth identity pair'
);

select is(
  pg_catalog.jsonb_build_array(
    (
      select preflight.outcome
      from private.preflight_create_role_draft_with_company(
        '00000000-0000-4000-8000-000000001511',
        '00000000-0000-4000-8000-000000001501',
        'new', '00000000-0000-4000-8000-000000001521',
        'Ambiguous Company', null, 'Ambiguous Role', null, null,
        'none', null, null, 3::smallint,
        '00000000-0000-4000-8000-000000001532',
        '00000000-0000-4000-8000-000000001542'
      ) as preflight
    ),
    (
      select preflight.outcome
      from private.preflight_create_role_draft_with_company(
        '00000000-0000-4000-8000-000000001511',
        '00000000-0000-4000-8000-000000001501',
        'new', null, 'URL Domain Company', 'https://example.com',
        'URL Domain Role', null, null, 'none', null, null, 3::smallint,
        '00000000-0000-4000-8000-000000001533',
        '00000000-0000-4000-8000-000000001543'
      ) as preflight
    ),
    (
      select preflight.outcome
      from private.preflight_create_role_draft_with_company(
        '00000000-0000-4000-8000-000000001511',
        '00000000-0000-4000-8000-000000001501',
        'new', null, 'IP Domain Company', '127.0.0.1',
        'IP Domain Role', null, null, 'none', null, null, 3::smallint,
        '00000000-0000-4000-8000-000000001534',
        '00000000-0000-4000-8000-000000001544'
      ) as preflight
    ),
    (
      select preflight.outcome
      from private.preflight_create_role_draft_with_company(
        '00000000-0000-4000-8000-000000001511',
        '00000000-0000-4000-8000-000000001501',
        'existing', '00000000-0000-4000-8000-000000001523',
        'Unexpected Name', null, 'Malformed Existing Role', null, null,
        'none', null, null, 3::smallint,
        '00000000-0000-4000-8000-000000001535',
        '00000000-0000-4000-8000-000000001545'
      ) as preflight
    ),
    (
      select preflight.outcome
      from private.preflight_create_role_draft_with_company(
        '00000000-0000-4000-8000-000000001511',
        '00000000-0000-4000-8000-000000001501',
        'new', null, pg_catalog.repeat('n', 201), null,
        'Long Company Role', null, null, 'none', null, null, 3::smallint,
        '00000000-0000-4000-8000-000000001536',
        '00000000-0000-4000-8000-000000001546'
      ) as preflight
    )
  ),
  '["invalid_request", "invalid_request", "invalid_request", "invalid_request", "invalid_request"]'::jsonb,
  'SQL validates the exact selection shape, bounded name, and hostname-only domain'
);

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft_with_company(
      '00000000-0000-4000-8000-000000001511',
      '00000000-0000-4000-8000-000000001501',
      'new', null, '  Ｎｅｗ   Company  ', null,
      'Name Only Inline Role', null, null, 'none', null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001537',
      '00000000-0000-4000-8000-000000001547'
    ) as preflight
  ),
  'ready',
  'a canonicalizable name-only Company intent is ready before any URL fetch'
);

reset role;
set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'companies', (
      select pg_catalog.count(*)
      from app.companies as company_row
      where company_row.name = 'New Company'
    ),
    'claims', (
      select pg_catalog.count(*)
      from app.idempotency_records as claim_row
      where claim_row.idempotency_key
        = '00000000-0000-4000-8000-000000001537'
    ),
    'jobs', (
      select pg_catalog.count(*)
      from app.job_runs as job_row
      where job_row.correlation_id
        = '00000000-0000-4000-8000-000000001547'
    ),
    'outbox', (
      select pg_catalog.count(*)
      from app.outbox_events as outbox_row
      where outbox_row.correlation_id
        = '00000000-0000-4000-8000-000000001547'
    ),
    'roles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.title = 'Name Only Inline Role'
    )
  ),
  '{"companies": 0, "claims": 0, "jobs": 0, "outbox": 0, "roles": 0}'::jsonb,
  'inline Company preflight is read-only across all durable intent tables'
);

reset role;
set local role provena_migrator;

select
  created.outcome as inline_outcome,
  created.role_id as inline_role_id,
  created.company_id as inline_company_id,
  created.role_brain_id as inline_role_brain_id,
  created.job_description_version_id is null as inline_no_jd,
  created.was_replayed as inline_was_replayed
from private.create_role_draft_with_company_and_job_description(
  '00000000-0000-4000-8000-000000001511',
  '00000000-0000-4000-8000-000000001501',
  'new', null, '  Ｎｅｗ   Company  ', null,
  'Name Only Inline Role', null, null, 'none', null, null, null, null,
  3::smallint,
  '00000000-0000-4000-8000-000000001537',
  '00000000-0000-4000-8000-000000001547'
) as created
\gset

select is(
  pg_catalog.jsonb_build_object(
    'outcome', :'inline_outcome',
    'hasRole', :'inline_role_id'::uuid is not null,
    'hasCompany', :'inline_company_id'::uuid is not null,
    'hasRoleBrain', :'inline_role_brain_id'::uuid is not null,
    'hasJd', not :'inline_no_jd'::boolean,
    'replayed', :'inline_was_replayed'::boolean
  ),
  '{"outcome": "created", "hasRole": true, "hasCompany": true, "hasRoleBrain": true, "hasJd": false, "replayed": false}'::jsonb,
  'the atomic command returns a new Company and complete Draft Role identity set'
);

reset role;
set local role provena_migrator;

select
  claim_row.response_json ->> 'companyBrainId' as inline_company_brain_id,
  claim_row.response_json ->> 'companyBrainJobRunId'
    as inline_company_brain_job_run_id,
  claim_row.response_json ->> 'companyBrainOutboxEventId'
    as inline_company_brain_outbox_event_id
from app.idempotency_records as claim_row
where claim_row.scope = 'role.create_draft'
  and claim_row.idempotency_key
    = '00000000-0000-4000-8000-000000001537'
\gset

select is(
  pg_catalog.jsonb_build_object(
    'company', (
      select pg_catalog.jsonb_build_object(
        'name', company_row.name,
        'slug', company_row.slug,
        'domain', company_row.primary_domain,
        'status', company_row.status,
        'creator', company_row.created_by_member_id
      )
      from app.companies as company_row
      where company_row.id = :'inline_company_id'::uuid
    ),
    'companyBrains', (
      select pg_catalog.count(*)
      from app.company_brains as brain_row
      where brain_row.id = :'inline_company_brain_id'::uuid
        and brain_row.company_id = :'inline_company_id'::uuid
        and brain_row.current_version_id is null
    ),
    'role', (
      select pg_catalog.jsonb_build_object(
        'companyId', role_row.company_id,
        'title', role_row.title,
        'status', role_row.status,
        'target', role_row.weekly_approval_target,
        'creator', role_row.created_by_member_id
      )
      from app.roles as role_row
      where role_row.id = :'inline_role_id'::uuid
    ),
    'roleBrains', (
      select pg_catalog.count(*)
      from app.role_brains as brain_row
      where brain_row.id = :'inline_role_brain_id'::uuid
        and brain_row.role_id = :'inline_role_id'::uuid
    ),
    'targets', (
      select pg_catalog.count(*)
      from app.role_target_events as target_row
      where target_row.role_id = :'inline_role_id'::uuid
        and target_row.sequence_number = 1
        and target_row.old_target is null
        and target_row.new_target = 3
        and target_row.reason = 'initial_role_target'
    )
  ),
  pg_catalog.jsonb_build_object(
    'company', pg_catalog.jsonb_build_object(
      'name', 'New Company',
      'slug', 'new-company',
      'domain', null,
      'status', 'active',
      'creator', '00000000-0000-4000-8000-000000001511'::uuid
    ),
    'companyBrains', 1,
    'role', pg_catalog.jsonb_build_object(
      'companyId', :'inline_company_id'::uuid,
      'title', 'Name Only Inline Role',
      'status', 'draft',
      'target', 3,
      'creator', '00000000-0000-4000-8000-000000001511'::uuid
    ),
    'roleBrains', 1,
    'targets', 1
  ),
  'Company, Company Brain root, Draft, target event, and Role Brain persist together'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'type', job_row.job_type,
      'lane', job_row.workload_lane,
      'subjectType', job_row.subject_type,
      'subjectId', job_row.subject_id,
      'status', job_row.status,
      'attempt', job_row.attempt_number,
      'input', job_row.input_json,
      'correlationId', job_row.correlation_id
    )
    from app.job_runs as job_row
    where job_row.id = :'inline_company_brain_job_run_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'type', 'generate-company-brain-v1',
    'lane', 'bulk',
    'subjectType', 'company_brain',
    'subjectId', :'inline_company_brain_id'::uuid,
    'status', 'pending',
    'attempt', 1,
    'input', pg_catalog.jsonb_build_object(
      'companyId', :'inline_company_id'::uuid,
      'companyBrainId', :'inline_company_brain_id'::uuid
    ),
    'correlationId', '00000000-0000-4000-8000-000000001547'::uuid
  ),
  'Company Brain work is one pending bulk job with durable identifiers only'
);

select ok(
  exists (
    select 1
    from app.outbox_events as outbox_row
    where outbox_row.id = :'inline_company_brain_outbox_event_id'::uuid
      and outbox_row.aggregate_type = 'company_brain'
      and outbox_row.aggregate_id = :'inline_company_brain_id'::uuid
      and outbox_row.event_type
        = 'provena/company-brain.generate.requested.v1'
      and outbox_row.payload_schema_version = 1
      and outbox_row.status = 'pending'::app.work_status
      and outbox_row.attempt_count = 0
      and outbox_row.claimed_by is null
      and outbox_row.payload_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId',
          '00000000-0000-4000-8000-000000001547'::uuid,
        'causationId', null,
        'outboxEventId', :'inline_company_brain_outbox_event_id'::uuid,
        'companyId', :'inline_company_id'::uuid,
        'roleId', null,
        'candidacyId', null,
        'recordId', :'inline_company_brain_job_run_id'::uuid
      )
      and outbox_row.payload_json::text not like '%New Company%'
      and outbox_row.payload_json::text not like '%example.com%'
  ),
  'the registered Company Brain outbox envelope has exact PII-free IDs and no claim'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.action = 'company.created'
      and audit_row.resource_type = 'company'
      and audit_row.resource_id = :'inline_company_id'::uuid
      and audit_row.correlation_id
        = '00000000-0000-4000-8000-000000001547'::uuid
      and audit_row.after_json = pg_catalog.jsonb_build_object(
        'status', 'active',
        'hasPrimaryDomain', false,
        'companyBrainId', :'inline_company_brain_id'::uuid,
        'companyBrainJobRunId', :'inline_company_brain_job_run_id'::uuid,
        'companyBrainOutboxEventId',
          :'inline_company_brain_outbox_event_id'::uuid
      )
      and audit_row.after_json::text not like '%New Company%'
  )
  and exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.action = 'role.draft_created'
      and audit_row.resource_id = :'inline_role_id'::uuid
      and audit_row.after_json = pg_catalog.jsonb_build_object(
        'companyId', :'inline_company_id'::uuid,
        'status', 'draft',
        'weeklyTarget', 3,
        'hasPastedJobDescription', false
      )
  )
  and exists (
    select 1
    from app.idempotency_records as claim_row
    where claim_row.scope = 'role.create_draft'
      and claim_row.idempotency_key
        = '00000000-0000-4000-8000-000000001537'
      and claim_row.status = 'completed'
      and claim_row.resource_type = 'role'
      and claim_row.resource_id = :'inline_role_id'::uuid
      and claim_row.response_json = pg_catalog.jsonb_build_object(
        'roleId', :'inline_role_id'::uuid,
        'companyId', :'inline_company_id'::uuid,
        'roleBrainId', :'inline_role_brain_id'::uuid,
        'jobDescriptionVersionId', null,
        'companyCreated', true,
        'companyBrainId', :'inline_company_brain_id'::uuid,
        'companyBrainJobRunId', :'inline_company_brain_job_run_id'::uuid,
        'companyBrainOutboxEventId',
          :'inline_company_brain_outbox_event_id'::uuid
      )
      and claim_row.response_json::text not like '%New Company%'
  ),
  'Company and Role audits plus idempotency retain redacted facts and IDs only'
);

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', preflight.outcome,
      'roleId', preflight.role_id,
      'companyId', preflight.company_id,
      'roleBrainId', preflight.role_brain_id,
      'replayed', preflight.was_replayed
    )
    from private.preflight_create_role_draft_with_company(
      '00000000-0000-4000-8000-000000001511',
      '00000000-0000-4000-8000-000000001501',
      'new', null, 'New Company', null,
      'Name Only Inline Role', null, null, 'none', null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001537',
      '00000000-0000-4000-8000-000000001548'
    ) as preflight
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'inline_role_id'::uuid,
    'companyId', :'inline_company_id'::uuid,
    'roleBrainId', :'inline_role_brain_id'::uuid,
    'replayed', true
  ),
  'new-Company preflight replays from canonical intent without a caller Company id'
);

reset role;
set local role provena_migrator;

select
  replayed.outcome as replay_outcome,
  replayed.role_id as replay_role_id,
  replayed.company_id as replay_company_id,
  replayed.was_replayed as replay_was_replayed
from private.create_role_draft_with_company_and_job_description(
  '00000000-0000-4000-8000-000000001511',
  '00000000-0000-4000-8000-000000001501',
  'new', null, 'New Company', null,
  'Name Only Inline Role', null, null, 'none', null, null, null, null,
  3::smallint,
  '00000000-0000-4000-8000-000000001537',
  '00000000-0000-4000-8000-000000001549'
) as replayed
\gset

reset role;
set local role provena_web;

select is(
  pg_catalog.jsonb_build_object(
    'outcome', :'replay_outcome',
    'roleId', :'replay_role_id'::uuid,
    'companyId', :'replay_company_id'::uuid,
    'replayed', :'replay_was_replayed'::boolean
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'inline_role_id'::uuid,
    'companyId', :'inline_company_id'::uuid,
    'replayed', true
  ),
  'the final command replays the original Company and Role identities'
);

reset role;
set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'companies', (
      select pg_catalog.count(*)
      from app.companies as company_row
      where company_row.id = :'inline_company_id'::uuid
    ),
    'companyBrains', (
      select pg_catalog.count(*)
      from app.company_brains as brain_row
      where brain_row.company_id = :'inline_company_id'::uuid
    ),
    'jobs', (
      select pg_catalog.count(*)
      from app.job_runs as job_row
      where job_row.subject_id = :'inline_company_brain_id'::uuid
    ),
    'outbox', (
      select pg_catalog.count(*)
      from app.outbox_events as outbox_row
      where outbox_row.aggregate_id = :'inline_company_brain_id'::uuid
    ),
    'roles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.id = :'inline_role_id'::uuid
    )
  ),
  '{"companies": 1, "companyBrains": 1, "jobs": 1, "outbox": 1, "roles": 1}'::jsonb,
  'replay duplicates no Company, Brain, job, event, or Role'
);

reset role;
set local role provena_web;

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft_with_company(
      '00000000-0000-4000-8000-000000001511',
      '00000000-0000-4000-8000-000000001501',
      'new', null, 'Changed Company', null,
      'Name Only Inline Role', null, null, 'none', null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001537',
      '00000000-0000-4000-8000-000000001550'
    ) as preflight
  ),
  'idempotency_conflict',
  'changing canonical new-Company intent conflicts under the original key'
);

reset role;
set local role provena_migrator;

select
  created.outcome as domain_outcome,
  created.company_id as domain_company_id
from private.create_role_draft_with_company_and_job_description(
  '00000000-0000-4000-8000-000000001511',
  '00000000-0000-4000-8000-000000001501',
  'new', null, 'Domain Company', 'Example.COM',
  'Domain Inline Role', null, null, 'none', null, null, null, null,
  3::smallint,
  '00000000-0000-4000-8000-000000001538',
  '00000000-0000-4000-8000-000000001551'
) as created
\gset

reset role;
set local role provena_web;

select is(
  :'domain_outcome'::text,
  'created',
  'a valid optional hostname creates the second inline Company'
);

reset role;
set local role provena_migrator;

select is(
  (
    select company_row.primary_domain::text
    from app.companies as company_row
    where company_row.id = :'domain_company_id'::uuid
      and company_row.name = 'Domain Company'
      and company_row.slug = 'domain-company'
  ),
  'example.com',
  'the optional Company domain persists in canonical lowercase hostname form'
);

reset role;
set local role provena_migrator;

select
  created.outcome as space_base_outcome,
  created.company_id as space_base_company_id
from private.create_role_draft_with_company_and_job_description(
  '00000000-0000-4000-8000-000000001511',
  '00000000-0000-4000-8000-000000001501',
  'new', null, 'A B', null,
  'Space Base Role', null, null, 'none', null, null, null, null,
  3::smallint,
  '00000000-0000-4000-8000-000000001560',
  '00000000-0000-4000-8000-000000001570'
) as created
\gset

select
  created.outcome as punctuation_base_outcome,
  created.company_id as punctuation_base_company_id
from private.create_role_draft_with_company_and_job_description(
  '00000000-0000-4000-8000-000000001511',
  '00000000-0000-4000-8000-000000001501',
  'new', null, 'A+B', null,
  'Punctuation Base Role', null, null, 'none', null, null, null, null,
  3::smallint,
  '00000000-0000-4000-8000-000000001561',
  '00000000-0000-4000-8000-000000001571'
) as created
\gset

select is(
  pg_catalog.jsonb_build_array(
    :'space_base_outcome',
    :'punctuation_base_outcome'
  ),
  '["created", "created"]'::jsonb,
  'distinct canonical names with one slug base both create successfully'
);

reset role;
set local role provena_migrator;

select ok(
  (
    select company_row.slug = 'a-b'
    from app.companies as company_row
    where company_row.id = :'space_base_company_id'::uuid
  )
  and (
    select company_row.slug <> 'a-b'
      and company_row.slug::text like 'a-b-%'
    from app.companies as company_row
    where company_row.id = :'punctuation_base_company_id'::uuid
  )
  and (
    select pg_catalog.count(*) = 2
    from app.companies as company_row
    where company_row.id in (
      :'space_base_company_id'::uuid,
      :'punctuation_base_company_id'::uuid
    )
  ),
  'lossy punctuation receives a stable suffix instead of a false duplicate'
);

reset role;
set local role provena_migrator;

select
  created.outcome as existing_outcome,
  created.role_id as existing_role_id,
  created.company_id as existing_company_id
from private.create_role_draft_with_company_and_job_description(
  '00000000-0000-4000-8000-000000001511',
  '00000000-0000-4000-8000-000000001501',
  'existing', '00000000-0000-4000-8000-000000001523', null, null,
  'Existing Wrapper Role', null, null, 'none', null, null, null, null,
  3::smallint,
  '00000000-0000-4000-8000-000000001539',
  '00000000-0000-4000-8000-000000001552'
) as created
\gset

select is(
  pg_catalog.jsonb_build_object(
    'outcome', :'existing_outcome',
    'hasRole', :'existing_role_id'::uuid is not null,
    'companyId', :'existing_company_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'created',
    'hasRole', true,
    'companyId', '00000000-0000-4000-8000-000000001523'::uuid
  ),
  'the versioned wrapper preserves existing-Company creation behavior'
);

reset role;
set local role provena_migrator;

select ok(
  exists (
    select 1
    from app.idempotency_records as claim_row
    where claim_row.scope = 'role.create_draft'
      and claim_row.idempotency_key
        = '00000000-0000-4000-8000-000000001539'
      and claim_row.request_hash = private.role_draft_request_hash(
        '00000000-0000-4000-8000-000000001511'::uuid,
        '00000000-0000-4000-8000-000000001523'::uuid,
        'Existing Wrapper Role', null, null, 'none', null, null, 3::smallint
      )
  )
  and not exists (
    select 1
    from app.company_brains as brain_row
    where brain_row.company_id
      = '00000000-0000-4000-8000-000000001523'::uuid
  )
  and not exists (
    select 1
    from app.job_runs as job_row
    where job_row.correlation_id
      = '00000000-0000-4000-8000-000000001552'::uuid
  )
  and not exists (
    select 1
    from app.outbox_events as outbox_row
    where outbox_row.correlation_id
      = '00000000-0000-4000-8000-000000001552'::uuid
  ),
  'existing mode retains the exact old hash and adds no Company Brain request'
);

reset role;
set local role provena_web;

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft_with_company(
      '00000000-0000-4000-8000-000000001511',
      '00000000-0000-4000-8000-000000001501',
      'new', null, 'DUPLICATE COMPANY', null,
      'Duplicate Company Role', null, null, 'none', null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001540',
      '00000000-0000-4000-8000-000000001553'
    ) as preflight
  ),
  'company_already_exists',
  'read-only preflight detects an active deterministic-slug collision'
);

reset role;
set local role provena_migrator;

select is(
  (
    select created.outcome
    from private.create_role_draft_with_company_and_job_description(
      '00000000-0000-4000-8000-000000001511',
      '00000000-0000-4000-8000-000000001501',
      'new', null, 'Duplicate Company', null,
      'Duplicate Company Role', null, null, 'none', null, null, null, null,
      3::smallint,
      '00000000-0000-4000-8000-000000001540',
      '00000000-0000-4000-8000-000000001553'
    ) as created
  ),
  'company_already_exists',
  'the final insert arbitrates an active slug collision without binding it'
);

reset role;
set local role provena_web;

reset role;
set local role provena_migrator;

select coalesce(
  (
    select claim_row.status = 'failed'
      and claim_row.resource_type is null
      and claim_row.resource_id is null
      and claim_row.response_json = pg_catalog.jsonb_build_object(
        'outcome', 'company_already_exists'
      )
    from app.idempotency_records as claim_row
    where claim_row.scope = 'role.create_draft'
      and claim_row.idempotency_key
        = '00000000-0000-4000-8000-000000001540'
  ),
  false
) as active_collision_claim_finished
\gset

reset role;
set local role provena_web;

select ok(
  :'active_collision_claim_finished'::boolean
  and coalesce(
    (
      select preflight.outcome = 'company_already_exists'
      from private.preflight_create_role_draft_with_company(
        '00000000-0000-4000-8000-000000001511',
        '00000000-0000-4000-8000-000000001501',
        'new', null, 'Duplicate Company', null,
        'Duplicate Company Role', null, null, 'none', null, null, 3::smallint,
        '00000000-0000-4000-8000-000000001540',
        '00000000-0000-4000-8000-000000001554'
      ) as preflight
    ),
    false
  ),
  'active collision claims finish failed and replay their typed outcome'
);

reset role;
set local role provena_migrator;

select coalesce(
  (
    select created.outcome = 'company_inactive'
    from private.create_role_draft_with_company_and_job_description(
      '00000000-0000-4000-8000-000000001511',
      '00000000-0000-4000-8000-000000001501',
      'new', null, 'Archived Company', null,
      'Archived Company Role', null, null, 'none', null, null, null, null,
      3::smallint,
      '00000000-0000-4000-8000-000000001554',
      '00000000-0000-4000-8000-000000001555'
    ) as created
  ),
  false
) as archived_collision_returned_inactive
\gset

reset role;
set local role provena_web;

reset role;
set local role provena_migrator;

select ok(
  :'archived_collision_returned_inactive'::boolean
  and coalesce(
    (
      select claim_row.status = 'failed'
        and claim_row.response_json = pg_catalog.jsonb_build_object(
          'outcome', 'company_inactive'
        )
      from app.idempotency_records as claim_row
      where claim_row.scope = 'role.create_draft'
        and claim_row.idempotency_key
          = '00000000-0000-4000-8000-000000001554'
    ),
    false
  ),
  'an archived slug collision returns company_inactive and no processing residue'
);

create function private.__fail_inline_company_role_audit_for_test()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.action = 'role.draft_created' then
    raise exception using
      errcode = 'P0001',
      message = 'forced inline Company Role audit failure';
  end if;
  return new;
end
$function$;

create trigger __fail_inline_company_role_audit_for_test
before insert on app.audit_events
for each row
execute function private.__fail_inline_company_role_audit_for_test();

reset role;
set local role provena_migrator;

select throws_ok(
  $atomic_failure$
    select *
    from private.create_role_draft_with_company_and_job_description(
      '00000000-0000-4000-8000-000000001511',
      '00000000-0000-4000-8000-000000001501',
      'new', null, 'Atomic Failure Company', null,
      'Atomic Failure Inline Role', null, null,
      'none', null, null, null, null, 3::smallint,
      '00000000-0000-4000-8000-000000001555',
      '00000000-0000-4000-8000-000000001556'
    )
  $atomic_failure$,
  'P0001',
  'forced inline Company Role audit failure',
  'a late Role audit failure is reported to the inline Company caller'
);

reset role;
set local role provena_migrator;
drop trigger __fail_inline_company_role_audit_for_test on app.audit_events;
drop function private.__fail_inline_company_role_audit_for_test();

select is(
  pg_catalog.jsonb_build_object(
    'companies', (
      select pg_catalog.count(*)
      from app.companies as company_row
      where company_row.name = 'Atomic Failure Company'
    ),
    'roles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.title = 'Atomic Failure Inline Role'
    ),
    'claims', (
      select pg_catalog.count(*)
      from app.idempotency_records as claim_row
      where claim_row.idempotency_key
        = '00000000-0000-4000-8000-000000001555'
    ),
    'jobs', (
      select pg_catalog.count(*)
      from app.job_runs as job_row
      where job_row.correlation_id
        = '00000000-0000-4000-8000-000000001556'
    ),
    'outbox', (
      select pg_catalog.count(*)
      from app.outbox_events as outbox_row
      where outbox_row.correlation_id
        = '00000000-0000-4000-8000-000000001556'
    ),
    'audits', (
      select pg_catalog.count(*)
      from app.audit_events as audit_row
      where audit_row.correlation_id
        = '00000000-0000-4000-8000-000000001556'
    )
  ),
  '{"companies": 0, "roles": 0, "claims": 0, "jobs": 0, "outbox": 0, "audits": 0}'::jsonb,
  'late failure rolls back Company, Brain intent, Role artifacts, audits, and claim'
);

reset role;
select * from finish();

rollback;
