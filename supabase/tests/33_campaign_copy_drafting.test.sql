-- An agent drafts a Role's sequence. Every outcome the five commands
-- distinguish is asserted here, and every shape the draft row may not take is
-- asserted twice -- once through the command, which names the refusal, and once
-- through a direct insert, which is what a hand-crafted request would reach.
begin;

select plan(76);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904130000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'campaign copy drafting records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The functions this migration installs
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      pg_catalog.to_regprocedure(
        'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
        || 'jsonb,text,jsonb,text,text,uuid,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.save_campaign_sequence(uuid,uuid,uuid,bigint,uuid,jsonb,text,'
        || 'uuid,jsonb,text,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)'
      )
    )
      and function_row.prosrc like '%pg_advisory_xact_lock%'
      and function_row.prosrc like '%campaign-role:%'
  ),
  3,
  'approval, first save and first draft creation serialize on the same Role lock'
);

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
        'private.complete_campaign_copy_draft(uuid,uuid,uuid,jsonb,jsonb,jsonb,'
        || 'integer,integer,bigint)'
      ),
      pg_catalog.to_regprocedure(
        'private.dead_letter_campaign_copy_draft(uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.fail_campaign_copy_draft(uuid,uuid,uuid,text,boolean)'
      ),
      pg_catalog.to_regprocedure(
        'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
        || 'jsonb,text,jsonb,text,text,uuid,uuid)'
      )
    )
  ),
  array[
    'claim_campaign_copy_draft:provena_migrator:true:search_path=""',
    'complete_campaign_copy_draft:provena_migrator:true:search_path=""',
    'dead_letter_campaign_copy_draft:provena_migrator:true:search_path=""',
    'fail_campaign_copy_draft:provena_migrator:true:search_path=""',
    'request_campaign_copy_draft:provena_migrator:true:search_path=""'
  ]::text[],
  'every new function is migrator-owned, definer, with an empty search path'
);

-- Asking for a draft is a CPL action; running one is the worker's. Neither
-- identity may reach the other's half.
select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
    || 'jsonb,text,jsonb,text,text,uuid,uuid)',
    'EXECUTE'
  ),
  'the web runtime may ask for a draft'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.claim_campaign_copy_draft(uuid)',
        'private.complete_campaign_copy_draft(uuid,uuid,uuid,jsonb,jsonb,jsonb,'
        || 'integer,integer,bigint)',
        'private.dead_letter_campaign_copy_draft(uuid)',
        'private.fail_campaign_copy_draft(uuid,uuid,uuid,text,boolean)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_worker', signatures.signature, 'EXECUTE'
    )
  ),
  4,
  'the worker runtime runs the claim, completion, failure and dead-letter'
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
        'private.complete_campaign_copy_draft(uuid,uuid,uuid,jsonb,jsonb,jsonb,'
        || 'integer,integer,bigint)',
        'private.dead_letter_campaign_copy_draft(uuid)',
        'private.fail_campaign_copy_draft(uuid,uuid,uuid,text,boolean)',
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

select ok(
  pg_catalog.has_function_privilege(
    'provena_web', 'private.claim_campaign_copy_draft(uuid)', 'EXECUTE'
  ) is false,
  'the web runtime cannot claim a draft'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.request_campaign_copy_draft(uuid,uuid,uuid,text,uuid,smallint,'
    || 'jsonb,text,jsonb,text,text,uuid,uuid)',
    'EXECUTE'
  ) is false,
  'the worker cannot ask for a draft on a Member''s behalf'
);

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

select ok(
  (
    select relation.relrowsecurity
    from pg_catalog.pg_class as relation
    where relation.oid = pg_catalog.to_regclass('app.campaign_copy_drafts')
  ),
  'row-level security is enabled on the draft table'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_worker'
      ]
    ) as role_names(role_name)
    where pg_catalog.has_table_privilege(
      role_names.role_name, 'app.campaign_copy_drafts', 'SELECT'
    )
  ),
  'no runtime identity reads the draft table directly'
);

select ok(
  pg_catalog.has_table_privilege(
    'provena_backup', 'app.campaign_copy_drafts', 'SELECT'
  )
  and exists (
    select 1
    from pg_catalog.pg_policy as policy
    where policy.polrelid = pg_catalog.to_regclass('app.campaign_copy_drafts')
      and policy.polname = 'campaign_copy_drafts_backup_select'
  ),
  'the backup group exports the draft table through a read-all policy'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_index as index_row
    inner join pg_catalog.pg_attribute as indexed_column
      on indexed_column.attrelid = index_row.indrelid
      and indexed_column.attnum = index_row.indkey[0]
    inner join pg_catalog.pg_attrdef as generation_row
      on generation_row.adrelid = indexed_column.attrelid
      and generation_row.adnum = indexed_column.attnum
    where index_row.indexrelid
        = pg_catalog.to_regclass('app.campaign_copy_drafts_one_active_key')
      and index_row.indisunique
      and index_row.indnatts = 1
      and indexed_column.attname = 'active_campaign_id'
      and indexed_column.attgenerated::text = 's'
      and pg_catalog.pg_get_expr(
        generation_row.adbin, generation_row.adrelid
      ) like '%campaign_id%'
      and pg_catalog.pg_get_expr(
        generation_row.adbin, generation_row.adrelid
      ) like '%pending%'
      and pg_catalog.pg_get_expr(
        generation_row.adbin, generation_row.adrelid
      ) like '%processing%'
  ),
  'one draft per campaign may be in flight, by unique index over the '
    || 'generated in-flight column'
);

select is(
  (
    select prompt_row.provider || ':' || prompt_row.model_default
      || ':' || (prompt_row.output_schema_json -> 'properties' -> 'steps'
        ->> 'maxItems')
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'campaign_copy_generation'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ),
  'openai:gpt-5.6-luna:3',
  'exactly one active prompt version carries the reviewed model and schema'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000006001'),
  ('00000000-0000-4000-8000-000000006002');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000006011',
  '00000000-0000-4000-8000-000000006001',
  'drafting-fixture@example.com',
  'Drafting CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000006012',
  '00000000-0000-4000-8000-000000006002',
  'drafting-revoked@example.com',
  'Drafting Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (
  id, name, slug, primary_domain, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000006021',
  'Drafting Fixture',
  'drafting-fixture',
  'warp.example',
  'America/New_York',
  '00000000-0000-4000-8000-000000006011'
);

-- One Role per state the request command distinguishes, so no assertion has to
-- undo another one's setup.
insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000006021',
  role_title,
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000006011'
from (
  values
    ('00000000-0000-4000-8000-000000006031'::uuid, 'Drafting Role'),
    ('00000000-0000-4000-8000-000000006032'::uuid, 'Unapproved Role'),
    ('00000000-0000-4000-8000-000000006033'::uuid, 'Launched Role'),
    ('00000000-0000-4000-8000-000000006034'::uuid, 'No Company Brain Role')
) as fixture_roles(role_id, role_title);

insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    (
      '00000000-0000-4000-8000-000000006041'::uuid,
      '00000000-0000-4000-8000-000000006031'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006042'::uuid,
      '00000000-0000-4000-8000-000000006032'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006043'::uuid,
      '00000000-0000-4000-8000-000000006033'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006044'::uuid,
      '00000000-0000-4000-8000-000000006034'::uuid
    )
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'drafting-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000006011'
from (
  values
    (
      '00000000-0000-4000-8000-000000006051'::uuid,
      '00000000-0000-4000-8000-000000006041'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006053'::uuid,
      '00000000-0000-4000-8000-000000006043'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006054'::uuid,
      '00000000-0000-4000-8000-000000006044'::uuid
    )
) as fixture_versions(version_id, brain_id);

-- The Unapproved Role's Brain has a version nobody approved, which is the one
-- state the approval refusal is about.
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000006052',
  '00000000-0000-4000-8000-000000006042',
  1,
  'human_edit'::app.brain_version_source,
  1,
  'drafting-fixture-checksum',
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000006011'
);

update app.role_brains as brain_row
set current_version_id = pointer.version_id,
  latest_approved_version_id = pointer.approved_id
from (
  values
    (
      '00000000-0000-4000-8000-000000006041'::uuid,
      '00000000-0000-4000-8000-000000006051'::uuid,
      '00000000-0000-4000-8000-000000006051'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006042'::uuid,
      '00000000-0000-4000-8000-000000006052'::uuid,
      null::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006043'::uuid,
      '00000000-0000-4000-8000-000000006053'::uuid,
      '00000000-0000-4000-8000-000000006053'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000006044'::uuid,
      '00000000-0000-4000-8000-000000006054'::uuid,
      '00000000-0000-4000-8000-000000006054'::uuid
    )
) as pointer(brain_id, version_id, approved_id)
where brain_row.id = pointer.brain_id;

-- The items the claim reloads and the grounding validator judges against.
insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind
)
values
  (
    '00000000-0000-4000-8000-000000006061',
    '00000000-0000-4000-8000-000000006051',
    'must-have-1', 'must_have', 'Owns a build system end to end', 0,
    'ai_extracted'
  ),
  (
    '00000000-0000-4000-8000-000000006062',
    '00000000-0000-4000-8000-000000006051',
    'anti-pattern-1', 'anti_pattern', 'Agency-only background', 0,
    'ai_extracted'
  ),
  (
    '00000000-0000-4000-8000-000000006063',
    '00000000-0000-4000-8000-000000006051',
    'salary-1', 'salary_band', '220,000 to 260,000 USD', 0, 'ai_extracted'
  );

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000006071',
  '00000000-0000-4000-8000-000000006021'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000006072',
  '00000000-0000-4000-8000-000000006071',
  1,
  'human_edit'::app.brain_version_source,
  1,
  'drafting-company-checksum',
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000006011'
);

insert into app.company_brain_items (
  id, company_brain_version_id, section, display_text, ordinal
)
values (
  '00000000-0000-4000-8000-000000006073',
  '00000000-0000-4000-8000-000000006072',
  'what_they_do',
  'Builds developer tooling.',
  0
);

update app.company_brains as brain_row
set current_version_id = '00000000-0000-4000-8000-000000006072'
where brain_row.id = '00000000-0000-4000-8000-000000006071';

insert into app.job_description_versions (
  id, role_id, version_number, source_kind, source_url, effective_text,
  fetch_status, fetched_at, content_checksum, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000006081',
  '00000000-0000-4000-8000-000000006031',
  1,
  'url',
  'https://warp.example/careers',
  'Warp is hiring a Staff Platform Engineer.',
  'succeeded'::app.work_status,
  pg_catalog.transaction_timestamp(),
  'drafting-jd-checksum',
  '00000000-0000-4000-8000-000000006011'
);

update app.roles as role_row
set current_job_description_id = '00000000-0000-4000-8000-000000006081'
where role_row.id = '00000000-0000-4000-8000-000000006031';

-- The Launched Role's campaign is sending, so its copy is settled.
insert into app.campaigns (
  id, company_id, role_id, status, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000006091',
  '00000000-0000-4000-8000-000000006021',
  '00000000-0000-4000-8000-000000006033',
  'draft'::app.campaign_status,
  '00000000-0000-4000-8000-000000006011'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values (
  '00000000-0000-4000-8000-000000006092',
  '00000000-0000-4000-8000-000000006091',
  '00000000-0000-4000-8000-000000006021',
  1,
  1,
  '00000000-0000-4000-8000-000000006011',
  'cpl_edited',
  private.campaign_sequence_content_hash('[]'::jsonb)
);

-- `campaigns_launch_requires_client_review_check` demands that a launched or
-- paused campaign carries a client-review pointer equal to the launched
-- version, so the attestation is set in the same statement rather than left
-- null. A launched campaign nobody reviewed is a state the table forbids.
update app.campaigns as campaign_row
set status = 'launched'::app.campaign_status,
  current_version_id = '00000000-0000-4000-8000-000000006092',
  launched_version_id = '00000000-0000-4000-8000-000000006092',
  launched_at = pg_catalog.transaction_timestamp(),
  client_reviewed_version_id = '00000000-0000-4000-8000-000000006092',
  client_reviewed_by_member_id = '00000000-0000-4000-8000-000000006011',
  client_reviewed_at = pg_catalog.transaction_timestamp()
where campaign_row.id = '00000000-0000-4000-8000-000000006091';

-- ---------------------------------------------------------------------------
-- Who may ask for a draft, and against what
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006012',
      '00000000-0000-4000-8000-000000006002',
      '00000000-0000-4000-8000-000000006031',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060a1',
      '00000000-0000-4000-8000-0000000060f1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot ask for a draft'
);

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-0000000060ff',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060a2',
      '00000000-0000-4000-8000-0000000060f2'
    ) as refused
  ),
  'role_not_found',
  'a Role that is not there cannot be drafted for'
);

-- PRD V1-OUT-27. Nothing is written against a Brain nobody approved.
select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006032',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060a3',
      '00000000-0000-4000-8000-0000000060f3'
    ) as refused
  ),
  'role_brain_not_approved',
  'an unapproved Role Brain shuts the door rather than the tab'
);

-- PRD E5. A Company whose Brain is still being researched waits rather than
-- getting a thin draft.
update app.company_brains as brain_row
set current_version_id = null
where brain_row.id = '00000000-0000-4000-8000-000000006071';

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006031',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060a4',
      '00000000-0000-4000-8000-0000000060f4'
    ) as refused
  ),
  'company_brain_pending',
  'a Company Brain with no current version blocks drafting with a wait'
);

