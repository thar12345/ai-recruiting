-- The launch gate reads the sequence rather than the pointer at it, and
-- setting a Role's sending up stops writing the empty version that made the
-- pointer resolve. Every outcome and gate launch_campaign already had is
-- asserted here too, because both functions were replaced whole.
begin;

select plan(30);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904080000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the launch gate repair records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The two replaced commands
-- ---------------------------------------------------------------------------

-- `create or replace` keeps ownership, the definer flag and the configured
-- search path, so a replacement that lost any of them would be a silent
-- privilege change rather than a failure.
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
        'private.launch_campaign(uuid,uuid,uuid,bigint,uuid)'
      ),
      pg_catalog.to_regprocedure(
        'private.setup_role_sending(uuid,uuid,uuid,extensions.citext,jsonb,'
        || 'text,uuid)'
      )
    )
  ),
  array[
    'launch_campaign:provena_migrator:true:search_path=""',
    'setup_role_sending:provena_migrator:true:search_path=""'
  ]::text[],
  'both replaced commands stay migrator-owned definers with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.launch_campaign(uuid,uuid,uuid,bigint,uuid)',
        'private.setup_role_sending(uuid,uuid,uuid,extensions.citext,jsonb,'
        || 'text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime still executes both replaced commands'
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
        'private.launch_campaign(uuid,uuid,uuid,bigint,uuid)',
        'private.setup_role_sending(uuid,uuid,uuid,extensions.citext,jsonb,'
        || 'text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches either of them'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000002901'),
  ('00000000-0000-4000-8000-000000002902');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000002911',
  '00000000-0000-4000-8000-000000002901',
  'launch-gate-fixture@example.com',
  'Launch Gate CPL'
);

-- `members_status_timestamps_check` ties the status to its instant, so a
-- revoked Member carries the moment it was revoked.
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000002912',
  '00000000-0000-4000-8000-000000002902',
  'launch-gate-revoked@example.com',
  'Launch Gate Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002921',
  'Launch Gate Fixture',
  'launch-gate-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000002911'
);
update app.companies set primary_domain = slug::text || '.example.test' where primary_domain is null;


-- One Role per state the launch command distinguishes, so no assertion has to
-- undo another one's setup.
insert into app.roles (
  id, company_id, title, status, time_zone,
  hiring_manager_name, hiring_manager_email, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000002921',
  role_title,
  'active'::app.role_status,
  'America/New_York',
  'Launch Gate Fixture',
  'manager@launch-gate-fixture.example',
  '00000000-0000-4000-8000-000000002911'
from (
  values
    ('00000000-0000-4000-8000-000000002931'::uuid, 'Sequence Role'),
    ('00000000-0000-4000-8000-000000002932'::uuid, 'Bare Role'),
    ('00000000-0000-4000-8000-000000002933'::uuid, 'Warm-up Role'),
    ('00000000-0000-4000-8000-000000002934'::uuid, 'Archived Campaign Role'),
    ('00000000-0000-4000-8000-000000002935'::uuid, 'Setup Role'),
    ('00000000-0000-4000-8000-000000002936'::uuid, 'Launched Role'),
    ('00000000-0000-4000-8000-000000002937'::uuid, 'Paused Role')
) as fixture_roles(role_id, role_title);

insert into app.sending_domains (
  id, company_id, role_id, domain_name, status, ordered_at,
  provisioning_started_at, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002941',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002931',
    'sequencelaunchcareers.example',
    'warming', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz,
    '00000000-0000-4000-8000-000000002911'
  ),
  (
    '00000000-0000-4000-8000-000000002943',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002933',
    'warmuplaunchcareers.example',
    'warming', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz,
    '00000000-0000-4000-8000-000000002911'
  );

-- The Sequence Role's mailbox is past both floors from the start, so the only
-- thing the copy assertions below can be blocked on is the copy.
insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  first_name, last_name, title, warmup_status, warmup_enabled,
  warmup_started_at, warmup_health_score
)
values
  (
    '00000000-0000-4000-8000-000000002951',
    '00000000-0000-4000-8000-000000002941',
    '00000000-0000-4000-8000-000000002921',
    'ada', 'ada@sequencelaunchcareers.example',
    'Ada', 'Fixture', 'Head of Talent', 'ready', true,
    pg_catalog.transaction_timestamp()
      - pg_catalog.make_interval(hours => 500),
    96
  ),
  (
    '00000000-0000-4000-8000-000000002953',
    '00000000-0000-4000-8000-000000002943',
    '00000000-0000-4000-8000-000000002921',
    'bo', 'bo@warmuplaunchcareers.example',
    'Bo', 'Fixture', 'Recruiting Lead', 'not_started', true,
    null, null
  );

