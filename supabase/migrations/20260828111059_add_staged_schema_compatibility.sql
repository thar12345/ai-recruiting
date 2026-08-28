begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

alter table app.schema_revisions
  add column minimum_runtime_revision text;

update app.schema_revisions
set minimum_runtime_revision = '20260827114317';

alter table app.schema_revisions
  alter column minimum_runtime_revision set not null,
  add constraint schema_revisions_minimum_runtime_revision_format
    check (minimum_runtime_revision ~ '^[0-9]{14}$'),
  add constraint schema_revisions_minimum_runtime_revision_order
    check (minimum_runtime_revision <= revision),
  add constraint schema_revisions_minimum_runtime_revision_applied
    foreign key (minimum_runtime_revision)
    references app.schema_revisions (revision);

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260828111059',
  '20260827114317',
  null
);

create or replace function private.current_schema_revision()
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.max(schema_revisions.minimum_runtime_revision)
  from app.schema_revisions as schema_revisions
$function$;

create function private.current_schema_state()
returns table (
  current_revision text,
  minimum_runtime_revision text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    pg_catalog.max(schema_revisions.revision) as current_revision,
    pg_catalog.max(
      schema_revisions.minimum_runtime_revision
    ) as minimum_runtime_revision
  from app.schema_revisions as schema_revisions
$function$;

revoke all privileges on function private.current_schema_state()
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  provena_backup,
  provena_web,
  provena_worker;

grant execute on function private.current_schema_state()
to provena_web, provena_worker;

reset search_path;
reset role;

commit;
