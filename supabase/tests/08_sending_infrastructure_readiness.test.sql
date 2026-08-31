begin;

select plan(34);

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
    'private.order_sending_domain(uuid,uuid,uuid,extensions.citext,text[],'
    || 'text,text,text,uuid)',
    true
  ),
  ('private.configure_inbox_daily_cap(uuid,uuid,uuid,smallint)', true),
  ('private.launch_campaign(uuid,uuid,uuid,bigint,uuid)', true),
  (
    'private.inbox_warmup_is_ready(timestamptz,smallint,integer,smallint,'
    || 'timestamptz)',
    false
  ),
  ('private.inbox_safe_to_send_at(timestamptz,integer)', false),
  ('private.current_sending_warmup_policy()', false);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_sending_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  9,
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
  'the web runtime reaches exactly the six operator sending doors'
);

-- PRD V1-OUT-2: the rule is enforced by reference, not by a writer's care.
select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and constraint_row.conname = 'sending_inboxes_local_part_function_fkey'
      and constraint_row.contype = 'f'
      and constraint_row.convalidated
      and constraint_row.confrelid
        = pg_catalog.to_regclass('app.sending_inbox_function_names')
  ),
  'an inbox local part must be an approved function name'
);

-- PRD V1-OUT-5: the ceiling on the row is provably the one the account type
-- carries, so a writer cannot invent a higher one.
select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and constraint_row.conname = 'sending_inboxes_account_type_fkey'
      and constraint_row.contype = 'f'
      and constraint_row.convalidated
      and constraint_row.confrelid
        = pg_catalog.to_regclass('app.sending_account_types')
  ),
  'the copied cap ceiling is bound to the account type it came from'
);

select ok(
  not exists (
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
        'campaign_versions_cap_check'
      )
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%30%'
  ),
  'no cap constraint hard-codes the thirty-a-day ceiling any more'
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
        'slow_ramp_enabled',
        'provider_account_type',
        'daily_cap_ceiling'
      )
      and not attribute.attisdropped
  ),
  5,
  'the inbox stores both gate operands, the ramp flag, and the account type'
);

select is(
  (
    select policy_row.minimum_warmup_hours || ':' || policy_row.minimum_health_score
    from app.sending_warmup_policy as policy_row
  ),
  '96:70',
  'the readiness policy ships as data at the four-day floor'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid
        = pg_catalog.to_regclass('app.sending_warmup_policy')
      and constraint_row.conname = 'sending_warmup_policy_singleton_check'
      and constraint_row.contype = 'c'
  ),
  'the readiness policy is a single unambiguous row'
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
values (
  '00000000-0000-4000-8000-000000000822',
  '00000000-0000-4000-8000-000000000821',
  'Senior SDR',
  'active',
  'America/New_York',
  'Sarah Fixture',
  'sarah@sending-fixture.example',
  '00000000-0000-4000-8000-000000000811'
);

-- PRD V1-OUT-1: the confirmation writes durable intent and an outbox row, and
-- calls no provider.
select is(
  (
    select ordered.outcome
    from private.order_sending_domain(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000822',
      'sendingfixturecareers.example'::extensions.citext,
      array['recruiting', 'talent'],
      'Sarah at Sending Fixture',
      'Sarah',
      'sending-fixture-order-1',
      '00000000-0000-4000-8000-000000000831'
    ) as ordered
  ),
  'ordered',
  'an active operator can order a lookalike domain'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.idempotency_key = 'sending-fixture-order-1'
      and event_row.event_type = 'sending_domain.order_requested'
      and event_row.status = 'pending'
      and event_row.payload_schema_version = 1
      and not (event_row.payload_json ? 'domainName')
  ),
  1,
  'the order appends one pending outbox row carrying identifiers only'
);

select is(
  (
    select ordered.outcome
    from private.order_sending_domain(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000822',
      'sendingfixturecareers.example'::extensions.citext,
      array['recruiting', 'talent'],
      'Sarah at Sending Fixture',
      'Sarah',
      'sending-fixture-order-1',
      '00000000-0000-4000-8000-000000000831'
    ) as ordered
  ),
  'already_ordered',
  'replaying one confirmation does not order a second domain'
);