-- Only `current_version` and `launched_version` are deferred FKs, so every
-- campaign is drafted first and its versions written after it.
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002961',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002931',
    'draft',
    '00000000-0000-4000-8000-0000000029a1',
    '00000000-0000-4000-8000-000000002911'
  ),
  (
    '00000000-0000-4000-8000-000000002962',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002932',
    'draft',
    '00000000-0000-4000-8000-0000000029b2',
    '00000000-0000-4000-8000-000000002911'
  ),
  (
    '00000000-0000-4000-8000-000000002963',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002933',
    'draft',
    '00000000-0000-4000-8000-0000000029b3',
    '00000000-0000-4000-8000-000000002911'
  ),
  (
    '00000000-0000-4000-8000-000000002964',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002934',
    'draft',
    null,
    '00000000-0000-4000-8000-000000002911'
  ),
  (
    '00000000-0000-4000-8000-000000002966',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002936',
    'draft',
    '00000000-0000-4000-8000-0000000029b6',
    '00000000-0000-4000-8000-000000002911'
  ),
  (
    '00000000-0000-4000-8000-000000002967',
    '00000000-0000-4000-8000-000000002921',
    '00000000-0000-4000-8000-000000002937',
    'draft',
    '00000000-0000-4000-8000-0000000029b7',
    '00000000-0000-4000-8000-000000002911'
  );

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
select
  version_id,
  campaign_id,
  '00000000-0000-4000-8000-000000002921',
  version_number,
  1,
  '00000000-0000-4000-8000-000000002911',
  'cpl_edited',
  private.campaign_sequence_content_hash('[]'::jsonb)
from (
  values
    (
      '00000000-0000-4000-8000-0000000029a1'::uuid,
      '00000000-0000-4000-8000-000000002961'::uuid, 1
    ),
    (
      '00000000-0000-4000-8000-0000000029a2'::uuid,
      '00000000-0000-4000-8000-000000002961'::uuid, 2
    ),
    (
      '00000000-0000-4000-8000-0000000029a3'::uuid,
      '00000000-0000-4000-8000-000000002961'::uuid, 3
    ),
    (
      '00000000-0000-4000-8000-0000000029a4'::uuid,
      '00000000-0000-4000-8000-000000002961'::uuid, 4
    ),
    (
      '00000000-0000-4000-8000-0000000029a5'::uuid,
      '00000000-0000-4000-8000-000000002961'::uuid, 5
    ),
    (
      '00000000-0000-4000-8000-0000000029a6'::uuid,
      '00000000-0000-4000-8000-000000002961'::uuid, 6
    ),
    (
      '00000000-0000-4000-8000-0000000029b2'::uuid,
      '00000000-0000-4000-8000-000000002962'::uuid, 1
    ),
    (
      '00000000-0000-4000-8000-0000000029b3'::uuid,
      '00000000-0000-4000-8000-000000002963'::uuid, 1
    ),
    (
      '00000000-0000-4000-8000-0000000029b6'::uuid,
      '00000000-0000-4000-8000-000000002966'::uuid, 1
    ),
    (
      '00000000-0000-4000-8000-0000000029b7'::uuid,
      '00000000-0000-4000-8000-000000002967'::uuid, 1
    )
) as fixture_versions(version_id, campaign_id, version_number);

-- Every version that is not itself the subject of a copy assertion carries a
-- sendable sequence, so the gate under test is the only one those assertions
-- can be reading.
insert into app.campaign_steps (
  campaign_version_id, position, day_offset,
  subject_template, body_template, template_variables_json
)
select
  version_id,
  step_position,
  step_day_offset,
  step_subject,
  step_body,
  '{}'::jsonb
