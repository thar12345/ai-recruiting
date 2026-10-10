-- Source: supabase/tests/186_retire_candidate_review_skip.test.sql (revision
-- row, hasnt_function, fixtures, running as provena_web, refusals),
-- supabase/tests/185_sourcing_review_facets.test.sql (has_function,
-- function_privs_are), and supabase/tests/07_review_evidence_and_company_facts.test.sql
-- (new-table RLS, zero runtime privileges, policy names). Trimmed.
--
-- File name: supabase/tests/<next N>_<feature>.test.sql. Find N with
--   ls supabase/tests | sort -n | tail -3
-- Fixture UUIDs embed the test number: 00000000-0000-4000-8000-0000000NNNxx,
-- where xx is a two-digit index (01 auth user, 11 member, 21 company, ...).
-- Emails use @example.test or .invalid.
-- Keep select plan(n) equal to the number of assertions. finish() then rollback.
begin;

select plan(11);

-- 1. The revision row, with the floor you chose.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '<this migration timestamp>'
    and revision.minimum_runtime_revision = '<floor>'
    and revision.release_sha is null),
  'the revision row records the floor this change needs');

-- 2. The door exists with exactly the signature callers use.
select has_function('private', '<door_name>',
  array['uuid','uuid','uuid','bigint','uuid','uuid','text'],
  'the door exists');
-- For a retired function use hasnt_function with the same arguments.

-- 3. EXECUTE for the runtime that calls it, none for every other role.
select function_privs_are('private', '<door_name>',
  array['uuid','uuid','uuid','bigint','uuid','uuid','text'],
  'provena_web', array['EXECUTE'], 'the web runtime can call the door');
select function_privs_are('private', '<door_name>',
  array['uuid','uuid','uuid','bigint','uuid','uuid','text'],
  'provena_worker', array[]::text[], 'the worker runtime cannot call the door');
select function_privs_are('private', '<door_name>',
  array['uuid','uuid','uuid','bigint','uuid','uuid','text'],
  'authenticated', array[]::text[], 'the browser role cannot call the door');
select function_privs_are('private', '<door_name>',
  array['uuid','uuid','uuid','bigint','uuid','uuid','text'],
  'anon', array[]::text[], 'the anonymous role cannot call the door');

-- 4. A new table: RLS on, no runtime privilege, only the backup read policy.
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.<table>'::pg_catalog.regclass),
  'row-level security is enabled on the new table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.<table>'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'runtime roles hold no privilege on the new table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.<table>'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the new table');

-- 5. Fixtures. Insert auth users first, then write app rows as the owner role.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-0000000NNN01');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-0000000NNN11', '00000000-0000-4000-8000-0000000NNN01',
   'example-nnn@example.test', 'Example Member');
-- Insert the company, role and other rows the door reads.

-- 6. Happy path and every refusal, called as the runtime role.
set local role provena_web;
select is((select outcome from private.<door_name>(
  '00000000-0000-4000-8000-0000000NNN11', '00000000-0000-4000-8000-0000000NNN01',
  '<scoped id>', 0, '<idempotency key>', pg_catalog.gen_random_uuid(), 'note')),
  'done', 'the happy path returns done');
select is((select outcome from private.<door_name>(
  '00000000-0000-4000-8000-0000000NNN11', pg_catalog.gen_random_uuid(),
  '<scoped id>', 0, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'note')),
  'actor_forbidden', 'a wrong auth user is forbidden');
-- Also assert: invalid_request, not_found, idempotency replay and conflict,
-- stale lock_version, and each closed outcome the door can return.

-- A worker door: set local role provena_worker; then call it with a wrong
-- claim_token, an expired lease and a wrong job_type, and assert nothing was written.

set local role provena_migrator;
-- 7. Assert the written rows: audit_events, outbox_events, idempotency_records.

select * from finish();
rollback;
