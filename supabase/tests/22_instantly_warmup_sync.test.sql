-- The warm-up sync's database side: the worker lists the mailboxes to observe,
-- records what the provider said, records a mailbox as provisioned, and records
-- the connection probe. Nothing here reaches a provider.
begin;

select plan(63);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260903045345'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the warm-up sync records an additive schema revision'
);

create temporary table sync_functions (signature text primary key) on commit drop;

insert into sync_functions (signature)
values
  ('private.list_sending_inboxes_for_provider_sync(integer)'),
  (
    'private.record_sending_inbox_observation(uuid,text,text,timestamptz,'
    || 'smallint,integer,integer,smallint,boolean,boolean,timestamptz)'
  ),
  ('private.record_sending_inbox_provisioned(uuid,text)'),
  ('private.record_provider_connection_probe(text,text,text)'),
  ('private.load_provider_connection_status(text)');

select is(
  (
    select pg_catalog.count(*)::integer
    from sync_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  5,
  'the five sync functions are empty-path migrator security definers'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.list_sending_inboxes_for_provider_sync(integer)'
    )
  ),
  'TABLE(sending_inbox_id uuid, sending_domain_id uuid, email text, '
  || 'first_name text, last_name text, title text, '
  || 'warmup_status text, has_sent boolean, provider_mapping_id uuid, '
  || 'last_health_sync_at timestamp with time zone, identity_revision bigint, origin text)',
  'the list returns each mailbox with its person, status, sync facts, identity revision, and origin'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.record_sending_inbox_observation(uuid,text,text,timestamptz,'
      || 'smallint,integer,integer,smallint,boolean,boolean,timestamptz)'
    )
  ),
  'TABLE(inbox_status text, domain_status text)',
  'an observation returns the statuses that were stored'
);

select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.record_sending_inbox_provisioned(uuid,text)')
  ) = 'uuid'
  and pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.record_provider_connection_probe(text,text,text)')
  ) = 'void',
  'provisioning returns the mapping id and the probe returns nothing'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_provider_connection_status(text)')
  ),
  'TABLE(status text, last_health_check_at timestamp with time zone, '
  || 'last_error_code text)',
  'the connection status reader returns the probe facts'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from sync_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_worker', expected.signature, 'EXECUTE'
    )
  ),
  5,
  'the worker executes all five sync functions'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join sync_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, web, or backup identity reaches a sync function'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array['provena_worker', 'provena_web']
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'app.sending_inboxes', 'app.sending_domains',
        'app.provider_connections', 'app.provider_object_mappings'
      ]
    ) as tables(table_name)
    where pg_catalog.has_table_privilege(
      role_names.role_name, tables.table_name, 'SELECT,INSERT,UPDATE,DELETE'
    )
  ),
  'neither runtime role holds a direct privilege on the sync tables'
);

-- The provider's number is provider_reported_daily_cap alone; the sample the
-- health score was measured over sits beside it.
select ok(
  not exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and attribute.attname = 'daily_cap'
      and not attribute.attisdropped
  ),
  'the daily_cap column is gone'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and attribute.attname in ('warmup_sent_count', 'warmup_inbox_count')
      and attribute.atttypid = 'integer'::pg_catalog.regtype
      and not attribute.attnotnull
      and not attribute.attisdropped
  ),
  2,
  'the two nullable sample counts sit beside the health score'
);

select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_sending_inboxes(uuid,uuid,uuid)')
  ) like '%inbox_warmup_health_score smallint, inbox_warmup_sent_count integer, '
    || 'inbox_warmup_inbox_count integer, inbox_slow_ramp_enabled boolean%'
  and pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_sending_inboxes(uuid,uuid,uuid)')
  ) not like '%inbox_daily_cap%',
  'the inbox loader returns the counts where the cap used to be'
);