from (
  values
    -- Version 2 of the Sequence Role's campaign: one step only.
    (
      '00000000-0000-4000-8000-0000000029a2'::uuid, 1::smallint, 0::smallint,
      'A single step', '<p>The only step there is.</p>'
    ),
    -- Version 4: the least a campaign can send.
    (
      '00000000-0000-4000-8000-0000000029a4'::uuid, 1::smallint, 0::smallint,
      'Opening the conversation', '<p>Opening the conversation.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029a4'::uuid, 2::smallint, 3::smallint,
      null, '<p>Following up.</p>'
    ),
    -- Version 5: three steps.
    (
      '00000000-0000-4000-8000-0000000029a5'::uuid, 1::smallint, 0::smallint,
      'Opening the conversation', '<p>Opening the conversation.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029a5'::uuid, 2::smallint, 3::smallint,
      null, '<p>Following up.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029a5'::uuid, 3::smallint, 7::smallint,
      null, '<p>Closing the loop.</p>'
    ),
    -- Version 6: two steps that begin at position 2, so the version has no
    -- first step to carry a subject.
    (
      '00000000-0000-4000-8000-0000000029a6'::uuid, 2::smallint, 0::smallint,
      null, '<p>Opening the conversation.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029a6'::uuid, 3::smallint, 3::smallint,
      null, '<p>Following up.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029b2'::uuid, 1::smallint, 0::smallint,
      'Opening the conversation', '<p>Opening the conversation.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029b2'::uuid, 2::smallint, 3::smallint,
      null, '<p>Following up.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029b3'::uuid, 1::smallint, 0::smallint,
      'Opening the conversation', '<p>Opening the conversation.</p>'
    ),
    (
      '00000000-0000-4000-8000-0000000029b3'::uuid, 2::smallint, 3::smallint,
      null, '<p>Following up.</p>'
    )
) as fixture_steps(
  version_id, step_position, step_day_offset, step_subject, step_body
);

update app.campaigns as campaign_row
set status = launch.status::app.campaign_status,
    launched_version_id = campaign_row.current_version_id,
    launched_at = '2026-09-02T09:00:00Z'::timestamptz,
    client_reviewed_version_id = campaign_row.current_version_id,
    client_reviewed_by_member_id = '00000000-0000-4000-8000-000000002911',
    client_reviewed_at = '2026-09-02T08:00:00Z'::timestamptz
from (
  values
    ('00000000-0000-4000-8000-000000002966'::uuid, 'launched'),
    ('00000000-0000-4000-8000-000000002967'::uuid, 'paused')
) as launch(campaign_id, status)
where campaign_row.id = launch.campaign_id;

update app.campaigns
set status = 'archived'::app.campaign_status,
    archived_at = '2026-09-02T09:00:00Z'::timestamptz
where id = '00000000-0000-4000-8000-000000002964';

-- ---------------------------------------------------------------------------
-- Setting sending up opens a campaign and writes no sequence
-- ---------------------------------------------------------------------------

select
  set_up.outcome as setup_outcome,
  set_up.campaign_id as setup_campaign_id
from private.setup_role_sending(
  '00000000-0000-4000-8000-000000002911',
  '00000000-0000-4000-8000-000000002901',
  '00000000-0000-4000-8000-000000002935',
  'setuplaunchcareers.example'::extensions.citext,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'localPart', 'cy',
      'firstName', 'Cy',
      'lastName', 'Fixture',
      'title', 'Talent Partner'
    )
  ),
  'launch-gate-fixture-setup',
  '00000000-0000-4000-8000-0000000029f1'
) as set_up
\gset

select is(
  :'setup_outcome'::text,
  'set_up',
  'setting a Role up still orders its domain and mailbox in one transaction'
);

-- PRD V1-OUT-7: setup attaches to the campaign that exists or opens one. What
-- it no longer does is claim a sequence version was written.
select is(
  (
    select campaign_row.status::text
      || ':' || (campaign_row.current_version_id is null)::text
    from app.campaigns as campaign_row
    where campaign_row.id = :'setup_campaign_id'::uuid
  ),
  'draft:true',
  'setup opens the Role a draft campaign with no sequence written yet'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_versions as version_row
    where version_row.campaign_id = :'setup_campaign_id'::uuid
  ),
  0,
  'setup writes no campaign version at all'
);

select is(
  (
    select replayed.outcome || ':' || (
      replayed.campaign_id = :'setup_campaign_id'::uuid
    )::text
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002935',
      'setuplaunchcareers.example'::extensions.citext,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'localPart', 'cy',
          'firstName', 'Cy',
          'lastName', 'Fixture',
          'title', 'Talent Partner'
        )
      ),
      'launch-gate-fixture-setup',
      '00000000-0000-4000-8000-0000000029f1'
    ) as replayed
  ),
  'already_set_up:true',
  'replaying the same setup still returns the first result and its campaign'
);

