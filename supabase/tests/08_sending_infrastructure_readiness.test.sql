begin;

select plan(41);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260831071531'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'sending infrastructure activation records an additive schema revision'
);

create temporary table expected_sending_functions (
  signature text primary key,
  web_executable boolean not null
) on commit drop;

insert into expected_sending_functions (signature, web_executable)
values
  ('private.load_role_outreach_summary(uuid,uuid,uuid)', true),
  ('private.load_sending_inboxes(uuid,uuid,uuid)', true),
  (
    'private.check_sending_domain_availability(uuid,uuid,extensions.citext)',
    true
  ),
  (
    'private.setup_role_sending(uuid,uuid,uuid,extensions.citext,jsonb,text,'
    || 'uuid)',
    true
  ),
  ('private.launch_campaign(uuid,uuid,uuid,bigint,uuid)', true),
  (
    'private.inbox_warmup_is_ready(timestamptz,smallint,integer,smallint,'
    || 'timestamptz)',
    false
  ),
  ('private.inbox_safe_to_send_at(timestamptz,integer)', false),
  ('private.current_sending_policy()', false);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_sending_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  8,
  'every sending function is an empty-path routine owned by the migrator'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public',
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'supabase_auth_admin',
        'provena_backup',
        'provena_worker'
      ]
    ) as role_names(role_name)
    cross join expected_sending_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      expected.signature,
      'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches a sending command'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_sending_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_web',
      expected.signature,
      'EXECUTE'
    ) <> expected.web_executable
  ),
  0,
  'the web runtime reaches exactly the five operator sending doors'
);

-- PRD V1-OUT-2, overridden: any deliverable local part is accepted, so the
-- naming reference table and its foreign key are gone and only shape remains.
select ok(
  pg_catalog.to_regclass('app.sending_inbox_function_names') is null,
  'no approved-function-name table remains'
);

-- The provider's number is the one it reports, kept for display; Provena's own
-- daily figure is the policy row. There is no second column and no literal.
select ok(
  not exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and attribute.attname = 'daily_cap'
      and not attribute.attisdropped
  )
  and not exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid
        in (
          pg_catalog.to_regclass('app.sending_inboxes'),
          pg_catalog.to_regclass('app.campaign_versions')
        )
      and constraint_row.contype = 'c'
      and constraint_row.conname in (
        'sending_inboxes_daily_cap_check',
        'sending_inboxes_provider_cap_check',
        'campaign_versions_cap_check'
      )
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%30%'
  ),
  'the daily_cap column is gone and no cap constraint hard-codes thirty a day'
);

-- PRD V1-OUT-27: safe_to_send_at is the gate's output, so it cannot exist
-- without the clock it is projected from.
select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and constraint_row.conname
        = 'sending_inboxes_safe_to_send_derivation_check'
      and constraint_row.contype = 'c'
      and constraint_row.convalidated
  ),
  'a safe-to-send projection requires the warm-up clock it derives from'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and attribute.attname in (
        'warmup_started_at',
        'warmup_health_score',
        'slow_ramp_enabled'
      )
      and not attribute.attisdropped
  ),
  3,
  'the inbox stores both gate operands and the ramp flag'
);

-- PRD V1-OUT-5, amended: the per-mailbox daily number is Provena's rather than
-- the provider's, so it is settings data beside the warm-up floor instead of a
-- ceiling copied from an account-type reference table.
select is(
  (
    select policy_row.minimum_warmup_hours
      || ':' || policy_row.minimum_health_score
      || ':' || policy_row.inbox_daily_send_cap
    from app.sending_policy as policy_row
  ),
  '96:70:150',
  'the sending policy ships as data at the four-day floor and 150 a day'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = pg_catalog.to_regclass('app.sending_policy')
      and constraint_row.conname = 'sending_policy_singleton_check'
      and constraint_row.contype = 'c'
  ),
  'the sending policy is a single unambiguous row'
);

-- A Role sends from several mailboxes belonging to several people, so a name
-- stored once per campaign could only sign one person's mail as another's.
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid
        = pg_catalog.to_regclass('app.campaign_versions')
      and attribute.attname in (
        'sending_inbox_id',
        'sender_display_name',
        'signature_text'
      )
      and not attribute.attisdropped
  ),
  0,
  'the campaign version carries the sequence and nothing about who sends it'
);