-- provider_connections is an exported table, so the migration seeds nothing:
-- the first probe creates the global row and until then it is absent. That row
-- survives a deploy, and the deployed reconciliation cron probes every fifteen
-- minutes, so a live database already carries it. This suite is about the state
-- before the first probe, so establish it here instead of assuming a pristine
-- database; the surrounding transaction rolls the removal back.
select coalesce(
  (
    select connection_row.id
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  '00000000-0000-4000-8000-0000000022ff'::uuid
) as probed_connection_id
\gset

set local role provena_migrator;

-- Everything that can point at the row is `on delete restrict`, so the pointers
-- go first. A table that gains such a pointer later fails loudly here rather
-- than leaving the suite dependent on live state again.
update app.sending_inboxes
set provider_connection_id = null, provider_mapping_id = null
where provider_connection_id = :'probed_connection_id'::uuid;

update app.sending_domains
set provider_connection_id = null, provider_mapping_id = null
where provider_connection_id = :'probed_connection_id'::uuid;

delete from app.provider_object_mappings
where provider_connection_id = :'probed_connection_id'::uuid;

delete from app.provider_connections
where id = :'probed_connection_id'::uuid;

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  0,
  'no Instantly connection row exists before the first probe'
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000002201');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000002211',
  '00000000-0000-4000-8000-000000002201',
  'sync-fixture@example.com',
  'Sync Fixture CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002221',
  'Sync Fixture',
  'sync-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000002211'
);

insert into app.roles (
  id, company_id, title, status, time_zone,
  hiring_manager_name, hiring_manager_email, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000002221',
  title,
  'active',
  'America/New_York',
  'Sync Fixture',
  'manager@sync-fixture.example',
  '00000000-0000-4000-8000-000000002211'
from (
  values
    ('00000000-0000-4000-8000-000000002231'::uuid, 'Ordered Role'),
    ('00000000-0000-4000-8000-000000002232'::uuid, 'Retired Role'),
    ('00000000-0000-4000-8000-000000002233'::uuid, 'Failed Role'),
    ('00000000-0000-4000-8000-000000002234'::uuid, 'Warming Role'),
    ('00000000-0000-4000-8000-000000002235'::uuid, 'Pending Role')
) as fixture_roles(role_id, title);

-- One domain per lifecycle position the sync has to tell apart.
insert into app.sending_domains (
  id, company_id, role_id, domain_name, status, ordered_at, retired_at,
  failure_code, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002241',
    '00000000-0000-4000-8000-000000002221',
    '00000000-0000-4000-8000-000000002231',
    'syncfixturecareers.example',
    'requested', pg_catalog.transaction_timestamp(), null, null,
    '00000000-0000-4000-8000-000000002211'
  ),
  (
    '00000000-0000-4000-8000-000000002242',
    '00000000-0000-4000-8000-000000002221',
    '00000000-0000-4000-8000-000000002232',
    'retiredfixturecareers.example',
    'retired', pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp(), null,
    '00000000-0000-4000-8000-000000002211'
  ),
  (
    '00000000-0000-4000-8000-000000002243',
    '00000000-0000-4000-8000-000000002221',
    '00000000-0000-4000-8000-000000002233',
    'failedfixturecareers.example',
    'failed', pg_catalog.transaction_timestamp(), null, 'unavailable_domains',
    '00000000-0000-4000-8000-000000002211'
  ),
  (
    '00000000-0000-4000-8000-000000002244',
    '00000000-0000-4000-8000-000000002221',
    '00000000-0000-4000-8000-000000002234',
    'warmingfixturecareers.example',
    'warming', pg_catalog.transaction_timestamp(), null, null,
    '00000000-0000-4000-8000-000000002211'
  ),
  (
    '00000000-0000-4000-8000-000000002245',
    '00000000-0000-4000-8000-000000002221',
    '00000000-0000-4000-8000-000000002235',
    'pendingfixturecareers.example',
    'requested', pg_catalog.transaction_timestamp(), null, null,
    '00000000-0000-4000-8000-000000002211'
  );

insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  first_name, last_name, title,
  warmup_status, warmup_started_at, last_health_sync_at, retired_at
)
values
  (
    '00000000-0000-4000-8000-000000002251',
    '00000000-0000-4000-8000-000000002241',
    '00000000-0000-4000-8000-000000002221',
    'ava', 'ava@syncfixturecareers.example',
    'Ava', 'Fixture', 'Ava Title',
    'not_started', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000002252',
    '00000000-0000-4000-8000-000000002241',
    '00000000-0000-4000-8000-000000002221',
    'gone', 'gone@syncfixturecareers.example',
    'Gone', 'Fixture', 'Gone Title',
    'retired', null, null, pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000002253',
    '00000000-0000-4000-8000-000000002242',
    '00000000-0000-4000-8000-000000002221',
    'ben', 'ben@retiredfixturecareers.example',
    'Ben', 'Fixture', 'Ben Title',
    'not_started', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000002254',
    '00000000-0000-4000-8000-000000002243',
    '00000000-0000-4000-8000-000000002221',
    'cal', 'cal@failedfixturecareers.example',
    'Cal', 'Fixture', 'Cal Title',
    'not_started', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000002255',
    '00000000-0000-4000-8000-000000002244',
    '00000000-0000-4000-8000-000000002221',
    'dee', 'dee@warmingfixturecareers.example',
    'Dee', 'Fixture', 'Dee Title',
    'warming',
    '2026-09-09T06:00:00Z'::timestamptz,
    '2026-09-10T11:00:00Z'::timestamptz,
    null
  ),
  (
    '00000000-0000-4000-8000-000000002256',
    '00000000-0000-4000-8000-000000002244',
    '00000000-0000-4000-8000-000000002221',
    'dan', 'dan@warmingfixturecareers.example',
    'Dan', 'Fixture', 'Dan Title',
    'warming',
    '2026-09-09T06:00:00Z'::timestamptz,
    null,
    null
  ),
  (
    '00000000-0000-4000-8000-000000002257',
    '00000000-0000-4000-8000-000000002245',
    '00000000-0000-4000-8000-000000002221',
    'eve', 'eve@pendingfixturecareers.example',
    'Eve', 'Fixture', 'Eve Title',
    'not_started', null, null, null
  );

