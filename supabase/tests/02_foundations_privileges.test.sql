begin;

select plan(43);

select is(
  (
    select pg_catalog.jsonb_object_agg(
      role_row.rolname,
      pg_catalog.jsonb_build_object(
        'login', role_row.rolcanlogin,
        'superuser', role_row.rolsuper,
        'create_db', role_row.rolcreatedb,
        'create_role', role_row.rolcreaterole,
        'inherit', role_row.rolinherit,
        'replication', role_row.rolreplication,
        'bypass_rls', role_row.rolbypassrls,
        'connection_limit', role_row.rolconnlimit
      )
      order by role_row.rolname
    )
    from pg_catalog.pg_roles as role_row
    where role_row.rolname in (
      'provena_migrator',
      'provena_web',
      'provena_worker',
      'provena_backup',
      'provena_release_operator',
      'provena_dataset_reader'
    )
  ),
  '{
    "provena_backup": {"login": false, "superuser": false, "create_db": false, "create_role": false, "inherit": false, "replication": false, "bypass_rls": false, "connection_limit": -1},
    "provena_dataset_reader": {"login": false, "superuser": false, "create_db": false, "create_role": false, "inherit": false, "replication": false, "bypass_rls": false, "connection_limit": -1},
    "provena_migrator": {"login": false, "superuser": false, "create_db": false, "create_role": false, "inherit": false, "replication": false, "bypass_rls": false, "connection_limit": -1},
    "provena_release_operator": {"login": false, "superuser": false, "create_db": false, "create_role": false, "inherit": false, "replication": false, "bypass_rls": false, "connection_limit": -1},
    "provena_web": {"login": false, "superuser": false, "create_db": false, "create_role": false, "inherit": false, "replication": false, "bypass_rls": false, "connection_limit": -1},
    "provena_worker": {"login": false, "superuser": false, "create_db": false, "create_role": false, "inherit": false, "replication": false, "bypass_rls": false, "connection_limit": -1}
  }'::jsonb,
  'all custom roles are non-login and non-elevated'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_auth_members as membership
    inner join pg_catalog.pg_roles as member_role
      on member_role.oid = membership.member
    where member_role.rolname in (
      'provena_migrator',
      'provena_web',
      'provena_worker',
      'provena_backup',
      'provena_release_operator',
      'provena_dataset_reader'
    )
  )
    and not exists (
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
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      )
        and not (
          member_role.rolname = 'postgres'
          or (
            granted_role.rolname = 'provena_web'
            and member_role.rolname in (
              'provena_web_login',
              'provena_web_login_blue',
              'provena_web_login_green'
            )
            and not membership.admin_option
            and membership.inherit_option
            and not membership.set_option
          )
          or (
            granted_role.rolname = 'provena_worker'
            and member_role.rolname in (
              'provena_worker_login',
              'provena_worker_login_blue',
              'provena_worker_login_green'
            )
            and not membership.admin_option
            and membership.inherit_option
            and not membership.set_option
          )
        )
    ),
  'the role graph contains only postgres administration and reviewed runtime edges'
);

select ok(
  (
    select
      pg_catalog.bool_or(membership.admin_option)
      and pg_catalog.bool_or(membership.set_option)
      and not pg_catalog.bool_or(membership.inherit_option)
    from pg_catalog.pg_auth_members as membership
    where membership.roleid = 'provena_migrator'::pg_catalog.regrole
      and membership.member = 'postgres'::pg_catalog.regrole
  ),
  'postgres may administer and explicitly assume the migration owner without inheriting it'
);

select ok(
  (
    select pg_catalog.bool_and(
      membership.admin_option
        and not membership.inherit_option
        and not membership.set_option
    )
      and pg_catalog.count(distinct membership.roleid) = 3
    from pg_catalog.pg_auth_members as membership
    where membership.roleid in (
      'provena_web'::pg_catalog.regrole,
      'provena_worker'::pg_catalog.regrole,
      'provena_backup'::pg_catalog.regrole
    )
      and membership.member = 'postgres'::pg_catalog.regrole
  ),
  'postgres may administer but cannot inherit or assume runtime roles'
);

select ok(
  (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
   where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
     and membership.member = 'postgres'::pg_catalog.regrole
     and not membership.admin_option and not membership.inherit_option
     and membership.set_option) = 1
    and (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
         where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
           and membership.admin_option and not membership.inherit_option
           and not membership.set_option) <= 1
    and not exists (
      select 1 from pg_catalog.pg_auth_members membership
      where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
        and (membership.member <> 'postgres'::pg_catalog.regrole
          or membership.inherit_option
          or not ((not membership.admin_option and membership.set_option)
            or (membership.admin_option and not membership.set_option))))
    and not exists (
      select 1 from pg_catalog.pg_auth_members membership
      where membership.member = 'provena_release_operator'::pg_catalog.regrole),
  'postgres alone may administer or explicitly assume the release operator role'
);

