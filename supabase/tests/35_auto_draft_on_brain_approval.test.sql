-- Approving a Role Brain asks for the first draft in the approval's own
-- transaction. The seam into A2 is one call, so this suite asserts both halves:
-- that the request happens exactly once and only when it should, and that every
-- outcome `private.approve_role_brain` had before it still holds.
begin;

select plan(35);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904150000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'auto-drafting records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The function this migration adds, and the two it replaces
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
      pg_catalog.to_regprocedure(
        'private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.load_campaign_copy_draft_state(uuid,uuid,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.request_campaign_copy_draft_for_role(uuid,uuid,uuid,uuid)'
      )
    )
  ),
  array[
    'approve_role_brain:provena_migrator:true:search_path=""',
    'load_campaign_copy_draft_state:provena_migrator:true:search_path=""',
    'request_campaign_copy_draft_for_role:provena_migrator:true:search_path=""'
  ]::text[],
  'the added and replaced functions are migrator-owned definers with no search path'
);

-- The A2 command was replaced with itself, so the grant A2 made has to have
-- survived the replacement rather than being silently dropped.
select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)',
    'EXECUTE'
  )
  and pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_campaign_copy_draft_state(uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'replacing the approval and the card read left the web grants standing'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.approve_role_brain_unserialized(uuid,uuid,uuid,bigint,uuid,uuid)',
      'EXECUTE'
    )
  ),
  'no runtime identity can bypass the Role-serialized approval wrapper'
);

-- The request is reachable only from inside the approval, which runs as its
-- own owner. A browser asking for a draft goes through the command that takes
-- the shape and the reason a CPL chose.
select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.request_campaign_copy_draft_for_role(uuid,uuid,uuid,uuid)',
      'EXECUTE'
    )
  ),
  'no identity executes the approval''s drafting request directly'
);

select ok(
  pg_catalog.pg_get_function_result(
    'private.load_campaign_copy_draft_state(uuid,uuid,uuid)'
      ::pg_catalog.regprocedure
  ) like '%company_brain_pending boolean%',
  'the card''s read answers whether the Company Brain is still being researched'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000008001'),
  ('00000000-0000-4000-8000-000000008002');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000008011',
  '00000000-0000-4000-8000-000000008001',
  'auto-draft-cpl@example.com',
  'Auto Draft CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000008012',
  '00000000-0000-4000-8000-000000008002',
  'auto-draft-revoked@example.com',
  'Auto Draft Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (
  id, name, slug, primary_domain, time_zone, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000008021',
    'Auto Draft Researched',
    'auto-draft-researched',
    'researched.example',
    'America/New_York',
    '00000000-0000-4000-8000-000000008011'
  ),
  (
    '00000000-0000-4000-8000-000000008022',
    'Auto Draft Unresearched',
    'auto-draft-unresearched',
    'unresearched.example',
    'America/New_York',
    '00000000-0000-4000-8000-000000008011'
  );

-- Only the researched Company has a Brain. PRD E5: the other one is what a
-- wait looks like.
insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000008061',
  '00000000-0000-4000-8000-000000008021'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000008062',
  '00000000-0000-4000-8000-000000008061',
  1,
  'human_edit'::app.brain_version_source,
  1,
  'auto-draft-company-checksum',
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000008011'
);

update app.company_brains as brain_row
set current_version_id = '00000000-0000-4000-8000-000000008062'
where brain_row.id = '00000000-0000-4000-8000-000000008061';

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
select
  role_id, company_id, role_title, 'draft'::app.role_status,
  'America/New_York', '00000000-0000-4000-8000-000000008011'
