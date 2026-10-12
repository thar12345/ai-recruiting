begin;

select plan(51);

select has_schema('app', 'the application schema exists');
select has_schema('private', 'the protected-function schema exists');

select is(
  (
    select namespace_owner.rolname
    from pg_catalog.pg_namespace as namespace
    inner join pg_catalog.pg_roles as namespace_owner
      on namespace_owner.oid = namespace.nspowner
    where namespace.nspname = 'app'
  ),
  'provena_migrator',
  'the application schema has the non-login migration owner'
);

select is(
  (
    select namespace_owner.rolname
    from pg_catalog.pg_namespace as namespace
    inner join pg_catalog.pg_roles as namespace_owner
      on namespace_owner.oid = namespace.nspowner
    where namespace.nspname = 'private'
  ),
  'provena_migrator',
  'the private schema has the non-login migration owner'
);

select is(
  (
    select namespace.nspname
    from pg_catalog.pg_extension as extension
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = extension.extnamespace
    where extension.extname = 'citext'
  ),
  'extensions',
  'citext is installed in the managed extensions schema'
);

select has_table(
  'app',
  'schema_revisions',
  'the schema compatibility revision table exists'
);

select is(
  (
    select table_owner.rolname
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    inner join pg_catalog.pg_roles as table_owner
      on table_owner.oid = relation.relowner
    where namespace.nspname = 'app'
      and relation.relname = 'schema_revisions'
  ),
  'provena_migrator',
  'the revision table has the non-login migration owner'
);

select is(
  (
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'name', attribute.attname,
        'type', pg_catalog.format_type(attribute.atttypid, attribute.atttypmod),
        'not_null', attribute.attnotnull,
        'default', pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid)
      )
      order by attribute.attnum
    )
    from pg_catalog.pg_attribute as attribute
    left join pg_catalog.pg_attrdef as default_value
      on default_value.adrelid = attribute.attrelid
      and default_value.adnum = attribute.attnum
    where attribute.attrelid = 'app.schema_revisions'::pg_catalog.regclass
      and attribute.attnum > 0
      and not attribute.attisdropped
  ),
  '[
    {"name": "revision", "type": "text", "not_null": true, "default": null},
    {"name": "applied_at", "type": "timestamp with time zone", "not_null": true, "default": "transaction_timestamp()"},
    {"name": "release_sha", "type": "text", "not_null": false, "default": null},
    {"name": "minimum_runtime_revision", "type": "text", "not_null": true, "default": null}
  ]'::jsonb,
  'the revision table has only the infrastructure compatibility columns'
);

select is(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.schema_revisions'::pg_catalog.regclass
      and constraint_row.contype = 'p'
  ),
  'PRIMARY KEY (revision)',
  'revision is the primary key'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.schema_revisions'::pg_catalog.regclass
      and constraint_row.conname = 'schema_revisions_revision_format'
      and constraint_row.contype = 'c'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%revision ~ ''^[0-9]{14}$''%'
  ),
  'revision values must use the fourteen-digit migration timestamp format'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.schema_revisions'::pg_catalog.regclass
      and constraint_row.conname =
        'schema_revisions_minimum_runtime_revision_format'
      and constraint_row.contype = 'c'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%minimum_runtime_revision ~ ''^[0-9]{14}$''%'
  ),
  'minimum runtime revisions use the migration timestamp format'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.schema_revisions'::pg_catalog.regclass
      and constraint_row.conname =
        'schema_revisions_minimum_runtime_revision_order'
      and constraint_row.contype = 'c'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%minimum_runtime_revision <= revision%'
  ),
  'a compatibility floor cannot be newer than its database revision'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.schema_revisions'::pg_catalog.regclass
      and constraint_row.conname =
        'schema_revisions_minimum_runtime_revision_applied'
      and constraint_row.contype = 'f'
      and constraint_row.confrelid =
        'app.schema_revisions'::pg_catalog.regclass
  ),
  'a compatibility floor must identify an applied database revision'
);

select ok(
  (
    select relation.relrowsecurity
    from pg_catalog.pg_class as relation
    where relation.oid = 'app.schema_revisions'::pg_catalog.regclass
  ),
  'row-level security is enabled on schema revisions'
);

