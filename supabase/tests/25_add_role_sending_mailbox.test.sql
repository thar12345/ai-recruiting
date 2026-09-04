-- Adding a mailbox to a Role's already-ordered domain: the web door records
-- one not_started mailbox and one outbox row, refuses by name everything it
-- cannot do, and leaves the domain and the other mailboxes exactly as they
-- were. Nothing here reaches a provider.
begin;

select plan(38);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904040000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'adding a mailbox records an additive schema revision'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,'
      || 'text,text,text,text,uuid)'
    )
      and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  1,
  'the add-mailbox command is an empty-path migrator security definer'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,'
      || 'text,text,text,text,uuid)'
    )
  ),
  'TABLE(outcome text, sending_inbox_id uuid, outbox_event_id uuid)',
  'the command returns the outcome with the mailbox and outbox identifiers'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,'
    || 'text,text,text,text,uuid)',
    'EXECUTE'
  ),
  'the web runtime executes the add-mailbox command'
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
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,'
      || 'text,text,text,text,uuid)',
      'EXECUTE'
    )
  ),
  'no API, Auth, worker, or backup identity reaches the add-mailbox command'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000002401'),
  ('00000000-0000-4000-8000-000000002402');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000002411',
  '00000000-0000-4000-8000-000000002401',
  'add-mailbox-fixture@example.com',
  'Add Mailbox CPL'
);

insert into app.members (id, auth_user_id, email, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000002412',
  '00000000-0000-4000-8000-000000002402',
  'revoked-add-mailbox@example.com',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002421',
  'Add Mailbox Fixture',
  'add-mailbox-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000002411'
);

