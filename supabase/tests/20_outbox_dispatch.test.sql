begin;

select plan(44);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260903000639'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'generalizing outbox dispatch records an additive schema revision'
);

create temporary table dispatch_functions (signature text primary key) on commit drop;

insert into dispatch_functions (signature)
values
  ('private.claim_outbox_events(integer,integer,text,uuid,text[])'),
  ('private.mark_outbox_published(uuid,uuid,uuid,timestamptz)'),
  ('private.fail_outbox_event(uuid,uuid,text,timestamptz,integer,text,timestamptz,text)'),
  ('private.raise_operator_task(text,text,text,uuid,text)');

select is(
  (
    select pg_catalog.count(*)::integer
    from dispatch_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  4,
  'the four dispatch functions are empty-path migrator security definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from dispatch_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_worker', expected.signature, 'EXECUTE'
    )
  ),
  4,
  'the worker executes all four dispatch functions'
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
    cross join dispatch_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, web, or backup identity reaches a dispatch function'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_worker', 'app.outbox_events', 'SELECT,INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_worker', 'app.operator_tasks', 'SELECT,INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_web', 'app.outbox_events', 'SELECT,INSERT,UPDATE,DELETE'
  ),
  'the worker and web roles hold no direct outbox or operator task privilege'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.event_type
      in ('role_sending.setup_requested', 'sending_domain.order_requested')
  ),
  0,
  'no outbox row under a legacy event name remains'
);

-- The registry as the dispatcher would pass it, and a table the worker can
-- record claims into: the worker role owns no table, so both are created and
-- granted here before the role switches.
create temporary table registry_names (value text primary key) on commit drop;

insert into registry_names (value)
values
  ('provena/company-brain.generate.requested.v1'),
  ('provena/outbox.scan.requested.v1'),
  ('provena/provider-command.execute.requested.v1'),
  ('provena/provider.reconcile.requested.v1'),
  ('provena/role-brain.diff.requested.v1'),
  ('provena/role-brain.generate.requested.v1'),
  ('provena/role-sending.mailbox.requested.v1'),
  ('provena/role-sending.setup.requested.v1'),
  ('provena/webhook.process.requested.v1');

create temporary table claims (
  token uuid not null,
  id uuid not null,
  event_type text not null,
  returned_claim_token uuid,
  lease_expires_at timestamptz
) on commit drop;

grant select on registry_names to provena_worker;
grant select, insert on claims to provena_worker;

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000002001');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status)
values (
  '00000000-0000-4000-8000-000000002011',
  '00000000-0000-4000-8000-000000002001',
  'dispatch-cpl@example.com',
  'Dispatch CPL',
  'active'
);

insert into app.companies (id, name, slug, status, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002021',
  'Dispatch Fixture',
  'dispatch-fixture',
  'active',
  '00000000-0000-4000-8000-000000002011'
);
update app.companies set primary_domain = slug::text || '.example.test' where primary_domain is null;


insert into app.roles (id, company_id, title, status, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002031',
  '00000000-0000-4000-8000-000000002021',
  'Dispatch Role',
  'draft',
  '00000000-0000-4000-8000-000000002011'
);

create temporary table sending_setup on commit drop as
select *
from private.setup_role_sending(
  '00000000-0000-4000-8000-000000002011',
  '00000000-0000-4000-8000-000000002001',
  '00000000-0000-4000-8000-000000002031',
  'dispatchfixturecareers.example'::extensions.citext,
  '[
    {
      "localPart": "casey.field",
      "firstName": "Casey",
      "lastName": "Field",
      "title": "Head of Talent"
    }
  ]'::jsonb,
  'dispatch-fixture-setup-1',
  '00000000-0000-4000-8000-000000002041'
);

grant select on sending_setup to provena_worker;

select is(
  (select setup_row.outcome from sending_setup as setup_row),
  'set_up',
  'an active operator sets a Role up through the replaced command'
);