-- ---------------------------------------------------------------------------
-- The sequence gate
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-4/A5. The Sequence Role's mailbox is warm and sendable, so
-- `sequence_version` is the only operand these assertions move.
select is(
  (
    select blocked.outcome || ':' || pg_catalog.array_to_string(
      blocked.unmet_gates, ','
    )
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  'blocked:sequence_version,client_review,published_members',
  'a current version with no steps is a campaign with nothing to send'
);

update app.campaigns
set current_version_id = '00000000-0000-4000-8000-0000000029a2'
where id = '00000000-0000-4000-8000-000000002961';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['sequence_version', 'client_review', 'published_members'],
  'one step is not a sequence'
);

-- Version 3 held a first step whose subject was whitespace, and reached the
-- gate as unsendable. Since 20260904100000 that row cannot be written at all,
-- so the coverage moves to the constraint that stops it. The gate still counts
-- the subject: neither check alone is trusted with a launch.
select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values (
      '00000000-0000-4000-8000-0000000029a3', 1, 0,
      '   ', '<p>Opening with nothing in the subject line.</p>', '{}'::jsonb
    )$$,
  '23514',
  null,
  'a blank opening subject cannot be written, so the gate never sees one'
);

update app.campaigns
set current_version_id = '00000000-0000-4000-8000-0000000029a6'
where id = '00000000-0000-4000-8000-000000002961';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['sequence_version', 'client_review', 'published_members'],
  'a version whose steps never reach position one has no opening subject'
);

-- Version 4 already carries a sendable sequence. Pointing the campaign back at
-- the empty version 1 proves the gate reads the current version's steps rather
-- than any steps the campaign happens to own.
update app.campaigns
set current_version_id = '00000000-0000-4000-8000-0000000029a1'
where id = '00000000-0000-4000-8000-000000002961';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['sequence_version', 'client_review', 'published_members'],
  'steps on a version the campaign is not pointing at do not open the gate'
);

update app.campaigns
set current_version_id = '00000000-0000-4000-8000-0000000029a4'
where id = '00000000-0000-4000-8000-000000002961';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['client_review', 'published_members'],
  'two steps with a body each and a subject on the first open the gate'
);

update app.campaigns
set current_version_id = '00000000-0000-4000-8000-0000000029a5'
where id = '00000000-0000-4000-8000-000000002961';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['client_review', 'published_members'],
  'a third step is a sequence too'
);

-- The gate counts a non-blank body on every step, and `campaign_steps_body_check`
-- is why that clause has nothing to catch today: a blank body cannot be stored
-- in the first place. The gate states the whole of what a sendable sequence is
-- rather than relying on which table checks happen to exist, because a launch
-- is irreversible and outward-facing.
select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values (
      '00000000-0000-4000-8000-0000000029a1', 1, 0,
      'Opening the conversation', '   ', '{}'::jsonb
    )$$,
  '23514',
  null,
  'a step with a blank body cannot be written, so the gate never sees one'
);

-- ---------------------------------------------------------------------------
-- Every refusal the command already had
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002912',
      '00000000-0000-4000-8000-000000002902',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member still cannot launch a campaign'
);

select is(
  (
    select refused.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-0000000029ff',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as refused
  ),
  'campaign_not_found',
  'a campaign that does not exist is named rather than blocked'
);

select is(
  (
    select refused.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      99::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as refused
  ),
  'conflict',
  'a stale lock version is still refused before any gate is read'
);

-- `already_launched` carries an empty gate array rather than a null one, so the
-- caller is told the campaign is live rather than that something is unmet.
select is(
  (
    select pg_catalog.array_agg(
      refused.outcome
      || ':' || pg_catalog.cardinality(refused.unmet_gates)::text
      order by attempt.ordinal
    )
    from (
      values
        (1, '00000000-0000-4000-8000-000000002966'::uuid),
        (2, '00000000-0000-4000-8000-000000002967'::uuid)
    ) as attempt(ordinal, campaign_id)
    cross join lateral private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      attempt.campaign_id,
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as refused
  ),
  array['already_launched:0', 'already_launched:0']::text[],
  'a launched campaign and a paused one are both refused as already launched'
);

select is(
  (
    select refused.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002964',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as refused
  ),
  'campaign_archived',
  'an archived campaign is refused by name rather than gated'
);

