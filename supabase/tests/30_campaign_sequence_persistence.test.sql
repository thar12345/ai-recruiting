-- A sequence can be written, versioned and reloaded. Every one of the save
-- command's nine outcomes is asserted here, and so is every shape a version
-- may not take -- once through the command, which names the refusal, and once
-- through a direct insert, which is what a hand-crafted request would reach.
begin;

select plan(72);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904100000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'sequence persistence records an additive schema revision'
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
      pg_catalog.to_regprocedure(
        'private.assert_campaign_version_sequence_shape()'
      ),
      pg_catalog.to_regprocedure(
        'private.campaign_sequence_content_hash(jsonb)'
      ),
      pg_catalog.to_regprocedure('private.campaign_sequence_is_sendable(uuid)'),
      pg_catalog.to_regprocedure('private.load_campaign_sequence(uuid,uuid,uuid)'),
      pg_catalog.to_regprocedure(
        'private.save_campaign_sequence(uuid,uuid,uuid,bigint,uuid,jsonb,text,'
        || 'uuid,jsonb,text,uuid)'
      )
    )
  ),
  array[
    'assert_campaign_version_sequence_shape:provena_migrator:true:search_path=""',
    'campaign_sequence_content_hash:provena_migrator:false:search_path=""',
    'campaign_sequence_is_sendable:provena_migrator:false:search_path=""',
    'load_campaign_sequence:provena_migrator:true:search_path=""',
    'save_campaign_sequence:provena_migrator:true:search_path=""'
  ]::text[],
  'every new function is migrator-owned with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.load_campaign_sequence(uuid,uuid,uuid)',
        'private.save_campaign_sequence(uuid,uuid,uuid,bigint,uuid,jsonb,text,'
        || 'uuid,jsonb,text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime executes the sequence loader and the save command'
);

-- The helpers are reached only from inside a definer function, so no runtime
-- identity needs them and none is given them.
select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.assert_campaign_version_sequence_shape()',
        'private.campaign_sequence_content_hash(jsonb)',
        'private.campaign_sequence_is_sendable(uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no runtime identity executes the shape guard or either sequence helper'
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
        'private.load_campaign_sequence(uuid,uuid,uuid)',
        'private.save_campaign_sequence(uuid,uuid,uuid,bigint,uuid,jsonb,text,'
        || 'uuid,jsonb,text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches the sequence doors'
);

-- ---------------------------------------------------------------------------
-- The columns and the trigger
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      attribute.attname || ':' || attribute.attnotnull::text
      order by attribute.attname collate pg_catalog."C"
    )
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.campaign_versions')
      and not attribute.attisdropped
      and attribute.attname in (
        'company_brain_version_id', 'content_hash', 'job_description_version_id',
        'origin', 'restored_from_version_id', 'role_brain_version_id'
      )
  ),
  array[
    'company_brain_version_id:false',
    'content_hash:true',
    'job_description_version_id:false',
    'origin:true',
    'restored_from_version_id:false',
    'role_brain_version_id:false'
  ]::text[],
  'a version records its origin and content and may name what it was written against'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.campaign_steps')
      and not attribute.attisdropped
      and attribute.attname = 'is_breakup'
  ),
  'the breakup flag is gone; being last is what makes a step the breakup'
);

select ok(
  not (
    select attribute.attnotnull
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.campaign_steps')
      and attribute.attname = 'subject_template'
  ),
  'a follow-up carries no subject, so the column may be null'
);

select is(
  (
    select trigger_row.tgdeferrable::text
      || ':' || trigger_row.tginitdeferred::text
      || ':' || trigger_row.tgtype::integer::text
    from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = pg_catalog.to_regclass('app.campaign_steps')
      and trigger_row.tgname = 'campaign_steps_sequence_shape_check'
  ),
  'true:true:5',
  'the shape check is a deferred after-insert constraint trigger'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000003001'),
  ('00000000-0000-4000-8000-000000003002');

set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- The content hash
-- ---------------------------------------------------------------------------

select is(
  private.campaign_sequence_content_hash('[]'::jsonb),
  pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to('', 'UTF8')), 'hex'
  ),
  'a sequence with no steps hashes the empty string'
);

select is(
  private.campaign_sequence_content_hash(
    '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
      {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb
  ),
  private.campaign_sequence_content_hash(
    '[{"dayOffset":3,"body":"<p>b</p>"},
      {"dayOffset":0,"subject":" one ","body":"<p>a</p>"}]'::jsonb
  ),
  'the hash reads the sequence, not the order the caller listed it in or the space around a subject'
);