select is(
  (
    select ordered.outcome
    from private.order_sending_domain(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      '00000000-0000-4000-8000-000000000822',
      'personfixturecareers.example'::extensions.citext,
      array['sarah'],
      'Sarah at Sending Fixture',
      'Sarah',
      'sending-fixture-order-2',
      '00000000-0000-4000-8000-000000000832'
    ) as ordered
  ),
  'inbox_not_function_named',
  'a person-named inbox is refused before anything is written'
);

select is(
  (
    select ordered.outcome
    from private.order_sending_domain(
      '00000000-0000-4000-8000-000000000812',
      '00000000-0000-4000-8000-000000000802',
      '00000000-0000-4000-8000-000000000822',
      'revokedcareers.example'::extensions.citext,
      array['recruiting'],
      'Sarah at Sending Fixture',
      'Sarah',
      'sending-fixture-order-3',
      '00000000-0000-4000-8000-000000000833'
    ) as ordered
  ),
  'actor_forbidden',
  'a revoked Member cannot order sending infrastructure'
);

-- PRD V1-OUT-2 at the schema level: the reference table is the authority even
-- for a caller that bypasses the command.
select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email
    )
    select
      domain_row.id,
      domain_row.company_id,
      'sarah',
      'sarah@sendingfixturecareers.example'::extensions.citext
    from app.sending_domains as domain_row
    where domain_row.domain_name
      = 'sendingfixturecareers.example'::extensions.citext$$,
  '23503',
  null,
  'the database itself refuses a person-named inbox'
);

create temporary table sending_fixture_ids (
  label text primary key,
  value uuid not null
) on commit drop;

insert into sending_fixture_ids (label, value)
select 'domain', domain_row.id
from app.sending_domains as domain_row
where domain_row.domain_name
  = 'sendingfixturecareers.example'::extensions.citext;

insert into sending_fixture_ids (label, value)
select 'inbox', inbox_row.id
from app.sending_inboxes as inbox_row
where inbox_row.local_part = 'recruiting'
  and inbox_row.sending_domain_id
    = (select value from sending_fixture_ids where label = 'domain');

insert into sending_fixture_ids (label, value)
select 'campaign', campaign_row.id
from app.campaigns as campaign_row
where campaign_row.role_id = '00000000-0000-4000-8000-000000000822';

-- PRD V1-OUT-3: the sending identity is per campaign and defaults to the
-- hiring manager the caller passed in.
select is(
  (
    select version_row.sender_display_name || ' / ' || version_row.signature_text
    from app.campaign_versions as version_row
    where version_row.campaign_id
      = (select value from sending_fixture_ids where label = 'campaign')
  ),
  'Sarah at Sending Fixture / Sarah',
  'the ordered campaign carries a per-campaign sending identity'
);

-- PRD V1-OUT-5: with no account type there is no ceiling and therefore no cap.
select is(
  (
    select capped.outcome
    from private.configure_inbox_daily_cap(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'inbox'),
      10::smallint
    ) as capped
  ),
  'account_type_unknown',
  'an inbox with no recorded account type has no configurable cap'
);

-- The clock is satisfied and the health score is not, so the cases below prove
-- that elapsed time alone does not open the gate. The score must stay under
-- app.sending_warmup_policy.minimum_health_score for that to hold.
update app.sending_inboxes
set
  provider_account_type = 'airmail_mailbox',
  daily_cap_ceiling = 20,
  warmup_status = 'warming',
  warmup_started_at = pg_catalog.transaction_timestamp()
    - pg_catalog.make_interval(hours => 120),
  warmup_health_score = 61
where id = (select value from sending_fixture_ids where label = 'inbox');

select is(
  (
    select capped.outcome
    from private.configure_inbox_daily_cap(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'inbox'),
      25::smallint
    ) as capped
  ),
  'cap_above_ceiling',
  'a cap above the ceiling the account type carries is refused'
);

