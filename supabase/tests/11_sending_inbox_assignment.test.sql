-- Role-owned sending infrastructure. A Role owns one domain and the mailboxes
-- on it, and it keeps them when hiring stops. The spare pool this suite used to
-- cover is gone: there is no assignment to make, so there is nothing to hold,
-- lend, or reclaim.
begin;

select plan(17);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260902004107'
      and revision.minimum_runtime_revision = '20260827114317'
  ),
  'role-owned sending records an additive schema revision'
);

create temporary table expected_ownership_functions (signature text primary key)
  on commit drop;

insert into expected_ownership_functions (signature)
values
  ('private.assert_domain_role_company()'),
  ('private.assert_domain_inbox_limit()'),
  ('private.stop_campaign_on_role_archive()');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_ownership_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.proconfig = array['search_path=""']::text[]
      and function_row.prosecdef
  ),
  3,
  'every ownership rule is a security-definer empty-path migrator function'
);

-- These run as triggers, so no caller has any business invoking them; the web
-- runtime is listed alongside the API and Auth identities for that reason.
select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup', 'provena_worker', 'provena_web'
      ]
    ) as role_names(role_name)
    cross join expected_ownership_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no runtime identity can call an ownership rule directly'
);

-- The mailbox belongs to whoever owns the domain it sits on, so a second way to
-- say the same thing is gone rather than merely unused.
select ok(
  pg_catalog.to_regprocedure(
    'private.assign_sending_inbox(uuid,uuid,uuid,uuid)'
  ) is null
  and pg_catalog.to_regprocedure(
    'private.release_sending_inbox(uuid,uuid,uuid)'
  ) is null
  and pg_catalog.to_regprocedure(
    'private.assert_inbox_role_company()'
  ) is null,
  'no command claims, lends, or reclaims a mailbox any more'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and attribute.attname in ('assigned_role_id', 'assigned_at')
      and not attribute.attisdropped
  ),
  0,
  'a mailbox stores no holder beside the domain that already names one'
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000000b01');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000000b11',
  '00000000-0000-4000-8000-000000000b01',
  'ownership@example.com',
  'Ownership CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000000b21',
    'Ownership Fixture',
    'ownership-fixture',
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
  id, company_id, role_id, domain_name, status, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000000b41',
    '00000000-0000-4000-8000-000000000b21',
    '00000000-0000-4000-8000-000000000b31',
    'sdrcareers.example',
    'ready',
    '00000000-0000-4000-8000-000000000b11'
  ),
  (
    '00000000-0000-4000-8000-000000000b42',
    '00000000-0000-4000-8000-000000000b21',
    '00000000-0000-4000-8000-000000000b32',
    'aecareers.example',
    'ready',
    '00000000-0000-4000-8000-000000000b11'
  );

-- campaigns_current_version_fkey is deferred, so the campaign may name the
-- version it is about to get.
insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000000b61',
    '00000000-0000-4000-8000-000000000b21',
    '00000000-0000-4000-8000-000000000b31',
    'draft',
    '00000000-0000-4000-8000-000000000b71',
    '00000000-0000-4000-8000-000000000b11'
  ),
  (
    '00000000-0000-4000-8000-000000000b62',
    '00000000-0000-4000-8000-000000000b21',
    '00000000-0000-4000-8000-000000000b32',
    'draft',
    '00000000-0000-4000-8000-000000000b72',
    '00000000-0000-4000-8000-000000000b11'
  );

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000000b71',
    '00000000-0000-4000-8000-000000000b61',
    '00000000-0000-4000-8000-000000000b21',
    1, 1,
    '00000000-0000-4000-8000-000000000b11'
  ),
  (
    '00000000-0000-4000-8000-000000000b72',
    '00000000-0000-4000-8000-000000000b62',
    '00000000-0000-4000-8000-000000000b21',
    1, 1,
    '00000000-0000-4000-8000-000000000b11'
  );

insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  sender_display_name, signature_text
)
values (
  '00000000-0000-4000-8000-000000000b51',
  '00000000-0000-4000-8000-000000000b42',
  '00000000-0000-4000-8000-000000000b21',
  'priya.raman',
  'priya.raman@aecareers.example',
  'Priya Raman',
  'Priya Raman, Ownership Fixture'
);

-- A second domain would make "the Role's domain" a question with two answers,
-- and every reader of the outreach tab picks one of them.
select throws_ok(
  $$insert into app.sending_domains (
      company_id, role_id, domain_name, status, created_by_member_id
    )
    values (
      '00000000-0000-4000-8000-000000000b21',
      '00000000-0000-4000-8000-000000000b31',
      'sdrcareers2.example',
      'ready',
      '00000000-0000-4000-8000-000000000b11'
    )$$,
  '23505',
  null,
  'a Role owns exactly one sending domain'
);

-- Company ownership is what every data-access scope is drawn on, so a domain
-- filed under one Company and worked by a Role at another would put mail
-- outside the scope that is supposed to contain it.
select throws_ok(
  $$insert into app.sending_domains (
      company_id, role_id, domain_name, status, created_by_member_id
    )
    values (
      '00000000-0000-4000-8000-000000000b21',
      '00000000-0000-4000-8000-000000000b33',
      'crosscompanycareers.example',
      'ready',
      '00000000-0000-4000-8000-000000000b11'
    )$$,
  '23514',
  null,
  'a domain cannot belong to a Role at another Company'
);