select isnt(
  private.campaign_sequence_content_hash(
    '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
      {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb
  ),
  private.campaign_sequence_content_hash(
    '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
      {"dayOffset":3,"body":"<p>b.</p>"}]'::jsonb
  ),
  'a changed body changes the hash'
);

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000003011',
  '00000000-0000-4000-8000-000000003001',
  'sequence-fixture@example.com',
  'Sequence CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000003012',
  '00000000-0000-4000-8000-000000003002',
  'sequence-revoked@example.com',
  'Sequence Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000003021',
  'Sequence Fixture',
  'sequence-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000003011'
);

-- One Role per state the command distinguishes, so no assertion has to undo
-- another one's setup.
insert into app.roles (
  id, company_id, title, status, time_zone, archived_at, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000003021',
  role_title,
  role_status::app.role_status,
  'America/New_York',
  -- `roles_archive_check` ties the status to the instant it was archived.
  case when role_status = 'archived'
    then pg_catalog.transaction_timestamp()
  end,
  '00000000-0000-4000-8000-000000003011'
from (
  values
    ('00000000-0000-4000-8000-000000003031'::uuid, 'Sequence Role', 'active'),
    ('00000000-0000-4000-8000-000000003032'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000003033'::uuid, 'Unapproved Role', 'active'),
    ('00000000-0000-4000-8000-000000003034'::uuid, 'Launched Role', 'active'),
    ('00000000-0000-4000-8000-000000003035'::uuid, 'Constraint Role', 'active')
) as fixture_roles(role_id, role_title, role_status);

-- The Brain the command joins. Every Role but the Unapproved one has an
-- approved version, so the only assertion that can be reading approval is the
-- one about approval.
insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    (
      '00000000-0000-4000-8000-000000003041'::uuid,
      '00000000-0000-4000-8000-000000003031'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003042'::uuid,
      '00000000-0000-4000-8000-000000003032'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003043'::uuid,
      '00000000-0000-4000-8000-000000003033'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003044'::uuid,
      '00000000-0000-4000-8000-000000003034'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003045'::uuid,
      '00000000-0000-4000-8000-000000003035'::uuid
    )
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'sequence-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000003011'
from (
  values
    (
      '00000000-0000-4000-8000-000000003051'::uuid,
      '00000000-0000-4000-8000-000000003041'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003052'::uuid,
      '00000000-0000-4000-8000-000000003042'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003054'::uuid,
      '00000000-0000-4000-8000-000000003044'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003055'::uuid,
      '00000000-0000-4000-8000-000000003045'::uuid
    )
) as fixture_versions(version_id, brain_id);

update app.role_brains as brain_row
set
  current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000003041'::uuid,
      '00000000-0000-4000-8000-000000003051'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003042'::uuid,
      '00000000-0000-4000-8000-000000003052'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003044'::uuid,
      '00000000-0000-4000-8000-000000003054'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000003045'::uuid,
      '00000000-0000-4000-8000-000000003055'::uuid
    )
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

-- ---------------------------------------------------------------------------
-- Who may save
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003012',
      '00000000-0000-4000-8000-000000003002',
      '00000000-0000-4000-8000-000000003031',
      null, null,
      '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
        {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-forbidden',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot write a Role''s copy'
);

select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-0000000030ff',
      null, null,
      '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
        {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-no-role',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'role_not_found',
  'a Role that does not exist has no sequence to write'
);

select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003032',
      null, null,
      '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
        {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-archived-role',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'role_not_found',
  'an archived Role is closed to a new sequence'
);

-- PRD V1-OUT-27. The Outreach tab is locked until the Brain is approved, but a
-- lock is a screen and this is the door.
select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003033',
      null, null,
      '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
        {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-unapproved-brain',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'role_brain_not_approved',
  'no copy is written against a Role Brain nobody approved'
);

-- ---------------------------------------------------------------------------
-- Every shape the command refuses by name
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from (
      values
        ('01_one_step', '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"}]'),
        (
          '02_four_steps',
          '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":3,"body":"<p>b</p>"},
            {"dayOffset":7,"body":"<p>c</p>"},
            {"dayOffset":11,"body":"<p>d</p>"}]'
        ),
        (
          '03_no_day_zero',
          '[{"dayOffset":1,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":3,"body":"<p>b</p>"}]'
        ),
        (
          '04_same_day_twice',
          '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":0,"body":"<p>b</p>"}]'
        ),
        (
          '05_day_fifteen',
          '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":15,"body":"<p>b</p>"}]'
        ),
        (
          '06_blank_body',
          '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":3,"body":"   "}]'
        ),
        (
          '07_markup_outside_the_five',
          '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":3,"body":"<p>b</p><script>alert(1)</script>"}]'
        ),
        (
          '08_non_text_opening_subject',
          '[{"dayOffset":0,"subject":123,"body":"<p>a</p>"},
            {"dayOffset":3,"body":"<p>b</p>"}]'
        ),
        (
          '09_follow_up_subject',
          '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":3,"subject":"two","body":"<p>b</p>"}]'
        ),
        (
          '10_fractional_day',
          '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
            {"dayOffset":3.5,"body":"<p>b</p>"}]'
        )
    ) as refusal(label, steps)
    cross join lateral private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      null, null,
      refusal.steps::jsonb,
      'cpl_edited', null, null, 'sequence-invalid-' || refusal.label,
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  array[
    '01_one_step:invalid_request',
    '02_four_steps:invalid_request',
    '03_no_day_zero:invalid_request',
    '04_same_day_twice:invalid_request',
    '05_day_fifteen:invalid_request',
    '06_blank_body:invalid_request',
    '07_markup_outside_the_five:invalid_request',
    '08_non_text_opening_subject:invalid_request',
    '09_follow_up_subject:invalid_request',
    '10_fractional_day:invalid_request'
  ]::text[],
  'every shape a sequence may not take is refused by name before anything is written'
);