-- One Role per position the domain can be in, plus an archived Role whose
-- domain is ready, a Role whose domain already holds three mailboxes, and a
-- Role with nothing set up.
insert into app.roles (
  id, company_id, title, status, time_zone,
  hiring_manager_name, hiring_manager_email, archived_at, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000002421',
  title,
  status::app.role_status,
  'America/New_York',
  'Add Mailbox Fixture',
  'manager@add-mailbox-fixture.example',
  -- `roles_archive_check` ties the timestamp to the status in both
  -- directions, so an archived Role carries one and every other Role does not.
  case when status = 'archived' then pg_catalog.transaction_timestamp() end,
  '00000000-0000-4000-8000-000000002411'
from (
  values
    ('00000000-0000-4000-8000-000000002431'::uuid, 'Warming Role', 'active'),
    ('00000000-0000-4000-8000-000000002432'::uuid, 'Ordering Role', 'active'),
    ('00000000-0000-4000-8000-000000002433'::uuid, 'Refused Role', 'active'),
    ('00000000-0000-4000-8000-000000002434'::uuid, 'Retired Role', 'active'),
    ('00000000-0000-4000-8000-000000002435'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000002436'::uuid, 'Full Role', 'active'),
    ('00000000-0000-4000-8000-000000002437'::uuid, 'Bare Role', 'active')
) as fixture_roles(role_id, title, status);

-- The warming domain carries a connection so the copy onto the new mailbox
-- can be checked against something other than null.
insert into app.provider_connections (
  id, provider, scope_type, scope_key, company_id, display_name,
  config_json, capabilities_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002481',
  'instantly',
  'company',
  '00000000-0000-4000-8000-000000002421',
  '00000000-0000-4000-8000-000000002421',
  'Add Mailbox Fixture sending',
  '{}'::jsonb,
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000002411'
);

insert into app.sending_domains (
  id, company_id, role_id, domain_name, status, ordered_at,
  provisioning_started_at, failure_code, retired_at, provider_connection_id,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002441',
    '00000000-0000-4000-8000-000000002421',
    '00000000-0000-4000-8000-000000002431',
    'warmingaddcareers.example',
    'warming', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz, null, null,
    '00000000-0000-4000-8000-000000002481',
    '00000000-0000-4000-8000-000000002411'
  ),
  (
    '00000000-0000-4000-8000-000000002442',
    '00000000-0000-4000-8000-000000002421',
    '00000000-0000-4000-8000-000000002432',
    'orderingaddcareers.example',
    'requested', pg_catalog.transaction_timestamp(), null, null, null, null,
    '00000000-0000-4000-8000-000000002411'
  ),
  (
    '00000000-0000-4000-8000-000000002443',
    '00000000-0000-4000-8000-000000002421',
    '00000000-0000-4000-8000-000000002433',
    'refusedaddcareers.example',
    'failed', pg_catalog.transaction_timestamp(), null, 'domain_unavailable',
    null, null,
    '00000000-0000-4000-8000-000000002411'
  ),
  (
    '00000000-0000-4000-8000-000000002444',
    '00000000-0000-4000-8000-000000002421',
    '00000000-0000-4000-8000-000000002434',
    'retiredaddcareers.example',
    'retired', pg_catalog.transaction_timestamp(), null, null,
    pg_catalog.transaction_timestamp(), null,
    '00000000-0000-4000-8000-000000002411'
  ),
  (
    '00000000-0000-4000-8000-000000002445',
    '00000000-0000-4000-8000-000000002421',
    '00000000-0000-4000-8000-000000002435',
    'archivedaddcareers.example',
    'ready', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz, null, null, null,
    '00000000-0000-4000-8000-000000002411'
  ),
  (
    '00000000-0000-4000-8000-000000002446',
    '00000000-0000-4000-8000-000000002421',
    '00000000-0000-4000-8000-000000002436',
    'fulladdcareers.example',
    'ready', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz, null, null, null,
    '00000000-0000-4000-8000-000000002411'
  );

-- The warming domain holds one live mailbox and one retired one, which still
-- owns its address. The full domain holds three live mailboxes.
insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  first_name, last_name, title,
  warmup_status, warmup_started_at, warmup_health_score, health_status,
  retired_at
)
values
  (
    '00000000-0000-4000-8000-000000002451',
    '00000000-0000-4000-8000-000000002441',
    '00000000-0000-4000-8000-000000002421',
    'mike', 'mike@warmingaddcareers.example',
    'Mike', 'Fixture', 'Mike Title',
    'warming', '2026-09-01T08:00:00Z'::timestamptz, 61, 'warming', null
  ),
  (
    '00000000-0000-4000-8000-000000002452',
    '00000000-0000-4000-8000-000000002441',
    '00000000-0000-4000-8000-000000002421',
    'gone', 'gone@warmingaddcareers.example',
    'Gone', 'Fixture', 'Gone Title',
    'retired', null, null, 'unknown', pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000002453',
    '00000000-0000-4000-8000-000000002446',
    '00000000-0000-4000-8000-000000002421',
    'one', 'one@fulladdcareers.example',
    'One', 'Fixture', 'One Title',
    'not_started', null, null, 'unknown', null
  ),
  (
    '00000000-0000-4000-8000-000000002454',
    '00000000-0000-4000-8000-000000002446',
    '00000000-0000-4000-8000-000000002421',
    'two', 'two@fulladdcareers.example',
    'Two', 'Fixture', 'Two Title',
    'not_started', null, null, 'unknown', null
  ),
  (
    '00000000-0000-4000-8000-000000002455',
    '00000000-0000-4000-8000-000000002446',
    '00000000-0000-4000-8000-000000002421',
    'three', 'three@fulladdcareers.example',
    'Three', 'Fixture', 'Three Title',
    'not_started', null, null, 'unknown', null
  );

-- The rows the command must leave alone, captured before it runs.
create temporary table untouched_rows (label text primary key, snapshot jsonb)
  on commit drop;

insert into untouched_rows (label, snapshot)
select 'domain', pg_catalog.to_jsonb(domain_row)
from app.sending_domains as domain_row
where domain_row.id = '00000000-0000-4000-8000-000000002441';

insert into untouched_rows (label, snapshot)
select 'sibling', pg_catalog.to_jsonb(inbox_row)
from app.sending_inboxes as inbox_row
where inbox_row.id = '00000000-0000-4000-8000-000000002451';

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002412',
      '00000000-0000-4000-8000-000000002402',
      '00000000-0000-4000-8000-000000002431',
      'ana'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent',
      'add-mailbox-fixture-revoked',
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot add a mailbox'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002402',
      '00000000-0000-4000-8000-000000002431',
      'ana'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent',
      'add-mailbox-fixture-mismatch',
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  'actor_forbidden',
  'an active Member with the wrong auth identity cannot add a mailbox'
);

