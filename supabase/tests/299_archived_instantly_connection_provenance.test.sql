begin;
select plan(23);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local role provena_migrator;

select ok(exists (
  select 1 from app.schema_revisions
  where revision = '20261116101200' and minimum_runtime_revision = '20261101021046'
), 'archived connection provenance advances the head without raising the runtime floor');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'app.provider_connections'::regclass),
  'provider connections retain row security');
select ok(not exists (
  select 1 from pg_catalog.unnest(array['anon', 'authenticated', 'service_role',
    'provena_web', 'provena_worker']) as caller(name)
  where pg_catalog.has_table_privilege(caller.name, 'app.provider_connections',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
), 'runtime roles retain no direct provider connection privileges');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.provider_connections', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.provider_connections',
    'INSERT,UPDATE,DELETE,TRUNCATE'), 'backup retains read-only access');

insert into app.provider_connections (
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json
) values (
  '28600000-0000-4000-8000-000000000001', 'instantly', 'global', 'global',
  'Synthetic system connection', 'connected', pg_catalog.now(),
  '{"workspace_id":"28600000-0000-4000-8000-000000000002"}', '{}'
);
select is((select created_by_member_id from app.provider_connections
  where id = '28600000-0000-4000-8000-000000000001'), null::uuid,
  'system-created global connection still has no invented Member creator');

select lives_ok($sql$
  update app.provider_connections
  set scope_type = 'workspace', scope_key = '28600000-0000-4000-8000-000000000002',
    status = 'revoked', revoked_at = pg_catalog.now()
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, 'a revoked system connection can retain its original workspace and creator provenance');
select is((select created_by_member_id from app.provider_connections
  where id = '28600000-0000-4000-8000-000000000001'), null::uuid,
  'archiving preserves the absent creator');

select throws_ok($sql$
  update app.provider_connections set status = 'connected', revoked_at = null
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a connected workspace requires a Member creator');

select throws_ok($sql$
  update app.provider_connections set status = 'disconnected'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a disconnected workspace requires a Member creator');

select throws_ok($sql$
  update app.provider_connections set status = 'pending'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a pending workspace requires a Member creator');

select throws_ok($sql$
  update app.provider_connections set status = 'degraded'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a degraded workspace requires a Member creator');

select throws_ok($sql$
  update app.provider_connections set revoked_at = null
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a revoked archive requires its revocation timestamp');

select throws_ok($sql$
  update app.provider_connections set provider = 'openai'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'another provider cannot use the Instantly archive exception');

select throws_ok($sql$
  update app.provider_connections set company_id = '28600000-0000-4000-8000-000000000099'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a company-owned workspace cannot omit its creator');

select throws_ok($sql$
  update app.provider_connections set scope_key = '28600000-0000-4000-8000-000000000003'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'the archive scope must match the recorded workspace');

select throws_ok($sql$
  update app.provider_connections set config_json = '{}'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a missing workspace fails closed instead of passing SQL NULL');

select throws_ok($sql$
  update app.provider_connections set config_json = '{"workspace_id":null}'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a JSON null workspace fails closed');

select throws_ok($sql$
  update app.provider_connections set config_json = '{"workspace_id":42}'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a non-string workspace fails closed');

select throws_ok($sql$
  update app.provider_connections set scope_key = 'invalid', config_json = '{"workspace_id":"invalid"}'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'a matching non-UUID workspace fails closed');

select throws_ok($sql$
  update app.provider_connections set scope_key = ' ', config_json = '{"workspace_id":" "}'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '23514', null, 'an empty workspace cannot be archived');

select lives_ok($sql$
  update app.provider_connections
  set provider = 'openai', scope_type = 'global', scope_key = 'global',
    status = 'disconnected', revoked_at = null
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, 'existing system global provenance remains valid for other providers');

set local role provena_web;
select throws_ok($sql$
  update app.provider_connections set scope_type = 'global'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '42501', null, 'the web runtime cannot use the archival constraint to write a connection');
set local role provena_worker;
select throws_ok($sql$
  update app.provider_connections set scope_type = 'global'
  where id = '28600000-0000-4000-8000-000000000001'
$sql$, '42501', null, 'the worker runtime cannot use the archival constraint to write a connection');
reset role;
select * from finish();
rollback;
