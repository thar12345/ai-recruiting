-- The provisioning consumer's database side: the worker loads what an order
-- needs, records an accepted order with its provider identifiers, and records
-- a terminal rejection on the domain or on one mailbox. Nothing here reaches a
-- provider.
begin;

select plan(51);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260903064156'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'provisioning records an additive schema revision'
);

create temporary table provisioning_functions (signature text primary key)
  on commit drop;

insert into provisioning_functions (signature)
values
  ('private.load_role_sending_intent(uuid)'),
  ('private.load_role_sending_mailbox_intent(uuid)'),
  ('private.record_sending_domain_ordered(uuid,text)'),
  ('private.record_sending_domain_failed(uuid,text)'),
  ('private.record_sending_inbox_order_failed(uuid,text)');

select is(
  (
    select pg_catalog.count(*)::integer
    from provisioning_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  5,
  'the five provisioning functions are empty-path migrator security definers'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_role_sending_intent(uuid)')
  ),
  'TABLE(sending_domain_id uuid, company_id uuid, role_id uuid, '
  || 'domain_name text, domain_status text, failure_code text, '
  || 'mailbox_id uuid, local_part text, email text, first_name text, '
  || 'last_name text, mailbox_warmup_status text, mailbox_released boolean, '
  || 'role_archived boolean)',
  'the intent loader returns the domain and each mailbox with its person'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_role_sending_mailbox_intent(uuid)')
  ),
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_role_sending_intent(uuid)')
  ),
  'the mailbox intent loader returns the same shape'
);

select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.record_sending_domain_ordered(uuid,text)')
  ) = 'uuid'
  and pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.record_sending_domain_failed(uuid,text)')
  ) = 'void'
  and pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.record_sending_inbox_order_failed(uuid,text)'
    )
  ) = 'void',
  'an accepted order returns the mapping id and the failure writers return nothing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from provisioning_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_worker', expected.signature, 'EXECUTE'
    )
  ),
  5,
  'the worker executes all five provisioning functions'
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
    cross join (
      select expected.signature from provisioning_functions as expected
      union all
      select 'private.sending_order_failure_code_is_known(text)'
    ) as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, web, or backup identity reaches a provisioning function'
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
  'neither runtime role holds a direct privilege on the provisioning tables'
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000002301');

