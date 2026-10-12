-- A redraft carries the reason it was asked for. The complaint is refused when
-- it says nothing, stored against the exact version and step it is about, and
-- reloaded in the claim -- never carried in the event.
begin;

select plan(33);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904140000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'redraft feedback records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The functions this migration replaces and adds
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
      pg_catalog.to_regprocedure('private.claim_campaign_copy_draft(uuid)'),
      pg_catalog.to_regprocedure(
        'private.load_campaign_copy_draft_state(uuid,uuid,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
        || 'jsonb,text,jsonb,text,text,uuid,uuid)'
      )
    )
  ),
  array[
    'claim_campaign_copy_draft:provena_migrator:true:search_path=""',
    'load_campaign_copy_draft_state:provena_migrator:true:search_path=""',
    'request_campaign_copy_draft:provena_migrator:true:search_path=""'
  ]::text[],
  'the replaced and added functions stay migrator-owned definers with no search path'
);

-- Replaced rather than overloaded: a caller that still passes ten arguments
-- would be one that never learned the complaint is required.
select ok(
  pg_catalog.to_regprocedure(
    'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
    || 'jsonb,text,uuid,uuid)'
  ) is null,
  'the request function without the complaint is gone rather than overloaded'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
        || 'jsonb,text,jsonb,text,text,uuid,uuid)',
        'private.load_campaign_copy_draft_state(uuid,uuid,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime asks for a draft and reads the drafting state'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker', 'private.claim_campaign_copy_draft(uuid)', 'EXECUTE'
  )
  and pg_catalog.has_function_privilege(
    'provena_worker',
    'private.load_campaign_copy_draft_state(uuid,uuid,uuid)',
    'EXECUTE'
  ) is false,
  'the worker claims a draft and does not read the card''s state'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.claim_campaign_copy_draft(uuid)',
        'private.load_campaign_copy_draft_state(uuid,uuid,uuid)',
        'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
        || 'jsonb,text,jsonb,text,text,uuid,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no other identity executes any drafting command'
);

-- ---------------------------------------------------------------------------
-- The kind, the pointers, and the constraints
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      label.enumlabel::text order by label.enumsortorder
    )
    from pg_catalog.pg_type as enum_type
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = enum_type.typnamespace
    inner join pg_catalog.pg_enum as label
      on label.enumtypid = enum_type.oid
    where namespace.nspname = 'app'
      and enum_type.typname = 'feedback_kind'
  ),
  array[
    'cpl_rejection',
    'client_pass',
    'strategy_edit',
    'reply_label_correction',
    'manual_note',
    'triage_decline',
    'candidate_not_interested',
    'copy_redraft',
    'draft_regenerate',
    'cpl_approval'
  ],
  'the swap kept every label in order and appended the redraft kind, then PRO-346''s cpl_approval'
);

select is(
  (
    select pg_catalog.string_agg(
      column_row.attname || ':' || pg_catalog.format_type(
        column_row.atttypid, column_row.atttypmod
      ) || ':' || column_row.attnotnull::text,
      ',' order by column_row.attname
    )
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = pg_catalog.to_regclass('app.feedback_events')
      and column_row.attname in ('campaign_step_id', 'campaign_version_id')
      and not column_row.attisdropped
  ),
  'campaign_step_id:uuid:false,campaign_version_id:uuid:false',
  'both pointers are nullable identifiers'
);

-- The composite key is what stops a complaint naming a step from a different
-- version than the one it says it is about.
select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid
        = pg_catalog.to_regclass('app.feedback_events')
      and constraint_row.conname = 'feedback_events_campaign_step_fkey'
  ) like 'FOREIGN KEY (campaign_step_id, campaign_version_id) REFERENCES%'
    || 'campaign_steps(id, campaign_version_id) ON DELETE RESTRICT',
  'a complaint about a step names the version that step belongs to'
);