-- PRD V1-OUT-5, amended: the provider owns the ramped cap, so no protected
-- function writes one and the web role has no door to reach it through.
select ok(
  pg_catalog.to_regprocedure(
    'private.configure_inbox_daily_cap(uuid,uuid,uuid,smallint)'
  ) is null,
  'no protected function configures a daily cap'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000000801'),
  ('00000000-0000-4000-8000-000000000802');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000000811',
  '00000000-0000-4000-8000-000000000801',
  'sending@example.com',
  'Sending CPL'
);

insert into app.members (
  id,
  auth_user_id,
  email,
  status,
  revoked_at
)
values (
  '00000000-0000-4000-8000-000000000812',
  '00000000-0000-4000-8000-000000000802',
  'revoked-sending@example.com',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000000821',
  'Sending Fixture',
  'sending-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000000811'
);
update app.companies set primary_domain = slug::text || '.example.test' where primary_domain is null;


insert into app.roles (
  id,
  company_id,
  title,
  status,
  time_zone,
  hiring_manager_name,
  hiring_manager_email,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000000822',
    '00000000-0000-4000-8000-000000000821',
    'Senior SDR',
    'active',
    'America/New_York',
    'Sarah Fixture',
    'sarah@sending-fixture.example',
    '00000000-0000-4000-8000-000000000811'
  ),
  -- A Role with nothing set up yet, so the refusals below are refused for the
  -- reason under test rather than for already having a domain.
  (
    '00000000-0000-4000-8000-000000000823',
    '00000000-0000-4000-8000-000000000821',
    'Founding AE',
    'active',
    'America/New_York',
    'Sarah Fixture',
    'sarah@sending-fixture.example',
    '00000000-0000-4000-8000-000000000811'
  );

-- Setting a Role up happens once, so the result is captured once and every
-- later call in this suite is a genuine second attempt.
create temporary table role_sending_setup (
  outcome text,
  sending_domain_id uuid,
  campaign_id uuid,
  outbox_event_id uuid
) on commit drop;

insert into role_sending_setup
select *
from private.setup_role_sending(
  '00000000-0000-4000-8000-000000000811',
  '00000000-0000-4000-8000-000000000801',
  '00000000-0000-4000-8000-000000000822',
  'sendingfixturecareers.example'::extensions.citext,
  '[
    {
      "localPart": "sarah.chen",
      "firstName": "Sarah",
      "lastName": "Chen",
      "title": "Head of Talent"
    },
    {
      "localPart": "mike.ross",
      "firstName": "Mike",
      "lastName": "Ross",
      "title": "Recruiting Lead"
    },
    {
      "localPart": "rachel.zane",
      "firstName": "Rachel",
      "lastName": "Zane",
      "title": "Talent Partner"
    }
  ]'::jsonb,
  'sending-fixture-setup-1',
  '00000000-0000-4000-8000-000000000831'
);

-- PRD V1-OUT-1: the confirmation writes durable intent and an outbox row, and
-- calls no provider.
select is(
  (select setup_row.outcome from role_sending_setup as setup_row),
  'set_up',
  'an active operator can set a Role up with a domain and its mailboxes'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.idempotency_key = 'sending-fixture-setup-1'
      and event_row.event_type = 'provena/role-sending.setup.requested.v1'
      and event_row.status = 'pending'
      and event_row.payload_schema_version = 1
      and (
        select pg_catalog.array_agg(key_row.key order by key_row.key)
        from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row(key)
      ) = array[
        'candidacyId', 'causationId', 'companyId', 'correlationId',
        'outboxEventId', 'recordId', 'roleId', 'schemaVersion'
      ]::text[]
      and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
      and event_row.payload_json ->> 'recordId'
        = (select setup_row.sending_domain_id::text from role_sending_setup as setup_row)
  ),
  1,
  'setup appends one pending registered outbox row carrying the envelope only'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.action = 'role_sending.set_up'
      and audit_row.resource_type = 'sending_domain'
      and audit_row.resource_id
        = (select setup_row.sending_domain_id from role_sending_setup as setup_row)
      and audit_row.member_id = '00000000-0000-4000-8000-000000000811'
      and audit_row.correlation_id = '00000000-0000-4000-8000-000000000831'
  ),
  1,
  'setup leaves one audit row naming the operator who confirmed it'
);

