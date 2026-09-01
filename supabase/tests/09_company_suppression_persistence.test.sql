begin;

select plan(23);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260831213321'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'suppression activation records an additive schema revision'
);

create temporary table expected_suppression_functions (
  signature text primary key
) on commit drop;

insert into expected_suppression_functions (signature)
values
  (
    'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,'
    || 'timestamptz,uuid)'
  ),
  (
    'private.revoke_company_suppression(uuid,uuid,uuid,uuid,text,timestamptz,'
    || 'uuid)'
  ),
  ('private.find_active_company_suppressions(uuid,uuid,uuid)');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_suppression_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.proconfig = array['search_path=""']::text[]
      and function_row.prosecdef
  ),
  3,
  'every suppression command is a security-definer empty-path migrator routine'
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
    cross join expected_suppression_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches a suppression command'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_suppression_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_web', expected.signature, 'EXECUTE'
    )
  ),
  3,
  'the web runtime reaches every suppression command'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000000901'),
  ('00000000-0000-4000-8000-000000000902');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000000911',
  '00000000-0000-4000-8000-000000000901',
  'suppression@example.com',
  'Suppression CPL'
);

insert into app.members (id, auth_user_id, email, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000000912',
  '00000000-0000-4000-8000-000000000902',
  'revoked-suppression@example.com',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000000921',
  'Suppression Fixture',
  'suppression-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000000911'
);

-- A Person the suppression must find, and one it must not.
insert into app.people (id, full_name)
values
  ('00000000-0000-4000-8000-000000000931', 'Chris Delgado'),
  ('00000000-0000-4000-8000-000000000932', 'Someone Else');

insert into app.contact_methods (
  person_id, kind, classification, value, normalized_value,
  first_seen_at, last_seen_at
)
values (
  '00000000-0000-4000-8000-000000000931',
  'email',
  'personal',
  'Chris@Example.com',
  'chris@example.com',
  pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp()
);

insert into app.person_identifiers (
  person_id, kind, raw_value, normalized_value, first_seen_at, last_seen_at
)
values (
  '00000000-0000-4000-8000-000000000932',
  'linkedin_url',
  'https://www.linkedin.com/in/someone-else/',
  'linkedin.com/in/someone-else',
  pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp()
);

-- Calls stay under provena_migrator, which owns these security-definer
-- routines; provena_web's grant is asserted above by privilege rather than by
-- impersonation.
-- A revoked Member is refused before anything is written.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000912',
      '00000000-0000-4000-8000-000000000902',
      '00000000-0000-4000-8000-000000000921',
      'Chris Delgado', 'manual', 'cpl_manual',
      '[{"kind":"email","rawValue":"chris@example.com",
         "normalizedValue":"chris@example.com"}]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f1'
    ) as applied
  ),
  'actor_forbidden',
  'a revoked Member cannot suppress anyone'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_suppressions as suppression
    where suppression.company_id = '00000000-0000-4000-8000-000000000921'
  ),
  0,
  'a refused actor writes no suppression'
);

-- An unknown Company is refused.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-0000000009ff',
      'Chris Delgado', 'manual', 'cpl_manual',
      '[{"kind":"email","rawValue":"chris@example.com",
         "normalizedValue":"chris@example.com"}]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f2'
    ) as applied
  ),
  'company_not_found',
  'a suppression must name a Company that exists'
);

-- An empty identifier set is refused: a suppression that matches nothing would
-- record a promise it could never keep.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921',
      'Chris Delgado', 'manual', 'cpl_manual',
      '[]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f3'
    ) as applied
  ),
  'invalid_request',
  'a suppression carrying no identifier is refused'
);

-- The email resolves to Chris Delgado and the suppression is recorded.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921',
      'Chris Delgado', 'manual', 'cpl_manual',
      '[{"kind":"email","rawValue":"Chris@Example.com",
         "normalizedValue":"chris@example.com"}]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f4'
    ) as applied
  ),
  'created',
  'a first suppression is created'
);

select is(
  (
    select suppression.person_id
    from app.company_suppressions as suppression
    where suppression.company_id = '00000000-0000-4000-8000-000000000921'
  ),
  '00000000-0000-4000-8000-000000000931'::uuid,
  'an exact email match resolves the suppression to its Person'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.suppression_events as event
    join app.company_suppressions as suppression
      on suppression.id = event.suppression_id
    where event.action = 'added'
      and suppression.company_id = '00000000-0000-4000-8000-000000000921'
  ),
  1,
  'creating a suppression appends its event'
);