-- The limit is deferred because one statement adds several mailboxes at once,
-- so these cases force the check rather than waiting for a commit the test
-- never reaches.
select lives_ok(
  $$insert into app.sending_inboxes (
      id, sending_domain_id, company_id, local_part, email,
      sender_display_name, signature_text
    )
    values
      (
        '00000000-0000-4000-8000-000000000b52',
        '00000000-0000-4000-8000-000000000b41',
        '00000000-0000-4000-8000-000000000b21',
        'sarah.chen', 'sarah.chen@sdrcareers.example',
        'Sarah Chen', 'Sarah Chen, Ownership Fixture'
      ),
      (
        '00000000-0000-4000-8000-000000000b53',
        '00000000-0000-4000-8000-000000000b41',
        '00000000-0000-4000-8000-000000000b21',
        'mike.ross', 'mike.ross@sdrcareers.example',
        'Mike Ross', 'Mike Ross, Ownership Fixture'
      ),
      (
        '00000000-0000-4000-8000-000000000b54',
        '00000000-0000-4000-8000-000000000b41',
        '00000000-0000-4000-8000-000000000b21',
        'rachel.zane', 'rachel.zane@sdrcareers.example',
        'Rachel Zane', 'Rachel Zane, Ownership Fixture'
      );
    set constraints app.sending_inboxes_domain_limit_check immediate;$$,
  'a domain may hold three mailboxes'
);

select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email,
      sender_display_name, signature_text
    )
    values (
      '00000000-0000-4000-8000-000000000b41',
      '00000000-0000-4000-8000-000000000b21',
      'louis.litt', 'louis.litt@sdrcareers.example',
      'Louis Litt', 'Louis Litt, Ownership Fixture'
    )$$,
  '23514',
  null,
  'a fourth mailbox on one domain is refused'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id
      = '00000000-0000-4000-8000-000000000b42'
  ),
  1,
  'the limit is per domain, so another Role keeps its own mailboxes'
);

create temporary table sdr_inbox_ids (id uuid primary key) on commit drop;

insert into sdr_inbox_ids (id)
select inbox_row.id
from app.sending_inboxes as inbox_row
where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000000b41';

update app.roles as role_row
set status = 'archived', archived_at = pg_catalog.transaction_timestamp()
where role_row.id = '00000000-0000-4000-8000-000000000b31';

-- A launched campaign under an archived Role is an illegal state rather than a
-- dormant one, so archiving the Role stops it without waiting for a caller to
-- remember.
select is(
  (
    select campaign_row.status::text
    from app.campaigns as campaign_row
    where campaign_row.id = '00000000-0000-4000-8000-000000000b61'
  ),
  'archived',
  'archiving a Role stops its campaign'
);

-- The point of the whole model: a client who pauses hiring and comes back
-- months later finds the warmed mailboxes still there.
select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id
        = '00000000-0000-4000-8000-000000000b41'
      and inbox_row.retired_at is null
  ),
  3,
  'archiving a Role retires none of its mailboxes'
);

select is(
  (
    select domain_row.role_id
    from app.sending_domains as domain_row
    where domain_row.id = '00000000-0000-4000-8000-000000000b41'
      and domain_row.retired_at is null
  ),
  '00000000-0000-4000-8000-000000000b31'::uuid,
  'the domain stays attached to the archived Role'
);

select is(
  (
    select campaign_row.status::text
    from app.campaigns as campaign_row
    where campaign_row.id = '00000000-0000-4000-8000-000000000b62'
  ),
  'draft',
  'archiving one Role leaves another Role''s campaign alone'
);

update app.roles as role_row
set status = 'active', archived_at = null
where role_row.id = '00000000-0000-4000-8000-000000000b31';

-- Nothing was set on archive, so nothing has to be unset here. These are the
-- same mailbox rows, not replacements warmed from scratch.
select is(
  (
    select pg_catalog.array_agg(inbox_row.id order by inbox_row.id)
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000000b41'
  ),
  (
    select pg_catalog.array_agg(stored.id order by stored.id)
    from sdr_inbox_ids as stored
  ),
  'un-archiving a Role finds the same mailboxes it had'
);

update app.roles as role_row
set status = 'paused', paused_at = pg_catalog.transaction_timestamp()
where role_row.id = '00000000-0000-4000-8000-000000000b32';

-- Pausing is not archiving. Nothing stops, because a paused Role is expected
-- back within the week rather than the season.
select is(
  (
    select campaign_row.status::text
    from app.campaigns as campaign_row
    where campaign_row.id = '00000000-0000-4000-8000-000000000b62'
  ),
  'draft',
  'pausing a Role does not stop its campaign'
);

select is(
  (
    select domain_row.role_id::text
      || ':' || pg_catalog.count(inbox_row.id)::text
    from app.sending_domains as domain_row
    left join app.sending_inboxes as inbox_row
      on inbox_row.sending_domain_id = domain_row.id
      and inbox_row.retired_at is null
    where domain_row.id = '00000000-0000-4000-8000-000000000b42'
    group by domain_row.role_id
  ),
  '00000000-0000-4000-8000-000000000b32:1',
  'pausing a Role leaves its domain and mailbox exactly as they were'
);

select * from finish();

rollback;