select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      null, null,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'dayOffset', 0, 'subject', 'one',
          'body', '<p>' || pg_catalog.repeat('a', 10_001) || '</p>'
        ),
        pg_catalog.jsonb_build_object('dayOffset', 3, 'body', '<p>b</p>')
      ),
      'cpl_edited', null, null, 'sequence-body-too-long',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'invalid_request',
  'a body over ten thousand characters is refused'
);

select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      null, null,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'dayOffset', 0, 'subject', pg_catalog.repeat('s', 201),
          'body', '<p>a</p>'
        ),
        pg_catalog.jsonb_build_object('dayOffset', 3, 'body', '<p>b</p>')
      ),
      'cpl_edited', null, null, 'sequence-subject-too-long',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'invalid_request',
  'a subject over two hundred characters is refused'
);

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from (
      values
        ('11_unknown_origin', 'agent_wrote_it', null::uuid, 'sequence-origin'),
        ('12_restored_without_source', 'restored', null::uuid, 'sequence-restore'),
        (
          '13_blank_idempotency_key', 'cpl_edited', null::uuid, '   '
        )
    ) as refusal(label, origin, restored_from, idempotency_key)
    cross join lateral private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      null, null,
      '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
        {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb,
      refusal.origin, refusal.restored_from, null, refusal.idempotency_key,
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  array[
    '11_unknown_origin:invalid_request',
    '12_restored_without_source:invalid_request',
    '13_blank_idempotency_key:invalid_request'
  ]::text[],
  'a request that does not say where the version came from, or cannot be replayed, is refused'
);

savepoint blank_subject_checks;
select saved.* from private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000003011', '00000000-0000-4000-8000-000000003001',
  '00000000-0000-4000-8000-000000003031', null, null,
  '[{"dayOffset":0,"subject":"   ","body":"<p>Opening.</p>"},{"dayOffset":3,"body":"<p>Following up.</p>"}]',
  'cpl_edited',null,null,'blank-subject-save','00000000-0000-4000-8000-0000000030f1'
) saved
\gset blank_
select is(:'blank_outcome'::text, 'saved', 'a deliberately blank first subject can be saved');
select is((select pg_catalog.array_agg(subject_template order by position) from app.campaign_steps
  where campaign_version_id=:'blank_version_id'), array['',null]::text[], 'blank is canonical empty text; follow-ups remain null');
select ok(private.campaign_sequence_is_sendable(:'blank_version_id'), 'blank subject does not block an otherwise sendable sequence');
select is((select loaded.current_version_json->'steps'->0->>'subject' from private.load_campaign_sequence(
  '00000000-0000-4000-8000-000000003011','00000000-0000-4000-8000-000000003001','00000000-0000-4000-8000-000000003031') loaded),
  '', 'the member loader returns the deliberately empty subject');