-- Every refusal below is named rather than raised, so the caller is told what
-- to fix instead of decoding a constraint violation.
select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '   '::extensions.citext, 'Ana', 'Fixture', 'Head of Talent'),
        (2, 'ana fixture'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent'),
        (3, 'ana+tag'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent'),
        (4, 'ana'::extensions.citext, '  ', 'Fixture', 'Head of Talent'),
        (5, 'ana'::extensions.citext, 'Ana', '', 'Head of Talent'),
        (6, 'ana'::extensions.citext, pg_catalog.repeat('A', 61), 'Fixture',
          'Head of Talent'),
        (7, 'ana'::extensions.citext, 'Ana', pg_catalog.repeat('F', 61),
          'Head of Talent'),
        (8, 'ana'::extensions.citext, 'Ana', 'Fixture', '   '),
        (9, 'ana'::extensions.citext, 'Ana', 'Fixture',
          pg_catalog.repeat('T', 61))
    ) as attempt(ordinal, local_part, first_name, last_name, title)
    cross join lateral private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002431',
      attempt.local_part, attempt.first_name, attempt.last_name,
      attempt.title,
      'add-mailbox-fixture-invalid-' || attempt.ordinal::text,
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  array[
    'invalid_request', 'invalid_request', 'invalid_request', 'invalid_request',
    'invalid_request', 'invalid_request', 'invalid_request', 'invalid_request',
    'invalid_request'
  ]::text[],
  'a blank or malformed local part, a blank or over-long name, and a blank or over-long title are refused as invalid'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002431',
      'ana'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent',
      '   ',
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  'invalid_request',
  'a blank idempotency key is refused, because it could not identify a replay'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002499',
      'ana'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent',
      'add-mailbox-fixture-missing-role',
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  'role_not_found',
  'a Role that does not exist cannot receive a mailbox'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002435',
      'ana'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent',
      'add-mailbox-fixture-archived-role',
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  'role_not_found',
  'an archived Role is treated as absent even though its domain is ready'
);

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '00000000-0000-4000-8000-000000002432'::uuid, 'requested'),
        (2, '00000000-0000-4000-8000-000000002433'::uuid, 'failed'),
        (3, '00000000-0000-4000-8000-000000002434'::uuid, 'retired'),
        (4, '00000000-0000-4000-8000-000000002437'::uuid, 'absent')
    ) as attempt(ordinal, role_id, position)
    cross join lateral private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      attempt.role_id,
      'ana'::extensions.citext, 'Ana', 'Fixture', 'Head of Talent',
      'add-mailbox-fixture-not-ready-' || attempt.position,
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  array[
    'domain_not_ready', 'domain_not_ready', 'domain_not_ready',
    'domain_not_ready'
  ]::text[],
  'a requested, failed, retired or absent domain cannot take a mailbox'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002436',
      'four'::extensions.citext, 'Four', 'Fixture', 'Four Title',
      'add-mailbox-fixture-full',
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  'too_many_inboxes',
  'a domain already holding three live mailboxes cannot take a fourth'
);

-- The address is compared case-insensitively, and a retired mailbox still
-- owns its address because `email` is unique across every row.
select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, 'Mike'::extensions.citext),
        (2, 'gone'::extensions.citext)
    ) as attempt(ordinal, local_part)
    cross join lateral private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002431',
      attempt.local_part, 'Ana', 'Fixture', 'Head of Talent',
      'add-mailbox-fixture-taken-' || attempt.ordinal::text,
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  array['local_part_taken', 'local_part_taken']::text[],
  'a local part held by a live or a retired mailbox on the domain is taken'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000002441'
  ),
  2,
  'no refusal wrote a mailbox'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.event_type = 'provena/role-sending.mailbox.requested.v1'
  ),
  0,
  'no refusal appended an outbox row'
);

