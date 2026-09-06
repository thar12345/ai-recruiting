-- A sequence can be client-reviewed, paused to edit and resumed.
--
-- The assertion this file exists for is the whole pause -> save -> resume
-- path, asserted as a path rather than as three unrelated commands: it is the
-- only ordering `campaigns_launch_requires_client_review_check` permits, and
-- an ordering mistake shows up as a constraint violation two commands later.
-- Every intermediate row state is checked, so a failure names the step that
-- broke it.
--
-- The second is that nothing clears the tick. A save appends a version, the
-- reviewed pointer stops equalling the current one, and the gate shuts with no
-- command having touched the three review columns.
begin;

select plan(50);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904120000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the client-review commands record an additive schema revision'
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
      pg_catalog.to_regprocedure('private.campaign_version_document(uuid,uuid)'),
      pg_catalog.to_regprocedure('private.load_campaign_sequence(uuid,uuid,uuid)'),
      pg_catalog.to_regprocedure('private.pause_campaign(uuid,uuid,uuid,bigint,uuid)'),
      pg_catalog.to_regprocedure(
        'private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.set_campaign_client_review(uuid,uuid,uuid,bigint,uuid,boolean,uuid)'
      )
    )
  ),
  array[
    'campaign_version_document:provena_migrator:false:search_path=""',
    'load_campaign_sequence:provena_migrator:true:search_path=""',
    'pause_campaign:provena_migrator:true:search_path=""',
    'resume_campaign:provena_migrator:true:search_path=""',
    'set_campaign_client_review:provena_migrator:true:search_path=""'
  ]::text[],
  'every new function is migrator-owned with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.load_campaign_sequence(uuid,uuid,uuid)',
        'private.pause_campaign(uuid,uuid,uuid,bigint,uuid)',
        'private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)',
        'private.set_campaign_client_review(uuid,uuid,uuid,bigint,uuid,boolean,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  4,
  'the web runtime executes the loader and all three review commands'
);

-- The version projection is reached only from inside a definer function, so no
-- runtime identity needs it and none is given it.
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
      role_names.role_name, 'private.campaign_version_document(uuid,uuid)', 'EXECUTE'
    )
  ),
  'no runtime identity executes the version projection'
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
        'private.pause_campaign(uuid,uuid,uuid,bigint,uuid)',
        'private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)',
        'private.set_campaign_client_review(uuid,uuid,uuid,bigint,uuid,boolean,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches the review doors'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000003201'),
  ('00000000-0000-4000-8000-000000003202');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000003211',
  '00000000-0000-4000-8000-000000003201',
  'review-fixture@example.com',
  'Review CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000003212',
  '00000000-0000-4000-8000-000000003202',
  'review-revoked@example.com',
  'Review Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000003221',
  'Review Fixture',
  'review-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000003211'
);

-- One Role per state the commands distinguish, so no assertion has to undo
-- another one's setup.
insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000003221',
  role_title,
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000003211'
from (
  values
    ('00000000-0000-4000-8000-000000003231'::uuid, 'Review Role'),
    ('00000000-0000-4000-8000-000000003232'::uuid, 'No Campaign Role'),
    ('00000000-0000-4000-8000-000000003233'::uuid, 'Live Role'),
    ('00000000-0000-4000-8000-000000003234'::uuid, 'Empty Copy Role')
) as fixture_roles(role_id, role_title);

-- `save_campaign_sequence` refuses a Role whose Brain nobody approved, so the
-- Brain is here to reach the command rather than to be tested by it.
insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    (
      '00000000-0000-4000-8000-000000003241'::uuid,
      '00000000-0000-4000-8000-000000003231'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003243'::uuid,
      '00000000-0000-4000-8000-000000003233'::uuid
    )
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'review-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000003211'
from (
  values
    (
      '00000000-0000-4000-8000-000000003251'::uuid,
      '00000000-0000-4000-8000-000000003241'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003253'::uuid,
      '00000000-0000-4000-8000-000000003243'::uuid
    )
) as fixture_versions(version_id, brain_id);

update app.role_brains as brain_row
set
  current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000003241'::uuid,
      '00000000-0000-4000-8000-000000003251'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003243'::uuid,
      '00000000-0000-4000-8000-000000003253'::uuid
    )
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