select ok((select client_reviewed_version_id is null from app.campaigns where id=:'blank_campaign_id'), 'saving a blank subject does not grant client review');
select is((select saved.outcome from private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000003011', '00000000-0000-4000-8000-000000003001',
  '00000000-0000-4000-8000-000000003031', null, null,
  '[{"dayOffset":0,"subject":"","body":"<p>Opening.</p>"},{"dayOffset":3,"body":"<p>Following up.</p>"}]',
  'cpl_edited',null,null,'blank-subject-save','00000000-0000-4000-8000-0000000030f1') saved),
  'replayed', 'blank-subject retry is idempotent');
select is((select saved.outcome from private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000003011', '00000000-0000-4000-8000-000000003001',
  '00000000-0000-4000-8000-000000003031', :'blank_lock_version', :'blank_version_id',
  '[{"dayOffset":0,"subject":null,"body":"<p>Opening.</p>"},{"dayOffset":3,"body":"<p>Following up.</p>"}]',
  'cpl_edited',null,null,'blank-subject-unchanged','00000000-0000-4000-8000-0000000030f1') saved),
  'unchanged', 'null input and blank text normalize to the same copy');
select is((select saved.outcome from private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000003011', '00000000-0000-4000-8000-000000003001',
  '00000000-0000-4000-8000-000000003031', :'blank_lock_version', :'blank_version_id',
  '[{"dayOffset":0,"body":"<p>Opening.</p>"},{"dayOffset":3,"body":"<p>Following up.</p>"}]',
  'cpl_edited',null,null,'blank-subject-omitted','00000000-0000-4000-8000-0000000030f1') saved),
  'unchanged', 'an omitted first subject normalizes to empty text');
select is((select pg_catalog.count(*)::integer from app.campaign_versions where campaign_id=:'blank_campaign_id'),1,'replay and normalization do not create extra versions');
rollback to savepoint blank_subject_checks;

-- ---------------------------------------------------------------------------
-- The first save
-- ---------------------------------------------------------------------------

select
  saved.outcome as first_outcome,
  saved.campaign_id as first_campaign_id,
  saved.version_id as first_version_id,
  saved.version_number as first_version_number,
  saved.lock_version as first_lock_version
from private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000003011',
  '00000000-0000-4000-8000-000000003001',
  '00000000-0000-4000-8000-000000003031',
  null, null,
  '[{"dayOffset":3,"body":"<p>Following up.</p>"},
    {"dayOffset":0,"subject":"quick one","body":"<p>Opening.</p>"}]'::jsonb,
  'cpl_edited', null, null, 'sequence-first-save',
  '00000000-0000-4000-8000-0000000030f1'
) as saved
\gset

select is(
  :'first_outcome'::text || ':' || :'first_version_number'::text
    || ':' || :'first_lock_version'::text,
  'saved:1:1',
  'the first save opens version one and takes the campaign''s first lock'
);

-- PRD V1-OUT-7: a campaign is opened by whichever comes first, writing copy or
-- ordering a domain.
select is(
  (
    select campaign_row.status::text
      || ':' || (campaign_row.current_version_id
        = :'first_version_id'::uuid)::text
    from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000003031'
  ),
  'draft:true',
  'writing copy opens the Role a draft campaign pointed at the new version'
);

-- PRD V1-OUT-8: position is the rank by day offset, so the array order the
-- editor happened to post in decides nothing.
select is(
  (
    select pg_catalog.array_agg(
      step_row.position::text
      || ':' || step_row.day_offset::text
      || ':' || coalesce(step_row.subject_template, '-')
      order by step_row.position
    )
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = :'first_version_id'::uuid
  ),
  array['1:0:quick one', '2:3:-']::text[],
  'the steps are numbered by day offset and only the first carries a subject'
);

select is(
  (
    select version_row.origin
      || ':' || (version_row.parent_version_id is null)::text
      || ':' || (version_row.content_hash = private.campaign_sequence_content_hash(
        '[{"dayOffset":0,"subject":"quick one","body":"<p>Opening.</p>"},
          {"dayOffset":3,"body":"<p>Following up.</p>"}]'::jsonb
      ))::text
    from app.campaign_versions as version_row
    where version_row.id = :'first_version_id'::uuid
  ),
  'cpl_edited:true:true',
  'the version records where it came from and the exact content it holds'
);

