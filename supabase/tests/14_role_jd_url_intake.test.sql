begin;

select plan(24);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260901150000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'JD URL Role intake records an additive schema revision'
);

select ok(
  (
    select pg_catalog.bool_and(
      function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
      and (
        (function_row.proname = 'preflight_create_role_draft'
          and function_row.provolatile = 's')
        or (function_row.proname = 'create_role_draft_with_job_description'
          and function_row.provolatile = 'v')
      )
    )
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      pg_catalog.to_regprocedure(
        'private.preflight_create_role_draft(uuid,uuid,uuid,text,text,text,'
        || 'text,text,text,smallint,uuid,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.create_role_draft_with_job_description(uuid,uuid,uuid,'
        || 'text,text,text,text,text,text,text,text,smallint,uuid,uuid)'
      )
    )
  ),
  'preflight is stable and the atomic command is volatile under empty-path migrator definers'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.create_role_draft(uuid,uuid,uuid,text,text,text,text,text,'
      || 'smallint,uuid,uuid)',
    'EXECUTE'
  )
  and pg_catalog.has_function_privilege(
    'provena_web',
    'private.preflight_create_role_draft(uuid,uuid,uuid,text,text,text,'
      || 'text,text,text,smallint,uuid,uuid)',
    'EXECUTE'
  )
  and pg_catalog.has_function_privilege(
    'provena_web',
    'private.create_role_draft_with_job_description(uuid,uuid,uuid,text,'
      || 'text,text,text,text,text,text,text,smallint,uuid,uuid)',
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
    cross join pg_catalog.unnest(
      array[
        'private.preflight_create_role_draft(uuid,uuid,uuid,text,text,text,'
          || 'text,text,text,smallint,uuid,uuid)',
        'private.create_role_draft_with_job_description(uuid,uuid,uuid,'
          || 'text,text,text,text,text,text,text,text,smallint,uuid,uuid)'
      ]
    ) as function_names(function_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      function_names.function_name,
      'EXECUTE'
    )
  ),
  'mixed-version and P3 Role intake functions are restricted to the web runtime'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web',
    'private.create_role_draft_core(uuid,uuid,uuid,text,text,text,text,text,'
      || 'text,text,text,smallint,uuid,uuid)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.role_draft_request_hash(uuid,uuid,text,text,text,text,text,text,'
      || 'smallint)',
    'EXECUTE'
  ),
  'the runtime cannot invoke internal hashing or transaction helpers directly'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000001401'),
  ('00000000-0000-4000-8000-000000001402');