-- A campaign whose current version holds no steps. It cannot be written by the
-- save command, which refuses fewer than two, so it is inserted directly: the
-- empty version-1 rows earlier environments carry are exactly this shape.
insert into app.campaigns (
  id, company_id, role_id, status, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000003261',
  '00000000-0000-4000-8000-000000003221',
  '00000000-0000-4000-8000-000000003234',
  'draft'::app.campaign_status,
  '00000000-0000-4000-8000-000000003211'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values (
  '00000000-0000-4000-8000-000000003271',
  '00000000-0000-4000-8000-000000003261',
  '00000000-0000-4000-8000-000000003221',
  1,
  1,
  '00000000-0000-4000-8000-000000003211',
  'cpl_edited',
  pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to('', 'UTF8')), 'hex'
  )
);

update app.campaigns
set current_version_id = '00000000-0000-4000-8000-000000003271'
where id = '00000000-0000-4000-8000-000000003261';

-- ---------------------------------------------------------------------------
-- Who may tick, and against what
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003212',
      '00000000-0000-4000-8000-000000003202',
      '00000000-0000-4000-8000-000000003231',
      null, null, true, '00000000-0000-4000-8000-0000000032f1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot attest a Role''s copy'
);

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-0000000032ff',
      null, null, true, '00000000-0000-4000-8000-0000000032f2'
    ) as refused
  ),
  'role_not_found',
  'a Role nobody can read is not a Role whose copy can be attested'
);

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003232',
      null, null, true, '00000000-0000-4000-8000-0000000032f3'
    ) as refused
  ),
  'campaign_not_found',
  'a Role with no campaign has no version to attest'
);

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003234',
      null, '00000000-0000-4000-8000-000000003271', true,
      '00000000-0000-4000-8000-0000000032f4'
    ) as refused
  ),
  'sequence_not_sendable',
  'a version holding no copy is not a version a client can have read'
);

-- ---------------------------------------------------------------------------
-- The attestation, and the arithmetic that clears it
-- ---------------------------------------------------------------------------

select is(
  (
    select saved.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      null, null,
      '[{"dayOffset":0,"subject":"quick one","body":"<p>Opening.</p>"},
        {"dayOffset":3,"body":"<p>Following up.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'review-save-one',
      '00000000-0000-4000-8000-0000000032f5'
    ) as saved
  ),
  'saved',
  'the Role''s first version is written'
);

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      null, '00000000-0000-4000-8000-0000000032fe', true,
      '00000000-0000-4000-8000-0000000032f6'
    ) as refused
  ),
  'conflict',
  'a tick against a version that is not the current one is refused'
);

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      99,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      true, '00000000-0000-4000-8000-0000000032f7'
    ) as refused
  ),
  'conflict',
  'a tick against a stale lock version is refused'
);

select is(
  (
    select recorded.outcome || ':' || recorded.client_reviewed_by_name
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      (
        select campaign_row.lock_version
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      true, '00000000-0000-4000-8000-0000000032f8'
    ) as recorded
  ),
  'reviewed:Review CPL',
  'the tick is recorded and names the Member who made it'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'namesCurrent',
      campaign_row.client_reviewed_version_id = campaign_row.current_version_id,
      'member', campaign_row.client_reviewed_by_member_id,
      'timed', campaign_row.client_reviewed_at is not null
    )
    from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
  ),
  pg_catalog.jsonb_build_object(
    'namesCurrent', true,
    'member', '00000000-0000-4000-8000-000000003211'::uuid,
    'timed', true
  ),
  'the version, the Member and the time move together'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.correlation_id = '00000000-0000-4000-8000-0000000032f8'
      and audit_row.action = 'campaign.client_review_recorded'
      and audit_row.resource_type = 'campaign'
      and audit_row.member_id = '00000000-0000-4000-8000-000000003211'
      and audit_row.after_json ? 'clientReviewedVersionId'
      and audit_row.after_json::text not like '%Opening%'
  ),
  'the audit records which version was attested and never the copy in it'
);

