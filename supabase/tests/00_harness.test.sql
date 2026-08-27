begin;

select plan(6);

select has_table(
  'auth',
  'users',
  'the local stack includes the Supabase Auth schema'
);

select is(
  current_setting('server_version_num')::integer / 10000,
  17,
  'local PostgreSQL matches the hosted major version'
);

select is(
  (select count(*)::integer from storage.buckets),
  0,
  'the infrastructure scaffold creates no Storage buckets'
);

create table public.__auto_expose_probe (id integer);

select ok(
  not has_table_privilege('anon', 'public.__auto_expose_probe', 'select'),
  'new public tables are not granted to anon automatically'
);

select ok(
  not has_table_privilege(
    'authenticated',
    'public.__auto_expose_probe',
    'select'
  ),
  'new public tables are not granted to authenticated automatically'
);

select ok(
  not has_table_privilege(
    'service_role',
    'public.__auto_expose_probe',
    'select'
  ),
  'new public tables are not granted to service_role automatically'
);

select * from finish();

rollback;