select is(
  (
    select event_row.event_type
    from app.outbox_events as event_row
    where event_row.id = (select setup_row.outbox_event_id from sending_setup as setup_row)
  ),
  'provena/role-sending.setup.requested.v1',
  'setup writes the registered role-sending event name'
);

select is(
  (
    select event_row.payload_json
    from app.outbox_events as event_row
    where event_row.id = (select setup_row.outbox_event_id from sending_setup as setup_row)
  ),
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'correlationId', '00000000-0000-4000-8000-000000002041'::uuid,
    'causationId', null,
    'outboxEventId', (select setup_row.outbox_event_id from sending_setup as setup_row),
    'companyId', '00000000-0000-4000-8000-000000002021'::uuid,
    'roleId', '00000000-0000-4000-8000-000000002031'::uuid,
    'candidacyId', null,
    'recordId', (select setup_row.sending_domain_id from sending_setup as setup_row)
  ),
  'setup writes exactly the registry envelope with its own outbox id'
);

select is(
  (
    select event_row.payload_schema_version
      || ':' || event_row.idempotency_key
      || ':' || event_row.correlation_id::text
      || ':' || event_row.status::text
    from app.outbox_events as event_row
    where event_row.id = (select setup_row.outbox_event_id from sending_setup as setup_row)
  ),
  '1:dispatch-fixture-setup-1:00000000-0000-4000-8000-000000002041:pending',
  'setup keeps the schema version, idempotency key, and correlation id'
);

select is(
  (
    select replay.outcome || ':' || replay.outbox_event_id::text
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000002011',
      '00000000-0000-4000-8000-000000002001',
      '00000000-0000-4000-8000-000000002031',
      'dispatchfixturecareers.example'::extensions.citext,
      '[{"localPart": "casey.field", "firstName": "Casey", "lastName": "Field", "title": "Head of Talent"}]'::jsonb,
      'dispatch-fixture-setup-1',
      '00000000-0000-4000-8000-000000002041'
    ) as replay
  ),
  'already_set_up:' || (select setup_row.outbox_event_id::text from sending_setup as setup_row),
  'replaying the setup key recognises the registered row and orders nothing'
);

-- Rows the dispatcher must treat uniformly: a Company Brain request, a Role
-- Brain request, an event whose name is registry-shaped but not on the list,
-- a claim whose lease has already expired, and a row older than the 24-hour
-- eligibility window.
insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
) values
  (
    '00000000-0000-4000-8000-000000002051',
    'company',
    '00000000-0000-4000-8000-000000002021',
    'provena/company-brain.generate.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002052","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002051","companyId":"00000000-0000-4000-8000-000000002021","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002053"}'::jsonb,
    1,
    'dispatch-fixture-company-brain',
    '00000000-0000-4000-8000-000000002052'
  ),
  (
    '00000000-0000-4000-8000-000000002061',
    'role',
    '00000000-0000-4000-8000-000000002031',
    'provena/role-brain.generate.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002062","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002061","companyId":"00000000-0000-4000-8000-000000002021","roleId":"00000000-0000-4000-8000-000000002031","candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002063"}'::jsonb,
    1,
    'dispatch-fixture-role-brain',
    '00000000-0000-4000-8000-000000002062'
  ),
  (
    '00000000-0000-4000-8000-000000002071',
    'fixture',
    '00000000-0000-4000-8000-000000002072',
    'provena/fixture.unlisted.requested.v1',
    '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002073","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002071","companyId":null,"roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002072"}'::jsonb,
    1,
    'dispatch-fixture-unlisted',
    '00000000-0000-4000-8000-000000002073'
  );

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id,
  status, claimed_by, claim_token, lease_expires_at
) values (
  '00000000-0000-4000-8000-000000002081',
  'provider_connection',
  '00000000-0000-4000-8000-000000002082',
  'provena/provider.reconcile.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002083","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002081","companyId":null,"roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002082"}'::jsonb,
  1,
  'dispatch-fixture-expired-lease',
  '00000000-0000-4000-8000-000000002083',
  'processing',
  'pgtap-crashed-worker',
  '00000000-0000-4000-8000-000000002084',
  pg_catalog.transaction_timestamp() - interval '1 minute'
);

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id,
  first_eligible_at, available_at
) values (
  '00000000-0000-4000-8000-000000002091',
  'company',
  '00000000-0000-4000-8000-000000002021',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000002092","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000002091","companyId":"00000000-0000-4000-8000-000000002021","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000002093"}'::jsonb,
  1,
  'dispatch-fixture-stale-window',
  '00000000-0000-4000-8000-000000002092',
  pg_catalog.transaction_timestamp() - interval '25 hours',
  pg_catalog.transaction_timestamp() - interval '25 hours'
);