-- Only a migration-seeded global row may lack the Member who created it.
select throws_ok(
  $$insert into app.provider_connections (
      provider, scope_type, scope_key, company_id, display_name,
      config_json, capabilities_json
    )
    values (
      'instantly', 'company', '00000000-0000-4000-8000-000000002221',
      '00000000-0000-4000-8000-000000002221', 'No creator',
      '{}'::jsonb, '{}'::jsonb
    )$$,
  '23514',
  null,
  'a Company-scoped connection still needs the Member who created it'
);

reset role;

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;

-- Never-synced mailboxes come first, then the oldest sync; the retired mailbox,
-- the retired domain and the failed domain are not on the list at all.
select is(
  (
    select pg_catalog.array_agg(
      listed.sending_inbox_id order by listed.ordinality
    )
    from private.list_sending_inboxes_for_provider_sync(10)
      with ordinality as listed
  ),
  array[
    '00000000-0000-4000-8000-000000002251',
    '00000000-0000-4000-8000-000000002256',
    '00000000-0000-4000-8000-000000002257',
    '00000000-0000-4000-8000-000000002255'
  ]::uuid[],
  'the list orders never-synced mailboxes first and then by oldest sync'
);

select ok(
  not exists (
    select 1
    from private.list_sending_inboxes_for_provider_sync(100) as listed
    where listed.sending_inbox_id in (
      '00000000-0000-4000-8000-000000002252',
      '00000000-0000-4000-8000-000000002253',
      '00000000-0000-4000-8000-000000002254'
    )
  ),
  'a retired mailbox, a retired domain, and a failed domain are never listed'
);

select is(
  (
    select pg_catalog.array_agg(listed.email order by listed.ordinality)
    from private.list_sending_inboxes_for_provider_sync(2)
      with ordinality as listed
  ),
  array['ava@syncfixturecareers.example', 'dan@warmingfixturecareers.example'],
  'the list respects its limit and carries the address the provider keys on'
);

select ok(
  (
    select pg_catalog.bool_and(
      not listed.has_sent
      and listed.provider_mapping_id is null
      and listed.first_name <> ''
      and listed.last_name <> ''
      and listed.title <> ''
    )
    from private.list_sending_inboxes_for_provider_sync(10) as listed
  ),
  'a mailbox that has not sent and is not yet mapped says so, with its person'
);