select ok(
  not (
    select relation.relforcerowsecurity
    from pg_catalog.pg_class as relation
    where relation.oid = 'app.schema_revisions'::pg_catalog.regclass
  ),
  'the owner may read revisions through the security-definer function'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_policy
    where polrelid = 'app.schema_revisions'::pg_catalog.regclass
  ),
  0,
  'the infrastructure revision table has no direct-access RLS policy'
);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260827114317'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'the foundation migration records its own compatibility floor'
);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260828111059'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'the staged compatibility migration preserves the foundation runtime floor'
);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260828115502'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'the production backup migration preserves the foundation runtime floor'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'count', pg_catalog.count(*),
      'current_revision', pg_catalog.max(revision),
      'minimum_runtime_revision', pg_catalog.max(minimum_runtime_revision)
    )
    from app.schema_revisions
  ),
  '{
    "count": 295,
    "current_revision": "20261012010000",
    "minimum_runtime_revision": "20261010000000"
  }'::jsonb,
  'the revision ledger records the expected database head and runtime floor'
);

select ok(
  not exists (
    select migration.version
    from supabase_migrations.schema_migrations as migration
    except
    select revision.revision
    from app.schema_revisions as revision
  ),
  'every applied Supabase migration has a compatibility revision'
);

select ok(
  not exists (
    select revision.revision
    from app.schema_revisions as revision
    except
    select migration.version
    from supabase_migrations.schema_migrations as migration
  ),
  'every compatibility revision identifies an applied Supabase migration'
);

select ok(
  not exists (
    select 1
    from (
      select
        revision.minimum_runtime_revision,
        pg_catalog.lag(revision.minimum_runtime_revision) over (
          order by revision.revision
        ) as previous_minimum_runtime_revision
      from app.schema_revisions as revision
    ) as ordered_revisions
    where ordered_revisions.previous_minimum_runtime_revision is not null
      and ordered_revisions.minimum_runtime_revision
        < ordered_revisions.previous_minimum_runtime_revision
  ),
  'compatibility floors never move backwards across applied revisions'
);

select ok(
  not exists (
    select 1
    from app.schema_revisions as revision
    left join app.schema_revisions as minimum_runtime_revision
      on minimum_runtime_revision.revision =
        revision.minimum_runtime_revision
    where minimum_runtime_revision.revision is null
  ),
  'every recorded compatibility floor is an applied revision'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = function_row.pronamespace
    where namespace.nspname = 'private'
      and function_row.proname = 'current_schema_revision'
      and function_row.pronargs = 0
  ),
  1,
  'the revision function exists with no arguments'
);

select is(
  (
    select function_owner.rolname
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = function_row.pronamespace
    inner join pg_catalog.pg_roles as function_owner
      on function_owner.oid = function_row.proowner
    where namespace.nspname = 'private'
      and function_row.proname = 'current_schema_revision'
      and function_row.pronargs = 0
  ),
  'provena_migrator',
  'the revision function has the non-login migration owner'
);

select is(
  (
    select function_row.prorettype::pg_catalog.regtype::text
    from pg_catalog.pg_proc as function_row
    where function_row.oid = 'private.current_schema_revision()'::pg_catalog.regprocedure
  ),
  'text',
  'the revision function returns text'
);

select is(
  (
    select language.lanname
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_language as language
      on language.oid = function_row.prolang
    where function_row.oid = 'private.current_schema_revision()'::pg_catalog.regprocedure
  ),
  'sql',
  'the revision function uses SQL'
);

select is(
  (
    select function_row.provolatile
    from pg_catalog.pg_proc as function_row
    where function_row.oid = 'private.current_schema_revision()'::pg_catalog.regprocedure
  ),
  's'::"char",
  'the revision function is stable'
);

select ok(
  (
    select function_row.prosecdef
    from pg_catalog.pg_proc as function_row
    where function_row.oid = 'private.current_schema_revision()'::pg_catalog.regprocedure
  ),
  'the revision function is security-definer'
);

select is(
  (
    select function_row.proconfig
    from pg_catalog.pg_proc as function_row
    where function_row.oid = 'private.current_schema_revision()'::pg_catalog.regprocedure
  ),
  array['search_path=""']::text[],
  'the revision function has an empty search path'
);

select is(
  (
    select pg_catalog.strpos(
      pg_catalog.lower(pg_catalog.pg_get_functiondef(function_row.oid)),
      'from app.schema_revisions'
    ) > 0
    from pg_catalog.pg_proc as function_row
    where function_row.oid = 'private.current_schema_revision()'::pg_catalog.regprocedure
  ),
  true,
  'the revision function reads from the fully qualified revision table'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = function_row.pronamespace
    where namespace.nspname = 'private'
      and function_row.proname = 'current_schema_state'
      and function_row.pronargs = 0
  ),
  1,
  'the schema state function exists with no arguments'
);