reset role;

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;

insert into claims (
  token, id, event_type, returned_claim_token, lease_expires_at
)
select
  '00000000-0000-4000-8000-000000002101',
  claimed.id,
  claimed.event_type,
  claimed.returned_claim_token,
  claimed.lease_expires_at
from private.claim_outbox_events(
  50,
  300,
  'pgtap-dispatch-worker',
  '00000000-0000-4000-8000-000000002101',
  (select pg_catalog.array_agg(name_row.value order by name_row.value) from registry_names as name_row)
) as claimed;

select is(
  (
    select pg_catalog.array_agg(claim_row.event_type order by claim_row.event_type)
    from claims as claim_row
    where claim_row.token = '00000000-0000-4000-8000-000000002101'
      and claim_row.id in (
        '00000000-0000-4000-8000-000000002051'::uuid,
        '00000000-0000-4000-8000-000000002061'::uuid,
        '00000000-0000-4000-8000-000000002081'::uuid,
        (select setup_row.outbox_event_id from sending_setup as setup_row)
      )
  ),
  array[
    'provena/company-brain.generate.requested.v1',
    'provena/provider.reconcile.requested.v1',
    'provena/role-brain.generate.requested.v1',
    'provena/role-sending.setup.requested.v1'
  ]::text[],
  'one claim against the registry returns the four exact fixture rows together even when migration backfill also queued work'
);

select is(
  (
    select pg_catalog.count(*)::integer
      = (
        select pg_catalog.count(*)::integer
        from claims as all_claims
        where all_claims.token = '00000000-0000-4000-8000-000000002101'
      )
    from claims as claim_row
    where claim_row.token = '00000000-0000-4000-8000-000000002101'
      and claim_row.returned_claim_token = '00000000-0000-4000-8000-000000002101'
      and claim_row.lease_expires_at
        = pg_catalog.transaction_timestamp() + interval '300 seconds'
  ),
  true,
  'every claimed row, including migration-backfilled work, returns the caller token and a five-minute lease'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from claims as claim_row
    where claim_row.token = '00000000-0000-4000-8000-000000002101'
      and claim_row.id = '00000000-0000-4000-8000-000000002081'
  ),
  1,
  'an expired lease is reclaimed by the next worker'
);

insert into claims (
  token, id, event_type, returned_claim_token, lease_expires_at
)
select
  '00000000-0000-4000-8000-000000002102',
  claimed.id,
  claimed.event_type,
  claimed.returned_claim_token,
  claimed.lease_expires_at
from private.claim_outbox_events(
  50,
  300,
  'pgtap-second-worker',
  '00000000-0000-4000-8000-000000002102',
  (select pg_catalog.array_agg(name_row.value order by name_row.value) from registry_names as name_row)
) as claimed;

select is(
  (
    select pg_catalog.count(*)::integer
    from claims as claim_row
    where claim_row.token = '00000000-0000-4000-8000-000000002102'
  ),
  0,
  'a leased row is not returned to a second token'
);

select throws_ok(
  $$select * from private.claim_outbox_events(
    50, 300, 'pgtap-dispatch-worker', '00000000-0000-4000-8000-000000002103',
    array[]::text[]
  )$$,
  '22023',
  'Outbox claim input is invalid.',
  'an empty event list is refused'
);