-- This suite asserts what an order does before and after the global Instantly
-- connection exists, so it must start without one. `app.provider_connections`
-- is an exported table, so that row survives a deploy, and the deployed
-- reconciliation cron probes every fifteen minutes, so a live database already
-- carries it. Establish the pre-probe state here instead of assuming a pristine
-- database; the surrounding transaction rolls the removal back.
select coalesce(
  (
    select connection_row.id
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  '00000000-0000-4000-8000-0000000023ff'::uuid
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

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000002311',
  '00000000-0000-4000-8000-000000002301',
  'order-fixture@example.com',
  'Order Fixture CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002321',
  'Order Fixture',
  'order-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000002311'
);

insert into app.roles (
  id, company_id, title, status, time_zone,
  hiring_manager_name, hiring_manager_email, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000002321',
  title,
  'active',
  'America/New_York',
  'Order Fixture',
  'manager@order-fixture.example',
  '00000000-0000-4000-8000-000000002311'
from (
  values
    ('00000000-0000-4000-8000-000000002331'::uuid, 'Ordered Role'),
    ('00000000-0000-4000-8000-000000002332'::uuid, 'Ready Role'),
    ('00000000-0000-4000-8000-000000002333'::uuid, 'Refused Role'),
    ('00000000-0000-4000-8000-000000002334'::uuid, 'Observed Role'),
    ('00000000-0000-4000-8000-000000002335'::uuid, 'Empty Role')
) as fixture_roles(role_id, title);

-- One domain per position an order can find it in: waiting for its order,
-- already ready, waiting and about to be refused, moved to provisioning by
-- the sync before the order was recorded, and waiting with no mailbox at all.
insert into app.sending_domains (
  id, company_id, role_id, domain_name, status, ordered_at,
  provisioning_started_at, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002341',
    '00000000-0000-4000-8000-000000002321',
    '00000000-0000-4000-8000-000000002331',
    'orderfixturecareers.example',
    'requested', pg_catalog.transaction_timestamp(), null,
    '00000000-0000-4000-8000-000000002311'
  ),
  (
    '00000000-0000-4000-8000-000000002342',
    '00000000-0000-4000-8000-000000002321',
    '00000000-0000-4000-8000-000000002332',
    'readyfixturecareers.example',
    'ready', pg_catalog.transaction_timestamp(),
    '2026-09-01T06:00:00Z'::timestamptz,
    '00000000-0000-4000-8000-000000002311'
  ),
  (
    '00000000-0000-4000-8000-000000002343',
    '00000000-0000-4000-8000-000000002321',
    '00000000-0000-4000-8000-000000002333',
    'refusedfixturecareers.example',
    'requested', pg_catalog.transaction_timestamp(), null,
    '00000000-0000-4000-8000-000000002311'
  ),
  (
    '00000000-0000-4000-8000-000000002344',
    '00000000-0000-4000-8000-000000002321',
    '00000000-0000-4000-8000-000000002334',
    'observedfixturecareers.example',
    'provisioning', pg_catalog.transaction_timestamp(),
    '2026-09-10T12:00:00Z'::timestamptz,
    '00000000-0000-4000-8000-000000002311'
  ),
  (
    '00000000-0000-4000-8000-000000002345',
    '00000000-0000-4000-8000-000000002321',
    '00000000-0000-4000-8000-000000002335',
    'emptyfixturecareers.example',
    'requested', pg_catalog.transaction_timestamp(), null,
    '00000000-0000-4000-8000-000000002311'
  );

insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  first_name, last_name, title,
  warmup_status, warmup_started_at, warmup_health_score, retired_at
)
values
  (
    '00000000-0000-4000-8000-000000002351',
    '00000000-0000-4000-8000-000000002341',
    '00000000-0000-4000-8000-000000002321',
    'ava', 'ava@orderfixturecareers.example',
    'Ava', 'Fixture', 'Ava Title',
    'not_started', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000002352',
    '00000000-0000-4000-8000-000000002341',
    '00000000-0000-4000-8000-000000002321',
    'ben', 'ben@orderfixturecareers.example',
    'Ben', 'Fixture', 'Ben Title',
    'not_started', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000002353',
    '00000000-0000-4000-8000-000000002341',
    '00000000-0000-4000-8000-000000002321',
    'cal', 'cal@orderfixturecareers.example',
    'Cal', 'Fixture', 'Cal Title',
    'not_started', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000002354',
    '00000000-0000-4000-8000-000000002341',
    '00000000-0000-4000-8000-000000002321',
    'gone', 'gone@orderfixturecareers.example',
    'Gone', 'Fixture', 'Gone Title',
    'retired', null, null, pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000002355',
    '00000000-0000-4000-8000-000000002342',
    '00000000-0000-4000-8000-000000002321',
    'dee', 'dee@readyfixturecareers.example',
    'Dee', 'Fixture', 'Dee Title',
    'ready', '2026-09-01T06:00:00Z'::timestamptz, 95, null
  ),
  (
    '00000000-0000-4000-8000-000000002356',
    '00000000-0000-4000-8000-000000002343',
    '00000000-0000-4000-8000-000000002321',
    'eli', 'eli@refusedfixturecareers.example',
    'Eli', 'Fixture', 'Eli Title',
    'not_started', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000002357',
    '00000000-0000-4000-8000-000000002344',
    '00000000-0000-4000-8000-000000002321',
    'fay', 'fay@observedfixturecareers.example',
    'Fay', 'Fixture', 'Fay Title',
    'not_started', null, null, null
  );

-- The observed Role's campaign, for the launch gate at the end.
insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002361',
  '00000000-0000-4000-8000-000000002321',
  '00000000-0000-4000-8000-000000002334',
  'draft',
  '00000000-0000-4000-8000-000000002371',
  '00000000-0000-4000-8000-000000002311'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values (
  '00000000-0000-4000-8000-000000002371',
  '00000000-0000-4000-8000-000000002361',
  '00000000-0000-4000-8000-000000002321',
  1, 1,
  '00000000-0000-4000-8000-000000002311',
  'cpl_edited',
  private.campaign_sequence_content_hash('[]'::jsonb)
);

-- The ceiling the loader relies on is the table's: with the deferred trigger
-- made immediate, a fourth live mailbox is refused at the door.
set constraints app.sending_inboxes_domain_limit_check immediate;

select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email,
      first_name, last_name, title
    )
    values (
      '00000000-0000-4000-8000-000000002341',
      '00000000-0000-4000-8000-000000002321',
      'dan', 'dan@orderfixturecareers.example',
      'Dan', 'Fixture', 'Dan Title'
    )$$,
  '23514',
  null,
  'a fourth live mailbox on the domain is refused by the table itself'
);