-- PRD V1-OUT-24: a repeat click is an outcome, never an error.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921',
      'Chris Delgado', 'manual', 'cpl_manual',
      '[{"kind":"email","rawValue":"chris@example.com",
         "normalizedValue":"chris@example.com"}]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f5'
    ) as applied
  ),
  'already_suppressed',
  'a repeated identifier reports already suppressed rather than failing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_suppressions as suppression
    where suppression.company_id = '00000000-0000-4000-8000-000000000921'
  ),
  1,
  'a repeat add creates no second aggregate'
);

-- A new identifier joins the aggregate its overlapping identifier already owns.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921',
      'Chris Delgado', 'manual', 'cpl_manual',
      '[{"kind":"email","rawValue":"chris@example.com",
         "normalizedValue":"chris@example.com"},
        {"kind":"linkedin_url","rawValue":"linkedin.com/in/chris-delgado",
         "normalizedValue":"linkedin.com/in/chris-delgado"}]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f6'
    ) as applied
  ),
  'identifiers_added',
  'a new identifier attaches to the aggregate rather than starting another'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_suppression_identifiers as identifier
    where identifier.company_id = '00000000-0000-4000-8000-000000000921'
  ),
  2,
  'the aggregate carries both identifiers'
);

-- PRD V1-INT-15: a client do-not-contact entry for someone never sourced is a
-- normal suppression, not a refusal. This is the case that makes pre-emptive
-- blocking possible at all.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921',
      'Never Sourced', 'client_dnc', 'client_list',
      '[{"kind":"email","rawValue":"nobody@example.com",
         "normalizedValue":"nobody@example.com"}]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f7'
    ) as applied
  ),
  'created',
  'suppressing someone who is not in the database still records'
);

select ok(
  exists (
    select 1
    from app.company_suppressions as suppression
    where suppression.reason = 'client_dnc'
      and suppression.company_id = '00000000-0000-4000-8000-000000000921'
      and suppression.person_id is null
  ),
  'an unmatched suppression records with no Person and blocks at surface later'
);

-- Revocation pairs its two columns; the baseline check constraint requires it.
select is(
  (
    select revoked.outcome
    from private.revoke_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921',
      (
        select suppression.id
        from app.company_suppressions as suppression
        where suppression.reason = 'client_dnc'
          and suppression.company_id = '00000000-0000-4000-8000-000000000921'
      ),
      'Client withdrew the request',
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f8'
    ) as revoked
  ),
  'revoked',
  'an active suppression can be revoked'
);

select ok(
  exists (
    select 1
    from app.company_suppressions as suppression
    where suppression.reason = 'client_dnc'
      and suppression.company_id = '00000000-0000-4000-8000-000000000921'
      and not suppression.is_active
      and suppression.revoked_at is not null
      and suppression.revoked_by_member_id
        = '00000000-0000-4000-8000-000000000911'
  ),
  'revocation records its timestamp and its Member together'
);

-- Re-adding a revoked identifier reactivates rather than duplicating, because
-- the unique constraint would reject a second row for the same value.
select is(
  (
    select applied.outcome
    from private.apply_company_suppression(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921',
      'Never Sourced', 'client_dnc', 'client_list',
      '[{"kind":"email","rawValue":"nobody@example.com",
         "normalizedValue":"nobody@example.com"}]'::jsonb,
      pg_catalog.transaction_timestamp(),
      '00000000-0000-4000-8000-0000000009f9'
    ) as applied
  ),
  'reactivated',
  'a revoked aggregate reactivates rather than duplicating'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_suppressions as suppression
    where suppression.company_id = '00000000-0000-4000-8000-000000000921'
  ),
  2,
  'reactivation creates no third aggregate'
);

-- The read is company-scoped and active-only.
select is(
  (
    select pg_catalog.count(*)::integer
    from private.find_active_company_suppressions(
      '00000000-0000-4000-8000-000000000911',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000921'
    )
  ),
  3,
  'the read returns one row per identifier of every active suppression'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.find_active_company_suppressions(
      '00000000-0000-4000-8000-000000000912',
      '00000000-0000-4000-8000-000000000902',
      '00000000-0000-4000-8000-000000000921'
    )
  ),
  0,
  'a revoked Member reads no suppression'
);

select * from finish();

rollback;