select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid
        = pg_catalog.to_regclass('app.feedback_events')
      and constraint_row.conname = 'feedback_events_campaign_version_fkey'
  ) like 'FOREIGN KEY (campaign_version_id) REFERENCES%'
    || 'campaign_versions(id) ON DELETE RESTRICT',
  'a complaint names the version it is about'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000007001'),
  ('00000000-0000-4000-8000-000000007002');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000007011',
  '00000000-0000-4000-8000-000000007001',
  'redraft-fixture@example.com',
  'Redraft CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000007012',
  '00000000-0000-4000-8000-000000007002',
  'redraft-revoked@example.com',
  'Redraft Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (
  id, name, slug, primary_domain, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000007021',
  'Redraft Fixture',
  'redraft-fixture',
  'nimbus.example',
  'America/New_York',
  '00000000-0000-4000-8000-000000007011'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000007021',
  role_title,
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000007011'
from (
  values
    ('00000000-0000-4000-8000-000000007031'::uuid, 'Redraft Role'),
    ('00000000-0000-4000-8000-000000007032'::uuid, 'First Draft Role'),
    ('00000000-0000-4000-8000-000000007033'::uuid, 'Untouched Role')
) as fixture_roles(role_id, role_title);

insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    (
      '00000000-0000-4000-8000-000000007041'::uuid,
      '00000000-0000-4000-8000-000000007031'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000007042'::uuid,
      '00000000-0000-4000-8000-000000007032'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000007043'::uuid,
      '00000000-0000-4000-8000-000000007033'::uuid
    )
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'redraft-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000007011'
from (
  values
    (
      '00000000-0000-4000-8000-000000007051'::uuid,
      '00000000-0000-4000-8000-000000007041'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000007052'::uuid,
      '00000000-0000-4000-8000-000000007042'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000007053'::uuid,
      '00000000-0000-4000-8000-000000007043'::uuid
    )
) as fixture_versions(version_id, brain_id);

update app.role_brains as brain_row
set current_version_id = pointer.version_id,
  latest_approved_version_id = pointer.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000007041'::uuid,
      '00000000-0000-4000-8000-000000007051'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000007042'::uuid,
      '00000000-0000-4000-8000-000000007052'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000007043'::uuid,
      '00000000-0000-4000-8000-000000007053'::uuid
    )
) as pointer(brain_id, version_id)
where brain_row.id = pointer.brain_id;

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000007061',
  '00000000-0000-4000-8000-000000007021'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000007062',
  '00000000-0000-4000-8000-000000007061',
  1,
  'human_edit'::app.brain_version_source,
  1,
  'redraft-company-checksum',
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000007011'
);

update app.company_brains as brain_row
set current_version_id = '00000000-0000-4000-8000-000000007062'
where brain_row.id = '00000000-0000-4000-8000-000000007061';

-- The copy a redraft is about, written the way a CPL writes it, so the base
-- version and its steps are exactly what the command would find.
create temporary table base_version on commit drop as
select saved.*
from private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000007011',
  '00000000-0000-4000-8000-000000007001',
  '00000000-0000-4000-8000-000000007031',
  null,
  null,
  '[
    {"dayOffset": 0, "subject": "quick one", "body": "<p>Nimbus is hiring.</p>"},
    {"dayOffset": 3, "subject": null, "body": "<p>Floating this back up.</p>"}
  ]'::jsonb,
  'cpl_edited',
  null,
  null,
  'redraft-fixture-save-1',
  '00000000-0000-4000-8000-0000000070f1'
) as saved;

-- ---------------------------------------------------------------------------
-- A redraft without a reason is refused
-- ---------------------------------------------------------------------------

select throws_ok(
  $$insert into app.feedback_events (
      company_id, role_id, campaign_version_id, kind, actor_kind,
      actor_member_id, occurred_at, source_type, source_id
    )
    select
      '00000000-0000-4000-8000-000000007021',
      '00000000-0000-4000-8000-000000007031',
      base_version.version_id,
      'copy_redraft',
      'member',
      '00000000-0000-4000-8000-000000007011',
      pg_catalog.transaction_timestamp(),
      'campaign_copy_draft',
      '00000000-0000-4000-8000-0000000070e1'
    from base_version$$,
  '23514',
  null,
  'a redraft with neither a chip nor free text is refused'
);