reset role;

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;

select is(
  (
    select pg_catalog.array_agg(intent.local_part order by intent.ordinality)
    from private.load_role_sending_intent(
      '00000000-0000-4000-8000-000000002341'
    ) with ordinality as intent
  ),
  array['ava', 'ben', 'cal'],
  'the intent lists the three live mailboxes in local-part order and not the retired one'
);

select ok(
  (
    select pg_catalog.bool_and(
      intent.sending_domain_id = '00000000-0000-4000-8000-000000002341'
      and intent.company_id = '00000000-0000-4000-8000-000000002321'
      and intent.role_id = '00000000-0000-4000-8000-000000002331'
      and intent.domain_name = 'orderfixturecareers.example'
      and intent.domain_status = 'requested'
      and intent.failure_code is null
      and intent.email = intent.local_part || '@orderfixturecareers.example'
      and intent.first_name <> ''
      and intent.last_name = 'Fixture'
      and intent.mailbox_warmup_status = 'not_started'
    )
    from private.load_role_sending_intent(
      '00000000-0000-4000-8000-000000002341'
    ) as intent
  ),
  'every intent row carries the domain facts and its mailbox''s person'
);

select is(
  (
    select
      pg_catalog.count(*)::text
      || ':' || pg_catalog.bool_and(
        intent.domain_name = 'emptyfixturecareers.example'
        and intent.mailbox_id is null
        and intent.local_part is null
        and intent.email is null
      )
    from private.load_role_sending_intent(
      '00000000-0000-4000-8000-000000002345'
    ) as intent
  ),
  '1:true',
  'a domain with no live mailbox is still one row, with the mailbox columns empty'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_role_sending_intent(
      '00000000-0000-4000-8000-000000002399'
    )
  ),
  0,
  'an unknown domain has no intent'
);

select is(
  (
    select
      intent.domain_name || ':' || intent.domain_status
      || ':' || intent.local_part || ':' || intent.email
      || ':' || intent.first_name || ':' || intent.last_name
      || ':' || intent.mailbox_warmup_status
    from private.load_role_sending_mailbox_intent(
      '00000000-0000-4000-8000-000000002351'
    ) as intent
  ),
  'orderfixturecareers.example:requested:ava:ava@orderfixturecareers.example'
  || ':Ava:Fixture:not_started',
  'the mailbox intent carries the mailbox and its domain''s status'
);

select is(
  (
    select intent.mailbox_warmup_status
    from private.load_role_sending_mailbox_intent(
      '00000000-0000-4000-8000-000000002354'
    ) as intent
  ),
  'retired',
  'a retired mailbox is returned with its status rather than hidden'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_role_sending_mailbox_intent(
      '00000000-0000-4000-8000-000000002399'
    )
  ),
  0,
  'an unknown mailbox has no intent'
);

select throws_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002341',
      'orderfixturecareers.example'
    )$$,
  '55000',
  null,
  'an order cannot be recorded before the connection has been probed'
);

select lives_ok(
  $$select private.record_provider_connection_probe('instantly', 'connected', null)$$,
  'the first probe creates the global connection'
);

select throws_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002341',
      'readyfixturecareers.example'
    )$$,
  '22023',
  null,
  'a domain cannot be recorded under another domain''s name'
);

select throws_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002341',
      '   '
    )$$,
  '22023',
  null,
  'a blank provider identifier is refused'
);

select throws_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002399',
      'orderfixturecareers.example'
    )$$,
  'P0002',
  null,
  'an unknown domain is reported as missing'
);

select private.record_sending_domain_ordered(
  '00000000-0000-4000-8000-000000002341',
  'OrderFixtureCareers.example'
) as ordered_mapping_id
\gset

select ok(
  :'ordered_mapping_id'::uuid is not null,
  'an accepted order returns the mapping it recorded'
);

reset role;