set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'pasted',
    private.role_draft_request_hash(
      '00000000-0000-4000-8000-000000001411'::uuid,
      '00000000-0000-4000-8000-000000001421'::uuid,
      'Mixed Version Hash Role',
      'Hiring Manager',
      'manager@example.com',
      'pasted_text',
      'Legacy pasted description.',
      'https://cal.com/hiring-manager/interview',
      4::smallint
    ) = pg_catalog.encode(
      pg_catalog.sha256(
        pg_catalog.convert_to(
          pg_catalog.jsonb_build_object(
            'actorMemberId',
              '00000000-0000-4000-8000-000000001411'::uuid,
            'companyId',
              '00000000-0000-4000-8000-000000001421'::uuid,
            'title', 'Mixed Version Hash Role',
            'hiringManagerName', 'Hiring Manager',
            'hiringManagerEmail', 'manager@example.com',
            'pastedJobDescription', 'Legacy pasted description.',
            'schedulingUrl', 'https://cal.com/hiring-manager/interview',
            'weeklyTarget', 4::smallint
          )::text,
          'UTF8'
        )
      ),
      'hex'
    ),
    'empty',
    private.role_draft_request_hash(
      '00000000-0000-4000-8000-000000001411'::uuid,
      '00000000-0000-4000-8000-000000001421'::uuid,
      'Mixed Version Empty Role',
      null,
      null,
      'none',
      null,
      null,
      3::smallint
    ) = pg_catalog.encode(
      pg_catalog.sha256(
        pg_catalog.convert_to(
          pg_catalog.jsonb_build_object(
            'actorMemberId',
              '00000000-0000-4000-8000-000000001411'::uuid,
            'companyId',
              '00000000-0000-4000-8000-000000001421'::uuid,
            'title', 'Mixed Version Empty Role',
            'hiringManagerName', null,
            'hiringManagerEmail', null,
            'pastedJobDescription', null,
            'schedulingUrl', null,
            'weeklyTarget', 3::smallint
          )::text,
          'UTF8'
        )
      ),
      'hex'
    )
  ),
  '{"pasted": true, "empty": true}'::jsonb,
  'P3 pasted and empty intent hashes independently match the literal P2 formula'
);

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
    '00000000-0000-4000-8000-000000001411',
    '00000000-0000-4000-8000-000000001401',
    'jd-role-create@example.com',
    'JD Role Creator',
    'active',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001412',
    '00000000-0000-4000-8000-000000001402',
    'revoked-jd-role-create@example.com',
    'Revoked JD Role Creator',
    'revoked',
    '2026-09-01 00:00:00+00'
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
values (
  '00000000-0000-4000-8000-000000001421',
  'JD Role Company',
  'jd-role-company',
  'active',
  'America/Toronto',
  '00000000-0000-4000-8000-000000001411',
  null
);

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft(
      '00000000-0000-4000-8000-000000001412',
      '00000000-0000-4000-8000-000000001402',
      '00000000-0000-4000-8000-000000001421',
      'Forbidden URL Role', null, null,
      'url', 'https://jobs.example.com/forbidden', null, 3::smallint,
      '00000000-0000-4000-8000-000000001431',
      '00000000-0000-4000-8000-000000001441'
    ) as preflight
  ),
  'actor_forbidden',
  'preflight binds the active Member and Auth identity pair before replay inspection'
);

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'URL Draft Role', 'Hiring Manager', 'manager@example.com',
      'url', 'https://jobs.example.com/synthetic-role?team=sales',
      'https://cal.com/hiring-manager/interview', 3::smallint,
      '00000000-0000-4000-8000-000000001432',
      '00000000-0000-4000-8000-000000001442'
    ) as preflight
  ),
  'ready',
  'a new active-Company URL intent is ready before network retrieval'
);

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'Null Kind Preflight Role', null, null,
      null::text, 'https://jobs.example.com/null-kind-preflight',
      null, 3::smallint,
      '00000000-0000-4000-8000-000000001437',
      '00000000-0000-4000-8000-000000001451'
    ) as preflight
  ),
  'invalid_request',
  'preflight fails closed when the JD kind is null'
);

reset role;
set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'claims', (
      select pg_catalog.count(*)
      from app.idempotency_records as idempotency_row
      where idempotency_row.idempotency_key
        = '00000000-0000-4000-8000-000000001432'
    ),
    'roles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.title = 'URL Draft Role'
    )
  ),
  '{"claims": 0, "roles": 0}'::jsonb,
  'read-only preflight writes no business or idempotency record'
);

reset role;
set local role provena_web;

select is(
  (
    select created.outcome
    from private.create_role_draft_with_job_description(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'Blocked Address URL Role', null, null,
      'url', 'https://127.0.0.1/private-role',
      'Synthetic extracted text.',
      pg_catalog.encode(
        pg_catalog.sha256(
          pg_catalog.convert_to('Synthetic extracted text.', 'UTF8')
        ),
        'hex'
      ),
      null, 3::smallint,
      '00000000-0000-4000-8000-000000001433',
      '00000000-0000-4000-8000-000000001443'
    ) as created
  ),
  'invalid_request',
  'the persistence boundary rejects an IP-literal source URL'
);

select is(
  (
    select created.outcome
    from private.create_role_draft_with_job_description(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'Checksum Mismatch URL Role', null, null,
      'url', 'https://jobs.example.com/checksum-mismatch',
      'Synthetic extracted text.',
      pg_catalog.repeat('a', 64),
      null, 3::smallint,
      '00000000-0000-4000-8000-000000001434',
      '00000000-0000-4000-8000-000000001444'
    ) as created
  ),
  'invalid_request',
  'the database derives and verifies the extracted-text checksum'
);