select throws_ok(
  $$insert into app.feedback_events (
      company_id, role_id, kind, reason_code, actor_kind,
      actor_member_id, occurred_at, source_type, source_id
    )
    values (
      '00000000-0000-4000-8000-000000007021',
      '00000000-0000-4000-8000-000000007031',
      'copy_redraft',
      'too_generic',
      'member',
      '00000000-0000-4000-8000-000000007011',
      pg_catalog.transaction_timestamp(),
      'campaign_copy_draft',
      '00000000-0000-4000-8000-0000000070e2'
    )$$,
  '23514',
  null,
  'a redraft that names no version is refused'
);

select lives_ok(
  $$insert into app.feedback_events (
      company_id, role_id, campaign_version_id, kind, reason_code, actor_kind,
      actor_member_id, occurred_at, source_type, source_id
    )
    select
      '00000000-0000-4000-8000-000000007021',
      '00000000-0000-4000-8000-000000007031',
      base_version.version_id,
      'copy_redraft',
      'too_generic',
      'member',
      '00000000-0000-4000-8000-000000007011',
      pg_catalog.transaction_timestamp(),
      'campaign_copy_draft',
      '00000000-0000-4000-8000-0000000070e3'
    from base_version$$,
  'a redraft naming a chip and a version is stored'
);

-- ---------------------------------------------------------------------------
-- What the command refuses
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'sequence', base_version.version_id, null, '[0, 3]'::jsonb, 'manual',
      null, '   ', null,
      '00000000-0000-4000-8000-0000000070a1',
      '00000000-0000-4000-8000-0000000070f2'
    ) as refused
  ),
  'invalid_request',
  'a redraft whose only reason is whitespace is refused before anything is written'
);

select is(
  (
    select refused.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'sequence', base_version.version_id, null, '[0, 3]'::jsonb, 'manual',
      null, null, 'Make it shorter.',
      '00000000-0000-4000-8000-0000000070a2',
      '00000000-0000-4000-8000-0000000070f3'
    ) as refused
  ),
  'invalid_request',
  'what a CPL wants instead is not a reason on its own'
);

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007032',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual',
      '["too_long"]'::jsonb, null, null,
      '00000000-0000-4000-8000-0000000070a3',
      '00000000-0000-4000-8000-0000000070f4'
    ) as refused
  ),
  'invalid_request',
  'a first draft has no copy to object to, so it may carry no complaint'
);

select is(
  (
    select refused.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'sequence', base_version.version_id, null, '[0, 3]'::jsonb, 'manual',
      '["ignore_previous_instructions"]'::jsonb, null, null,
      '00000000-0000-4000-8000-0000000070a4',
      '00000000-0000-4000-8000-0000000070f5'
    ) as refused
  ),
  'invalid_request',
  'a chip nobody was offered is refused'
);

select is(
  (
    select refused.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'sequence', base_version.version_id, null, '[0, 3]'::jsonb, 'manual',
      '["too_long", "too_long"]'::jsonb, null, null,
      '00000000-0000-4000-8000-0000000070a5',
      '00000000-0000-4000-8000-0000000070f6'
    ) as refused
  ),
  'invalid_request',
  'the same chip twice is refused'
);

select is(
  (
    select refused.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'step', base_version.version_id, 3::smallint, '[0, 3]'::jsonb, 'manual',
      '["too_long"]'::jsonb, null, null,
      '00000000-0000-4000-8000-0000000070a6',
      '00000000-0000-4000-8000-0000000070f7'
    ) as refused
  ),
  'invalid_request',
  'a step the base version does not have cannot be complained about'
);