select ok(
  has_schema_privilege('provena_release_operator', 'private', 'USAGE')
    and not has_schema_privilege('provena_release_operator', 'app', 'USAGE')
    and not has_schema_privilege('provena_release_operator', 'private', 'CREATE')
    and not has_schema_privilege('provena_release_operator', 'app', 'CREATE')
    and not has_schema_privilege('provena_release_operator', 'public', 'CREATE'),
  'the release operator can resolve private commands but cannot create objects or resolve app tables'
);

select ok(
  (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
   where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
     and membership.member = 'postgres'::pg_catalog.regrole
     and not membership.admin_option and not membership.inherit_option
     and membership.set_option) = 1
    and (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
         where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
           and membership.admin_option and not membership.inherit_option
           and not membership.set_option) <= 1
    and not exists (
      select 1 from pg_catalog.pg_auth_members membership
      where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
        and (membership.member <> 'postgres'::pg_catalog.regrole
          or membership.inherit_option
          or not ((not membership.admin_option and membership.set_option)
            or (membership.admin_option and not membership.set_option))))
    and not exists (
      select 1 from pg_catalog.pg_auth_members membership
      where membership.member = 'provena_dataset_reader'::pg_catalog.regrole),
  'postgres alone may administer or explicitly assume the dataset reader role'
);

select ok(
  has_schema_privilege('provena_dataset_reader', 'app', 'USAGE')
    and has_schema_privilege('provena_dataset_reader', 'private', 'USAGE')
    and not has_schema_privilege('provena_dataset_reader', 'app', 'CREATE')
    and not has_schema_privilege('provena_dataset_reader', 'private', 'CREATE')
    and not has_schema_privilege('provena_dataset_reader', 'public', 'CREATE'),
  'the dataset reader can resolve app tables and private functions but cannot create objects'
);

select ok(
  has_schema_privilege('provena_web', 'app', 'USAGE'),
  'the web role may resolve application objects'
);

select ok(
  has_schema_privilege('provena_worker', 'app', 'USAGE'),
  'the worker role may resolve application objects'
);

select ok(
  has_schema_privilege('provena_backup', 'app', 'USAGE'),
  'the backup role may resolve explicitly classified application objects'
);

select ok(
  has_schema_privilege('provena_web', 'private', 'USAGE'),
  'the web role may resolve explicitly granted protected functions'
);

select ok(
  has_schema_privilege('provena_worker', 'private', 'USAGE'),
  'the worker role may resolve explicitly granted protected functions'
);

select ok(
  not has_schema_privilege('provena_backup', 'private', 'USAGE'),
  'the backup role cannot access the protected-function schema'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_schema_privilege(role_name, schema_name, 'USAGE')
    )
    from unnest(array['anon', 'authenticated', 'service_role', 'authenticator'])
      as role_names(role_name)
    cross join unnest(array['app', 'private']) as schema_names(schema_name)
  ),
  'Supabase API roles cannot access Provena schemas'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_schema_privilege(role_name, schema_name, 'CREATE')
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
    cross join unnest(array['app', 'private', 'public'])
      as schema_names(schema_name)
  ),
  'API and custom roles cannot create objects in exposed or Provena schemas'
);

select ok(
  has_schema_privilege('provena_migrator', 'app', 'CREATE')
    and has_schema_privilege('provena_migrator', 'private', 'CREATE')
    and not has_schema_privilege('provena_migrator', 'public', 'CREATE'),
  'the migration owner can create only inside Provena-owned schemas'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_table_privilege(role_name, 'app.schema_revisions', privilege_name)
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
    cross join unnest(
      array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER'
      ]
    ) as privilege_names(privilege_name)
  ),
  'runtime and API roles have no direct revision-table privileges'
);

select ok(
  has_function_privilege(
    'provena_web',
    'private.current_schema_revision()',
    'EXECUTE'
  ),
  'the web role may execute the revision function'
);

select ok(
  has_function_privilege(
    'provena_worker',
    'private.current_schema_revision()',
    'EXECUTE'
  ),
  'the worker role may execute the revision function'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_function_privilege(
        role_name,
        'private.current_schema_revision()',
        'EXECUTE'
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
  ),
  'no API or backup role may execute the revision function'
);

select ok(
  has_function_privilege(
    'provena_web',
    'private.current_schema_state()',
    'EXECUTE'
  ),
  'the web role may execute the schema state function'
);

select ok(
  has_function_privilege(
    'provena_worker',
    'private.current_schema_state()',
    'EXECUTE'
  ),
  'the worker role may execute the schema state function'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_function_privilege(
        role_name,
        'private.current_schema_state()',
        'EXECUTE'
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
  ),
  'no API or backup role may execute the schema state function'
);

select ok(
  has_function_privilege(
    'provena_backup',
    'app.current_backup_schema_state()',
    'EXECUTE'
  ),
  'the backup role may execute the backup schema state function'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_function_privilege(
        role_name,
        'app.current_backup_schema_state()',
        'EXECUTE'
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker',
        'provena_release_operator'
      ]
    ) as role_names(role_name)
  ),
  'no API, web, or worker role may execute the backup schema state function'
);

select ok(
  has_function_privilege(
    'provena_dataset_reader',
    'app.current_backup_schema_state()',
    'EXECUTE'
  ),
  'the dataset reader may execute the backup schema state function'
);