select ok(
  (
    select
      domain_row.status = 'provisioning'::app.domain_status
      and domain_row.provisioning_started_at is not null
      and domain_row.failure_code is null
      and domain_row.provider_mapping_id = :'ordered_mapping_id'::uuid
      and domain_row.provider_connection_id = connection_row.id
    from app.sending_domains as domain_row
    join app.provider_connections as connection_row
      on connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
    where domain_row.id = '00000000-0000-4000-8000-000000002341'
  ),
  'the domain is provisioning and carries the global connection and its mapping'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.provider_object_mappings as mapping_row
    join app.provider_connections as connection_row
      on connection_row.id = mapping_row.provider_connection_id
    where mapping_row.id = :'ordered_mapping_id'::uuid
      and connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and mapping_row.object_type = 'dfy_domain'
      and mapping_row.internal_type = 'sending_domain'
      and mapping_row.internal_id = '00000000-0000-4000-8000-000000002341'
      and mapping_row.external_id = 'orderfixturecareers.example'
      and mapping_row.metadata_json = '{}'::jsonb
      and mapping_row.last_synced_at is not null
      and mapping_row.deleted_at is null
  ),
  1,
  'one dfy_domain mapping names the domain by its name as stored'
);

select is(
  (
    select
      pg_catalog.string_agg(
        inbox_row.local_part || ':' || (inbox_row.provider_connection_id is not null),
        ',' order by inbox_row.local_part collate pg_catalog."C"
      )
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000002341'
  ),
  'ava:true,ben:true,cal:true,gone:false',
  'the live mailboxes carry the connection and the retired one does not'
);

set local role provena_worker;

select is(
  private.record_sending_domain_ordered(
    '00000000-0000-4000-8000-000000002341',
    'orderfixturecareers.example'
  ),
  :'ordered_mapping_id'::uuid,
  'recording the same order again returns the same mapping'
);

select throws_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002341',
      'otherfixturecareers.example'
    )$$,
  '55000',
  null,
  'a provisioning domain cannot be recorded under a different identifier'
);

select lives_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002342',
      'readyfixturecareers.example'
    )$$,
  'a ready domain observed before settlement can record its provider mapping'
);

-- The sync observed the first account before the order was recorded, so the
-- domain is already provisioning with no mapping. Recording adds the ids and
-- keeps the first-observed time.
select lives_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002344',
      'observedfixturecareers.example'
    )$$,
  'an order is recorded on a domain the sync already moved to provisioning'
);

reset role;

select ok(
  (
    select
      domain_row.status = 'provisioning'::app.domain_status
      and domain_row.provisioning_started_at
        = '2026-09-10T12:00:00Z'::timestamptz
      and domain_row.provider_connection_id is not null
      and domain_row.provider_mapping_id is not null
    from app.sending_domains as domain_row
    where domain_row.id = '00000000-0000-4000-8000-000000002344'
  ),
  'the observed domain keeps its first-observed time and gains its ids'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.provider_object_mappings as mapping_row
    join app.provider_connections as connection_row
      on connection_row.id = mapping_row.provider_connection_id
    where mapping_row.object_type = 'dfy_domain'
      and connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  3,
  'requested, ready and provisioning orders leave exactly three domain mappings'
);

set local role provena_worker;

select throws_ok(
  $$select private.record_sending_domain_failed(
      '00000000-0000-4000-8000-000000002343', 'unavailable_domains'
    )$$,
  '22023',
  null,
  'a failure code outside the closed list is refused'
);

select throws_ok(
  $$select private.record_sending_domain_failed(
      '00000000-0000-4000-8000-000000002343', null
    )$$,
  '22023',
  null,
  'a missing domain failure code is refused'
);

select throws_ok(
  $$select private.record_sending_domain_failed(
      '00000000-0000-4000-8000-000000002342', 'domain_unavailable'
    )$$,
  '55000',
  null,
  'a ready domain cannot be recorded as failed'
);

select lives_ok(
  $$select private.record_sending_domain_failed(
      '00000000-0000-4000-8000-000000002343', 'domain_unavailable'
    )$$,
  'a requested domain is recorded as failed'
);

reset role;