from (
  values
    (
      '00000000-0000-4000-8000-000000008031'::uuid,
      '00000000-0000-4000-8000-000000008021'::uuid,
      'First Draft Role'
    ),
    (
      '00000000-0000-4000-8000-000000008032'::uuid,
      '00000000-0000-4000-8000-000000008021'::uuid,
      'Already Written Role'
    ),
    (
      '00000000-0000-4000-8000-000000008033'::uuid,
      '00000000-0000-4000-8000-000000008022'::uuid,
      'Unresearched Company Role'
    ),
    (
      '00000000-0000-4000-8000-000000008034'::uuid,
      '00000000-0000-4000-8000-000000008021'::uuid,
      'Rollback Role'
    ),
    (
      '00000000-0000-4000-8000-000000008035'::uuid,
      '00000000-0000-4000-8000-000000008021'::uuid,
      'Incomplete Brain Role'
    )
) as fixture_roles(role_id, company_id, role_title);

insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    (
      '00000000-0000-4000-8000-000000008041'::uuid,
      '00000000-0000-4000-8000-000000008031'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008042'::uuid,
      '00000000-0000-4000-8000-000000008032'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008043'::uuid,
      '00000000-0000-4000-8000-000000008033'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008044'::uuid,
      '00000000-0000-4000-8000-000000008034'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008045'::uuid,
      '00000000-0000-4000-8000-000000008035'::uuid
    )
) as fixture_brains(brain_id, role_id);

-- A complete Brain for approval's purposes is one whose nine sections each
-- agree with the items under them; a Brain with no items covers nothing. The
-- last one is deliberately incomplete, which is what `invalid_version` means.
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'auto-draft-role-checksum', coverage, '00000000-0000-4000-8000-000000008011'
from (
  values
    (
      '00000000-0000-4000-8000-000000008051'::uuid,
      '00000000-0000-4000-8000-000000008041'::uuid,
      '{"must_have":"not_covered","nice_to_have":"not_covered",
        "anti_pattern":"not_covered","target_company":"not_covered",
        "target_background":"not_covered","salary_band":"not_covered",
        "location_rule":"not_covered","seniority":"not_covered",
        "selling_point":"not_covered"}'::jsonb
    ),
    (
      '00000000-0000-4000-8000-000000008052'::uuid,
      '00000000-0000-4000-8000-000000008042'::uuid,
      '{"must_have":"not_covered","nice_to_have":"not_covered",
        "anti_pattern":"not_covered","target_company":"not_covered",
        "target_background":"not_covered","salary_band":"not_covered",
        "location_rule":"not_covered","seniority":"not_covered",
        "selling_point":"not_covered"}'::jsonb
    ),
    (
      '00000000-0000-4000-8000-000000008053'::uuid,
      '00000000-0000-4000-8000-000000008043'::uuid,
      '{"must_have":"not_covered","nice_to_have":"not_covered",
        "anti_pattern":"not_covered","target_company":"not_covered",
        "target_background":"not_covered","salary_band":"not_covered",
        "location_rule":"not_covered","seniority":"not_covered",
        "selling_point":"not_covered"}'::jsonb
    ),
    (
      '00000000-0000-4000-8000-000000008054'::uuid,
      '00000000-0000-4000-8000-000000008044'::uuid,
      '{"must_have":"not_covered","nice_to_have":"not_covered",
        "anti_pattern":"not_covered","target_company":"not_covered",
        "target_background":"not_covered","salary_band":"not_covered",
        "location_rule":"not_covered","seniority":"not_covered",
        "selling_point":"not_covered"}'::jsonb
    ),
    (
      '00000000-0000-4000-8000-000000008055'::uuid,
      '00000000-0000-4000-8000-000000008045'::uuid,
      '{}'::jsonb
    )
) as fixture_versions(version_id, brain_id, coverage);

update app.role_brains as brain_row
set current_version_id = pointer.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000008041'::uuid,
      '00000000-0000-4000-8000-000000008051'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008042'::uuid,
      '00000000-0000-4000-8000-000000008052'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008043'::uuid,
      '00000000-0000-4000-8000-000000008053'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008044'::uuid,
      '00000000-0000-4000-8000-000000008054'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000008045'::uuid,
      '00000000-0000-4000-8000-000000008055'::uuid
    )
) as pointer(brain_id, version_id)
where brain_row.id = pointer.brain_id;