-- ---------------------------------------------------------------------------
-- Every warm-up gate the command already had
-- ---------------------------------------------------------------------------

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002962',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['sending_inbox', 'client_review', 'published_members', 'sender_identity'],
  'a Role with no mailbox at all is blocked on having one'
);

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002963',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array[
    'warmup_not_started', 'warmup_health_unknown', 'client_review',
    'published_members'
  ],
  'a mailbox with no warm-up clock has neither an elapsed time nor a score'
);

update app.sending_inboxes
set warmup_status = 'warming',
    warmup_started_at = pg_catalog.transaction_timestamp()
      - pg_catalog.make_interval(hours => 1),
    warmup_health_score = 98
where id = '00000000-0000-4000-8000-000000002953';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002963',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['warmup_time_floor', 'client_review', 'published_members'],
  'a healthy mailbox still inside the time floor keeps the gate shut'
);

update app.sending_inboxes
set warmup_started_at = pg_catalog.transaction_timestamp()
      - pg_catalog.make_interval(hours => 500),
    warmup_health_score = 1
where id = '00000000-0000-4000-8000-000000002953';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002963',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['warmup_health', 'client_review', 'published_members'],
  'a mailbox past the time floor with a poor score is still not sendable'
);

update app.sending_inboxes
set warmup_status = 'paused',
    warmup_health_score = 96
where id = '00000000-0000-4000-8000-000000002953';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002963',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['inbox_unusable', 'client_review', 'published_members'],
  'a paused mailbox past both floors is named unusable rather than sendable'
);

-- ---------------------------------------------------------------------------
-- Review, publication, and the launch itself
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-28: the review is of an exact version, so a review of the version
-- before this one does not carry over.
update app.campaigns
set client_reviewed_version_id = '00000000-0000-4000-8000-0000000029a4',
    client_reviewed_by_member_id = '00000000-0000-4000-8000-000000002911',
    client_reviewed_at = '2026-09-03T08:00:00Z'::timestamptz
where id = '00000000-0000-4000-8000-000000002961';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['client_review', 'published_members'],
  'a review of the previous version does not review the current one'
);

update app.campaigns
set client_reviewed_version_id = '00000000-0000-4000-8000-0000000029a5'
where id = '00000000-0000-4000-8000-000000002961';

select is(
  (
    select blocked.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002911',
      '00000000-0000-4000-8000-000000002901',
      '00000000-0000-4000-8000-000000002961',
      null::bigint,
      '00000000-0000-4000-8000-0000000029f1'
    ) as blocked
  ),
  array['published_members'],
  'reviewing the exact current version leaves only the published-members gate'
);

insert into app.people (id, full_name)
values (
  '00000000-0000-4000-8000-000000002991',
  'Launch Gate Fixture candidate'
);

-- candidacies_current_state_event_fkey is deferred, so the candidacy may name
-- the event that records how it reached its first state.
insert into app.candidacies (
  id, role_id, person_id, current_pipeline_state, current_state_event_id,
  surfaced_at
)
values (
  '00000000-0000-4000-8000-000000002992',
  '00000000-0000-4000-8000-000000002931',
  '00000000-0000-4000-8000-000000002991',
  'published',
  '00000000-0000-4000-8000-000000002993',
  pg_catalog.transaction_timestamp()
);

-- `candidate_state_events_initial_check` makes the first event a surfacing with
-- no prior state, and `candidate_state_events_actor_check` requires a Member
-- behind a member-made transition. Publishing is one, so the candidacy reaches
-- `published` the way the product would take it there.
insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id,
  from_state, to_state, actor_kind, actor_member_id, source_type, source_id, occurred_at
)
values
  (
    '00000000-0000-4000-8000-0000000029c3',
    '00000000-0000-4000-8000-000000002992',
    1,
    '00000000-0000-4000-8000-000000002931',
    '00000000-0000-4000-8000-000000002921',
    null,
    'surfaced',
    'system',
    null,
    'pgtap-launch-gate',
    null,
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000029c5',
    '00000000-0000-4000-8000-000000002992', 2,
    '00000000-0000-4000-8000-000000002931',
    '00000000-0000-4000-8000-000000002921', 'surfaced', 'cpl_approved',
    'member', '00000000-0000-4000-8000-000000002911',
    'pgtap-launch-gate', null, pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000002993',
    '00000000-0000-4000-8000-000000002992',
    3,
    '00000000-0000-4000-8000-000000002931',
    '00000000-0000-4000-8000-000000002921',
    'cpl_approved',
    'published',
    'member',
    '00000000-0000-4000-8000-000000002911',
    'campaign_membership',
    '00000000-0000-4000-8000-0000000029c4',
    pg_catalog.transaction_timestamp()
  );

