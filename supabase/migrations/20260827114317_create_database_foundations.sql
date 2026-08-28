begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create extension if not exists citext with schema extensions;

do $migration$
begin
  if not exists (
    select 1
    from pg_catalog.pg_extension as extension
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = extension.extnamespace
    where extension.extname = 'citext'
      and namespace.nspname = 'extensions'
  ) then
    raise exception 'citext must be installed in the extensions schema';
  end if;
end
$migration$;

do $migration$
declare
  role_name text;
begin
  foreach role_name in array array[
    'provena_migrator',
    'provena_web',
    'provena_worker',
    'provena_backup'
  ]
  loop
    if not exists (
      select 1
      from pg_catalog.pg_roles
      where rolname = role_name
    ) then
      execute pg_catalog.format(
        'create role %I with nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls connection limit -1 password null',
        role_name
      );
    else
      -- Hosted Supabase's postgres role intentionally is not a true superuser,
      -- so it cannot alter SUPERUSER, REPLICATION, or BYPASSRLS attributes.
      -- Refuse an unsafe pre-existing role instead of pretending to repair it.
      if exists (
        select 1
        from pg_catalog.pg_roles
        where rolname = role_name
          and (rolsuper or rolreplication or rolbypassrls)
      ) then
        raise exception 'pre-existing role % has unsafe elevated attributes', role_name;
      end if;

      execute pg_catalog.format(
        'alter role %I with nologin nocreatedb nocreaterole noinherit connection limit -1 password null',
        role_name
      );
    end if;
  end loop;
end
$migration$;

do $migration$
begin
  if exists (
    select 1
    from pg_catalog.pg_auth_members as membership
    inner join pg_catalog.pg_roles as member_role
      on member_role.oid = membership.member
    where member_role.rolname in (
      'provena_migrator',
      'provena_web',
      'provena_worker',
      'provena_backup'
    )
  ) then
    raise exception 'Provena group roles must not be members of other roles';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_auth_members as membership
    inner join pg_catalog.pg_roles as granted_role
      on granted_role.oid = membership.roleid
    inner join pg_catalog.pg_roles as member_role
      on member_role.oid = membership.member
    where granted_role.rolname in (
      'provena_migrator',
      'provena_web',
      'provena_worker',
      'provena_backup'
    )
      and member_role.rolname <> 'postgres'
      and not (
        (
          granted_role.rolname = 'provena_migrator'
          and member_role.rolname = 'provena_migrator_login'
        )
        or (
          granted_role.rolname = 'provena_web'
          and member_role.rolname in (
            'provena_web_login',
            'provena_web_login_blue',
            'provena_web_login_green'
          )
        )
        or (
          granted_role.rolname = 'provena_worker'
          and member_role.rolname in (
            'provena_worker_login',
            'provena_worker_login_blue',
            'provena_worker_login_green'
          )
        )
        or (
          granted_role.rolname = 'provena_backup'
          and member_role.rolname = 'provena_backup_login'
        )
      )
  ) then
    raise exception 'Provena group roles have an unexpected member';
  end if;
end
$migration$;

-- PostgreSQL 17 records role-administration and SET capabilities separately.
-- The direct Supabase migration role may assume the non-login owner without
-- inheriting it during ordinary migration bookkeeping.
grant provena_migrator to postgres with inherit false, set true;

create schema app authorization provena_migrator;
create schema private authorization provena_migrator;

revoke create on schema public
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_migrator,
  provena_web,
  provena_worker,
  provena_backup;

grant usage on schema extensions
to provena_migrator, provena_web, provena_worker, provena_backup;

-- Preserve managed extension/function defaults for the direct role, but remove
-- Supabase's automatic public-table and sequence grants in Provena-controlled
-- schemas. Provena DDL still runs as the narrower owner role below.
alter default privileges for role postgres in schema public
  revoke all privileges on tables
  from anon, authenticated, service_role, authenticator, provena_migrator,
    provena_web, provena_worker, provena_backup;
alter default privileges for role postgres in schema public
  revoke all privileges on sequences
  from anon, authenticated, service_role, authenticator, provena_migrator,
    provena_web, provena_worker, provena_backup;

alter default privileges for role postgres in schema app, private
  revoke all privileges on tables
  from public, anon, authenticated, service_role, authenticator, provena_migrator,
    provena_web, provena_worker, provena_backup;
alter default privileges for role postgres in schema app, private
  revoke all privileges on sequences
  from public, anon, authenticated, service_role, authenticator, provena_migrator,
    provena_web, provena_worker, provena_backup;

set role provena_migrator;
set search_path = '';

revoke all privileges on schema app, private
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_web,
  provena_worker,
  provena_backup;

grant usage on schema app to provena_web, provena_worker, provena_backup;
grant usage on schema private to provena_web, provena_worker;

-- PostgreSQL grants PUBLIC function execution and type usage by default. These
-- global revocations are required because schema-scoped defaults are additive.
alter default privileges
  revoke execute on functions from public;
alter default privileges
  revoke usage on types from public;

alter default privileges in schema app, private
  revoke all privileges on tables
  from public, anon, authenticated, service_role, authenticator,
    provena_web, provena_worker, provena_backup;
alter default privileges in schema app, private
  revoke all privileges on sequences
  from public, anon, authenticated, service_role, authenticator,
    provena_web, provena_worker, provena_backup;
alter default privileges in schema app, private
  revoke execute on functions
  from public, anon, authenticated, service_role, authenticator,
    provena_web, provena_worker, provena_backup;
alter default privileges in schema app, private
  revoke usage on types
  from public, anon, authenticated, service_role, authenticator,
    provena_web, provena_worker, provena_backup;

create table app.schema_revisions (
  revision text primary key,
  applied_at timestamptz not null default pg_catalog.transaction_timestamp(),
  release_sha text,
  constraint schema_revisions_revision_format
    check (revision ~ '^[0-9]{14}$')
);

alter table app.schema_revisions enable row level security;

revoke all privileges on table app.schema_revisions
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_web,
  provena_worker,
  provena_backup;

insert into app.schema_revisions (revision, release_sha)
values ('20260827114317', null);

create function private.current_schema_revision()
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.max(schema_revisions.revision)
  from app.schema_revisions as schema_revisions
$function$;

revoke all privileges on function private.current_schema_revision()
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_backup,
  provena_web,
  provena_worker;

grant execute on function private.current_schema_revision()
to provena_web, provena_worker;

reset search_path;
reset role;

commit;