select throws_ok(
  $$select * from private.claim_outbox_events(
    50, 300, 'pgtap-dispatch-worker', '00000000-0000-4000-8000-000000002103',
    array[
      'provena/role-sending.setup.requested.v1',
      'provena/role-sending.setup.requested.v1'
    ]::text[]
  )$$,
  '22023',
  'Outbox claim input is invalid.',
  'a duplicated event name is refused'
);

select throws_ok(
  $$select * from private.claim_outbox_events(
    50, 300, 'pgtap-dispatch-worker', '00000000-0000-4000-8000-000000002103',
    array[
      'provena/role-sending.setup.requested.v1',
      'role_sending.setup_requested'
    ]::text[]
  )$$,
  '22023',
  'Outbox claim input is invalid.',
  'a name outside the provena/…vN shape is refused'
);

select throws_ok(
  $$select * from private.claim_outbox_events(
    50, 300, 'pgtap-dispatch-worker', '00000000-0000-4000-8000-000000002103',
    array['provena/role-sending.setup.requested.v1', null]::text[]
  )$$,
  '22023',
  'Outbox claim input is invalid.',
  'a null entry in the event list is refused'
);

select is(
  (
    select published.outcome
    from private.mark_outbox_published(
      (select claim_row.id from claims as claim_row
        where claim_row.event_type = 'provena/role-sending.setup.requested.v1'),
      '00000000-0000-4000-8000-000000002199',
      (select claim_row.id from claims as claim_row
        where claim_row.event_type = 'provena/role-sending.setup.requested.v1'),
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'claim_lost',
  'a stale token cannot mark the row published'
);

select throws_ok(
  $$select * from private.mark_outbox_published(
    '00000000-0000-4000-8000-000000002051',
    '00000000-0000-4000-8000-000000002101',
    '00000000-0000-4000-8000-000000002052',
    pg_catalog.transaction_timestamp()
  )$$,
  '22023',
  'Outbox publication identity is invalid.',
  'the external event id must be the outbox id'
);

select claim_row.id as setup_outbox_event_id
from claims as claim_row
where claim_row.event_type = 'provena/role-sending.setup.requested.v1'
\gset

select is(
  (
    select published.outcome
    from private.mark_outbox_published(
      :'setup_outbox_event_id'::uuid,
      '00000000-0000-4000-8000-000000002101',
      :'setup_outbox_event_id'::uuid,
      pg_catalog.transaction_timestamp()
    ) as published
  ),
  'finalized',
  'the holding token marks the row published'
);

select is(
  (
    select failed.outcome
    from private.fail_outbox_event(
      '00000000-0000-4000-8000-000000002051',
      '00000000-0000-4000-8000-000000002101',
      'inngest_unavailable',
      pg_catalog.transaction_timestamp(),
      1,
      'retry',
      pg_catalog.transaction_timestamp() + interval '30 seconds',
      null
    ) as failed
  ),
  'finalized',
  'a retry decision within the window is accepted'
);

select is(
  (
    select failed.outcome
    from private.fail_outbox_event(
      '00000000-0000-4000-8000-000000002061',
      '00000000-0000-4000-8000-000000002101',
      'inngest_rejected',
      pg_catalog.transaction_timestamp(),
      1,
      'dead_letter',
      null,
      'outbox_permanent_failure'
    ) as failed
  ),
  'finalized',
  'a dead-letter decision is accepted'
);

select is(
  (
    select failed.outcome
    from private.fail_outbox_event(
      '00000000-0000-4000-8000-000000002061',
      '00000000-0000-4000-8000-000000002101',
      'inngest_rejected',
      pg_catalog.transaction_timestamp(),
      2,
      'dead_letter',
      null,
      'outbox_permanent_failure'
    ) as failed
  ),
  'claim_lost',
  'a repeated dead-letter finds no claim to finalize'
);

select throws_ok(
  $$select * from private.fail_outbox_event(
    '00000000-0000-4000-8000-000000002081',
    '00000000-0000-4000-8000-000000002101',
    'inngest_unavailable',
    pg_catalog.transaction_timestamp(),
    2,
    'retry',
    pg_catalog.transaction_timestamp() + interval '30 seconds',
    null
  )$$,
  '22023',
  'Outbox failure plan is invalid.',
  'an attempt count that skips ahead is refused'
);

select throws_ok(
  $$select * from private.fail_outbox_event(
    '00000000-0000-4000-8000-000000002081',
    '00000000-0000-4000-8000-000000002101',
    'inngest_unavailable',
    pg_catalog.transaction_timestamp(),
    1,
    'retry',
    pg_catalog.transaction_timestamp() + interval '25 hours',
    null
  )$$,
  '22023',
  'Outbox failure plan is invalid.',
  'a retry scheduled past the eligibility window is refused'
);

select throws_ok(
  $$select * from private.fail_outbox_event(
    '00000000-0000-4000-8000-000000002081',
    '00000000-0000-4000-8000-000000002101',
    'inngest_unavailable',
    pg_catalog.transaction_timestamp(),
    1,
    'dead_letter',
    null,
    'because_it_felt_like_it'
  )$$,
  '22023',
  'Outbox failure input is invalid.',
  'a dead-letter reason outside the enum is refused'
);

select private.raise_operator_task(
  'provider_failure',
  'sending_domain:dispatch-fixture',
  'sending_domain',
  '00000000-0000-4000-8000-000000002111',
  'instantly_order_failed'
) as first_task_id
\gset

select private.raise_operator_task(
  'provider_failure',
  'sending_domain:dispatch-fixture',
  'sending_domain',
  '00000000-0000-4000-8000-000000002111',
  'instantly_order_failed'
) as second_task_id
\gset

select is(
  :'first_task_id'::uuid,
  :'second_task_id'::uuid,
  'raising the same open dedupe key again returns the existing task id'
);

select throws_ok(
  $$select private.raise_operator_task(
    'sending_alert', 'sending_domain:dispatch-fixture', 'sending_domain',
    '00000000-0000-4000-8000-000000002111', 'instantly_order_failed'
  )$$,
  '22023',
  'Operator task input is invalid.',
  'an operator task type outside the table check is refused'
);

select throws_ok(
  $$select private.raise_operator_task(
    'provider_failure', 'campaign:dispatch-fixture', 'campaign',
    '00000000-0000-4000-8000-000000002111', 'instantly_order_failed'
  )$$,
  '22023',
  'Operator task input is invalid.',
  'an unknown subject type is refused'
);

select throws_ok(
  $$select private.raise_operator_task(
    'provider_failure', '   ', 'sending_domain',
    '00000000-0000-4000-8000-000000002111', 'instantly_order_failed'
  )$$,
  '22023',
  'Operator task input is invalid.',
  'a blank dedupe key is refused'
);

select throws_ok(
  $$select private.raise_operator_task(
    'provider_failure', 'sending_domain:dispatch-fixture', 'sending_domain',
    '00000000-0000-4000-8000-000000002111', 'Order failed for casey.field'
  )$$,
  '22023',
  'Operator task input is invalid.',
  'a free-text reason is refused'
);

reset role;

select is(
  (
    select event_row.status::text
    from app.outbox_events as event_row
    where event_row.id = '00000000-0000-4000-8000-000000002071'
      and event_row.claim_token is null
  ),
  'pending',
  'a registry-shaped name that is not on the list stays pending and unclaimed'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.id in (
      '00000000-0000-4000-8000-000000002051',
      '00000000-0000-4000-8000-000000002061',
      '00000000-0000-4000-8000-000000002081',
      :'setup_outbox_event_id'::uuid
    )
      and event_row.claimed_by in ('pgtap-dispatch-worker', 'pgtap-second-worker')
      and event_row.claim_token = '00000000-0000-4000-8000-000000002101'
      and event_row.lease_expires_at
        = pg_catalog.transaction_timestamp() + interval '300 seconds'
      and event_row.status = 'processing'
  ),
  1,
  'after publish and failure only the untouched reclaimed row still holds the lease'
);

select is(
  (
    select event_row.status::text
      || ':' || (event_row.published_at = pg_catalog.transaction_timestamp())::text
      || ':' || (event_row.last_attempt_at = pg_catalog.transaction_timestamp())::text
      || ':' || (event_row.claimed_by is null and event_row.claim_token is null
        and event_row.lease_expires_at is null and event_row.last_error_code is null)::text
    from app.outbox_events as event_row
    where event_row.id = :'setup_outbox_event_id'::uuid
  ),
  'succeeded:true:true:true',
  'publishing sets succeeded and published_at and clears the claim'
);

select is(
  (
    select event_row.status::text
      || ':' || event_row.attempt_count
      || ':' || (event_row.available_at = pg_catalog.transaction_timestamp() + interval '30 seconds')::text
      || ':' || event_row.last_error_code
      || ':' || (event_row.claim_token is null and event_row.claimed_by is null)::text
    from app.outbox_events as event_row
    where event_row.id = '00000000-0000-4000-8000-000000002051'
  ),
  'pending:1:true:inngest_unavailable:true',
  'a retry returns the row to pending at the planned time with the claim cleared'
);

select is(
  (
    select event_row.status::text
      || ':' || event_row.attempt_count
      || ':' || event_row.last_error_code
      || ':' || (event_row.claim_token is null and event_row.claimed_by is null)::text
    from app.outbox_events as event_row
    where event_row.id = '00000000-0000-4000-8000-000000002061'
  ),
  'dead_lettered:1:inngest_rejected:true',
  'a dead letter is terminal and releases the claim'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.operator_tasks as task_row
    where task_row.dedupe_key = 'outbox_event:00000000-0000-4000-8000-000000002061'
      and task_row.type = 'provider_failure'
      and task_row.status = 'open'
  ),
  1,
  'dead-lettering opens exactly one provider failure task even after a repeat'
);