-- The happy path runs as the web role, which is the only runtime allowed to.
-- The identifiers it returns are carried forward as psql variables, because a
-- table the migrator owns is not one the web role could write into.
reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select
  added.outcome as added_outcome,
  added.sending_inbox_id as added_inbox_id,
  added.outbox_event_id as added_event_id
from private.add_role_sending_mailbox(
  '00000000-0000-4000-8000-000000002411',
  '00000000-0000-4000-8000-000000002401',
  '00000000-0000-4000-8000-000000002431',
  ' Ana.Fixture '::extensions.citext, ' Ana ', ' Fixture ',
  ' Head of Talent ',
  'add-mailbox-fixture-1',
  '00000000-0000-4000-8000-000000002491'
) as added
\gset

reset role;
set local role provena_migrator;

select is(
  :'added_outcome'::text,
  'added',
  'an active operator adds a mailbox to a warming domain through the web role'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'domain', inbox_row.sending_domain_id,
      'company', inbox_row.company_id,
      'localPart', inbox_row.local_part,
      'email', inbox_row.email::text,
      'firstName', inbox_row.first_name,
      'lastName', inbox_row.last_name,
      'title', inbox_row.title,
      'status', inbox_row.warmup_status,
      'warmupEnabled', inbox_row.warmup_enabled,
      'slowRamp', inbox_row.slow_ramp_enabled,
      'started', inbox_row.warmup_started_at,
      'score', inbox_row.warmup_health_score,
      'connection', inbox_row.provider_connection_id,
      'mapping', inbox_row.provider_mapping_id,
      'retired', inbox_row.retired_at
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.id = :'added_inbox_id'::uuid
  ),
  pg_catalog.jsonb_build_object(
    'domain', '00000000-0000-4000-8000-000000002441',
    'company', '00000000-0000-4000-8000-000000002421',
    'localPart', 'ana.fixture',
    'email', 'ana.fixture@warmingaddcareers.example',
    'firstName', 'Ana',
    'lastName', 'Fixture',
    'title', 'Head of Talent',
    'status', 'not_started',
    'warmupEnabled', true,
    'slowRamp', true,
    'started', null,
    'score', null,
    'connection', '00000000-0000-4000-8000-000000002481',
    'mapping', null,
    'retired', null
  ),
  'the mailbox is not_started, trimmed, lower-cased, and carries the domain''s connection'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.id = :'added_event_id'::uuid
      and event_row.idempotency_key = 'add-mailbox-fixture-1'
      and event_row.event_type = 'provena/role-sending.mailbox.requested.v1'
      and event_row.aggregate_type = 'sending_inbox'
      and event_row.aggregate_id = :'added_inbox_id'::uuid
      and event_row.status = 'pending'
      and event_row.payload_schema_version = 1
      and event_row.correlation_id = '00000000-0000-4000-8000-000000002491'
      and (
        select pg_catalog.array_agg(key_row.key order by key_row.key)
        from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row(key)
      ) = array[
        'candidacyId', 'causationId', 'companyId', 'correlationId',
        'outboxEventId', 'recordId', 'roleId', 'schemaVersion'
      ]::text[]
      and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
      and event_row.payload_json ->> 'recordId'
        = :'added_inbox_id'::text
      and event_row.payload_json ->> 'companyId'
        = '00000000-0000-4000-8000-000000002421'
      and event_row.payload_json ->> 'roleId'
        = '00000000-0000-4000-8000-000000002431'
      and event_row.payload_json ->> 'causationId' is null
      and event_row.payload_json ->> 'candidacyId' is null
  ),
  1,
  'adding appends one pending registered outbox row naming the mailbox and carrying the envelope only'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'count', pg_catalog.count(*),
      'afterKeys', pg_catalog.jsonb_agg(
        (
          select pg_catalog.array_agg(key_row.key order by key_row.key)
          from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key)
        )
      )
    )
    from app.audit_events as audit_row
    where audit_row.action = 'role_sending.mailbox_added'
      and audit_row.resource_type = 'sending_inbox'
      and audit_row.resource_id = :'added_inbox_id'::uuid
      and audit_row.actor_kind = 'member'
      and audit_row.member_id = '00000000-0000-4000-8000-000000002411'
      and audit_row.correlation_id = '00000000-0000-4000-8000-000000002491'
      and audit_row.before_json is null
  ),
  pg_catalog.jsonb_build_object(
    'count', 1,
    'afterKeys', pg_catalog.jsonb_build_array(
      array['domainStatus', 'liveInboxCount', 'sendingDomainId', 'warmupStatus']
    )
  ),
  'adding leaves one audit row naming the operator and carrying no name or address'
);