update app.company_brains as brain_row
set current_version_id = '00000000-0000-4000-8000-000000006072'
where brain_row.id = '00000000-0000-4000-8000-000000006071';

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006033',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060a5',
      '00000000-0000-4000-8000-0000000060f5'
    ) as refused
  ),
  'campaign_locked',
  'a launched campaign is sending, so its copy is settled'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        -- No day zero, so the sequence would start after the candidate was
        -- surfaced.
        '[3, 7]'::jsonb,
        -- One step is not a sequence, and four is more than one may hold.
        '[0]'::jsonb,
        '[0, 3, 7, 10]'::jsonb,
        -- Two emails on the same day have no order.
        '[0, 0]'::jsonb,
        -- Past the fortnight a sequence stops being a note.
        '[0, 21]'::jsonb,
        -- A day that is not a whole number of days.
        '[0, 3.5]'::jsonb,
        -- Not an array at all.
        '{"first": 0}'::jsonb
      ]
    ) as offsets(requested)
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006031',
      'sequence', null, null, offsets.requested, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060a6',
      '00000000-0000-4000-8000-0000000060f6'
    ) as refused
    where refused.outcome = 'invalid_request'
  ),
  7,
  'every day-offset set a sequence may not take is refused'
);

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006031',
      'step', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060a7',
      '00000000-0000-4000-8000-0000000060f7'
    ) as refused
  ),
  'invalid_request',
  'a step redraft that names no step is refused'
);

-- ---------------------------------------------------------------------------
-- A draft is asked for
-- ---------------------------------------------------------------------------

create temporary table requested_draft on commit drop as
select *
from private.request_campaign_copy_draft(
  '00000000-0000-4000-8000-000000006011',
  '00000000-0000-4000-8000-000000006001',
  '00000000-0000-4000-8000-000000006031',
  'sequence', (select campaign_row.current_version_id from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000006031'),
  null, '[0, 3]'::jsonb, 'manual', null, null, null,
  '00000000-0000-4000-8000-0000000060b1',
  '00000000-0000-4000-8000-0000000060f8'
) as created;

select is(
  (select created.outcome from requested_draft as created),
  'created',
  'an active Member asks for a draft on an approved Role'
);

select is(
  (
    select draft_row.status
      || ':' || draft_row.scope
      || ':' || draft_row.trigger_kind
      || ':' || draft_row.requested_step_count::text
      || ':' || draft_row.requested_day_offsets::text
      || ':' || draft_row.role_brain_version_id::text
      || ':' || draft_row.company_brain_version_id::text
      || ':' || draft_row.job_description_version_id::text
      || ':' || coalesce(draft_row.error_code, 'none')
      || ':' || coalesce(draft_row.produced_version_id::text, 'none')
    from app.campaign_copy_drafts as draft_row
    join requested_draft as created on created.draft_id = draft_row.id
  ),
  'pending:sequence:manual:2:{0,3}'
  || ':00000000-0000-4000-8000-000000006051'
  || ':00000000-0000-4000-8000-000000006072'
  || ':00000000-0000-4000-8000-000000006081:none:none',
  'the draft records what was asked for and the exact sources it will read'
);

select is(
  (
    select job_row.job_type || ':' || job_row.workload_lane
      || ':' || job_row.subject_type || ':' || job_row.status::text
      || ':' || run_row.capability || ':' || run_row.status::text
      || ':' || (
        select pg_catalog.count(*)::text
        from app.ai_run_sources as source_row
        where source_row.ai_run_id = run_row.id
      )
    from requested_draft as created
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.ai_runs as run_row on run_row.id = created.ai_run_id
  ),
  'draft-campaign-copy-v1:bulk:campaign_copy_draft:pending'
  || ':campaign_copy_generation:pending:3',
  'the job run, the AI run and its three sources are written with the draft'
);

-- The contract is categorical: an event carries identifiers only. The days the
-- CPL chose are on the draft row and are reloaded in the claim.
select is(
  (
    select event_row.event_type
      || ':' || (event_row.payload_json ->> 'recordId')
      || ':' || (
        select pg_catalog.string_agg(key_name, ',' order by key_name)
        from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_name
      )
    from requested_draft as created
    join app.outbox_events as event_row
      on event_row.id = created.outbox_event_id
  ),
  'provena/campaign-copy.draft.requested.v1:'
  || (select created.job_id::text from requested_draft as created)
  || ':candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,'
  || 'roleId,schemaVersion',
  'the event carries the job identifier and nothing the claim can reload'
);

select is(
  (
    select audit_row.action || ':' || audit_row.actor_kind::text
      || ':' || (audit_row.after_json ->> 'requestedStepCount')
    from requested_draft as created
    join app.audit_events as audit_row
      on audit_row.resource_id = created.draft_id
    where audit_row.action = 'campaign.copy_draft_requested'
  ),
  'campaign.copy_draft_requested:member:2',
  'the audit records who asked and against what, and never the copy'
);

select is(
  (
    select replayed.outcome || ':' || (replayed.draft_id = created.draft_id)::text
      || ':' || replayed.was_replayed::text
    from requested_draft as created
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006031',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060b1',
      '00000000-0000-4000-8000-0000000060f8'
    ) as replayed
  ),
  'replayed:true:true',
  'a reused idempotency key answers with the draft it already created'
);

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006031',
      'sequence', null, null, '[0, 3]'::jsonb, 'manual', null, null, null,
      '00000000-0000-4000-8000-0000000060b2',
      '00000000-0000-4000-8000-0000000060f9'
    ) as refused
  ),
  'draft_in_flight',
  'a second press while one draft is running is refused, not raced'
);

-- ---------------------------------------------------------------------------
-- Claiming
-- ---------------------------------------------------------------------------

select is(
  (
    select claimed.outcome
    from private.claim_campaign_copy_draft(
      '00000000-0000-4000-8000-0000000060fe'
    ) as claimed
  ),
  'not_found',
  'a job that is not there cannot be claimed'
);

create temporary table claimed_draft on commit drop as
select claimed.*
from requested_draft as created
cross join lateral private.claim_campaign_copy_draft(created.job_id) as claimed;

select is(
  (
    select claimed.outcome
      || ':' || claimed.scope
      || ':' || claimed.requested_day_offsets::text
      || ':' || claimed.role_title
      || ':' || claimed.company_name
      || ':' || claimed.company_domain
      || ':' || claimed.job_description_source_url
      || ':' || claimed.schema_version::text
    from claimed_draft as claimed
    limit 1
  ),
  'claimed:sequence:{0,3}:Drafting Role:Drafting Fixture:warp.example'
  || ':https://warp.example/careers:1',
  'the claim reloads the requested days and the identity the prompt names'
);

select is(
  (
    select pg_catalog.string_agg(
      claimed.source_kind || '/' || claimed.source_section
      || '=' || claimed.source_text,
      '|' order by claimed.source_kind, claimed.source_section
    )
    from claimed_draft as claimed
  ),
  'company_brain/what_they_do=Builds developer tooling.'
  || '|role_brain/anti_pattern=Agency-only background'
  || '|role_brain/must_have=Owns a build system end to end'
  || '|role_brain/salary_band=220,000 to 260,000 USD',
  'the claim reloads both Brains'' items as the source lines the prompt quotes'
);

select is(
  (
    select job_row.status::text || ':' || run_row.status::text
      || ':' || draft_row.status
    from requested_draft as created
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.ai_runs as run_row on run_row.id = created.ai_run_id
    join app.campaign_copy_drafts as draft_row on draft_row.id = created.draft_id
  ),
  'processing:processing:processing',
  'the claim moves the job, the AI run and the draft to processing together'
);