select is(
  (
    select function_owner.rolname
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = function_row.pronamespace
    inner join pg_catalog.pg_roles as function_owner
      on function_owner.oid = function_row.proowner
    where namespace.nspname = 'private'
      and function_row.proname = 'current_schema_state'
      and function_row.pronargs = 0
  ),
  'provena_migrator',
  'the schema state function has the non-login migration owner'
);

select is(
  (
    select pg_catalog.pg_get_function_result(function_row.oid)
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'private.current_schema_state()'::pg_catalog.regprocedure
  ),
  'TABLE(current_revision text, minimum_runtime_revision text)',
  'the schema state function returns the database head and runtime floor'
);

select is(
  (
    select language.lanname
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_language as language
      on language.oid = function_row.prolang
    where function_row.oid =
      'private.current_schema_state()'::pg_catalog.regprocedure
  ),
  'sql',
  'the schema state function uses SQL'
);

select is(
  (
    select function_row.provolatile
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'private.current_schema_state()'::pg_catalog.regprocedure
  ),
  's'::"char",
  'the schema state function is stable'
);

select ok(
  (
    select function_row.prosecdef
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'private.current_schema_state()'::pg_catalog.regprocedure
  ),
  'the schema state function is security-definer'
);

select is(
  (
    select function_row.proconfig
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'private.current_schema_state()'::pg_catalog.regprocedure
  ),
  array['search_path=""']::text[],
  'the schema state function has an empty search path'
);

select is(
  (
    select pg_catalog.strpos(
      pg_catalog.lower(pg_catalog.pg_get_functiondef(function_row.oid)),
      'from app.schema_revisions'
    ) > 0
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'private.current_schema_state()'::pg_catalog.regprocedure
  ),
  true,
  'the schema state function reads from the qualified revision table'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = function_row.pronamespace
    where namespace.nspname = 'app'
      and function_row.proname = 'current_backup_schema_state'
      and function_row.pronargs = 0
  ),
  1,
  'the backup schema state function exists with no arguments'
);

select is(
  (
    select function_owner.rolname
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = function_row.pronamespace
    inner join pg_catalog.pg_roles as function_owner
      on function_owner.oid = function_row.proowner
    where namespace.nspname = 'app'
      and function_row.proname = 'current_backup_schema_state'
      and function_row.pronargs = 0
  ),
  'provena_migrator',
  'the backup schema state function has the non-login migration owner'
);

select is(
  (
    select pg_catalog.pg_get_function_result(function_row.oid)
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'app.current_backup_schema_state()'::pg_catalog.regprocedure
  ),
  'TABLE(current_revision text, minimum_runtime_revision text)',
  'the backup schema state function returns the database head and runtime floor'
);

select is(
  (
    select language.lanname
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_language as language
      on language.oid = function_row.prolang
    where function_row.oid =
      'app.current_backup_schema_state()'::pg_catalog.regprocedure
  ),
  'sql',
  'the backup schema state function uses SQL'
);

select is(
  (
    select function_row.provolatile
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'app.current_backup_schema_state()'::pg_catalog.regprocedure
  ),
  's'::"char",
  'the backup schema state function is stable'
);

select ok(
  (
    select function_row.prosecdef
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'app.current_backup_schema_state()'::pg_catalog.regprocedure
  ),
  'the backup schema state function is security-definer'
);

select is(
  (
    select function_row.proconfig
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'app.current_backup_schema_state()'::pg_catalog.regprocedure
  ),
  array['search_path=""']::text[],
  'the backup schema state function has an empty search path'
);

select is(
  (
    select pg_catalog.strpos(
      pg_catalog.lower(pg_catalog.pg_get_functiondef(function_row.oid)),
      'from app.schema_revisions'
    ) > 0
    from pg_catalog.pg_proc as function_row
    where function_row.oid =
      'app.current_backup_schema_state()'::pg_catalog.regprocedure
  ),
  true,
  'the backup schema state function reads from the qualified revision table'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'private'
      and relation.relkind in ('r', 'p', 'v', 'm', 'f')
  ),
  0,
  'the protected schema contains no relations'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    inner join pg_catalog.pg_roles as object_owner
      on object_owner.oid = relation.relowner
    where namespace.nspname = 'public'
      and object_owner.rolname in (
        'provena_migrator',
        'provena_web',
        'provena_worker',
        'provena_backup'
      )
  ),
  0,
  'no Provena role owns an object in public'
);

select has_table(
  'auth',
  'users',
  'the foundation leaves the managed Auth schema intact'
);

select * from finish();

rollback;