select is(
  (
    select pg_catalog.to_jsonb(domain_row)
    from app.sending_domains as domain_row
    where domain_row.id = '00000000-0000-4000-8000-000000002441'
  ),
  (select untouched.snapshot from untouched_rows as untouched where untouched.label = 'domain'),
  'the domain row is exactly as it was'
);

select is(
  (
    select pg_catalog.to_jsonb(inbox_row)
    from app.sending_inboxes as inbox_row
    where inbox_row.id = '00000000-0000-4000-8000-000000002451'
  ),
  (select untouched.snapshot from untouched_rows as untouched where untouched.label = 'sibling'),
  'the sibling mailbox row is exactly as it was'
);

select is(
  pg_catalog.pg_get_triggerdef(trigger_row.oid),
  'CREATE TRIGGER sending_inboxes_freeze_sent_identity BEFORE UPDATE OF '
  || 'first_name, last_name, title ON app.sending_inboxes FOR EACH '
  || 'ROW EXECUTE FUNCTION private.freeze_sent_sender_identity()',
  'the identity freeze trigger now covers the title in place of the signature'
)
from pg_catalog.pg_trigger as trigger_row
where trigger_row.tgrelid = pg_catalog.to_regclass('app.sending_inboxes')
  and trigger_row.tgname = 'sending_inboxes_freeze_sent_identity';

-- Before its first send the new mailbox is still a draft, so the freeze does
-- not bind it: the guard is about what has been claimed to somebody.
select lives_ok(
  pg_catalog.format(
    'update app.sending_inboxes set title = %L where id = %L::uuid',
    'Head of Recruiting',
    :'added_inbox_id'::text
  ),
  'the new mailbox has not sent, so its identity can still be corrected'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'outcome', replayed.outcome,
      'sameMailbox', replayed.sending_inbox_id = :'added_inbox_id'::uuid,
      'sameEvent', replayed.outbox_event_id = :'added_event_id'::uuid
    )
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002431',
      'someone.else'::extensions.citext, 'Someone', 'Else', 'Someone Else',
      'add-mailbox-fixture-1',
      '00000000-0000-4000-8000-000000002492'
    ) as replayed
  ),
  '{"outcome": "already_added", "sameMailbox": true, "sameEvent": true}'::jsonb,
  'replaying one confirmation returns the first mailbox and outbox identifiers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000002441'
      and inbox_row.retired_at is null
  ),
  2,
  'the replay added no second mailbox'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    where event_row.event_type = 'provena/role-sending.mailbox.requested.v1'
  ),
  1,
  'the replay appended no second outbox row'
);

-- A key that identifies a different intent is not a replay of this one.
insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
)
values (
  '00000000-0000-4000-8000-000000002493',
  'sending_domain',
  '00000000-0000-4000-8000-000000002441',
  'provena/role-sending.setup.requested.v1',
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'correlationId', '00000000-0000-4000-8000-000000002491',
    'causationId', null,
    'outboxEventId', '00000000-0000-4000-8000-000000002493',
    'companyId', '00000000-0000-4000-8000-000000002421',
    'roleId', '00000000-0000-4000-8000-000000002431',
    'candidacyId', null,
    'recordId', '00000000-0000-4000-8000-000000002441'
  ),
  1,
  'add-mailbox-fixture-setup-key',
  '00000000-0000-4000-8000-000000002491'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002431',
      'ben'::extensions.citext, 'Ben', 'Fixture', 'Ben Title',
      'add-mailbox-fixture-setup-key',
      '00000000-0000-4000-8000-000000002491'
    ) as refused
  ),
  'invalid_request',
  'a key that identifies a setup rather than a mailbox is refused, not replayed'
);

