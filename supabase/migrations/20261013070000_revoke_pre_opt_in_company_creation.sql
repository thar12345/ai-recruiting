begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-348 added private.create_role_draft_with_company_policy_and_job_description,
-- which records a new Company's training opt-in in the same transaction, and
-- kept the 17-argument private.create_role_draft_with_company_and_job_description
-- granted to provena_web for the web build deployed before it. Production web
-- now runs a PRO-348 build, so nothing deployed calls the old door. A Company
-- created through it has no policy row and reads as unknown, which fails closed
-- for training but still lets a Company exist without the opt-in. The function
-- stays: the opt-in door is a security definer owned by provena_migrator and
-- calls it as owner. Only the runtime grant goes.
revoke all privileges on function private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

comment on function private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
) is
  'Inner creation door with no runtime grant since PRO-400. Called as owner by private.create_role_draft_with_company_policy_and_job_description, which records the Company''s data-use opt-in in the same transaction. It records no data-use policy itself, so no runtime may reach it directly.';

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.create_role_draft_with_company_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.create_role_draft_with_company_policy_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)') is null
  then
    raise exception 'PRO-400: a creation door this migration relies on is missing';
  end if;
  if pg_catalog.has_function_privilege('provena_web',
       'private.create_role_draft_with_company_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
       'EXECUTE')
  then
    raise exception 'PRO-400: the web runtime can still execute the pre-opt-in creation door';
  end if;
  if not pg_catalog.has_function_privilege('provena_web',
       'private.create_role_draft_with_company_policy_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
       'EXECUTE')
    or not exists (
      select 1
      from pg_catalog.pg_proc as function_row
      where function_row.oid = pg_catalog.to_regprocedure(
          'private.create_role_draft_with_company_policy_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)')
        and function_row.prosecdef
        and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
    )
  then
    raise exception 'PRO-400: the opt-in creation door is not the owner-run door the web runtime calls';
  end if;
end
$check$;

-- A grant removal for a door no deployed build calls. The deployed web build
-- (PRO-348 or later) creates through the opt-in door, and every build from
-- before PRO-348 is already below the 20261012204221 floor, so it fails
-- readiness rather than a click. Nothing a runtime reads or writes changes
-- shape, so the ledger floor and both runtime minimums stay where the previous
-- head row put them and only the head moves.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261013070000', '20261012204221', null);

reset search_path;
reset role;

commit;