select is(
  (
    select created.outcome
    from private.create_role_draft_with_job_description(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'C1 Control URL Role', null, null,
      'url', 'https://jobs.example.com/c1-control',
      U&'Synthetic\0085control.',
      pg_catalog.encode(
        pg_catalog.sha256(
          pg_catalog.convert_to(U&'Synthetic\0085control.', 'UTF8')
        ),
        'hex'
      ),
      null, 3::smallint,
      '00000000-0000-4000-8000-000000001436',
      '00000000-0000-4000-8000-000000001446'
    ) as created
  ),
  'invalid_request',
  'the database rejects C1 controls from a malformed resolver result'
);

select is(
  (
    select created.outcome
    from private.create_role_draft_with_job_description(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'Null Kind URL Role', null, null,
      null::text, 'https://jobs.example.com/null-kind',
      'Synthetic extracted text.',
      pg_catalog.encode(
        pg_catalog.sha256(
          pg_catalog.convert_to('Synthetic extracted text.', 'UTF8')
        ),
        'hex'
      ),
      null, 3::smallint,
      '00000000-0000-4000-8000-000000001438',
      '00000000-0000-4000-8000-000000001452'
    ) as created
  ),
  'invalid_request',
  'the atomic command fails closed when the JD kind is null'
);

select is(
  (
    select created.outcome
    from private.create_role_draft_with_job_description(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'Whitespace URL Role', null, null,
      'url', 'https://jobs.example.com/whitespace',
      E'\n\t\r',
      pg_catalog.encode(
        pg_catalog.sha256(pg_catalog.convert_to(E'\n\t\r', 'UTF8')),
        'hex'
      ),
      null, 3::smallint,
      '00000000-0000-4000-8000-000000001439',
      '00000000-0000-4000-8000-000000001453'
    ) as created
  ),
  'invalid_request',
  'the database rejects extracted JD text with no non-whitespace content'
);

reset role;
set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'claims', (
      select pg_catalog.count(*)
      from app.idempotency_records as idempotency_row
      where idempotency_row.idempotency_key in (
        '00000000-0000-4000-8000-000000001433',
        '00000000-0000-4000-8000-000000001434',
        '00000000-0000-4000-8000-000000001436',
        '00000000-0000-4000-8000-000000001437',
        '00000000-0000-4000-8000-000000001438',
        '00000000-0000-4000-8000-000000001439'
      )
    ),
    'roles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.title in (
        'Blocked Address URL Role',
        'Checksum Mismatch URL Role',
        'C1 Control URL Role',
        'Null Kind Preflight Role',
        'Null Kind URL Role',
        'Whitespace URL Role'
      )
    )
  ),
  '{"claims": 0, "roles": 0}'::jsonb,
  'invalid URL preparations do not claim idempotency or create partial state'
);

reset role;
set local role provena_web;

select pg_catalog.encode(
  pg_catalog.sha256(
    pg_catalog.convert_to('Build durable systems.', 'UTF8')
  ),
  'hex'
) as initial_checksum
\gset

select
  created.outcome as url_outcome,
  created.role_id as url_role_id,
  created.company_id as url_company_id,
  created.role_brain_id as url_role_brain_id,
  created.job_description_version_id as url_jd_id,
  created.was_replayed as url_was_replayed
from private.create_role_draft_with_job_description(
  '00000000-0000-4000-8000-000000001411',
  '00000000-0000-4000-8000-000000001401',
  '00000000-0000-4000-8000-000000001421',
  'URL Draft Role', 'Hiring Manager', 'manager@example.com',
  'url', 'https://jobs.example.com/synthetic-role?team=sales',
  'Build durable systems.', :'initial_checksum',
  'https://cal.com/hiring-manager/interview', 3::smallint,
  '00000000-0000-4000-8000-000000001432',
  '00000000-0000-4000-8000-000000001442'
) as created
\gset