-- The third live mailbox is accepted; the command's own count then refuses a
-- fourth, and with the deferred table trigger made immediate the table
-- refuses one written around the command as well.
select is(
  (
    select added_third.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002431',
      'ben'::extensions.citext, 'Ben', 'Fixture', 'Ben Title',
      'add-mailbox-fixture-2',
      '00000000-0000-4000-8000-000000002494'
    ) as added_third
  ),
  'added',
  'a third live mailbox is added beside a retired one that does not count'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002431',
      'cal'::extensions.citext, 'Cal', 'Fixture', 'Cal Title',
      'add-mailbox-fixture-3',
      '00000000-0000-4000-8000-000000002495'
    ) as refused
  ),
  'too_many_inboxes',
  'the command refuses a fourth live mailbox by name'
);

set constraints app.sending_inboxes_domain_limit_check immediate;

select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email,
      first_name, last_name, title
    )
    values (
      '00000000-0000-4000-8000-000000002441',
      '00000000-0000-4000-8000-000000002421',
      'cal', 'cal@warmingaddcareers.example',
      'Cal', 'Fixture', 'Cal Title'
    )$$,
  '23514',
  null,
  'the deferred ceiling still refuses a fourth live mailbox written around the command'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'mailboxes', pg_catalog.count(*),
      'events', (
        select pg_catalog.count(*)
        from app.outbox_events as event_row
        where event_row.event_type = 'provena/role-sending.mailbox.requested.v1'
      )
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000002441'
      and inbox_row.retired_at is null
  ),
  '{"mailboxes": 3, "events": 2}'::jsonb,
  'every accepted mailbox has exactly one outbox row and every refusal has none'
);

select is(
  (
    select pg_catalog.array_agg(
      loaded.inbox_local_part || ':' || loaded.inbox_warmup_status::text
      order by loaded.inbox_local_part collate pg_catalog."C"
    )
    from private.load_sending_inboxes(
      '00000000-0000-4000-8000-000000002411',
      '00000000-0000-4000-8000-000000002401',
      '00000000-0000-4000-8000-000000002441'
    ) as loaded
  ),
  array[
    'ana.fixture:not_started', 'ben:not_started', 'gone:retired',
    'mike:warming'
  ],
  'the inbox loader lists the added mailboxes as not_started beside the others'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000002446'
  ),
  3,
  'the full domain gained nothing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.action = 'role_sending.mailbox_added'
  ),
  2,
  'exactly one audit row per accepted mailbox'
);

select ok(
  not exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.action = 'role_sending.mailbox_added'
      and (
        audit_row.after_json::text ilike '%fixture%'
        or audit_row.after_json::text ilike '%@%'
      )
  ),
  'no audit row carries a person''s name or a mailbox address'
);

select ok(
  not exists (
    select 1
    from app.outbox_events as event_row
    where event_row.event_type = 'provena/role-sending.mailbox.requested.v1'
      and (
        event_row.payload_json::text ilike '%fixture%'
        or event_row.payload_json::text ilike '%@%'
      )
  ),
  'no outbox payload carries a person''s name or a mailbox address'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array['provena_web', 'provena_worker']) as role_names(role_name)
    cross join pg_catalog.unnest(
      array['app.sending_inboxes', 'app.sending_domains', 'app.outbox_events',
        'app.audit_events']
    ) as tables(table_name)
    where pg_catalog.has_table_privilege(
      role_names.role_name, tables.table_name, 'SELECT,INSERT,UPDATE,DELETE'
    )
  ),
  'neither runtime role holds a direct privilege on the tables the command writes'
);

select * from finish();

rollback;