select is(
  (
    select claimed.outcome
    from requested_draft as created
    cross join lateral private.claim_campaign_copy_draft(created.job_id)
      as claimed
  ),
  'busy',
  'a second claim cannot overlap the active lease'
);

-- ---------------------------------------------------------------------------
-- Failing
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $fail$select private.fail_campaign_copy_draft(%L::uuid, %L::uuid, %L::uuid,
      'not_a_registered_code', false)$fail$,
    (select created.job_id from requested_draft as created),
    (select created.ai_run_id from requested_draft as created),
    (select claimed.claim_token from claimed_draft as claimed limit 1)
  ),
  '22023',
  'Campaign copy failure input is invalid.',
  'a code outside the allow-list is refused rather than stored'
);

select throws_ok(
  format(
    $fail$select private.fail_campaign_copy_draft(%L::uuid, %L::uuid, %L::uuid,
      'workflow_retries_exhausted', false)$fail$,
    (select created.job_id from requested_draft as created),
    (select created.ai_run_id from requested_draft as created),
    (select claimed.claim_token from claimed_draft as claimed limit 1)
  ),
  '22023',
  'Campaign copy failure input is invalid.',
  'the dead-letter code belongs to the workflow and no attempt may record it'
);

select is(
  (
    select failed.outcome
    from requested_draft as created
    cross join lateral private.fail_campaign_copy_draft(
      created.job_id, created.ai_run_id,
      (select claimed.claim_token from claimed_draft as claimed limit 1),
      'provider_timeout', true
    ) as failed
  ),
  'failed',
  'a retryable failure is recorded'
);

select is(
  (
    select job_row.status::text || ':' || coalesce(job_row.error_code, 'none')
      || ':' || draft_row.status
      || ':' || coalesce(draft_row.error_code, 'none')
    from requested_draft as created
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.campaign_copy_drafts as draft_row on draft_row.id = created.draft_id
  ),
  'pending:provider_timeout:processing:none',
  'a retryable attempt returns the job to pending and leaves the draft in flight'
);

-- The next attempt claims it again, and this one is refused terminally.
select is(
  (
    select claimed.outcome
    from requested_draft as created
    cross join lateral private.claim_campaign_copy_draft(created.job_id)
      as claimed
    limit 1
  ),
  'claimed',
  'the next attempt claims the same draft'
);

select is(
  (
    select failed.outcome
    from requested_draft as created
    cross join lateral private.fail_campaign_copy_draft(
      created.job_id, created.ai_run_id,
      (select job_row.claim_token from app.job_runs as job_row
        where job_row.id = created.job_id),
      'campaign_copy_grounding_invalid', false
    ) as failed
  ),
  'failed',
  'a grounding refusal is recorded terminally'
);

select is(
  (
    select job_row.status::text || ':' || draft_row.status
      || ':' || draft_row.error_code
      || ':' || coalesce(draft_row.produced_version_id::text, 'none')
      || ':' || (draft_row.completed_at is not null)::text
    from requested_draft as created
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.campaign_copy_drafts as draft_row on draft_row.id = created.draft_id
  ),
  'failed:failed:campaign_copy_grounding_invalid:none:true',
  'failed grounding persists no version and names why'
);

select is(
  (
    select replayed.outcome
    from requested_draft as created
    cross join lateral private.fail_campaign_copy_draft(
      created.job_id, created.ai_run_id, null, 'provider_refused', false
    ) as replayed
  ),
  'not_found',
  'a settled draft cannot be failed without its expired claim token'
);

-- ---------------------------------------------------------------------------
-- Completing
-- ---------------------------------------------------------------------------

create temporary table second_draft on commit drop as
select *
from private.request_campaign_copy_draft(
  '00000000-0000-4000-8000-000000006011',
  '00000000-0000-4000-8000-000000006001',
  '00000000-0000-4000-8000-000000006031',
  'sequence', null, null, '[0, 3]'::jsonb, 'auto', null, null, null,
  '00000000-0000-4000-8000-0000000060b3',
  '00000000-0000-4000-8000-0000000060fa'
) as created;

select is(
  (select created.outcome from second_draft as created),
  'created',
  'a settled draft leaves the campaign free to be drafted again'
);

select is(
  (
    select claimed.outcome
    from second_draft as created
    cross join lateral private.claim_campaign_copy_draft(created.job_id)
      as claimed
    limit 1
  ),
  'claimed',
  'the second draft is claimed'
);

create temporary table completed_draft on commit drop as
select completed.*
from second_draft as created
cross join lateral private.complete_campaign_copy_draft(
  created.job_id,
  created.ai_run_id,
  (select job_row.claim_token from app.job_runs as job_row
    where job_row.id = created.job_id),
  '[{"dayOffset":0,"subject":"A role at Warp","body":"<p>Opening.</p>",
     "variables":[]},
    {"dayOffset":3,"subject":null,"body":"<p>Following up.</p>",
     "variables":[]}]'::jsonb,
  '[{"stepNumber":1,"text":"Synthetic Ventures"}]'::jsonb,
  '{"steps":[]}'::jsonb,
  120, 240, 6
) as completed;

select is(
  (
    select completed.outcome || ':' || completed.version_number::text
      || ':' || completed.step_count::text
    from completed_draft as completed
  ),
  'completed:1:2',
  'the completion appends the campaign''s first version with both steps'
);

select is(
  (
    select version_row.origin
      || ':' || version_row.role_brain_version_id::text
      || ':' || version_row.company_brain_version_id::text
      || ':' || version_row.job_description_version_id::text
      || ':' || (version_row.ai_run_id = created.ai_run_id)::text
      || ':' || (version_row.content_hash = private.campaign_sequence_content_hash(
        '[{"dayOffset":0,"subject":"A role at Warp","body":"<p>Opening.</p>"},
          {"dayOffset":3,"body":"<p>Following up.</p>"}]'::jsonb
      ))::text
    from completed_draft as completed
    cross join second_draft as created
    join app.campaign_versions as version_row
      on version_row.id = completed.version_id
  ),
  'agent_drafted:00000000-0000-4000-8000-000000006051'
  || ':00000000-0000-4000-8000-000000006072'
  || ':00000000-0000-4000-8000-000000006081:true:true',
  'the version records the agent as its author and the sources it was written against'
);

select is(
  (
    select pg_catalog.string_agg(
      step_row.position::text || '/' || step_row.day_offset::text
      || '/' || coalesce(step_row.subject_template, 'none'),
      '|' order by step_row.position
    )
    from completed_draft as completed
    join app.campaign_steps as step_row
      on step_row.campaign_version_id = completed.version_id
  ),
  '1/0/A role at Warp|2/3/none',
  'position is the rank by day offset and only the first step carries a subject'
);