select is(
  (
    select event_row.status::text
      || ':' || event_row.attempt_count
      || ':' || event_row.last_error_code
      || ':' || (event_row.claim_token is null)::text
    from app.outbox_events as event_row
    where event_row.id = '00000000-0000-4000-8000-000000002091'
  ),
  'dead_lettered:0:outbox_eligibility_window_exhausted:true',
  'the sweep dead-letters a pending row older than the eligibility window'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.operator_tasks as task_row
    where task_row.dedupe_key = 'outbox_event:00000000-0000-4000-8000-000000002091'
      and task_row.type = 'provider_failure'
      and task_row.status = 'open'
  ),
  1,
  'the sweep opens one provider failure task for the expired row'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.operator_tasks as task_row
    where task_row.dedupe_key = 'sending_domain:dispatch-fixture'
      and task_row.status = 'open'
      and task_row.type = 'provider_failure'
      and task_row.id = :'first_task_id'::uuid
  ),
  1,
  'the general operator task exists once under its dedupe key'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.operator_tasks as task_row
    where task_row.dedupe_key = 'sending_domain:dispatch-fixture'
  ),
  1,
  'the duplicate raise inserted no second task row'
);

select ok(
  (
    select pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure(expected.signature)
    ) not like '%.requested.v1%'
    and pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure(expected.signature)
    ) not like '%A2%'
    from dispatch_functions as expected
    where expected.signature = 'private.claim_outbox_events(integer,integer,text,uuid,text[])'
  )
  and (
    select pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure(expected.signature)
    ) not like '%.requested.v1%'
    from dispatch_functions as expected
    where expected.signature = 'private.mark_outbox_published(uuid,uuid,uuid,timestamptz)'
  )
  and (
    select pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure(expected.signature)
    ) not like '%.requested.v1%'
    from dispatch_functions as expected
    where expected.signature = 'private.fail_outbox_event(uuid,uuid,text,timestamptz,integer,text,timestamptz,text)'
  ),
  'no dispatch function body names a literal event'
);

select * from finish();

rollback;