-- The mailbox is a person, so each one carries its own name rather than
-- borrowing one the campaign holds on everybody's behalf. The provider
-- addresses that person by first and last name, so both are stored as typed.
select is(
  (
    select pg_catalog.array_agg(
      inbox_row.first_name || ' ' || inbox_row.last_name
      order by inbox_row.local_part collate pg_catalog."C"
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id
      = (select setup_row.sending_domain_id from role_sending_setup as setup_row)
  ),
  array['Mike Ross', 'Rachel Zane', 'Sarah Chen'],
  'every ordered mailbox carries the human it sends as'
);

select is(
  (
    select pg_catalog.array_agg(
      loaded.inbox_first_name || ' ' || loaded.inbox_last_name
      order by loaded.inbox_local_part collate pg_catalog."C"
    )
    from private.load_sending_inboxes(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select setup_row.sending_domain_id from role_sending_setup as setup_row)
    ) as loaded
  ),
  array['Mike Ross', 'Rachel Zane', 'Sarah Chen'],
  'the inbox loader returns each person as a first and a last name'
);

select is(
  (
    select campaign_row.status::text
      || ':' || (campaign_row.current_version_id is not null)::text
    from app.campaigns as campaign_row
    where campaign_row.id
      = (select setup_row.campaign_id from role_sending_setup as setup_row)
  ),
  'draft:false',
  'setup opens the Role a draft campaign with no sequence written yet'
);

select is(
  (
    select repeated.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000822',
      'sendingfixturecareers.example'::extensions.citext,
      '[{"localPart": "sarah.chen", "firstName": "Sarah", "lastName": "Chen",
         "title": "Head of Talent"}]'::jsonb,
      'sending-fixture-setup-1',
      '00000000-0000-4000-8000-000000000831'
    ) as repeated
  ),
  'already_set_up',
  'replaying one confirmation returns the first result'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_domains as domain_row
    where domain_row.role_id = '00000000-0000-4000-8000-000000000822'
  ),
  1,
  'the replay ordered no second domain'
);

-- A Role owns one domain, so a Role that has one has nothing left to set up
-- and a fresh confirmation is a mistake rather than a second order.
select is(
  (
    select second_setup.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000822',
      'secondfixturecareers.example'::extensions.citext,
      '[{"localPart": "sarah.chen", "firstName": "Sarah", "lastName": "Chen",
         "title": "Head of Talent"}]'::jsonb,
      'sending-fixture-setup-2',
      '00000000-0000-4000-8000-000000000832'
    ) as second_setup
  ),
  'role_already_set_up',
  'a Role that already owns a domain cannot be set up again'
);

select is(
  (
    select crowded.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000823',
      'crowdedfixturecareers.example'::extensions.citext,
      '[{"localPart": "one", "firstName": "One", "lastName": "Mailbox",
         "title": "One Title"},
        {"localPart": "two", "firstName": "Two", "lastName": "Mailbox",
         "title": "Two Title"},
        {"localPart": "three", "firstName": "Three", "lastName": "Mailbox",
         "title": "Three Title"},
        {"localPart": "four", "firstName": "Four", "lastName": "Mailbox",
         "title": "Four Title"}]'::jsonb,
      'sending-fixture-setup-3',
      '00000000-0000-4000-8000-000000000833'
    ) as crowded
  ),
  'too_many_inboxes',
  'a Role cannot be set up with more mailboxes than a domain may hold'
);

-- The column check would refuse this anyway; the command names the problem so
-- the caller is told what to fix instead of decoding a constraint violation.
select is(
  (
    select nameless.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000823',
      'namelessfixturecareers.example'::extensions.citext,
      '[{"localPart": "sarah.chen", "firstName": "   ", "lastName": "Chen",
         "title": "Head of Talent"}]'::jsonb,
      'sending-fixture-setup-4',
      '00000000-0000-4000-8000-000000000834'
    ) as nameless
  ),
  'invalid_request',
  'a mailbox with no human behind it is refused before anything is ordered'
);