select is(
  (
    select campaign_row.current_version_id::text
      || ':' || draft_row.status
      || ':' || draft_row.produced_version_id::text
      || ':' || draft_row.unverified_spans_json::text
      || ':' || job_row.status::text || ':' || run_row.status::text
    from completed_draft as completed
    cross join second_draft as created
    join app.campaign_copy_drafts as draft_row on draft_row.id = created.draft_id
    join app.campaigns as campaign_row on campaign_row.id = draft_row.campaign_id
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.ai_runs as run_row on run_row.id = created.ai_run_id
  ),
  (select completed.version_id::text from completed_draft as completed)
  || ':succeeded:'
  || (select completed.version_id::text from completed_draft as completed)
  || ':[{"text": "Synthetic Ventures", "stepNumber": 1}]:succeeded:succeeded',
  'the campaign points at the new version and the spans are kept as provenance'
);

select is(
  (
    select replayed.outcome || ':'
      || (replayed.draft_id = created.draft_id)::text || ':'
      || replayed.was_replayed::text
    from second_draft as created
    cross join lateral private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006031',
      'sequence', null, null, '[0, 3]'::jsonb, 'auto', null, null, null,
      '00000000-0000-4000-8000-0000000060b3',
      '00000000-0000-4000-8000-0000000060fa'
    ) as replayed
  ),
  'replayed:true:true',
  'a completed first draft replays after it advances the campaign version'
);

select is(
  (
    select refused.outcome
    from private.request_campaign_copy_draft(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006002',
      '00000000-0000-4000-8000-000000006031',
      'sequence', null, null, '[0, 3]'::jsonb, 'auto', null, null, null,
      '00000000-0000-4000-8000-0000000060b3',
      '00000000-0000-4000-8000-0000000060fa'
    ) as refused
  ),
  'actor_forbidden',
  'a forged actor cannot inspect a known completed draft request key'
);

select is(
  (
    select replayed.outcome
    from second_draft as created
    cross join completed_draft as completed
    cross join lateral private.complete_campaign_copy_draft(
      created.job_id,
      created.ai_run_id,
      null,
      '[{"dayOffset":0,"subject":"Different","body":"<p>Different.</p>"},
        {"dayOffset":3,"body":"<p>Also different.</p>"}]'::jsonb,
      '[]'::jsonb, '{"steps":[]}'::jsonb, 1, 1, 1
    ) as replayed
  ),
  'stale',
  'a settled draft cannot be completed without its expired claim token'
);

-- A draft whose copy matches the current version must not append a version,
-- because appending one would move the pointer away from the version a client
-- signed off and shut the launch gate over a no-op.
create temporary table third_draft on commit drop as
select *
from private.request_campaign_copy_draft(
  '00000000-0000-4000-8000-000000006011',
  '00000000-0000-4000-8000-000000006001',
  '00000000-0000-4000-8000-000000006031',
  'sequence', (select completed.version_id from completed_draft as completed),
  null, '[0, 3]'::jsonb, 'manual', '["too_long"]'::jsonb, null, null,
  '00000000-0000-4000-8000-0000000060b4',
  '00000000-0000-4000-8000-0000000060fb'
) as created;

select is(
  (
    select claimed.outcome
    from third_draft as created
    cross join lateral private.claim_campaign_copy_draft(created.job_id)
      as claimed
    limit 1
  ),
  'claimed',
  'the third draft is claimed'
);

select is(
  (
    select unchanged.outcome || ':' || unchanged.version_number::text
    from third_draft as created
    cross join lateral private.complete_campaign_copy_draft(
      created.job_id,
      created.ai_run_id,
      (select job_row.claim_token from app.job_runs as job_row
        where job_row.id = created.job_id),
      '[{"dayOffset":0,"subject":"A role at Warp","body":"<p>Opening.</p>",
         "variables":[]},
        {"dayOffset":3,"subject":null,"body":"<p>Following up.</p>",
         "variables":[]}]'::jsonb,
      '[]'::jsonb, '{"steps":[]}'::jsonb, 10, 20, 1
    ) as unchanged
  ),
  'unchanged:1',
  'copy identical to the current version appends nothing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_versions as version_row
    join app.campaigns as campaign_row
      on campaign_row.id = version_row.campaign_id
    where campaign_row.role_id = '00000000-0000-4000-8000-000000006031'
  ),
  1,
  'the Role still holds exactly one version after an unchanged draft'
);

-- ---------------------------------------------------------------------------
-- Dead-lettering
-- ---------------------------------------------------------------------------