-- H2: the copy is client-confidential, so the audit says a version exists and
-- never what it says.
select is(
  (
    select audit_row.after_json::text
    from app.audit_events as audit_row
    where audit_row.action = 'campaign.sequence_saved'
      and audit_row.resource_id = :'first_version_id'::uuid
  ),
  '{"origin": "cpl_edited", "stepCount": 2, "versionNumber": 1}',
  'the audit records the version and its origin, never a word of the copy'
);

-- A6/H3: writing copy is not an order, so nothing is queued.
select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.aggregate_id = :'first_campaign_id'::uuid
  ),
  0,
  'saving a sequence appends no outbox row and contacts no provider'
);

-- ---------------------------------------------------------------------------
-- Replaying, changing nothing, and losing a race
-- ---------------------------------------------------------------------------

select is(
  (
    select replayed.outcome || ':' || replayed.version_number::text
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      null, null,
      '[{"dayOffset":0,"subject":"quick one","body":"<p>Opening.</p>"},
        {"dayOffset":3,"body":"<p>Following up.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-first-save',
      '00000000-0000-4000-8000-0000000030f1'
    ) as replayed
  ),
  'replayed:1',
  'a retried save answers with the version it already wrote'
);

select is(
  (
    select unchanged.outcome
      || ':' || unchanged.version_number::text
      || ':' || unchanged.lock_version::text
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      1::bigint,
      :'first_version_id'::uuid,
      '[{"dayOffset":0,"subject":"quick one","body":"<p>Opening.</p>"},
        {"dayOffset":3,"body":"<p>Following up.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-unchanged',
      '00000000-0000-4000-8000-0000000030f1'
    ) as unchanged
  ),
  'unchanged:1:1',
  'a save that changed nothing writes nothing and leaves the lock where it was'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.campaign_versions as version_row
    where version_row.campaign_id = :'first_campaign_id'::uuid
  ),
  1,
  'the no-op save appended no version'
);

select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      1::bigint,
      null,
      '[{"dayOffset":0,"subject":"different","body":"<p>Different.</p>"},
        {"dayOffset":5,"body":"<p>Later.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-stale-pointer',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'conflict',
  'a save against a version that is no longer current is refused'
);

select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031',
      99::bigint,
      :'first_version_id'::uuid,
      '[{"dayOffset":0,"subject":"different","body":"<p>Different.</p>"},
        {"dayOffset":5,"body":"<p>Later.</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-stale-lock',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'conflict',
  'a save against a stale lock version is refused'
);

select is(
  (
    select version_row.version_number
    from app.campaigns as campaign_row
    join app.campaign_versions as version_row
      on version_row.id = campaign_row.current_version_id
    where campaign_row.id = :'first_campaign_id'::uuid
  ),
  1,
  'neither refused save overwrote anything'
);

-- ---------------------------------------------------------------------------
-- The second save
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-28: a client reviews an exact version, so the tick is a pointer.
-- Appending a version is what clears it, without a trigger anyone can forget.
update app.campaigns
set
  client_reviewed_version_id = :'first_version_id'::uuid,
  client_reviewed_by_member_id = '00000000-0000-4000-8000-000000003011',
  client_reviewed_at = pg_catalog.transaction_timestamp()
where id = :'first_campaign_id'::uuid;

select
  saved.version_id as second_version_id,
  saved.version_number as second_version_number,
  saved.lock_version as second_lock_version
from private.save_campaign_sequence(
  '00000000-0000-4000-8000-000000003011',
  '00000000-0000-4000-8000-000000003001',
  '00000000-0000-4000-8000-000000003031',
  1::bigint,
  :'first_version_id'::uuid,
  '[{"dayOffset":0,"subject":"quick one","body":"<p>Opening.</p>"},
    {"dayOffset":3,"body":"<p>Following up.</p>"},
    {"dayOffset":7,"body":"<p>Closing the loop.</p>"}]'::jsonb,
  'cpl_edited', null, null, 'sequence-second-save',
  '00000000-0000-4000-8000-0000000030f1'
) as saved
\gset

select is(
  :'second_version_number'::text || ':' || :'second_lock_version'::text,
  '2:2',
  'a third step appends version two and takes the next lock'
);

