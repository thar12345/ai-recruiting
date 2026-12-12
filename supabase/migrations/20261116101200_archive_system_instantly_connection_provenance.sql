begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- A system-created global connection has no Member creator. Archiving it under
-- its original workspace must retain that provenance without allowing an active
-- workspace connection to omit its creator.
alter table app.provider_connections
  drop constraint provider_connections_created_by_check,
  add constraint provider_connections_created_by_check check (
    created_by_member_id is not null
    or scope_type = 'global'
    or (
      provider = 'instantly'
      and scope_type = 'workspace'
      and status = 'revoked'
      and revoked_at is not null
      and company_id is null
      and pg_catalog.jsonb_typeof(config_json -> 'workspace_id') = 'string'
      and (config_json ->> 'workspace_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      and scope_key = config_json ->> 'workspace_id'
    ) is true
  );

comment on constraint provider_connections_created_by_check on app.provider_connections is
  'A Member creator is required except for global system connections and revoked, company-free Instantly archives scoped to their original workspace UUID.';

do $check$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.provider_connections'::pg_catalog.regclass
      and conname = 'provider_connections_created_by_check'
      and contype = 'c' and convalidated
  ) then
    raise exception 'provider connection provenance constraint missing';
  end if;
end;
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116101200', '20261101021046', null);

reset search_path;
reset role;

commit;