-- The property the whole design rests on: a save appends a version and the
-- pointer stops matching. No command below touches the review columns.
select is(
  (
    select saved.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      (
        select campaign_row.lock_version
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      '[{"dayOffset":0,"subject":"quick one","body":"<p>Opening again.</p>"},
        {"dayOffset":3,"body":"<p>Following up.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'review-save-two',
      '00000000-0000-4000-8000-0000000032f9'
    ) as saved
  ),
  'saved',
  'a second version is written over the attested one'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'stillPointsAtSomething',
      campaign_row.client_reviewed_version_id is not null,
      'stillNamesCurrent',
      campaign_row.client_reviewed_version_id = campaign_row.current_version_id,
      'stillTimed', campaign_row.client_reviewed_at is not null
    )
    from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
  ),
  pg_catalog.jsonb_build_object(
    'stillPointsAtSomething', true,
    'stillNamesCurrent', false,
    'stillTimed', true
  ),
  'the edit closed the gate by arithmetic, with nothing having cleared the tick'
);

select is(
  (
    select loaded.client_reviewed_version_json -> 'versionNumber'
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231'
    ) as loaded
  ),
  pg_catalog.to_jsonb(1),
  'the loader carries the copy the client last saw, for the diff'
);

select is(
  (
    select withdrawn.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      (
        select campaign_row.lock_version
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      false, '00000000-0000-4000-8000-0000000032fa'
    ) as withdrawn
  ),
  'withdrawn',
  'the attestation can be withdrawn'
);

select ok(
  exists (
    select 1
    from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      and campaign_row.client_reviewed_version_id is null
      and campaign_row.client_reviewed_by_member_id is null
      and campaign_row.client_reviewed_at is null
  ),
  'a withdrawal clears all three columns rather than one of them'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.correlation_id = '00000000-0000-4000-8000-0000000032fa'
      and audit_row.action = 'campaign.client_review_withdrawn'
  ),
  'the withdrawal is audited under its own action'
);

select is(
  (
    select recorded.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      (
        select campaign_row.lock_version
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      true, '00000000-0000-4000-8000-0000000032fb'
    ) as recorded
  ),
  'reviewed',
  'the second version can be attested in its turn'
);

select is(
  (
    select loaded.client_reviewed_version_json
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231'
    ) as loaded
  ),
  null::jsonb,
  'there is nothing to diff against once the attestation names the current version'
);

-- An archived campaign has nothing left to attest, and says so rather than
-- reporting a conflict about a pointer nobody is going to move.
update app.campaigns
set
  status = 'archived'::app.campaign_status,
  archived_at = pg_catalog.transaction_timestamp()
where role_id = '00000000-0000-4000-8000-000000003231';

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003231',
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003231'
      ),
      false, '00000000-0000-4000-8000-0000000032fc'
    ) as refused
  ),
  'campaign_archived',
  'an archived campaign has nothing left to review'
);

-- ---------------------------------------------------------------------------
-- Pause, save, resume
-- ---------------------------------------------------------------------------

select is(
  (
    select saved.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003233',
      null, null,
      '[{"dayOffset":0,"subject":"live one","body":"<p>Live opening.</p>"},
        {"dayOffset":4,"body":"<p>Live follow-up.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'live-save-one',
      '00000000-0000-4000-8000-000000003301'
    ) as saved
  ),
  'saved',
  'the live Role''s first version is written'
);

select is(
  (
    select recorded.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003233',
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      true, '00000000-0000-4000-8000-000000003302'
    ) as recorded
  ),
  'reviewed',
  'the live Role''s copy is attested before it goes out'
);

-- Launching needs a warmed mailbox and published members, which this file is
-- not about. The row is moved to the state `launch_campaign` would leave it
-- in, which both campaign constraints already describe exactly.
update app.campaigns
set
  status = 'launched'::app.campaign_status,
  launched_version_id = current_version_id,
  launched_at = pg_catalog.transaction_timestamp(),
  lock_version = lock_version + 1
where role_id = '00000000-0000-4000-8000-000000003233';

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003233',
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      false, '00000000-0000-4000-8000-000000003303'
    ) as refused
  ),
  'campaign_live',
  'the tick cannot move on a launched campaign, because the launch check would reject it'
);