create temporary table fourth_draft on commit drop as
select *
from private.request_campaign_copy_draft(
  '00000000-0000-4000-8000-000000006011',
  '00000000-0000-4000-8000-000000006001',
  '00000000-0000-4000-8000-000000006031',
  'sequence', (select campaign_row.current_version_id from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000006031'),
  null, '[0, 3]'::jsonb, 'manual', '["too_long"]'::jsonb, null, null,
  '00000000-0000-4000-8000-0000000060b5',
  '00000000-0000-4000-8000-0000000060fc'
) as created;

select is(
  (
    select dead.outcome
    from fourth_draft as created
    cross join lateral private.dead_letter_campaign_copy_draft(created.job_id)
      as dead
  ),
  'dead_lettered',
  'the retry budget running out dead-letters the draft'
);

select is(
  (
    select draft_row.status || ':' || draft_row.error_code
      || ':' || job_row.status::text || ':' || job_row.error_code
      || ':' || run_row.status::text
    from fourth_draft as created
    join app.campaign_copy_drafts as draft_row on draft_row.id = created.draft_id
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.ai_runs as run_row on run_row.id = created.ai_run_id
  ),
  'dead_lettered:workflow_retries_exhausted:dead_lettered'
  || ':workflow_retries_exhausted:dead_lettered',
  'the sixth visible state is written on the draft, the job and the AI run'
);

select is(
  (
    select replayed.outcome
    from fourth_draft as created
    cross join lateral private.dead_letter_campaign_copy_draft(created.job_id)
      as replayed
  ),
  'replayed',
  'a second dead-letter for a settled draft changes nothing'
);

-- ---------------------------------------------------------------------------
-- What a hand-crafted insert reaches
-- ---------------------------------------------------------------------------

-- Every refusal the commands name is also a constraint, so a writer that
-- reaches PostgreSQL directly is refused identically. One spare job and AI run
-- pair serves all of them: the four that break a check never reach an index,
-- and the fifth is a valid row whose only fault is that the campaign already
-- has a draft in flight.
create temporary table pending_draft on commit drop as
select *
from private.request_campaign_copy_draft(
  '00000000-0000-4000-8000-000000006011',
  '00000000-0000-4000-8000-000000006001',
  '00000000-0000-4000-8000-000000006031',
  'sequence', (select campaign_row.current_version_id from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000006031'),
  null, '[0, 3]'::jsonb, 'manual', '["too_long"]'::jsonb, null, null,
  '00000000-0000-4000-8000-0000000060b6',
  '00000000-0000-4000-8000-0000000060fd'
) as created;

select is(
  (select created.outcome from pending_draft as created),
  'created',
  'a fresh draft is in flight for the direct-insert assertions to meet'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, attempt_number,
  idempotency_key, input_json, correlation_id
)
values (
  '00000000-0000-4000-8000-0000000060c1',
  'draft-campaign-copy-v1',
  'bulk',
  'campaign_copy_draft',
  '00000000-0000-4000-8000-0000000060c3',
  1,
  'drafting-spare-job',
  '{}'::jsonb,
  '00000000-0000-4000-8000-0000000060fd'
);

insert into app.ai_runs (
  id, capability, prompt_version_id, provider, model, idempotency_key,
  input_manifest_json
)
select
  '00000000-0000-4000-8000-0000000060c2',
  'campaign_copy_generation',
  prompt_row.id,
  prompt_row.provider,
  prompt_row.model_default,
  'drafting-spare-run',
  '{}'::jsonb
from app.ai_prompt_versions as prompt_row
where prompt_row.capability = 'campaign_copy_generation'
  and prompt_row.activated_at is not null
  and prompt_row.retired_at is null;

create temporary table direct_draft_columns on commit drop as
select
  draft_row.campaign_id,
  draft_row.role_id,
  draft_row.company_id,
  draft_row.role_brain_version_id,
  draft_row.company_brain_version_id,
  draft_row.created_by_member_id as member_id
from pending_draft as created
join app.campaign_copy_drafts as draft_row on draft_row.id = created.draft_id;

select throws_ok(
  $insert$
    insert into app.campaign_copy_drafts (
      campaign_id, role_id, company_id, scope, requested_step_count,
      requested_day_offsets, job_run_id, ai_run_id, role_brain_version_id,
      company_brain_version_id, status, error_code, trigger_kind,
      correlation_id, created_by_member_id, completed_at
    )
    select
      columns_row.campaign_id, columns_row.role_id, columns_row.company_id,
      'sequence', 2, array[0, 3]::smallint[],
      '00000000-0000-4000-8000-0000000060c1',
      '00000000-0000-4000-8000-0000000060c2',
      columns_row.role_brain_version_id, columns_row.company_brain_version_id,
      'failed', 'not_a_registered_code', 'manual',
      '00000000-0000-4000-8000-0000000060fd', columns_row.member_id,
      pg_catalog.transaction_timestamp()
    from direct_draft_columns as columns_row
  $insert$,
  '23514',
  null,
  'a code the rest of the stack does not know cannot be stored'
);

select throws_ok(
  $insert$
    insert into app.campaign_copy_drafts (
      campaign_id, role_id, company_id, scope, requested_step_count,
      requested_day_offsets, job_run_id, ai_run_id, role_brain_version_id,
      company_brain_version_id, status, trigger_kind, correlation_id,
      created_by_member_id, completed_at
    )
    select
      columns_row.campaign_id, columns_row.role_id, columns_row.company_id,
      'sequence', 2, array[0, 3]::smallint[],
      '00000000-0000-4000-8000-0000000060c1',
      '00000000-0000-4000-8000-0000000060c2',
      columns_row.role_brain_version_id, columns_row.company_brain_version_id,
      'succeeded', 'manual',
      '00000000-0000-4000-8000-0000000060fd', columns_row.member_id,
      pg_catalog.transaction_timestamp()
    from direct_draft_columns as columns_row
  $insert$,
  '23514',
  null,
  'a succeeded draft that names no version is refused'
);

select throws_ok(
  $insert$
    insert into app.campaign_copy_drafts (
      campaign_id, role_id, company_id, scope, requested_step_count,
      requested_day_offsets, job_run_id, ai_run_id, role_brain_version_id,
      company_brain_version_id, trigger_kind, correlation_id,
      created_by_member_id
    )
    select
      columns_row.campaign_id, columns_row.role_id, columns_row.company_id,
      'sequence', 2, array[3, 7]::smallint[],
      '00000000-0000-4000-8000-0000000060c1',
      '00000000-0000-4000-8000-0000000060c2',
      columns_row.role_brain_version_id, columns_row.company_brain_version_id,
      'manual', '00000000-0000-4000-8000-0000000060fd', columns_row.member_id
    from direct_draft_columns as columns_row
  $insert$,
  '23514',
  null,
  'a sequence that does not start on day zero is refused'
);

select throws_ok(
  $insert$
    insert into app.campaign_copy_drafts (
      campaign_id, role_id, company_id, scope, base_step_position,
      requested_step_count, requested_day_offsets, job_run_id, ai_run_id,
      role_brain_version_id, company_brain_version_id, trigger_kind,
      correlation_id, created_by_member_id
    )
    select
      columns_row.campaign_id, columns_row.role_id, columns_row.company_id,
      'step', 2, 2, array[0, 3]::smallint[],
      '00000000-0000-4000-8000-0000000060c1',
      '00000000-0000-4000-8000-0000000060c2',
      columns_row.role_brain_version_id, columns_row.company_brain_version_id,
      'manual', '00000000-0000-4000-8000-0000000060fd', columns_row.member_id
    from direct_draft_columns as columns_row
  $insert$,
  '23514',
  null,
  'a step redraft that names no base version is refused'
);

select throws_ok(
  $insert$
    insert into app.campaign_copy_drafts (
      campaign_id, role_id, company_id, scope, requested_step_count,
      requested_day_offsets, job_run_id, ai_run_id, role_brain_version_id,
      company_brain_version_id, trigger_kind, correlation_id,
      created_by_member_id
    )
    select
      columns_row.campaign_id, columns_row.role_id, columns_row.company_id,
      'sequence', 2, array[0, 3]::smallint[],
      '00000000-0000-4000-8000-0000000060c1',
      '00000000-0000-4000-8000-0000000060c2',
      columns_row.role_brain_version_id, columns_row.company_brain_version_id,
      'manual', '00000000-0000-4000-8000-0000000060fd', columns_row.member_id
    from direct_draft_columns as columns_row
  $insert$,
  '23505',
  null,
  'a second in-flight draft for the same campaign is refused by the index'
);

-- ---------------------------------------------------------------------------
-- Claim fencing and a human save racing a draft completion
-- ---------------------------------------------------------------------------

create temporary table first_audit_claim on commit drop as
select claimed.*
from pending_draft as created
cross join lateral private.claim_campaign_copy_draft(created.job_id) as claimed;

select is(
  (
    select claimed.outcome || ':' || (claimed.claim_token is not null)::text
      || ':' || job_row.execution_attempt_count::text
    from first_audit_claim as claimed
    join app.job_runs as job_row on job_row.id = claimed.job_id
    limit 1
  ),
  'claimed:true:1',
  'a claim receives a token, lease and first execution-attempt count'
);

select is(
  (
    select claimed.outcome
    from pending_draft as created
    cross join lateral private.claim_campaign_copy_draft(created.job_id) as claimed
  ),
  'busy',
  'an active lease refuses an overlapping worker with a controlled busy outcome'
);

update app.job_runs as job_row
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
from pending_draft as created
where job_row.id = created.job_id;

create temporary table recovered_audit_claim on commit drop as
select claimed.*
from pending_draft as created
cross join lateral private.claim_campaign_copy_draft(created.job_id) as claimed;

select is(
  (
    select recovered.outcome
      || ':' || (recovered.claim_token <> first_claim.claim_token)::text
      || ':' || job_row.execution_attempt_count::text
    from recovered_audit_claim as recovered
    cross join first_audit_claim as first_claim
    join app.job_runs as job_row on job_row.id = recovered.job_id
    limit 1
  ),
  'claimed:true:2',
  'an expired lease is recovered under a fresh token and attempt count'
);

select is(
  (
    select completed.outcome || ':' || job_row.status::text
      || ':' || (job_row.claim_token = recovered.claim_token)::text
    from pending_draft as created
    cross join first_audit_claim as first_claim
    cross join recovered_audit_claim as recovered
    cross join lateral private.complete_campaign_copy_draft(
      created.job_id, created.ai_run_id, first_claim.claim_token,
      '[{"dayOffset":0,"subject":"Old","body":"<p>Old.</p>","variables":[]},
        {"dayOffset":3,"subject":null,"body":"<p>Old follow-up.</p>",
         "variables":[]}]'::jsonb,
      '[]'::jsonb, '{"steps":[]}'::jsonb, 1, 1, 1
    ) as completed
    join app.job_runs as job_row on job_row.id = created.job_id
    limit 1
  ),
  'stale:processing:true',
  'an expired worker token cannot settle or disturb the recovered claim'
);

select is(
  (
    select failed.outcome || ':' || job_row.status::text
      || ':' || (job_row.claim_token = recovered.claim_token)::text
    from pending_draft as created
    cross join first_audit_claim as first_claim
    cross join recovered_audit_claim as recovered
    cross join lateral private.fail_campaign_copy_draft(
      created.job_id, created.ai_run_id, first_claim.claim_token,
      'campaign_copy_output_invalid', false
    ) as failed
    join app.job_runs as job_row on job_row.id = created.job_id
    limit 1
  ),
  'stale:processing:true',
  'an expired worker token cannot fail or disturb the recovered claim'
);

select is(
  (
    select dead_lettered.outcome || ':' || job_row.status::text
      || ':' || (job_row.claim_token = recovered.claim_token)::text
      || ':' || (job_row.lease_expires_at
        > pg_catalog.transaction_timestamp())::text
    from pending_draft as created
    cross join recovered_audit_claim as recovered
    cross join lateral private.dead_letter_campaign_copy_draft(
      created.job_id
    ) as dead_lettered
    join app.job_runs as job_row on job_row.id = created.job_id
    limit 1
  ),
  'busy:processing:true:true',
  'exhaustion reports the recovered lease deadline without disturbing its claim'
);

create temporary table audit_human_save on commit drop as
select saved.*
from app.campaigns as campaign_row
join app.campaign_versions as source_version
  on source_version.id = campaign_row.current_version_id
cross join lateral private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000006011',
  '00000000-0000-4000-8000-000000006001',
  '00000000-0000-4000-8000-000000006031',
  campaign_row.lock_version,
  campaign_row.current_version_id,
  '[{"dayOffset":0,"subject":"Human copy","body":"<p>Human opening.</p>"},
    {"dayOffset":3,"subject":null,"body":"<p>Human follow-up.</p>"}]'::jsonb,
  'cpl_edited', null,
  pg_catalog.jsonb_build_object(
    'roleBrainVersionId', source_version.role_brain_version_id,
    'companyBrainVersionId', source_version.company_brain_version_id,
    'jobDescriptionVersionId', source_version.job_description_version_id
  ),
  'campaign-audit-human-save',
  '00000000-0000-4000-8000-0000000060d1'
) as saved
where campaign_row.role_id = '00000000-0000-4000-8000-000000006031';

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000006055',
  '00000000-0000-4000-8000-000000006041',
  2,
  'human_edit'::app.brain_version_source,
  1,
  'drafting-unapproved-edit-checksum',
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000006011'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000006055'
where id = '00000000-0000-4000-8000-000000006041';