-- The Role that already has copy. Its campaign points at a version carrying a
-- step, which is what "already has a sequence" means to the request.
insert into app.campaigns (id, company_id, role_id, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000008071',
  '00000000-0000-4000-8000-000000008021',
  '00000000-0000-4000-8000-000000008032',
  '00000000-0000-4000-8000-000000008011'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values (
  '00000000-0000-4000-8000-000000008072',
  '00000000-0000-4000-8000-000000008071',
  '00000000-0000-4000-8000-000000008021',
  1,
  1,
  '00000000-0000-4000-8000-000000008011',
  'cpl_edited',
  private.campaign_sequence_content_hash('[]'::jsonb)
);

insert into app.campaign_steps (
  id, campaign_version_id, position, day_offset, subject_template,
  body_template, template_variables_json
)
values (
  '00000000-0000-4000-8000-000000008073',
  '00000000-0000-4000-8000-000000008072',
  1,
  0,
  'quick one, {first_name}',
  '<p>Hand-written copy nothing may overwrite.</p>',
  '["first_name"]'::jsonb
);

update app.campaigns as campaign_row
set current_version_id = '00000000-0000-4000-8000-000000008072'
where campaign_row.id = '00000000-0000-4000-8000-000000008071';

-- The role stays the migrator for the rest of the file. A2 grants execute on
-- `approve_role_brain` to `provena_web` alone, so the function's owner is the
-- only other caller a test can be; suite 18 does the same.

-- ---------------------------------------------------------------------------
-- Approving a Brain asks for the draft
-- ---------------------------------------------------------------------------

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008031',
      0,
      '00000000-0000-4000-8000-000000008051',
      '00000000-0000-4000-8000-000000008091'
    )
  ),
  'approved',
  'approval still succeeds, and reports only whether the Brain was approved'
);

select is(
  (
    select draft_row.scope
      || ':' || draft_row.trigger_kind
      || ':' || draft_row.status
      || ':' || draft_row.requested_step_count::text
      || ':' || pg_catalog.array_to_string(draft_row.requested_day_offsets, ',')
      || ':' || draft_row.created_by_member_id::text
    from app.campaign_copy_drafts as draft_row
    where draft_row.role_id = '00000000-0000-4000-8000-000000008031'
  ),
  'sequence:auto:pending:3:0,3,7:00000000-0000-4000-8000-000000008011',
  'the approval asks for a whole sequence, automatically, as the approver'
);

-- The draft is written against the version that was just approved and the
-- Company Brain as it stands, never against whatever the Brain says later.
select is(
  (
    select draft_row.role_brain_version_id::text
      || ':' || draft_row.company_brain_version_id::text
    from app.campaign_copy_drafts as draft_row
    where draft_row.role_id = '00000000-0000-4000-8000-000000008031'
  ),
  '00000000-0000-4000-8000-000000008051:00000000-0000-4000-8000-000000008062',
  'the draft names the approved Role Brain and the current Company Brain'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_copy_drafts as draft_row
    join app.job_runs as job_row on job_row.id = draft_row.job_run_id
    join app.ai_runs as run_row on run_row.id = draft_row.ai_run_id
    where draft_row.role_id = '00000000-0000-4000-8000-000000008031'
      and job_row.job_type = 'draft-campaign-copy-v1'
      and job_row.status = 'pending'::app.work_status
      and run_row.capability = 'campaign_copy_generation'
  ),
  1,
  'one draft, one job run and one AI run, written together'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.event_type = 'provena/campaign-copy.draft.requested.v1'
      and event_row.aggregate_id = (
        select draft_row.campaign_id
        from app.campaign_copy_drafts as draft_row
        where draft_row.role_id = '00000000-0000-4000-8000-000000008031'
      )
  ),
  1,
  'one outbox row is appended in the approval''s own transaction'
);