select is(
  (
    select (version_row.parent_version_id = :'first_version_id'::uuid)::text
      || ':' || (campaign_row.current_version_id
        = :'second_version_id'::uuid)::text
      || ':' || (campaign_row.client_reviewed_version_id
        = :'first_version_id'::uuid)::text
    from app.campaign_versions as version_row
    join app.campaigns as campaign_row
      on campaign_row.id = version_row.campaign_id
    where version_row.id = :'second_version_id'::uuid
  ),
  'true:true:true',
  'the new version descends from the reviewed one, and the tick still names the version the client saw'
);

select is(
  (
    select pg_catalog.array_agg(
      step_row.position::text || ':' || step_row.day_offset::text
      order by step_row.position
    )
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = :'second_version_id'::uuid
  ),
  array['1:0', '2:3', '3:7']::text[],
  'three steps are stored in day order'
);

-- ---------------------------------------------------------------------------
-- A launched campaign is not edited
-- ---------------------------------------------------------------------------

insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000003061',
  '00000000-0000-4000-8000-000000003021',
  '00000000-0000-4000-8000-000000003034',
  'draft',
  '00000000-0000-4000-8000-000000003071',
  '00000000-0000-4000-8000-000000003011'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values (
  '00000000-0000-4000-8000-000000003071',
  '00000000-0000-4000-8000-000000003061',
  '00000000-0000-4000-8000-000000003021',
  1, 1,
  '00000000-0000-4000-8000-000000003011',
  'agent_drafted',
  private.campaign_sequence_content_hash('[]'::jsonb)
);

update app.campaigns
set
  status = 'launched'::app.campaign_status,
  launched_version_id = '00000000-0000-4000-8000-000000003071',
  launched_at = pg_catalog.transaction_timestamp(),
  client_reviewed_version_id = '00000000-0000-4000-8000-000000003071',
  client_reviewed_by_member_id = '00000000-0000-4000-8000-000000003011',
  client_reviewed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000003061';

-- PRD V1-OUT-12: a launched campaign is sending, so its copy is settled until
-- it is paused.
select is(
  (
    select refused.outcome
    from private.save_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003034',
      null,
      '00000000-0000-4000-8000-000000003071',
      '[{"dayOffset":0,"subject":"one","body":"<p>a</p>"},
        {"dayOffset":3,"body":"<p>b</p>"}]'::jsonb,
      'cpl_edited', null, null, 'sequence-launched',
      '00000000-0000-4000-8000-0000000030f1'
    ) as refused
  ),
  'campaign_locked',
  'a launched campaign''s copy cannot be edited until it is paused'
);

-- ---------------------------------------------------------------------------
-- Reading it back
-- ---------------------------------------------------------------------------

select is(
  (
    select loaded.outcome
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003012',
      '00000000-0000-4000-8000-000000003002',
      '00000000-0000-4000-8000-000000003031'
    ) as loaded
  ),
  'actor_forbidden',
  'a revoked Member cannot read a Role''s copy either'
);

select is(
  (
    select loaded.outcome
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003032'
    ) as loaded
  ),
  'role_not_found',
  'an archived Role has no sequence to read'
);

select is(
  (
    select loaded.outcome
      || ':' || loaded.lock_version::text
      || ':' || loaded.role_brain_approved::text
      || ':' || (loaded.launched_at is null)::text
      || ':' || (loaded.current_version_id = :'second_version_id'::uuid)::text
      || ':' || (loaded.current_version_json ->> 'authorName')
      || ':' || pg_catalog.jsonb_array_length(
        loaded.current_version_json -> 'steps'
      )::text
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031'
    ) as loaded
  ),
  'loaded:2:true:true:true:Sequence CPL:3',
  'the loader returns the current version, who wrote it, and its steps'
);

select is(
  (
    select loaded.current_version_json -> 'steps' -> 0
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031'
    ) as loaded
  ) - 'stepId',
  '{"body": "<p>Opening.</p>", "subject": "quick one", "position": 1,
    "dayOffset": 0, "variables": []}'::jsonb,
  'a step arrives with its day, subject, body and the variables it uses'
);

-- CS1 stopped `setup_role_sending` creating an empty version 1, but the rows it
-- already created are immutable and stay. A null pointer and a pointer at a
-- version with no steps both mean "no sequence written yet", and neither is an
-- error.
select is(
  (
    select loaded.outcome
      || ':' || (loaded.campaign_id is null)::text
      || ':' || loaded.role_brain_approved::text
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003035'
    ) as loaded
  ),
  'loaded:true:true',
  'a Role whose campaign has not been opened loads as a Role with no sequence'
);