select throws_ok(
  $$select * from private.list_sending_inboxes_for_provider_sync(0)$$,
  '22023',
  null,
  'a batch of zero is refused'
);

select throws_ok(
  $$select * from private.list_sending_inboxes_for_provider_sync(101)$$,
  '22023',
  null,
  'a batch above one hundred is refused'
);

-- The warm-up clock check would refuse this row; the function refuses first.
select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'warming',
      null, 40::smallint, 10, 9, 30::smallint, true, false,
      '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '22023',
  null,
  'a warming observation without a start time is refused'
);

-- Domain 2241 walks requested → provisioning → warming → ready and no further
-- back, one observation at a time.
select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'not_started', 'setup_pending',
      null, null, null, null, null, true, true,
      '2026-09-10T12:00:00Z'::timestamptz
    ) as observed
  ),
  'not_started:provisioning',
  'an observed account moves a requested domain to provisioning'
);

select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'warming',
      '2026-09-09T06:00:00Z'::timestamptz, 50::smallint, 12, 11, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    ) as observed
  ),
  'warming:warming',
  'the first warming mailbox moves its domain to warming'
);

-- The gate is Provena's: the provider may call a mailbox ready, but thirty
-- hours into a ninety-six-hour floor it is stored as warming.
select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'ready', 'healthy',
      '2026-09-09T06:00:00Z'::timestamptz, 95::smallint, 40, 39, 30::smallint,
      true, false, '2026-09-10T13:00:00Z'::timestamptz
    ) as observed
  ),
  'warming:warming',
  'a ready observation inside the time floor is stored as warming'
);

select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'ready', 'healthy',
      '2026-09-05T06:00:00Z'::timestamptz, 61::smallint, 120, 80, 30::smallint,
      true, false, '2026-09-10T14:00:00Z'::timestamptz
    ) as observed
  ),
  'warming:warming',
  'a ready observation with a score below the floor is stored as warming'
);

select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'healthy',
      '2026-09-05T06:00:00Z'::timestamptz, 95::smallint, 130, 124, 30::smallint,
      true, false, '2026-09-10T15:00:00Z'::timestamptz
    ) as observed
  ),
  'ready:ready',
  'a warming observation over both floors is stored as ready and readies the domain'
);

reset role;

select is(
  (
    select
      inbox_row.warmup_status::text
      || ':' || inbox_row.health_status
      || ':' || inbox_row.warmup_health_score
      || ':' || inbox_row.warmup_sent_count
      || ':' || inbox_row.warmup_inbox_count
      || ':' || inbox_row.provider_reported_daily_cap
      || ':' || inbox_row.slow_ramp_enabled
      || ':' || (
        inbox_row.safe_to_send_at
          = '2026-09-05T06:00:00Z'::timestamptz
            + pg_catalog.make_interval(hours => 96)
      )
      || ':' || (
        inbox_row.last_health_sync_at = '2026-09-10T15:00:00Z'::timestamptz
      )
    from app.sending_inboxes as inbox_row
    where inbox_row.id = '00000000-0000-4000-8000-000000002251'
  ),
  'ready:healthy:95:130:124:30:true:true:true',
  'the observation writes every provider fact and projects safe_to_send_at'
);

select is(
  (
    select
      domain_row.status::text
      || ':' || (domain_row.provisioning_started_at
        = '2026-09-10T12:00:00Z'::timestamptz)
    from app.sending_domains as domain_row
    where domain_row.id = '00000000-0000-4000-8000-000000002241'
  ),
  'ready:true',
  'the domain is ready and remembers when provisioning was first observed'
);

set local role provena_worker;

select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'paused', 'connection_error',
      '2026-09-05T06:00:00Z'::timestamptz, 95::smallint, 130, 124, 30::smallint,
      true, false, '2026-09-10T16:00:00Z'::timestamptz
    ) as observed
  ),
  'paused:ready',
  'a paused account stores paused with its error and does not move the domain back'
);