-- A first draft has no copy to object to, so nothing about a complaint is
-- written on this path.
select is(
  (
    select pg_catalog.count(*)::integer
    from app.feedback_events as feedback_row
    where feedback_row.role_id = '00000000-0000-4000-8000-000000008031'
  ),
  0,
  'an automatic first draft carries no redraft complaint'
);

-- The idempotency key is the approved version, so the record that makes a
-- second request a replay is keyed on it rather than on a fresh identifier.
select is(
  (
    select record_row.idempotency_key
    from app.idempotency_records as record_row
    where record_row.scope
      = 'campaign_copy_draft:00000000-0000-4000-8000-000000008031'
  ),
  '00000000-0000-4000-8000-000000008051',
  'the request is keyed on the version that was approved'
);

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008031',
      0,
      '00000000-0000-4000-8000-000000008051',
      '00000000-0000-4000-8000-000000008092'
    )
  ),
  'replayed',
  'repeated approval of the same current version is idempotent'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_copy_drafts as draft_row
    where draft_row.role_id = '00000000-0000-4000-8000-000000008031'
  ),
  1,
  'approving twice asks for one draft, not two'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.event_type = 'provena/campaign-copy.draft.requested.v1'
  ),
  1,
  'approving twice appends one outbox row, not two'
);

-- ---------------------------------------------------------------------------
-- Every approval outcome that existed before this change
-- ---------------------------------------------------------------------------

select is(
  (
    select brain_row.latest_approved_version_id::text
      || ':' || brain_row.lock_version::text
    from app.role_brains as brain_row
    where brain_row.id = '00000000-0000-4000-8000-000000008041'
  ),
  '00000000-0000-4000-8000-000000008051:1',
  'approval still advances the pointer and the optimistic lock exactly once'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.role_brain_approvals as approval_row
    where approval_row.role_brain_version_id
      = '00000000-0000-4000-8000-000000008051'
      and approval_row.approved_by_member_id
        = '00000000-0000-4000-8000-000000008011'
  ),
  1,
  'approval replay still appends no duplicate approval'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.action = 'role_brain.approved'
      and audit_row.resource_id = '00000000-0000-4000-8000-000000008051'
      and audit_row.correlation_id = '00000000-0000-4000-8000-000000008091'
  ),
  1,
  'the approval audit is written once and unchanged'
);

select is(
  (
    select status::text from app.roles
    where id = '00000000-0000-4000-8000-000000008031'
  ),
  'draft',
  'Brain approval still never activates the Role lifecycle'
);

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008012',
      '00000000-0000-4000-8000-000000008002',
      '00000000-0000-4000-8000-000000008035',
      0,
      '00000000-0000-4000-8000-000000008055',
      '00000000-0000-4000-8000-000000008093'
    )
  ),
  'actor_forbidden',
  'a revoked Member still approves nothing'
);

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-0000000080ff',
      0,
      '00000000-0000-4000-8000-000000008055',
      '00000000-0000-4000-8000-000000008094'
    )
  ),
  'role_not_found',
  'a Role that is not there still has no Brain to approve'
);

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008035',
      99,
      '00000000-0000-4000-8000-000000008055',
      '00000000-0000-4000-8000-000000008095'
    )
  ),
  'stale',
  'a stale lock version still refuses the approval'
);

select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008035',
      0,
      '00000000-0000-4000-8000-000000008055',
      '00000000-0000-4000-8000-000000008096'
    )
  ),
  'invalid_version',
  'an incomplete Brain version is still refused'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_copy_drafts as draft_row
    where draft_row.role_id = '00000000-0000-4000-8000-000000008035'
  ),
  0,
  'an approval that was refused asks for nothing'
);

-- ---------------------------------------------------------------------------
-- The two Roles the request declines to draft for
-- ---------------------------------------------------------------------------