select is(
  (
    select refused.outcome
    from private.pause_campaign(
      '00000000-0000-4000-8000-000000003212',
      '00000000-0000-4000-8000-000000003202',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null, '00000000-0000-4000-8000-000000003304'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot stop a campaign'
);

select is(
  (
    select refused.outcome
    from private.pause_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-0000000032ff',
      null, '00000000-0000-4000-8000-000000003305'
    ) as refused
  ),
  'campaign_not_found',
  'there is nothing to pause where there is no campaign'
);

select is(
  (
    select refused.outcome
    from private.pause_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      99, '00000000-0000-4000-8000-000000003306'
    ) as refused
  ),
  'conflict',
  'a pause against a stale lock version is refused'
);

select is(
  (
    select paused.outcome || ':' || paused.campaign_status::text
    from private.pause_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      (
        select campaign_row.lock_version
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      '00000000-0000-4000-8000-000000003307'
    ) as paused
  ),
  'paused:paused',
  'a live campaign can be stopped so its copy can change'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'launchedIsCurrent',
      campaign_row.launched_version_id = campaign_row.current_version_id,
      'reviewedIsLaunched',
      campaign_row.client_reviewed_version_id = campaign_row.launched_version_id,
      'stillDated', campaign_row.launched_at is not null
    )
    from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
  ),
  pg_catalog.jsonb_build_object(
    'launchedIsCurrent', true,
    'reviewedIsLaunched', true,
    'stillDated', true
  ),
  'pausing moves the status alone, so the launch check still holds'
);

select is(
  (
    select refused.outcome
    from private.set_campaign_client_review(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003233',
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      true, '00000000-0000-4000-8000-000000003308'
    ) as refused
  ),
  'campaign_live',
  'a paused campaign''s attestation is fixed to the version that launched'
);

select is(
  (
    select refused.outcome
    from private.pause_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null, '00000000-0000-4000-8000-000000003309'
    ) as refused
  ),
  'not_launched',
  'a campaign that is already stopped cannot be stopped again'
);

-- The step the whole design turns on: saving while paused is an ordinary
-- save. It moves `current_version_id` alone, which the launch check says
-- nothing about, so no combined command is needed.
select is(
  (
    select saved.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003233',
      (
        select campaign_row.lock_version
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      '[{"dayOffset":0,"subject":"live one","body":"<p>Live opening, edited.</p>"},
        {"dayOffset":4,"body":"<p>Live follow-up.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'live-save-two',
      '00000000-0000-4000-8000-00000000330a'
    ) as saved
  ),
  'saved',
  'a paused campaign''s copy can be edited without a combined command'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', campaign_row.status::text,
      'currentAheadOfLaunched',
      campaign_row.current_version_id <> campaign_row.launched_version_id,
      'reviewedStillLaunched',
      campaign_row.client_reviewed_version_id = campaign_row.launched_version_id
    )
    from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
  ),
  pg_catalog.jsonb_build_object(
    'status', 'paused',
    'currentAheadOfLaunched', true,
    'reviewedStillLaunched', true
  ),
  'the edit leaves the launched and reviewed pointers where the launch check needs them'
);

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null, '00000000-0000-4000-8000-00000000330b'
    ) as refused
  ),
  'client_review_required',
  'edited copy nobody has attested cannot be sent'
);

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      '{"clientReviewed": false}'::jsonb,
      '00000000-0000-4000-8000-00000000330c'
    ) as refused
  ),
  'client_review_required',
  'declining to attest is not a way past the attestation'
);

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      '[]'::jsonb, '00000000-0000-4000-8000-00000000330d'
    ) as refused
  ),
  'invalid_request',
  'an attestation this command cannot read is refused rather than assumed'
);

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null, '00000000-0000-4000-8000-0000000032fe',
      '{"clientReviewed": true}'::jsonb,
      '00000000-0000-4000-8000-00000000330e'
    ) as refused
  ),
  'conflict',
  'a resume onto a version that is not the current one is refused'
);

