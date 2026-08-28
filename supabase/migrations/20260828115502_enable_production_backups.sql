begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260828115502',
  '20260827114317',
  null
);

create function app.current_backup_schema_state()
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

revoke all privileges on function app.current_backup_schema_state()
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

grant execute on function app.current_backup_schema_state()
to provena_backup;

reset search_path;
reset role;

commit;