-- PRD E5. A wait, not a thin draft: the approval stands and no request is made.
select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008033',
      0,
      '00000000-0000-4000-8000-000000008053',
      '00000000-0000-4000-8000-000000008097'
    )
  ),
  'approved',
  'a Company still being researched does not stop its Role Brain being approved'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_copy_drafts as draft_row
    where draft_row.role_id = '00000000-0000-4000-8000-000000008033'
  ),
  0,
  'nothing is drafted from a Company Brain that does not exist yet'
);

select is(
  (
    select loaded.outcome || ':' || loaded.company_brain_pending::text
    from private.load_campaign_copy_draft_state(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008033'
    ) as loaded
  ),
  'loaded:true',
  'the card reads the wait rather than a Role nobody asked to draft'
);

select is(
  (
    select loaded.outcome || ':' || loaded.company_brain_pending::text
    from private.load_campaign_copy_draft_state(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008031'
    ) as loaded
  ),
  'loaded:false',
  'a researched Company is not reported as one being waited on'
);

-- Copy that exists is never redrafted without being asked for, and the
-- approval succeeds anyway.
select is(
  (
    select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008032',
      0,
      '00000000-0000-4000-8000-000000008052',
      '00000000-0000-4000-8000-000000008098'
    )
  ),
  'approved',
  'a Role that already has a sequence is still approved'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_copy_drafts as draft_row
    where draft_row.role_id = '00000000-0000-4000-8000-000000008032'
  ),
  0,
  'a Role that already has copy is not redrafted over'
);

select is(
  (
    select campaign_row.current_version_id
    from app.campaigns as campaign_row
    where campaign_row.id = '00000000-0000-4000-8000-000000008071'
  ),
  '00000000-0000-4000-8000-000000008072'::uuid,
  'the stored copy is left exactly where it was'
);

-- ---------------------------------------------------------------------------
-- A failure inside the request takes the approval down with it
-- ---------------------------------------------------------------------------

-- Fault injection rather than a contrived input: no argument makes the request
-- raise, and what has to be proved is that it is not caught. The trigger is
-- dropped immediately, and the whole file rolls back regardless.
set local role provena_migrator;

create function app.__synthetic_drafting_failure()
returns trigger
language plpgsql
as $synthetic$
begin
  raise exception using errcode = '22023',
    message = 'synthetic drafting failure';
end
$synthetic$;

create trigger campaign_copy_drafts_synthetic_failure
before insert on app.campaign_copy_drafts
for each row execute function app.__synthetic_drafting_failure();


select throws_ok(
  $$select outcome from private.approve_role_brain(
      '00000000-0000-4000-8000-000000008011',
      '00000000-0000-4000-8000-000000008001',
      '00000000-0000-4000-8000-000000008034',
      0,
      '00000000-0000-4000-8000-000000008054',
      '00000000-0000-4000-8000-000000008099'
    )$$,
  '22023',
  'synthetic drafting failure',
  'a failure inside the request path is not swallowed by the approval'
);

set local role provena_migrator;
drop trigger campaign_copy_drafts_synthetic_failure
on app.campaign_copy_drafts;
drop function app.__synthetic_drafting_failure();
reset role;

select ok(
  not exists (
    select 1
    from app.role_brain_approvals as approval_row
    where approval_row.role_brain_version_id
      = '00000000-0000-4000-8000-000000008054'
  )
  and (
    select brain_row.latest_approved_version_id
    from app.role_brains as brain_row
    where brain_row.id = '00000000-0000-4000-8000-000000008044'
  ) is null
  and (
    select brain_row.lock_version
    from app.role_brains as brain_row
    where brain_row.id = '00000000-0000-4000-8000-000000008044'
  ) = 0::bigint,
  'the approval is rolled back rather than half-committed'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_copy_drafts as draft_row
    where draft_row.role_id = '00000000-0000-4000-8000-000000008034'
  ),
  0,
  'and the request it failed inside leaves nothing behind either'
);

select * from finish();

rollback;