select is(
  (
    select loaded.outcome
      || ':' || pg_catalog.jsonb_array_length(
        loaded.current_version_json -> 'steps'
      )::text
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003034'
    ) as loaded
  ),
  'loaded:0',
  'a version with no steps loads as a version holding none, not as no version'
);

select is(
  (
    select loaded.role_brain_approved
    from private.load_campaign_sequence(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003033'
    ) as loaded
  ),
  false,
  'a Role whose Brain is still a draft says so'
);

-- ---------------------------------------------------------------------------
-- The launch gate reads the same operand the card does
-- ---------------------------------------------------------------------------

select is(
  (
    select summary.campaign_sequence_sendable
    from private.load_role_outreach_summary(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003031'
    ) as summary
  ),
  true,
  'the sending summary reports a written sequence as sendable'
);

select is(
  (
    select summary.campaign_sequence_sendable
    from private.load_role_outreach_summary(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003034'
    ) as summary
  ),
  false,
  'a campaign pointed at a version with no steps is not sendable'
);

select is(
  (
    select summary.campaign_sequence_sendable
    from private.load_role_outreach_summary(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003035'
    ) as summary
  ),
  false,
  'a Role with no campaign at all is not sendable'
);

-- ---------------------------------------------------------------------------
-- Versions and steps are product history
-- ---------------------------------------------------------------------------

select throws_ok(
  $$update app.campaign_versions
    set origin = 'agent_drafted'
    where id = '00000000-0000-4000-8000-000000003071'$$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'a version cannot be rewritten after the fact'
);

select throws_ok(
  $$delete from app.campaign_versions
    where id = '00000000-0000-4000-8000-000000003071'$$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'a version cannot be deleted'
);

select throws_ok(
  'update app.campaign_steps set body_template = ''<p>rewritten</p>'''
  || ' where campaign_version_id = ' || quote_literal(:'second_version_id'),
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'a step cannot be rewritten after the fact'
);

select throws_ok(
  'delete from app.campaign_steps'
  || ' where campaign_version_id = ' || quote_literal(:'second_version_id'),
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'a step cannot be deleted'
);

-- ---------------------------------------------------------------------------
-- What the schema refuses, whoever is writing
-- ---------------------------------------------------------------------------