select is(
  (select saved.outcome from audit_human_save as saved),
  'saved',
  'a human save may finish while an earlier draft is leased'
);

select is(
  (
    select loaded.role_brain_version_number::text
      || ':' || loaded.company_brain_version_number::text
      || ':' || loaded.job_description_version_number::text
      || ':' || loaded.role_brain_version_is_current::text
      || ':' || loaded.company_brain_version_is_current::text
      || ':' || loaded.job_description_version_is_current::text
    from audit_human_save as saved
    cross join lateral private.load_campaign_sequence_version(
      '00000000-0000-4000-8000-000000006011',
      '00000000-0000-4000-8000-000000006001',
      '00000000-0000-4000-8000-000000006031', saved.version_id
    ) as loaded
  ),
  '1:1:1:false:true:true',
  'an unapproved Role Brain edit makes preserved agent provenance stale'
);

select is(
  (
    select completed.outcome
    from pending_draft as created
    cross join lateral private.complete_campaign_copy_draft(
      created.job_id, created.ai_run_id,
      (select recovered.claim_token from recovered_audit_claim as recovered limit 1),
      '[{"dayOffset":0,"subject":"Stale agent","body":"<p>Stale.</p>","variables":[]},
        {"dayOffset":3,"subject":null,"body":"<p>Stale follow-up.</p>",
         "variables":[]}]'::jsonb,
      '[]'::jsonb, '{"steps":[]}'::jsonb, 1, 1, 1
    ) as completed
  ),
  'stale',
  'a draft based on older copy cannot complete over a newer human version'
);

select is(
  (
    select (campaign_row.current_version_id = saved.version_id)::text
      || ':' || draft_row.status || ':' || draft_row.error_code
      || ':' || pg_catalog.count(version_row.id)::text
    from audit_human_save as saved
    cross join pending_draft as created
    join app.campaigns as campaign_row on campaign_row.id = created.campaign_id
    join app.campaign_copy_drafts as draft_row on draft_row.id = created.draft_id
    join app.campaign_versions as version_row
      on version_row.campaign_id = campaign_row.id
    group by campaign_row.current_version_id, saved.version_id,
      draft_row.status, draft_row.error_code
  ),
  'true:failed:campaign_copy_base_stale:2',
  'stale completion keeps the human pointer and persists no agent version'
);

-- A lifecycle change after claim is not an ordinary stale replay: all three
-- work records must become terminal before the claim is released. Exercise
-- each status accepted by the old completion function's stale branch.
update app.role_brains
set latest_approved_version_id = current_version_id
where id = '00000000-0000-4000-8000-000000006041';

create function pg_temp.complete_after_campaign_lifecycle_change(
  p_status app.campaign_status
)
returns text
language plpgsql
set search_path = ''
as $test$
declare
  requested record;
  claimed record;
  completed record;
  campaign_id_value uuid;
  current_version_id_value uuid;
  version_count_before bigint;
  result_value text;