select is(
  (
    select resumed.outcome || ':' || resumed.campaign_status::text
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      (
        select campaign_row.lock_version
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      '{"clientReviewed": true}'::jsonb,
      '00000000-0000-4000-8000-00000000330f'
    ) as resumed
  ),
  'resumed:launched',
  'the edited copy goes live once somebody attests it'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', campaign_row.status::text,
      'launchedIsCurrent',
      campaign_row.launched_version_id = campaign_row.current_version_id,
      'reviewedIsLaunched',
      campaign_row.client_reviewed_version_id = campaign_row.launched_version_id,
      'reviewer', campaign_row.client_reviewed_by_member_id,
      'versionNumber', version_row.version_number
    )
    from app.campaigns as campaign_row
    join app.campaign_versions as version_row
      on version_row.id = campaign_row.launched_version_id
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
  ),
  pg_catalog.jsonb_build_object(
    'status', 'launched',
    'launchedIsCurrent', true,
    'reviewedIsLaunched', true,
    'reviewer', '00000000-0000-4000-8000-000000003211'::uuid,
    'versionNumber', 2
  ),
  'the status, the launched pointer and the attestation moved together'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.correlation_id = '00000000-0000-4000-8000-00000000330f'
      and audit_row.action = 'campaign.resumed'
      and audit_row.before_json ->> 'status' = 'paused'
      and audit_row.after_json ->> 'status' = 'launched'
      and (audit_row.after_json ->> 'clientReviewRecorded')::boolean
  ),
  'the resume is audited as the state change it is'
);

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      '{"clientReviewed": true}'::jsonb,
      '00000000-0000-4000-8000-000000003310'
    ) as refused
  ),
  'not_paused',
  'a campaign that is already sending cannot be resumed'
);

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003212',
      '00000000-0000-4000-8000-000000003202',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null, null, null, '00000000-0000-4000-8000-000000003311'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot start a campaign sending again'
);

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-0000000032ff',
      null, null, null, '00000000-0000-4000-8000-000000003312'
    ) as refused
  ),
  'campaign_not_found',
  'there is nothing to resume where there is no campaign'
);

-- ---------------------------------------------------------------------------
-- Resuming what was already live
-- ---------------------------------------------------------------------------

select is(
  (
    select paused.outcome
    from private.pause_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null, '00000000-0000-4000-8000-000000003313'
    ) as paused
  ),
  'paused',
  'the campaign can be stopped a second time'
);

select is(
  (
    select resumed.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null,
      (
        select campaign_row.current_version_id
        from app.campaigns as campaign_row
        where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      ),
      null, '00000000-0000-4000-8000-000000003314'
    ) as resumed
  ),
  'resumed',
  'a pause nobody used to change anything resumes without a fresh attestation'
);

-- Every timestamp in this transaction is the same instant, so a restamped
-- attestation and a preserved one cannot be told apart by their time. What
-- distinguishes them is which branch the command took, which the audit records.
select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', campaign_row.status::text,
      'reviewedIsLaunched',
      campaign_row.client_reviewed_version_id = campaign_row.launched_version_id,
      'attested', (audit_row.after_json ->> 'clientReviewRecorded')::boolean
    )
    from app.campaigns as campaign_row
    cross join app.audit_events as audit_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003233'
      and audit_row.correlation_id = '00000000-0000-4000-8000-000000003314'
  ),
  pg_catalog.jsonb_build_object(
    'status', 'launched',
    'reviewedIsLaunched', true,
    'attested', false
  ),
  'the unedited resume records no fresh attestation and keeps the one already there'
);

-- ---------------------------------------------------------------------------
-- Resuming copy that cannot be sent
-- ---------------------------------------------------------------------------

-- The empty-version campaign, moved to the one state from which a resume is
-- reachable. Both campaign constraints hold: it carries a launched version and
-- a launch time, and its attestation names that version.
update app.campaigns
set
  status = 'paused'::app.campaign_status,
  launched_version_id = current_version_id,
  launched_at = pg_catalog.transaction_timestamp(),
  client_reviewed_version_id = current_version_id,
  client_reviewed_by_member_id = '00000000-0000-4000-8000-000000003211',
  client_reviewed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000003261';

select is(
  (
    select refused.outcome
    from private.resume_campaign(
      '00000000-0000-4000-8000-000000003211',
      '00000000-0000-4000-8000-000000003201',
      '00000000-0000-4000-8000-000000003261',
      null, '00000000-0000-4000-8000-000000003271',
      '{"clientReviewed": true}'::jsonb,
      '00000000-0000-4000-8000-000000003315'
    ) as refused
  ),
  'sequence_not_sendable',
  'a version holding no copy is not a version a resume may put back on the wire'
);

select finish();

rollback;