select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'not_started', 'unknown',
      null, null, null, null, null, true, false,
      '2026-09-10T17:00:00Z'::timestamptz
    ) as observed
  ),
  'not_started:ready',
  'a not_started observation needs no start time and leaves the domain ready'
);

reset role;

select ok(
  (
    select inbox_row.warmup_started_at is null
      and inbox_row.safe_to_send_at is null
      and inbox_row.warmup_health_score is null
    from app.sending_inboxes as inbox_row
    where inbox_row.id = '00000000-0000-4000-8000-000000002251'
  ),
  'a not_started observation clears the clock, the score, and the projection'
);

set local role provena_worker;

-- While the provider still reports the account as being set up, the domain
-- stays at provisioning even if warm-up has begun.
select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002257', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 30::smallint,
      true, true, '2026-09-10T12:00:00Z'::timestamptz
    ) as observed
  ),
  'warming:provisioning',
  'a pending setup keeps the domain at provisioning'
);

select is(
  (
    select observed.inbox_status || ':' || observed.domain_status
    from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002257', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 8, 8, 30::smallint,
      true, false, '2026-09-10T13:00:00Z'::timestamptz
    ) as observed
  ),
  'warming:warming',
  'a finished setup lets the warming mailbox move the domain to warming'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002254', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '55000',
  null,
  'a mailbox on a failed domain is not observed'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002253', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '55000',
  null,
  'a mailbox on a retired domain is not observed'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002252', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '55000',
  null,
  'a retired mailbox is not observed'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'retired', 'unknown',
      null, null, null, null, null, true, false,
      '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '22023',
  null,
  'an observation cannot retire a mailbox'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'Spam Folder',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '22023',
  null,
  'a health status outside the label shape is refused'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 101::smallint, 4, 4, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '22023',
  null,
  'a health score above one hundred is refused'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, -1, 4, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '22023',
  null,
  'a negative sent count is refused'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 0::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  '22023',
  null,
  'a provider-reported cap of zero is refused'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002251', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 30::smallint,
      true, false, null
    )$$,
  '22023',
  null,
  'an observation without its time is refused'
);

select throws_ok(
  $$select * from private.record_sending_inbox_observation(
      '00000000-0000-4000-8000-000000002299', 'warming', 'warming',
      '2026-09-10T06:00:00Z'::timestamptz, 30::smallint, 4, 4, 30::smallint,
      true, false, '2026-09-10T12:00:00Z'::timestamptz
    )$$,
  'P0002',
  null,
  'an unknown mailbox is reported as missing'
);

reset role;
set local role provena_migrator;

-- The column checks bind a caller that bypasses the function.
select throws_ok(
  $$update app.sending_inboxes
    set warmup_inbox_count = -1
    where id = '00000000-0000-4000-8000-000000002251'$$,
  '23514',
  null,
  'the table itself refuses a negative inbox count'
);

select lives_ok(
  $$update app.sending_inboxes
    set warmup_sent_count = null, warmup_inbox_count = null
    where id = '00000000-0000-4000-8000-000000002251'$$,
  'the table accepts unreported counts'
);

reset role;
set local role provena_worker;

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_provider_connection_status('instantly') as loaded
  ),
  0,
  'the status reader returns no row before the first probe'
);

select throws_ok(
  $$select private.record_sending_inbox_provisioned(
      '00000000-0000-4000-8000-000000002251',
      'ava@syncfixturecareers.example'
    )$$,
  '55000',
  null,
  'a mailbox cannot be provisioned before the connection has been probed'
);

-- The first probe creates the global row with nothing secret and no creator.
select lives_ok(
  $$select private.record_provider_connection_probe('instantly', 'connected', null)$$,
  'a successful probe is recorded'
);

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
      and connection_row.company_id is null
      and connection_row.display_name = 'Instantly'
      and connection_row.status = 'connected'::app.connection_status
      and connection_row.connected_at is not null
      and connection_row.last_health_check_at is not null
      and connection_row.last_error_code is null
      and connection_row.credential_secret_ref is null
      and connection_row.config_json = '{}'::jsonb
      and connection_row.capabilities_json = '{}'::jsonb
      and connection_row.created_by_member_id is null
  ),
  1,
  'the first probe creates the global Instantly row once, connected, with no secret'
);