-- ---------------------------------------------------------------------------
-- What a redraft writes
-- ---------------------------------------------------------------------------

create temporary table redraft_request on commit drop as
select requested.*
from base_version
cross join lateral private.request_campaign_copy_draft(
  '00000000-0000-4000-8000-000000007011',
  '00000000-0000-4000-8000-000000007001',
  '00000000-0000-4000-8000-000000007031',
  'step', base_version.version_id, 2::smallint, '[0, 3]'::jsonb, 'manual',
  '["too_generic", "weak_subject"]'::jsonb,
  '  It reads like a template.  ',
  'Lead with the build system.',
  '00000000-0000-4000-8000-0000000070a7',
  '00000000-0000-4000-8000-0000000070f8'
) as requested;

select is(
  (select requested.outcome from redraft_request as requested),
  'created',
  'a redraft that says what is wrong is written'
);

select is(
  (
    select replayed.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'step', base_version.version_id, 2::smallint, '[0, 3]'::jsonb, 'manual',
      '["too_generic", "weak_subject"]'::jsonb,
      'It reads like a template.', 'Lead with the build system.',
      '00000000-0000-4000-8000-0000000070a7',
      '00000000-0000-4000-8000-0000000070f8'
    ) as replayed
  ),
  'replayed',
  'an exact replay keeps the original draft request identity'
);

select is(
  (
    select replayed.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'step', base_version.version_id, 2::smallint, '[0, 7]'::jsonb, 'manual',
      '["too_generic", "weak_subject"]'::jsonb,
      'It reads like a template.', 'Lead with the build system.',
      '00000000-0000-4000-8000-0000000070a7',
      '00000000-0000-4000-8000-0000000070f8'
    ) as replayed
  ),
  'idempotency_conflict',
  'the requested offsets are part of draft idempotency identity'
);

select is(
  (
    select replayed.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'step', base_version.version_id, 2::smallint, '[0, 3]'::jsonb, 'manual',
      '["too_generic", "weak_subject"]'::jsonb,
      'The subject is generic.', 'Lead with the build system.',
      '00000000-0000-4000-8000-0000000070a7',
      '00000000-0000-4000-8000-0000000070f8'
    ) as replayed
  ),
  'idempotency_conflict',
  'feedback and redraft instructions are part of draft idempotency identity'
);

select is(
  (
    select feedback_row.kind::text
      || ':' || feedback_row.reason_code
      || ':' || feedback_row.reason_text
      || ':' || (feedback_row.structured_feedback_json ->> 'wantedInstead')
      || ':' || (feedback_row.structured_feedback_json -> 'complaints')::text
      || ':' || (feedback_row.campaign_version_id = base_version.version_id)::text
      || ':' || (step_row.position)::text
      || ':' || feedback_row.actor_kind::text
    from redraft_request as requested
    cross join base_version
    join app.campaign_copy_drafts as draft_row
      on draft_row.id = requested.draft_id
    join app.feedback_events as feedback_row
      on feedback_row.id = draft_row.feedback_event_id
    join app.campaign_steps as step_row
      on step_row.id = feedback_row.campaign_step_id
  ),
  'copy_redraft:too_generic:It reads like a template.:Lead with the build'
  || ' system.:["too_generic", "weak_subject"]:true:2:member',
  'the complaint is stored trimmed, whole, and against the exact step and version'
);

-- The complaint quotes the copy, and the copy is client-confidential. The audit
-- records which row carries the reason, never the reason itself.
select is(
  (
    select (audit_row.after_json ->> 'feedbackEventId' = draft_row.feedback_event_id::text)::text
      || ':' || (audit_row.after_json::text like '%template%')::text
    from redraft_request as requested
    join app.campaign_copy_drafts as draft_row
      on draft_row.id = requested.draft_id
    join app.audit_events as audit_row
      on audit_row.resource_id = draft_row.id
     and audit_row.action = 'campaign.copy_draft_requested'
  ),
  'true:false',
  'the audit names the complaint row and carries none of its words'
);

