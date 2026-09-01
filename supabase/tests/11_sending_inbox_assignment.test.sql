begin;

select plan(15);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260901010242'
      and revision.minimum_runtime_revision = '20260827114317'
  ),
  'inbox assignment records an additive schema revision'
);

create temporary table expected_assignment_functions (
  signature text primary key,
  web_executable boolean not null
) on commit drop;

insert into expected_assignment_functions (signature, web_executable)
values
  ('private.assign_sending_inbox(uuid,uuid,uuid,uuid)', true),
  ('private.release_sending_inbox(uuid,uuid,uuid)', true),
  ('private.assert_inbox_role_company()', false);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_assignment_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.proconfig = array['search_path=""']::text[]
      and function_row.prosecdef
  ),
  3,
  'every assignment routine is a security-definer empty-path migrator function'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup', 'provena_worker'
      ]
    ) as role_names(role_name)
    cross join expected_assignment_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches an assignment command'
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000000b01');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000000b11',
  '00000000-0000-4000-8000-000000000b01',
  'assignment@example.com',
  'Assignment CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000000b21',
    'Assignment Fixture',
    'assignment-fixture',
    'America/New_York',
    '00000000-0000-4000-8000-000000000b11'
  ),
  (
    '00000000-0000-4000-8000-000000000b22',
    'Other Company',
    'other-company',
    'America/New_York',
    '00000000-0000-4000-8000-000000000b11'
  );

-- roles_activation_timezone_check: anything past draft must carry a time zone.
insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000000b31',
    '00000000-0000-4000-8000-000000000b21',
    'Sr SDR',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000000b11'
  ),
  (
    '00000000-0000-4000-8000-000000000b32',
    '00000000-0000-4000-8000-000000000b21',
    'Founding AE',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000000b11'
  ),
  (
    '00000000-0000-4000-8000-000000000b33',
    '00000000-0000-4000-8000-000000000b22',
    'Other Role',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000000b11'
  );

insert into app.sending_domains (
  id, company_id, domain_name, status, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000000b41',
  '00000000-0000-4000-8000-000000000b21',
  'assignmentcareers.example',
  'ready',
  '00000000-0000-4000-8000-000000000b11'
);

insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  provider_account_type, daily_cap_ceiling
)
values
  (
    '00000000-0000-4000-8000-000000000b51',
    '00000000-0000-4000-8000-000000000b41',
    '00000000-0000-4000-8000-000000000b21',
    'recruiting',
    'recruiting@assignmentcareers.example',
    'dfy_mailbox',
    30
  ),
  (
    '00000000-0000-4000-8000-000000000b52',
    '00000000-0000-4000-8000-000000000b41',
    '00000000-0000-4000-8000-000000000b21',
    'talent',
    'talent@assignmentcareers.example',
    'airmail_mailbox',
    20
  );

-- An unheld inbox reads as a spare.
select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_inboxes as inbox_row
    where inbox_row.assigned_role_id is null
      and inbox_row.company_id = '00000000-0000-4000-8000-000000000b21'
  ),
  2,
  'a new inbox belongs to no Role and reads as a spare'
);

select is(
  (
    select assigned.outcome
    from private.assign_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51',
      '00000000-0000-4000-8000-000000000b31'
    ) as assigned
  ),
  'assigned',
  'a spare inbox can be claimed by a Role'
);

-- PRD V1-OUT-5: the cap is a property of the mailbox, so a second Role taking a
-- held inbox would split a daily cap nobody agreed to split.
select is(
  (
    select assigned.outcome
    from private.assign_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51',
      '00000000-0000-4000-8000-000000000b32'
    ) as assigned
  ),
  'inbox_held',
  'a second Role cannot take an inbox another Role holds'
);

select is(
  (
    select assigned.held_by_role_id
    from private.assign_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51',
      '00000000-0000-4000-8000-000000000b32'
    ) as assigned
  ),
  '00000000-0000-4000-8000-000000000b31'::uuid,
  'the refusal names the Role that holds it'
);

select is(
  (
    select assigned.outcome
    from private.assign_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51',
      '00000000-0000-4000-8000-000000000b31'
    ) as assigned
  ),
  'already_assigned',
  'reclaiming for the same Role is an outcome rather than an error'
);

-- A Role may hold more than one inbox: throughput is how many mailboxes it
-- holds, not a fixed thirty a day.
select is(
  (
    select assigned.outcome
    from private.assign_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b52',
      '00000000-0000-4000-8000-000000000b31'
    ) as assigned
  ),
  'assigned',
  'a Role may hold a second inbox'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_inboxes as inbox_row
    where inbox_row.assigned_role_id = '00000000-0000-4000-8000-000000000b31'
  ),
  2,
  'both inboxes are held by the same Role'
);

select is(
  (
    select assigned.outcome
    from private.assign_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b52',
      '00000000-0000-4000-8000-000000000b33'
    ) as assigned
  ),
  'inbox_other_company',
  'an inbox cannot be lent to a Role at another Company'
);

-- Reclamation. The Role is still active, so the inbox stays held.
select is(
  (
    select released.outcome
    from private.release_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51'
    ) as released
  ),
  'role_not_archived',
  'an inbox held by a live Role is not reclaimed'
);

update app.roles as role_row
set status = 'archived', archived_at = pg_catalog.transaction_timestamp()
where role_row.id = '00000000-0000-4000-8000-000000000b31';

select is(
  (
    select released.outcome
    from private.release_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51'
    ) as released
  ),
  'released',
  'an archived Role returns its inbox to the spare pool'
);

select is(
  (
    select released.outcome
    from private.release_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51'
    ) as released
  ),
  'already_spare',
  'releasing a spare is an outcome rather than an error'
);

-- V1-OUT-2's point: the warmed asset outlives the Role that used it.
select is(
  (
    select assigned.outcome
    from private.assign_sending_inbox(
      '00000000-0000-4000-8000-000000000b11',
      '00000000-0000-4000-8000-000000000b01',
      '00000000-0000-4000-8000-000000000b51',
      '00000000-0000-4000-8000-000000000b32'
    ) as assigned
  ),
  'assigned',
  'a reclaimed inbox can be held by the next Role'
);

select * from finish();

rollback;