-- The provider refuses the whole order on a blank last name, so the command
-- refuses it first. A title has its own field and never stands in for a name.
select is(
  (
    select surnameless.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000823',
      'surnamelesscareers.example'::extensions.citext,
      '[{"localPart": "sarah.chen", "firstName": "Sarah", "lastName": "  ",
         "title": "Head of Talent"}]'::jsonb,
      'sending-fixture-setup-6',
      '00000000-0000-4000-8000-000000000836'
    ) as surnameless
  ),
  'invalid_request',
  'a mailbox with a first name but no last name is refused'
);

select is(
  (
    select overlong.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000823',
      'overlongfirstcareers.example'::extensions.citext,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'localPart', 'sarah.chen',
          'firstName', pg_catalog.repeat('S', 61),
          'lastName', 'Chen',
          'title', 'Head of Talent'
        )
      ),
      'sending-fixture-setup-7',
      '00000000-0000-4000-8000-000000000837'
    ) as overlong
  ),
  'invalid_request',
  'a first name longer than sixty characters is refused'
);

select is(
  (
    select overlong.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000823',
      'overlonglastcareers.example'::extensions.citext,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'localPart', 'sarah.chen',
          'firstName', 'Sarah',
          'lastName', pg_catalog.repeat('C', 61),
          'title', 'Head of Talent'
        )
      ),
      'sending-fixture-setup-8',
      '00000000-0000-4000-8000-000000000838'
    ) as overlong
  ),
  'invalid_request',
  'a last name longer than sixty characters is refused'
);

select is(
  (
    select revoked.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000000812',
      '00000000-0000-4000-8000-000000000802',
      '00000000-0000-4000-8000-000000000823',
      'revokedcareers.example'::extensions.citext,
      '[{"localPart": "sarah.chen", "firstName": "Sarah", "lastName": "Chen",
         "title": "Head of Talent"}]'::jsonb,
      'sending-fixture-setup-5',
      '00000000-0000-4000-8000-000000000835'
    ) as revoked
  ),
  'actor_forbidden',
  'a revoked Member cannot set up sending infrastructure'
);

-- PRD V1-OUT-2, overridden: shape is the schema-level authority, and it still
-- binds a caller that bypasses the command.
select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email,
      first_name, last_name, title
    )
    select
      domain_row.id,
      domain_row.company_id,
      'sarah chen',
      'sarah chen@sendingfixturecareers.example'::extensions.citext,
      'Sarah', 'Chen',
      'Head of Talent'
    from app.sending_domains as domain_row
    where domain_row.domain_name
      = 'sendingfixturecareers.example'::extensions.citext$$,
  '23514',
  null,
  'the database itself refuses a local part that is not an address'
);

select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email,
      first_name, last_name, title
    )
    select
      domain_row.id,
      domain_row.company_id,
      'sarah+chen',
      'sarah+chen@sendingfixturecareers.example'::extensions.citext,
      'Sarah', 'Chen',
      'Head of Talent'
    from app.sending_domains as domain_row
    where domain_row.domain_name
      = 'sendingfixturecareers.example'::extensions.citext$$,
  '23514',
  null,
  'a plus-addressed local part is refused, because suppression strips the tag'
);

select throws_ok(
  $$update app.sending_inboxes
    set provider_reported_daily_cap = 0
    where local_part = 'sarah.chen'$$,
  '23514',
  null,
  'the check constraint still refuses a provider-reported cap of zero'
);

-- The clock is satisfied and the health score is not, so the cases below prove
-- that elapsed time alone does not open the gate.
update app.sending_inboxes
set
  warmup_status = 'warming',
  warmup_started_at = pg_catalog.transaction_timestamp()
    - pg_catalog.make_interval(hours => 120),
  warmup_health_score = 61
where local_part = 'sarah.chen'
  and sending_domain_id
    = (select setup_row.sending_domain_id from role_sending_setup as setup_row);