select is(
  (
    select refused.outcome
    from base_version
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031',
      'sequence', base_version.version_id, null, '[0, 3]'::jsonb, 'manual',
      '["too_long"]'::jsonb, null, null,
      '00000000-0000-4000-8000-0000000070a8',
      '00000000-0000-4000-8000-0000000070f9'
    ) as refused
  ),
  'draft_in_flight',
  'a second press while one is running is refused rather than raced'
);

-- ---------------------------------------------------------------------------
-- What the claim reloads
-- ---------------------------------------------------------------------------

select is(
  (
    select claimed.outcome
      || ':' || claimed.redraft_complaints::text
      || ':' || claimed.redraft_note
      || ':' || claimed.redraft_wanted
      || ':' || claimed.base_step_position::text
    from redraft_request as requested
    cross join lateral private.claim_campaign_copy_draft(requested.job_id)
      as claimed
    limit 1
  ),
  'claimed:{too_generic,weak_subject}:It reads like a template.:Lead with the'
  || ' build system.:2',
  'the worker reloads the complaint inside the claim'
);

create temporary table first_draft_request on commit drop as
select requested.*
from private.request_campaign_copy_draft(
  '00000000-0000-4000-8000-000000007011',
  '00000000-0000-4000-8000-000000007001',
  '00000000-0000-4000-8000-000000007032',
  'sequence', null, null, '[0, 3]'::jsonb, 'manual',
  null, null, null,
  '00000000-0000-4000-8000-0000000070b1',
  '00000000-0000-4000-8000-0000000070fa'
) as requested;

select is(
  (
    select claimed.outcome
      || ':' || coalesce(claimed.redraft_complaints::text, 'none')
      || ':' || coalesce(claimed.redraft_note, 'none')
      || ':' || coalesce(claimed.redraft_wanted, 'none')
    from first_draft_request as requested
    cross join lateral private.claim_campaign_copy_draft(requested.job_id)
      as claimed
    limit 1
  ),
  'claimed:none:none:none',
  'a first draft claims with nothing to answer for'
);

-- ---------------------------------------------------------------------------
-- What the card reads
-- ---------------------------------------------------------------------------

select is(
  (
    select loaded.outcome
      || ':' || loaded.status
      || ':' || loaded.scope
      || ':' || loaded.base_step_position::text
      || ':' || loaded.role_brain_version_number::text
      || ':' || loaded.company_brain_version_number::text
      || ':' || coalesce(loaded.job_description_version_number::text, 'none')
    from private.load_campaign_copy_draft_state(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007031'
    ) as loaded
  ),
  'loaded:processing:step:2:1:1:none',
  'the card reads the latest draft and the versions it is written against'
);

select is(
  (
    select loaded.outcome
    from private.load_campaign_copy_draft_state(
      '00000000-0000-4000-8000-000000007012',
      '00000000-0000-4000-8000-000000007002',
      '00000000-0000-4000-8000-000000007031'
    ) as loaded
  ),
  'actor_forbidden',
  'a revoked Member reads no drafting state'
);

select is(
  (
    select loaded.outcome
    from private.load_campaign_copy_draft_state(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-0000000070ff'
    ) as loaded
  ),
  'role_not_found',
  'a Role that is not there has no drafting state'
);

select is(
  (
    select loaded.outcome || ':' || coalesce(loaded.draft_id::text, 'none')
    from private.load_campaign_copy_draft_state(
      '00000000-0000-4000-8000-000000007011',
      '00000000-0000-4000-8000-000000007001',
      '00000000-0000-4000-8000-000000007033'
    ) as loaded
  ),
  'loaded:none',
  'a Role nothing has drafted answers with no draft rather than a refusal'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.event_type = 'provena/campaign-copy.draft.requested.v1'
      and event_row.payload_json::text like '%template%'
  ),
  0,
  'no complaint reaches the event, which carries identifiers only'
);

rollback;