insert into app.campaign_publication_batches (
  id, campaign_id, campaign_version_id, published_by_member_id,
  idempotency_key, confirmed_at, request_hash
)
values (
  '00000000-0000-4000-8000-000000002994',
  '00000000-0000-4000-8000-000000002961',
  '00000000-0000-4000-8000-0000000029a5',
  '00000000-0000-4000-8000-000000002911',
  'launch-gate-fixture-publication',
  pg_catalog.transaction_timestamp(),
  private.campaign_publication_request_hash(array['00000000-0000-4000-8000-000000002992'::uuid])
);

-- M3: the old success fixture now needs a genuinely verified selected email.
insert into app.contact_methods (
  id, person_id, kind, classification, value, normalized_value,
  verification_status, verified_at, first_seen_at, last_seen_at
)
values (
  '00000000-0000-4000-8000-0000000029c6',
  '00000000-0000-4000-8000-000000002991',
  'email', 'personal', 'launch-candidate@example.test', 'launch-candidate@example.test',
  'verified', pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
);

insert into app.campaign_memberships (
  id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
  role_id, person_id, status, published_at, selected_contact_method_id
)
values (
  '00000000-0000-4000-8000-0000000029c4',
  '00000000-0000-4000-8000-000000002961',
  '00000000-0000-4000-8000-0000000029a5',
  '00000000-0000-4000-8000-000000002994',
  '00000000-0000-4000-8000-000000002992',
  '00000000-0000-4000-8000-000000002931',
  '00000000-0000-4000-8000-000000002991',
  'email_eligible',
  pg_catalog.transaction_timestamp(),
  '00000000-0000-4000-8000-0000000029c6'
);

-- The launch itself runs as the web role, which is the only runtime allowed to.
reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select
  launched.outcome as launch_outcome,
  launched.launched_campaign_status::text as launch_status,
  launched.launched_lock_version::text as launch_lock_version,
  launched.effective_daily_cap::text as launch_cap,
  launched.policy_minimum_warmup_hours::text as launch_warmup_hours,
  launched.policy_minimum_health_score::text as launch_health_score,
  pg_catalog.array_length(launched.unmet_gates, 1) is null as launch_no_gates
from private.launch_campaign(
  '00000000-0000-4000-8000-000000002911',
  '00000000-0000-4000-8000-000000002901',
  '00000000-0000-4000-8000-000000002961',
  0::bigint,
  '00000000-0000-4000-8000-0000000029f1'
) as launched
\gset

reset role;
set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'outcome', :'launch_outcome'::text,
    'status', :'launch_status'::text,
    'lockVersion', :'launch_lock_version'::bigint,
    'cap', :'launch_cap'::smallint,
    'warmupHours', :'launch_warmup_hours'::integer,
    'healthScore', :'launch_health_score'::smallint,
    'noGates', :'launch_no_gates'::boolean
  ),
  pg_catalog.jsonb_build_object(
    'outcome', 'launched',
    'status', 'launched',
    'lockVersion', 1,
    'cap', (select policy.inbox_daily_send_cap from app.sending_policy as policy),
    'warmupHours', (
      select policy.minimum_warmup_hours from app.sending_policy as policy
    ),
    'healthScore', (
      select policy.minimum_health_score from app.sending_policy as policy
    ),
    'noGates', true
  ),
  'a reviewed, published campaign on a warm mailbox launches at one mailbox of capacity'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', campaign_row.status::text,
      'launchedCurrent',
        campaign_row.launched_version_id = campaign_row.current_version_id,
      'launchedAt', campaign_row.launched_at is not null,
      'audited', (
        select pg_catalog.count(*)
        from app.audit_events as audit_row
        where audit_row.action = 'campaign.launched'
          and audit_row.resource_type = 'campaign'
          and audit_row.resource_id = campaign_row.id
          and audit_row.member_id = '00000000-0000-4000-8000-000000002911'
          and audit_row.correlation_id
            = '00000000-0000-4000-8000-0000000029f1'
      )
    )
    from app.campaigns as campaign_row
    where campaign_row.id = '00000000-0000-4000-8000-000000002961'
  ),
  pg_catalog.jsonb_build_object(
    'status', 'launched',
    'launchedCurrent', true,
    'launchedAt', true,
    'audited', 1
  ),
  'the launch records the version it went out on and names the Member who sent it'
);

select * from finish();

rollback;