select is(
  pg_catalog.jsonb_build_object(
    'outcome', :'url_outcome',
    'companyId', :'url_company_id'::uuid,
    'hasRole', :'url_role_id'::uuid is not null,
    'hasBrain', :'url_role_brain_id'::uuid is not null,
    'hasJd', :'url_jd_id'::uuid is not null,
    'replayed', :'url_was_replayed'::boolean
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'created',
    'companyId', '00000000-0000-4000-8000-000000001421'::uuid,
    'hasRole', true,
    'hasBrain', true,
    'hasJd', true,
    'replayed', false
  ),
  'the URL-capable command creates one complete Draft identity set'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'rolePointer', role_row.current_job_description_id,
      'sourceKind', version_row.source_kind,
      'sourceUrl', version_row.source_url,
      'pastedText', version_row.pasted_text,
      'extractedText', version_row.extracted_text,
      'effectiveText', version_row.effective_text,
      'fetchStatus', version_row.fetch_status,
      'hasFetchedAt', version_row.fetched_at is not null,
      'checksum', version_row.content_checksum
    )
    from app.roles as role_row
    join app.job_description_versions as version_row
      on version_row.id = role_row.current_job_description_id
    where role_row.id = :'url_role_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'rolePointer', :'url_jd_id'::uuid,
    'sourceKind', 'url',
    'sourceUrl', 'https://jobs.example.com/synthetic-role?team=sales',
    'pastedText', null,
    'extractedText', 'Build durable systems.',
    'effectiveText', 'Build durable systems.',
    'fetchStatus', 'succeeded',
    'hasFetchedAt', true,
    'checksum', :'initial_checksum'
  ),
  'URL provenance, extracted/effective text, SQL timestamp/checksum, and Role pointer persist atomically'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.resource_id = :'url_role_id'::uuid
      and audit_row.action = 'role.draft_created'
      and audit_row.after_json = pg_catalog.jsonb_build_object(
        'companyId', '00000000-0000-4000-8000-000000001421'::uuid,
        'status', 'draft',
        'weeklyTarget', 3,
        'hasPastedJobDescription', false
      )
      and audit_row.after_json::text
        not like '%jobs.example.com%'
      and audit_row.after_json::text
        not like '%Build durable systems%'
  )
  and exists (
    select 1
    from app.idempotency_records as idempotency_row
    where idempotency_row.scope = 'role.create_draft'
      and idempotency_row.idempotency_key
        = '00000000-0000-4000-8000-000000001432'
      and idempotency_row.status = 'completed'
      and idempotency_row.response_json = pg_catalog.jsonb_build_object(
        'roleId', :'url_role_id'::uuid,
        'companyId', '00000000-0000-4000-8000-000000001421'::uuid,
        'roleBrainId', :'url_role_brain_id'::uuid,
        'jobDescriptionVersionId', :'url_jd_id'::uuid
      )
      and idempotency_row.response_json::text
        not like '%jobs.example.com%'
      and idempotency_row.response_json::text
        not like '%Build durable systems%'
  ),
  'audit and idempotency responses retain only redacted facts and identifiers'
);

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', preflight.outcome,
      'roleId', preflight.role_id,
      'jobDescriptionId', preflight.job_description_version_id,
      'replayed', preflight.was_replayed
    )
    from private.preflight_create_role_draft(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'URL Draft Role', 'Hiring Manager', 'manager@example.com',
      'url', 'https://jobs.example.com/synthetic-role?team=sales',
      'https://cal.com/hiring-manager/interview', 3::smallint,
      '00000000-0000-4000-8000-000000001432',
      '00000000-0000-4000-8000-000000001445'
    ) as preflight
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'url_role_id'::uuid,
    'jobDescriptionId', :'url_jd_id'::uuid,
    'replayed', true
  ),
  'preflight replays a completed request before another network retrieval'
);