-- Every version below hangs off one campaign the command never touches, so a
-- refusal cannot disturb an earlier assertion.
insert into app.campaigns (
  id, company_id, role_id, status, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000003062',
  '00000000-0000-4000-8000-000000003021',
  '00000000-0000-4000-8000-000000003035',
  'draft',
  '00000000-0000-4000-8000-000000003011'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
select
  version_id,
  '00000000-0000-4000-8000-000000003062',
  '00000000-0000-4000-8000-000000003021',
  version_number,
  1,
  '00000000-0000-4000-8000-000000003011',
  'cpl_edited',
  private.campaign_sequence_content_hash('[]'::jsonb)
from (
  values
    ('00000000-0000-4000-8000-000000003081'::uuid, 1),
    ('00000000-0000-4000-8000-000000003082'::uuid, 2),
    ('00000000-0000-4000-8000-000000003083'::uuid, 3),
    ('00000000-0000-4000-8000-000000003084'::uuid, 4),
    ('00000000-0000-4000-8000-000000003085'::uuid, 5),
    ('00000000-0000-4000-8000-000000003086'::uuid, 6),
    ('00000000-0000-4000-8000-000000003087'::uuid, 7)
) as scratch_versions(version_id, version_number);

select throws_ok(
  $$insert into app.campaign_versions (
      id, campaign_id, company_id, version_number, schema_version,
      created_by_member_id, origin, content_hash
    )
    values (
      '00000000-0000-4000-8000-0000000030a1',
      '00000000-0000-4000-8000-000000003062',
      '00000000-0000-4000-8000-000000003021',
      8, 1,
      '00000000-0000-4000-8000-000000003011',
      'transcribed',
      private.campaign_sequence_content_hash('[]'::jsonb)
    )$$,
  '23514',
  null,
  'a version claims one of the three origins or none at all'
);

select throws_ok(
  $$insert into app.campaign_versions (
      id, campaign_id, company_id, version_number, schema_version,
      created_by_member_id, origin, restored_from_version_id, content_hash
    )
    values (
      '00000000-0000-4000-8000-0000000030a2',
      '00000000-0000-4000-8000-000000003062',
      '00000000-0000-4000-8000-000000003021',
      8, 1,
      '00000000-0000-4000-8000-000000003011',
      'cpl_edited',
      '00000000-0000-4000-8000-000000003081',
      private.campaign_sequence_content_hash('[]'::jsonb)
    )$$,
  '23514',
  null,
  'only a restored version names the version it was restored from'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values (
      '00000000-0000-4000-8000-000000003081', 1, 0,
      null, '<p>No subject at all.</p>', '[]'::jsonb
    )$$,
  '23514',
  null,
  'the first step must carry a subject'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values (
      '00000000-0000-4000-8000-000000003081', 2, 3,
      'A second subject', '<p>Following up.</p>', '[]'::jsonb
    )$$,
  '23514',
  null,
  'a follow-up carries no subject of its own; it replies on the first step''s thread'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    select
      '00000000-0000-4000-8000-000000003081', 1, 0,
      'Long', '<p>' || pg_catalog.repeat('a', 10001) || '</p>', '[]'::jsonb$$,
  '23514',
  null,
  'a body over ten thousand characters cannot be stored'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values (
      '00000000-0000-4000-8000-000000003081', 1, 0,
      'Scripted', '<p>Hello.</p><script>alert(1)</script>', '[]'::jsonb
    )$$,
  '23514',
  null,
  'the markup backstop refuses a tag name outside the five the sanitiser keeps'
);

-- The shape trigger is deferred, so it judges the finished set at commit. Made
-- immediate, it also judges everything already written -- which is how the
-- command's own two saves are put in front of it here.
set constraints app.campaign_steps_sequence_shape_check immediate;

select pass(
  'the sequences the command wrote satisfy the shape check when it is enforced'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values (
      '00000000-0000-4000-8000-000000003082', 1, 0,
      'Alone', '<p>The only step there is.</p>', '[]'::jsonb
    )$$,
  '23514',
  'campaign version 00000000-0000-4000-8000-000000003082 holds 1 steps; a sequence is two or three',
  'one step is not a sequence'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values
      ('00000000-0000-4000-8000-000000003083', 1, 0, 'One', '<p>a</p>', '[]'::jsonb),
      ('00000000-0000-4000-8000-000000003083', 2, 3, null, '<p>b</p>', '[]'::jsonb),
      ('00000000-0000-4000-8000-000000003083', 3, 7, null, '<p>c</p>', '[]'::jsonb),
      ('00000000-0000-4000-8000-000000003083', 4, 11, null, '<p>d</p>', '[]'::jsonb)$$,
  '23514',
  'campaign version 00000000-0000-4000-8000-000000003083 holds 4 steps; a sequence is two or three',
  'four steps is one email too many'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values
      ('00000000-0000-4000-8000-000000003084', 1, 1, 'One', '<p>a</p>', '[]'::jsonb),
      ('00000000-0000-4000-8000-000000003084', 2, 3, null, '<p>b</p>', '[]'::jsonb)$$,
  '23514',
  'campaign version 00000000-0000-4000-8000-000000003084 starts on day 1; the first step goes out on day 0',
  'the first step goes out the day a candidate enters the sequence'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values
      ('00000000-0000-4000-8000-000000003085', 1, 0, 'One', '<p>a</p>', '[]'::jsonb),
      ('00000000-0000-4000-8000-000000003085', 2, 15, null, '<p>b</p>', '[]'::jsonb)$$,
  '23514',
  'campaign version 00000000-0000-4000-8000-000000003085 ends on day 15; the last step goes out by day 14',
  'a sequence still running after a fortnight has stopped being a note'
);

select throws_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values
      ('00000000-0000-4000-8000-000000003086', 1, 3, 'One', '<p>a</p>', '[]'::jsonb),
      ('00000000-0000-4000-8000-000000003086', 2, 0, null, '<p>b</p>', '[]'::jsonb)$$,
  '23514',
  'campaign version 00000000-0000-4000-8000-000000003086 numbers a step against a different day order',
  'position is the rank by day offset, never a number set beside it'
);

select lives_ok(
  $$insert into app.campaign_steps (
      campaign_version_id, position, day_offset,
      subject_template, body_template, template_variables_json
    )
    values
      ('00000000-0000-4000-8000-000000003087', 1, 0, 'One', '<p>a</p>', '[]'::jsonb),
      ('00000000-0000-4000-8000-000000003087', 2, 14, null, '<p>b</p>', '[]'::jsonb)$$,
  'two steps a fortnight apart, numbered by day, are a sequence'
);

select finish();

rollback;