set local search_path = public, app, pg_catalog, extensions;
create table public.schema_revisions (revision text primary key);
insert into public.schema_revisions (revision) values ('99999999999999');

set local role provena_migrator;
grant select on table app.schema_revisions to provena_web;
reset role;

grant provena_web to postgres with inherit false, set true;
set local role provena_web;
select
  private.current_schema_revision() as web_revision,
  schema_state.current_revision as web_current_revision,
  schema_state.minimum_runtime_revision as web_minimum_runtime_revision,
  (select pg_catalog.count(*) from app.schema_revisions) as web_visible_revisions
from private.current_schema_state() as schema_state
\gset
reset role;

select is(
  :'web_revision'::text,
  '20261012150000',
  'the legacy web check returns the effective runtime floor'
);

select is(
  :'web_current_revision'::text,
  '20261012190000',
  'the web role reads the current database head through the schema state function'
);

select is(
  :'web_minimum_runtime_revision'::text,
  '20261012150000',
  'the web role reads the runtime floor through the schema state function'
);

select is(
  :'web_visible_revisions'::bigint,
  0::bigint,
  'policy-less RLS hides revision rows even after a runtime role receives SELECT'
);

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;
select
  private.current_schema_revision() as worker_revision,
  schema_state.current_revision as worker_current_revision,
  schema_state.minimum_runtime_revision as worker_minimum_runtime_revision
from private.current_schema_state() as schema_state
\gset
reset role;

select is(
  :'worker_revision'::text,
  '20261012150000',
  'the legacy worker check returns the effective runtime floor'
);

select is(
  :'worker_current_revision'::text,
  '20261012190000',
  'the worker role reads the current database head through the schema state function'
);

select is(
  :'worker_minimum_runtime_revision'::text,
  '20261012150000',
  'the worker role reads the runtime floor through the schema state function'
);

grant provena_backup to postgres with inherit false, set true;
set local role provena_backup;
select
  backup_state.current_revision as backup_current_revision,
  backup_state.minimum_runtime_revision as backup_minimum_runtime_revision
from app.current_backup_schema_state() as backup_state
\gset
reset role;

select is(
  :'backup_current_revision'::text,
  '20261012190000',
  'the backup role reads the current database head through its narrow function'
);

select is(
  :'backup_minimum_runtime_revision'::text,
  '20261012150000',
  'the backup role reads the runtime floor without private-schema or table access'
);

set local role provena_migrator;
set local search_path = '';

create table app.__default_acl_table_probe (
  id bigint generated always as identity primary key
);
create type app.__default_acl_type_probe as enum ('probe');
create function private.__default_acl_function_probe()
returns integer
language sql
as $function$
  select 1
$function$;

reset role;
reset search_path;

select ok(
  (
    select pg_catalog.bool_and(
      not has_table_privilege(
        role_name,
        'app.__default_acl_table_probe',
        privilege_name
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
    cross join unnest(
      array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER'
      ]
    ) as privilege_names(privilege_name)
  ),
  'migrator-created tables grant no runtime or API access by default'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_sequence_privilege(
        role_name,
        'app.__default_acl_table_probe_id_seq',
        privilege_name
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
    cross join unnest(array['SELECT', 'USAGE', 'UPDATE'])
      as privilege_names(privilege_name)
  ),
  'migrator-created sequences grant no runtime or API access by default'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_function_privilege(
        role_name,
        'private.__default_acl_function_probe()',
        'EXECUTE'
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
  ),
  'migrator-created functions grant no runtime or API access by default'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_type_privilege(
        role_name,
        'app.__default_acl_type_probe',
        'USAGE'
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
  ),
  'migrator-created types grant no runtime or API access by default'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    where relation.oid in (
      'app.__default_acl_table_probe'::pg_catalog.regclass,
      'app.__default_acl_table_probe_id_seq'::pg_catalog.regclass
    )
      and relation.relowner = 'provena_migrator'::pg_catalog.regrole
  ),
  2,
  'migrator-created relations retain the non-login owner'
);

create table public.__default_acl_table_probe (
  id bigint generated always as identity primary key
);
select ok(
  (
    select pg_catalog.bool_and(
      not has_table_privilege(
        role_name,
        'public.__default_acl_table_probe',
        privilege_name
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_migrator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
    cross join unnest(
      array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER'
      ]
    ) as privilege_names(privilege_name)
  ),
  'postgres-created public tables are not auto-exposed to API roles'
);

select ok(
  (
    select pg_catalog.bool_and(
      not has_sequence_privilege(
        role_name,
        'public.__default_acl_table_probe_id_seq',
        privilege_name
      )
    )
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_migrator',
        'provena_web',
        'provena_worker',
        'provena_backup',
        'provena_release_operator',
        'provena_dataset_reader'
      ]
    ) as role_names(role_name)
    cross join unnest(array['SELECT', 'USAGE', 'UPDATE'])
      as privilege_names(privilege_name)
  ),
  'postgres-created public sequences are not auto-exposed to API roles'
);

select * from finish();

rollback;