-- PRD V1-OUT-27: day five elapsed with health below threshold keeps the gate
-- shut. Both operands are read; neither alone decides.
select ok(
  not private.inbox_warmup_is_ready(
    pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => 120),
    72::smallint,
    96,
    90::smallint,
    pg_catalog.transaction_timestamp()
  ),
  'five elapsed days with a health score of 72 does not open the gate'
);

select ok(
  not private.inbox_warmup_is_ready(
    pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => 24),
    97::smallint,
    96,
    90::smallint,
    pg_catalog.transaction_timestamp()
  ),
  'a healthy inbox one day into warm-up does not open the gate'
);

select ok(
  not private.inbox_warmup_is_ready(
    pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => 120),
    null::smallint,
    96,
    90::smallint,
    pg_catalog.transaction_timestamp()
  ),
  'an unknown health score is not a passing health score'
);

select ok(
  private.inbox_warmup_is_ready(
    pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => 120),
    93::smallint,
    96,
    90::smallint,
    pg_catalog.transaction_timestamp()
  ),
  'elapsed time and health together open the gate'
);

-- PRD V1-OUT-4: the hard block lives at the database door too. The gate reads
-- every mailbox the Role owns, so the two mailboxes still at not_started leave
-- it shut for the same reason the warming one does. Setup wrote no sequence, so
-- the copy gate is unmet as well and is named first.
select is(
  (
    select launched.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select setup_row.campaign_id from role_sending_setup as setup_row),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  array[
    'sequence_version', 'warmup_health', 'client_review', 'published_members', 'sender_identity'
  ],
  'no sendable mailbox blocks launch and every unmet gate is named'
);

select is(
  (
    select launched.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select setup_row.campaign_id from role_sending_setup as setup_row),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  'blocked',
  'the launch command refuses rather than recording a launch'
);

update app.sending_inboxes
set
  warmup_started_at = pg_catalog.transaction_timestamp()
    - pg_catalog.make_interval(hours => 24),
  warmup_health_score = 98
where local_part = 'sarah.chen'
  and sending_domain_id
    = (select setup_row.sending_domain_id from role_sending_setup as setup_row);

select is(
  (
    select launched.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select setup_row.campaign_id from role_sending_setup as setup_row),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  array[
    'sequence_version', 'warmup_time_floor', 'client_review',
    'published_members', 'sender_identity'
  ],
  'a healthy inbox still inside the time floor keeps the gate shut'
);

select is(
  (
    select campaign_row.status::text
    from app.campaigns as campaign_row
    where campaign_row.id
      = (select setup_row.campaign_id from role_sending_setup as setup_row)
  ),
  'draft',
  'no blocked launch attempt moved the campaign out of draft'
);

\ir fixtures/sending-mailbox-identity.psql

-- One warm mailbox is enough to send, so the Role is not made to wait for the
-- other two. Capacity is Provena's fifteen a day times what can send today.
update app.sending_inboxes
set
  warmup_status = 'ready',
  warmup_started_at = pg_catalog.transaction_timestamp()
    - pg_catalog.make_interval(hours => 120),
  warmup_health_score = 95
where local_part = 'sarah.chen'
  and sending_domain_id
    = (select setup_row.sending_domain_id from role_sending_setup as setup_row);

select is(
  (
    select launched.effective_daily_cap
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select setup_row.campaign_id from role_sending_setup as setup_row),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  150::smallint,
  'one warm mailbox reports a day of 150 rather than nothing'
);

update app.sending_inboxes
set
  warmup_status = 'ready',
  warmup_started_at = pg_catalog.transaction_timestamp()
    - pg_catalog.make_interval(hours => 120),
  warmup_health_score = 95
where local_part = 'mike.ross'
  and sending_domain_id
    = (select setup_row.sending_domain_id from role_sending_setup as setup_row);

select is(
  (
    select launched.effective_daily_cap
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select setup_row.campaign_id from role_sending_setup as setup_row),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  300::smallint,
  'a second warm mailbox doubles the day without a second campaign'
);

select is(
  (
    select launched.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000812',
      '00000000-0000-4000-8000-000000000802',
      (select setup_row.campaign_id from role_sending_setup as setup_row),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  'actor_forbidden',
  'a revoked Member cannot launch a campaign'
);

select * from finish();

rollback;