select pg_catalog.encode(
  pg_catalog.sha256(
    pg_catalog.convert_to('Remote content changed after success.', 'UTF8')
  ),
  'hex'
) as changed_checksum
\gset

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', replayed.outcome,
      'roleId', replayed.role_id,
      'jobDescriptionId', replayed.job_description_version_id,
      'replayed', replayed.was_replayed
    )
    from private.create_role_draft_with_job_description(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'URL Draft Role', 'Hiring Manager', 'manager@example.com',
      'url', 'https://jobs.example.com/synthetic-role?team=sales',
      'Remote content changed after success.', :'changed_checksum',
      'https://cal.com/hiring-manager/interview', 3::smallint,
      '00000000-0000-4000-8000-000000001432',
      '00000000-0000-4000-8000-000000001446'
    ) as replayed
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'url_role_id'::uuid,
    'jobDescriptionId', :'url_jd_id'::uuid,
    'replayed', true
  ),
  'URL idempotency hashes stable user intent rather than fetched bytes or checksum'
);

select is(
  (
    select preflight.outcome
    from private.preflight_create_role_draft(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'URL Draft Role', 'Hiring Manager', 'manager@example.com',
      'url', 'https://jobs.example.com/different-role',
      'https://cal.com/hiring-manager/interview', 3::smallint,
      '00000000-0000-4000-8000-000000001432',
      '00000000-0000-4000-8000-000000001447'
    ) as preflight
  ),
  'idempotency_conflict',
  'changing the source URL changes user intent and conflicts before retrieval'
);

select
  legacy.role_id as legacy_role_id,
  legacy.job_description_version_id as legacy_jd_id
from private.create_role_draft(
  '00000000-0000-4000-8000-000000001411',
  '00000000-0000-4000-8000-000000001401',
  '00000000-0000-4000-8000-000000001421',
  'Mixed Version Paste Role', null, null,
  'Legacy pasted description.', null, 4::smallint,
  '00000000-0000-4000-8000-000000001435',
  '00000000-0000-4000-8000-000000001448'
) as legacy
\gset

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', preflight.outcome,
      'roleId', preflight.role_id,
      'jobDescriptionId', preflight.job_description_version_id,
      'replayed', preflight.was_replayed
    )
    from private.preflight_create_role_draft(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'Mixed Version Paste Role', null, null,
      'pasted_text', 'Legacy pasted description.', null, 4::smallint,
      '00000000-0000-4000-8000-000000001435',
      '00000000-0000-4000-8000-000000001449'
    ) as preflight
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'legacy_role_id'::uuid,
    'jobDescriptionId', :'legacy_jd_id'::uuid,
    'replayed', true
  ),
  'the P3 preflight preserves the exact P2 pasted-request hash'
);

reset role;
set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'urlRoles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.title = 'URL Draft Role'
    ),
    'urlVersions', (
      select pg_catalog.count(*)
      from app.job_description_versions as version_row
      where version_row.role_id = :'url_role_id'::uuid
    ),
    'pasteRoles', (
      select pg_catalog.count(*)
      from app.roles as role_row
      where role_row.title = 'Mixed Version Paste Role'
    )
  ),
  '{"urlRoles": 1, "urlVersions": 1, "pasteRoles": 1}'::jsonb,
  'replays and mixed-version calls duplicate no Role or JD version'
);

set local role provena_migrator;
update app.companies as company_row
set
  status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where company_row.id = '00000000-0000-4000-8000-000000001421';
reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', preflight.outcome,
      'roleId', preflight.role_id,
      'replayed', preflight.was_replayed
    )
    from private.preflight_create_role_draft(
      '00000000-0000-4000-8000-000000001411',
      '00000000-0000-4000-8000-000000001401',
      '00000000-0000-4000-8000-000000001421',
      'URL Draft Role', 'Hiring Manager', 'manager@example.com',
      'url', 'https://jobs.example.com/synthetic-role?team=sales',
      'https://cal.com/hiring-manager/interview', 3::smallint,
      '00000000-0000-4000-8000-000000001432',
      '00000000-0000-4000-8000-000000001450'
    ) as preflight
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'replayed',
    'roleId', :'url_role_id'::uuid,
    'replayed', true
  ),
  'a committed key replays its original Role even after the Company is archived'
);

reset role;
select * from finish();

rollback;