begin
  select campaign_row.id, campaign_row.current_version_id,
      (select pg_catalog.count(*) from app.campaign_versions as version_row
       where version_row.campaign_id = campaign_row.id)
    into campaign_id_value, current_version_id_value, version_count_before
  from app.campaigns as campaign_row
  where campaign_row.role_id = '00000000-0000-4000-8000-000000006031';

  select * into requested from private.request_campaign_copy_draft(
    '00000000-0000-4000-8000-000000006011',
    '00000000-0000-4000-8000-000000006001',
    '00000000-0000-4000-8000-000000006031',
    'sequence', current_version_id_value, null, '[0, 3]'::jsonb, 'manual',
    '["too_generic"]'::jsonb, 'Lifecycle race.', null,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
  );

  select * into claimed
  from private.claim_campaign_copy_draft(requested.job_id)
  where outcome = 'claimed'
  limit 1;

  if p_status in ('launched'::app.campaign_status, 'paused'::app.campaign_status)
  then
    update app.campaigns set
      status = p_status,
      launched_version_id = current_version_id_value,
      launched_at = pg_catalog.transaction_timestamp(),
      client_reviewed_version_id = current_version_id_value,
      client_reviewed_by_member_id =
        '00000000-0000-4000-8000-000000006011',
      client_reviewed_at = pg_catalog.transaction_timestamp()
    where id = campaign_id_value;
  else
    update app.roles set
      status = 'archived'::app.role_status,
      archived_at = pg_catalog.transaction_timestamp()
    where id = '00000000-0000-4000-8000-000000006031';
  end if;

  select * into completed from private.complete_campaign_copy_draft(
    requested.job_id, requested.ai_run_id, claimed.claim_token,
    '[{"dayOffset":0,"subject":"Agent","body":"<p>Agent.</p>","variables":[]},
      {"dayOffset":3,"subject":null,"body":"<p>Follow-up.</p>",
       "variables":[]}]'::jsonb,
    '[]'::jsonb, '{"steps":[]}'::jsonb, 1, 1, 1
  );

  select completed.outcome || ':' || job_row.status::text || ':'
      || ai_row.status::text || ':' || draft_row.status || ':'
      || draft_row.error_code || ':'
      || (campaign_row.current_version_id = current_version_id_value)::text
      || ':' || (pg_catalog.count(version_row.id) = version_count_before)::text
    into result_value
  from app.job_runs as job_row
  join app.campaign_copy_drafts as draft_row
    on draft_row.job_run_id = job_row.id
  join app.ai_runs as ai_row on ai_row.id = draft_row.ai_run_id
  join app.campaigns as campaign_row on campaign_row.id = draft_row.campaign_id
  join app.campaign_versions as version_row
    on version_row.campaign_id = campaign_row.id
  where job_row.id = requested.job_id
  group by completed.outcome, job_row.status, ai_row.status,
    draft_row.status, draft_row.error_code, campaign_row.current_version_id;

  update app.roles set status = 'active'::app.role_status, archived_at = null
  where id = '00000000-0000-4000-8000-000000006031';
  update app.campaigns set
    status = 'draft'::app.campaign_status,
    launched_version_id = null, launched_at = null, archived_at = null,
    client_reviewed_version_id = null,
    client_reviewed_by_member_id = null, client_reviewed_at = null
  where id = campaign_id_value;

  return result_value;
end
$test$;

select is(
  pg_temp.complete_after_campaign_lifecycle_change('launched'),
  'stale:failed:failed:failed:campaign_copy_campaign_locked:true:true',
  'launch during generation terminalizes the draft without overwriting copy'
);

select is(
  pg_temp.complete_after_campaign_lifecycle_change('paused'),
  'stale:failed:failed:failed:campaign_copy_campaign_locked:true:true',
  'pause during generation terminalizes the draft without overwriting copy'
);

select is(
  pg_temp.complete_after_campaign_lifecycle_change('archived'),
  'stale:failed:failed:failed:campaign_copy_campaign_locked:true:true',
  'Role archive during generation terminalizes the draft without overwriting copy'
);

create function pg_temp.settle_after_lone_claim_expiry(p_kind text)
returns text
language plpgsql
set search_path = ''
as $test$
declare
  requested record;
  first_claim record;
  recovered_claim record;
  first_settlement text;
  recovered_settlement text;
  current_version_id_value uuid;
  result_value text;
begin
  select campaign_row.current_version_id into current_version_id_value
  from app.campaigns as campaign_row
  where campaign_row.role_id = '00000000-0000-4000-8000-000000006031';

  select * into requested from private.request_campaign_copy_draft(
    '00000000-0000-4000-8000-000000006011',
    '00000000-0000-4000-8000-000000006001',
    '00000000-0000-4000-8000-000000006031',
    'sequence', current_version_id_value, null, '[0, 3]'::jsonb, 'manual',
    '["too_generic"]'::jsonb, 'Expired settlement.', null,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
  );
  select * into first_claim
  from private.claim_campaign_copy_draft(requested.job_id)
  where outcome = 'claimed'
  limit 1;

  update app.job_runs set
    lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
  where id = requested.job_id;

  if p_kind = 'success' then
    select outcome into first_settlement
    from private.complete_campaign_copy_draft(
      requested.job_id, requested.ai_run_id, first_claim.claim_token,
      '[{"dayOffset":0,"subject":"Recovered","body":"<p>Recovered.</p>",
         "variables":[]},
        {"dayOffset":3,"subject":null,"body":"<p>Again.</p>",
         "variables":[]}]'::jsonb,
      '[]'::jsonb, '{"steps":[]}'::jsonb, 1, 1, 1
    );
  else
    select outcome into first_settlement
    from private.fail_campaign_copy_draft(
      requested.job_id, requested.ai_run_id, first_claim.claim_token,
      'campaign_copy_output_invalid', false
    );
  end if;

  select * into recovered_claim
  from private.claim_campaign_copy_draft(requested.job_id)
  where outcome = 'claimed'
  limit 1;

  if p_kind = 'success' then
    select outcome into recovered_settlement
    from private.complete_campaign_copy_draft(
      requested.job_id, requested.ai_run_id, recovered_claim.claim_token,
      '[{"dayOffset":0,"subject":"Recovered","body":"<p>Recovered.</p>",
         "variables":[]},
        {"dayOffset":3,"subject":null,"body":"<p>Again.</p>",
         "variables":[]}]'::jsonb,
      '[]'::jsonb, '{"steps":[]}'::jsonb, 1, 1, 1
    );
  else
    select outcome into recovered_settlement
    from private.fail_campaign_copy_draft(
      requested.job_id, requested.ai_run_id, recovered_claim.claim_token,
      'campaign_copy_output_invalid', false
    );
  end if;

  select first_settlement || ':'
      || (first_claim.claim_token <> recovered_claim.claim_token)::text || ':'
      || recovered_settlement || ':' || job_row.status::text || ':'
      || ai_row.status::text || ':' || draft_row.status || ':'
      || (draft_row.status in ('pending', 'processing'))::text
    into result_value
  from app.job_runs as job_row
  join app.campaign_copy_drafts as draft_row
    on draft_row.job_run_id = job_row.id
  join app.ai_runs as ai_row on ai_row.id = draft_row.ai_run_id
  where job_row.id = requested.job_id;

  return result_value;
end
$test$;

select is(
  pg_temp.settle_after_lone_claim_expiry('success'),
  'recoverable:true:completed:succeeded:succeeded:succeeded:false',
  'an expired lone completion is reclaimed and settled without active rows'
);

select is(
  pg_temp.settle_after_lone_claim_expiry('failure'),
  'recoverable:true:failed:failed:failed:failed:false',
  'an expired lone terminal failure is reclaimed and leaves no active rows'
);

rollback;