set local role provena_worker;

-- Provisioning maps the mailbox onto its provider account by address, and
-- doing it again, however the provider cases the address, is the same mapping.
select is(
  private.record_sending_inbox_provisioned(
    '00000000-0000-4000-8000-000000002251',
    'ava@syncfixturecareers.example'
  ),
  private.record_sending_inbox_provisioned(
    '00000000-0000-4000-8000-000000002251',
    'AVA@SyncFixtureCareers.example'
  ),
  'provisioning the same mailbox again returns the same mapping'
);

select throws_ok(
  $$select private.record_sending_inbox_provisioned(
      '00000000-0000-4000-8000-000000002251',
      'dan@warmingfixturecareers.example'
    )$$,
  '22023',
  null,
  'a mailbox cannot be mapped onto another address'
);

select ok(
  (
    select listed.provider_mapping_id is not null
    from private.list_sending_inboxes_for_provider_sync(100) as listed
    where listed.sending_inbox_id = '00000000-0000-4000-8000-000000002251'
  ),
  'the list reports the mapping so the sync configures a mailbox once'
);

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.provider_object_mappings as mapping_row
    join app.provider_connections as connection_row
      on connection_row.id = mapping_row.provider_connection_id
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and mapping_row.object_type = 'email_account'
      and mapping_row.internal_type = 'sending_inbox'
      and mapping_row.internal_id = '00000000-0000-4000-8000-000000002251'
      and mapping_row.external_id = 'ava@syncfixturecareers.example'
      and mapping_row.metadata_json = '{}'::jsonb
      and mapping_row.last_synced_at is not null
      and mapping_row.deleted_at is null
  ),
  1,
  'one email_account mapping names the mailbox by its address'
);

select ok(
  exists (
    select 1
    from app.sending_inboxes as inbox_row
    join app.provider_object_mappings as mapping_row
      on mapping_row.id = inbox_row.provider_mapping_id
      and mapping_row.provider_connection_id = inbox_row.provider_connection_id
    join app.provider_connections as connection_row
      on connection_row.id = inbox_row.provider_connection_id
    where inbox_row.id = '00000000-0000-4000-8000-000000002251'
      and mapping_row.internal_id = inbox_row.id
      and connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
  ),
  'the mailbox carries both the global connection and its own mapping'
);

set local role provena_worker;

-- A later probe updates the same row rather than adding one.
select lives_ok(
  $$select private.record_provider_connection_probe(
      'instantly', 'degraded', 'rate_limited'
    )$$,
  'a degraded probe is recorded with its error code'
);

select is(
  (
    select loaded.status || ':' || loaded.last_error_code
      || ':' || (loaded.last_health_check_at is not null)
    from private.load_provider_connection_status('instantly') as loaded
  ),
  'degraded:rate_limited:true',
  'the worker reads the probe facts back'
);

select throws_ok(
  $$select private.record_provider_connection_probe('heyreach', 'connected', null)$$,
  '22023',
  null,
  'a probe for another provider is refused'
);

select throws_ok(
  $$select private.record_provider_connection_probe('instantly', 'broken', null)$$,
  '22023',
  null,
  'a status outside the connection enum is refused'
);

select throws_ok(
  $$select private.record_provider_connection_probe('instantly', 'revoked', null)$$,
  '22023',
  null,
  'a probe cannot revoke the connection'
);

select throws_ok(
  $$select private.record_provider_connection_probe(
      'instantly', 'disconnected', 'Rate-Limited'
    )$$,
  '22023',
  null,
  'an error code outside the label shape is refused'
);

select throws_ok(
  $$select * from private.load_provider_connection_status('slack')$$,
  '22023',
  null,
  'only the Instantly connection has a global status to read'
);

reset role;

select ok(
  (
    select connection_row.connected_at is not null
      and connection_row.status = 'degraded'::app.connection_status
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
  ),
  'a later degraded probe keeps the original connection time'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  1,
  'two probes leave exactly one global Instantly row'
);

select * from finish();

rollback;