select is(
  (
    select capped.outcome
    from private.configure_inbox_daily_cap(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'inbox'),
      12::smallint
    ) as capped
  ),
  'configured',
  'the cap may be lowered below the derived ceiling'
);

select is(
  (
    select capped.outcome
    from private.configure_inbox_daily_cap(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'inbox'),
      18::smallint
    ) as capped
  ),
  'cap_raise_forbidden',
  'raising a configured cap back toward the ceiling is refused'
);

select throws_ok(
  $$update app.sending_inboxes
    set daily_cap = 25
    where local_part = 'recruiting'$$,
  '23514',
  null,
  'the check constraint refuses a cap above the stored ceiling'
);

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

-- PRD V1-OUT-4: the hard block lives at the database door too.
select is(
  (
    select launched.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'campaign'),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  array['warmup_health', 'client_review', 'published_members'],
  'a warming inbox blocks launch and every unmet gate is named'
);

select is(
  (
    select launched.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'campaign'),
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
where id = (select value from sending_fixture_ids where label = 'inbox');

select is(
  (
    select launched.unmet_gates[1]
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'campaign'),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  'warmup_time_floor',
  'a healthy inbox still inside the time floor keeps the gate shut'
);

select is(
  (
    select campaign_row.status::text
    from app.campaigns as campaign_row
    where campaign_row.id
      = (select value from sending_fixture_ids where label = 'campaign')
  ),
  'draft',
  'no blocked launch attempt moved the campaign out of draft'
);

-- PRD V1-OUT-5: the version override's upper bound is the inbox's effective
-- cap. It is refused rather than clamped, so the disagreement is visible.
-- Versions are immutable, so a changed cap is a new version, which is exactly
-- how the sequence editor will have to do it too.
create function pg_temp.add_capped_version(
  p_version_number integer,
  p_daily_cap_override smallint
)
returns void
language plpgsql
as $add_capped_version$
declare
  new_version_id uuid := pg_catalog.gen_random_uuid();
  target_campaign_id uuid :=
    (select value from sending_fixture_ids where label = 'campaign');
begin
  insert into app.campaign_versions (
    id,
    campaign_id,
    company_id,
    version_number,
    sending_inbox_id,
    sender_display_name,
    signature_text,
    daily_cap_override,
    schema_version,
    created_by_member_id
  )
  select
    new_version_id,
    target_campaign_id,
    version_row.company_id,
    p_version_number,
    version_row.sending_inbox_id,
    version_row.sender_display_name,
    version_row.signature_text,
    p_daily_cap_override,
    1,
    version_row.created_by_member_id
  from app.campaign_versions as version_row
  where version_row.campaign_id = target_campaign_id
    and version_row.version_number = 1;

  update app.campaigns
  set current_version_id = new_version_id
  where id = target_campaign_id;
end
$add_capped_version$;

select pg_temp.add_capped_version(2, 45::smallint);

select ok(
  (
    select launched.unmet_gates
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000811',
      '00000000-0000-4000-8000-000000000801',
      (select value from sending_fixture_ids where label = 'campaign'),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ) @> array['campaign_cap_override'],
  'a version asking for more than the inbox allows is refused, not clamped'
);

select pg_temp.add_capped_version(3, 8::smallint);

select ok(
  not (
    (
      select launched.unmet_gates
      from private.launch_campaign(
        '00000000-0000-4000-8000-000000000811',
        '00000000-0000-4000-8000-000000000801',
        (select value from sending_fixture_ids where label = 'campaign'),
        null::bigint,
        '00000000-0000-4000-8000-000000000841'
      ) as launched
    ) @> array['campaign_cap_override']
  ),
  'an override at or below the inbox cap raises no gate'
);

select is(
  (
    select launched.outcome
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000000812',
      '00000000-0000-4000-8000-000000000802',
      (select value from sending_fixture_ids where label = 'campaign'),
      null::bigint,
      '00000000-0000-4000-8000-000000000841'
    ) as launched
  ),
  'actor_forbidden',
  'a revoked Member cannot launch a campaign'
);

select * from finish();

rollback;