select is(
  (
    select
      domain_row.status::text || ':' || domain_row.failure_code
      || ':' || inbox_row.warmup_status::text || ':' || inbox_row.health_status
    from app.sending_domains as domain_row
    join app.sending_inboxes as inbox_row
      on inbox_row.sending_domain_id = domain_row.id
    where domain_row.id = '00000000-0000-4000-8000-000000002343'
  ),
  'failed:domain_unavailable:not_started:unknown',
  'the domain fails with its reason and its mailbox stays not_started'
);

set local role provena_worker;

select lives_ok(
  $$select private.record_sending_domain_failed(
      '00000000-0000-4000-8000-000000002343', 'domain_unavailable'
    )$$,
  'recording the same failure again is a no-op'
);

select throws_ok(
  $$select private.record_sending_domain_failed(
      '00000000-0000-4000-8000-000000002343', 'payment_failed'
    )$$,
  '55000',
  null,
  'a failed domain cannot fail again for a different reason'
);

select lives_ok(
  $$select private.record_sending_domain_failed(
      '00000000-0000-4000-8000-000000002341', 'provider_unavailable'
    )$$,
  'a provisioning domain is recorded as failed'
);

select throws_ok(
  $$select private.record_sending_domain_ordered(
      '00000000-0000-4000-8000-000000002341',
      'orderfixturecareers.example'
    )$$,
  '55000',
  null,
  'a failed domain cannot be recorded as ordered, even under its own identifier'
);

reset role;

select ok(
  (
    select pg_catalog.bool_and(
      inbox_row.warmup_status = 'not_started'::app.inbox_warmup_status
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000002341'
      and inbox_row.retired_at is null
  ),
  'a domain failure leaves its mailboxes not_started'
);

set local role provena_worker;

select throws_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002357', 'invalid_accounts'
    )$$,
  '22023',
  null,
  'a mailbox failure code outside the closed list is refused'
);

select throws_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002357', null
    )$$,
  '22023',
  null,
  'a missing mailbox failure code is refused'
);

select throws_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002355', 'mailbox_invalid'
    )$$,
  '55000',
  null,
  'a ready mailbox cannot be recorded as order-failed'
);

select throws_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002354', 'mailbox_invalid'
    )$$,
  '55000',
  null,
  'a retired mailbox cannot be recorded as order-failed'
);

select throws_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002399', 'mailbox_invalid'
    )$$,
  'P0002',
  null,
  'an unknown mailbox is reported as missing'
);

-- The clock check permits a failed mailbox without a start time, and the
-- mailbox never had one, so the write satisfies it as the row stands.
select lives_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002357', 'mailbox_invalid'
    )$$,
  'a not_started mailbox is recorded as order-failed'
);

reset role;

select is(
  (
    select
      inbox_row.warmup_status::text || ':' || inbox_row.health_status
      || ':' || (inbox_row.warmup_started_at is null)
      || ':' || (inbox_row.safe_to_send_at is null)
      || ':' || domain_row.status::text
    from app.sending_inboxes as inbox_row
    join app.sending_domains as domain_row
      on domain_row.id = inbox_row.sending_domain_id
    where inbox_row.id = '00000000-0000-4000-8000-000000002357'
  ),
  'failed:mailbox_invalid:true:true:provisioning',
  'the mailbox fails with its reason, without a clock, and its domain is untouched'
);

set local role provena_worker;

select lives_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002357', 'mailbox_invalid'
    )$$,
  'recording the same mailbox failure again is a no-op'
);

select throws_ok(
  $$select private.record_sending_inbox_order_failed(
      '00000000-0000-4000-8000-000000002357', 'payment_failed'
    )$$,
  '55000',
  null,
  'a failed mailbox cannot fail again for a different reason'
);

reset role;

-- PRD V1-OUT-4: the launch gate reads the mailbox's status, so an order-failed
-- mailbox is not sendable and the Role's campaign stays shut.
set local role provena_migrator;

select is(
  (
    select
      launched.outcome
      || ':' || ('inbox_unusable' = any(launched.unmet_gates))
    from private.launch_campaign(
      '00000000-0000-4000-8000-000000002311',
      '00000000-0000-4000-8000-000000002301',
      '00000000-0000-4000-8000-000000002361',
      null::bigint,
      '00000000-0000-4000-8000-000000002381'
    ) as launched
  ),
  'blocked:true',
  'launch still treats an order-failed mailbox as not sendable'
);

select * from finish();

rollback;
