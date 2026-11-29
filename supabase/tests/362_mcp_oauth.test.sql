-- The OAuth sign-in for assistants: clients, authorize requests, single-use codes, rotating tokens.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36200000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.h(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.chal(value text) returns text language sql immutable as $fn$
  select pg_catalog.rtrim(pg_catalog.translate(
    pg_catalog.encode(extensions.digest(value, 'sha256'), 'base64'), '+/', '-_'), '=');
$fn$;

-- Insert one row built from valid defaults and the given overrides. Every insert is
-- rolled back, and the result is the violated constraint or index, or 'none'.
create function pg_temp.try_client(p_override jsonb) returns text language plpgsql as $fn$
declare violated_name text; msg text;
begin
  insert into app.mcp_oauth_clients
  select * from pg_catalog.jsonb_populate_record(null::app.mcp_oauth_clients,
    pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(),
      'client_id', 'https://try.example.test/' || pg_catalog.gen_random_uuid()::text,
      'kind', 'cimd', 'client_name', 'Direct',
      'redirect_uris_json', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb,
      'metadata_checksum', pg_temp.h(pg_catalog.gen_random_uuid()::text),
      'metadata_fetched_at', pg_catalog.transaction_timestamp(),
      'created_at', pg_catalog.transaction_timestamp(),
      'updated_at', pg_catalog.transaction_timestamp()) || p_override);
  raise exception 'row accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'row accepted' then 'none' else coalesce(violated_name, sqlstate) end;
end
$fn$;
create function pg_temp.try_request(p_override jsonb) returns text language plpgsql as $fn$
declare violated_name text; msg text;
begin
  insert into app.mcp_oauth_authorization_requests
  select * from pg_catalog.jsonb_populate_record(null::app.mcp_oauth_authorization_requests,
    pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(),
      'handle_hash', pg_temp.h(pg_catalog.gen_random_uuid()::text),
      'oauth_client_id', pg_temp.c(101),
      'redirect_uri', 'https://claude.ai/api/mcp/auth_callback',
      'code_challenge', pg_temp.chal('try'),
      'resource', 'https://mcp.example.test/mcp',
      'scopes', '["context:write"]'::jsonb, 'state', 'state',
      'created_at', pg_catalog.transaction_timestamp(),
      'expires_at', pg_catalog.transaction_timestamp() + interval '10 minutes') || p_override);
  raise exception 'row accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'row accepted' then 'none' else coalesce(violated_name, sqlstate) end;
end
$fn$;
create function pg_temp.try_grant(p_override jsonb) returns text language plpgsql as $fn$
declare violated_name text; msg text; request_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.mcp_oauth_authorization_requests (id, handle_hash, oauth_client_id, redirect_uri,
    code_challenge, resource, scopes, state)
  values (request_id, pg_temp.h(request_id::text), pg_temp.c(101), 'https://claude.ai/api/mcp/auth_callback',
    pg_temp.chal('try'), 'https://mcp.example.test/mcp', array['context:write'], 'state');
  insert into app.mcp_oauth_grants
  select * from pg_catalog.jsonb_populate_record(null::app.mcp_oauth_grants,
    pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(),
      'oauth_client_id', pg_temp.c(101), 'authorization_request_id', request_id,
      'company_id', pg_temp.c(21), 'connection_id', pg_temp.c(31),
      'redirect_uri', 'https://claude.ai/api/mcp/auth_callback',
      'code_challenge', pg_temp.chal('try'), 'resource', 'https://mcp.example.test/mcp',
      'scopes', '["context:write"]'::jsonb,
      'code_hash', pg_temp.h(pg_catalog.gen_random_uuid()::text),
      'created_at', pg_catalog.transaction_timestamp(),
      'code_expires_at', pg_catalog.transaction_timestamp() + interval '5 minutes') || p_override);
  raise exception 'row accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'row accepted' then 'none' else coalesce(violated_name, sqlstate) end;
end
$fn$;
create function pg_temp.try_token(p_override jsonb) returns text language plpgsql as $fn$
declare violated_name text; msg text; request_id uuid := pg_catalog.gen_random_uuid();
  new_grant_id uuid := pg_catalog.gen_random_uuid();
begin
  if not p_override ? 'grant_id' then
    insert into app.mcp_oauth_authorization_requests (id, handle_hash, oauth_client_id, redirect_uri,
      code_challenge, resource, scopes, state)
    values (request_id, pg_temp.h(request_id::text), pg_temp.c(101), 'https://claude.ai/api/mcp/auth_callback',
      pg_temp.chal('try'), 'https://mcp.example.test/mcp', array['context:write'], 'state');
    insert into app.mcp_oauth_grants (id, oauth_client_id, authorization_request_id, company_id,
      connection_id, redirect_uri, code_challenge, resource, scopes, code_hash)
    values (new_grant_id, pg_temp.c(101), request_id, pg_temp.c(21), pg_temp.c(31),
      'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('try'), 'https://mcp.example.test/mcp',
      array['context:write'], pg_temp.h(new_grant_id::text));
  end if;
  insert into app.mcp_oauth_tokens
  select * from pg_catalog.jsonb_populate_record(null::app.mcp_oauth_tokens,
    pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(), 'grant_id', new_grant_id,
      'access_hash', pg_temp.h('a' || pg_catalog.gen_random_uuid()::text),
      'refresh_hash', pg_temp.h('r' || pg_catalog.gen_random_uuid()::text),
      'issued_at', pg_catalog.transaction_timestamp(),
      'access_expires_at', pg_catalog.transaction_timestamp() + interval '1 hour',
      'refresh_expires_at', pg_catalog.transaction_timestamp() + interval '60 days') || p_override);
  raise exception 'row accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'row accepted' then 'none' else coalesce(violated_name, sqlstate) end;
end
$fn$;

create temp table k (name text primary key, v jsonb not null);
grant all on k to provena_worker, provena_migrator;
create function pg_temp.cid(p_name text) returns text language sql stable as $fn$
  select v->>'clientId' from k where name = p_name;
$fn$;

do $grant_helpers$
declare helper regprocedure;
begin
  for helper in select proc.oid::regprocedure from pg_catalog.pg_proc as proc
    where proc.pronamespace = pg_catalog.pg_my_temp_schema()
      and not pg_catalog.has_function_privilege('provena_worker', proc.oid, 'execute') loop
    execute pg_catalog.format('grant execute on function %s to public', helper);
  end loop;
end
$grant_helpers$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129053752'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the MCP OAuth revision is additive and keeps the runtime floor');

-- Structure and privileges.
select has_function('private', 'register_mcp_oauth_client',
  array['text','text','text','jsonb','text'], 'the register door exists');
select has_function('private', 'load_mcp_oauth_client', array['text'], 'the load door exists');
select has_function('private', 'begin_mcp_authorization',
  array['text','text','text','text','text[]','text','text'], 'the begin door exists');
select has_function('private', 'exchange_mcp_authorization_code',
  array['text','text','text','text','text','text','text','uuid'], 'the exchange door exists');
select has_function('private', 'refresh_mcp_token',
  array['text','text','text','text[]','text','text','uuid'], 'the refresh door exists');
select has_function('private', 'revoke_mcp_grant', array['text','text','uuid'], 'the revoke door exists');
select has_function('private', 'authenticate_mcp_token', array['text','text'], 'the authenticate door exists');
select has_function('private', 'mcp_revoke_grant', array['uuid','text','uuid'], 'the revoke helper exists');
select has_function('private', 'issue_mcp_authorization_code',
  array['text','uuid','uuid','text'], 'the code issue helper exists');

select ok(not exists(
  select 1 from (values
    ('private.register_mcp_oauth_client(text,text,text,jsonb,text)'),
    ('private.load_mcp_oauth_client(text)'),
    ('private.begin_mcp_authorization(text,text,text,text,text[],text,text)'),
    ('private.exchange_mcp_authorization_code(text,text,text,text,text,text,text,uuid)'),
    ('private.refresh_mcp_token(text,text,text,text[],text,text,uuid)'),
    ('private.revoke_mcp_grant(text,text,uuid)'),
    ('private.authenticate_mcp_token(text,text)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the worker runtime can call an OAuth door');
select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.register_mcp_oauth_client(text,text,text,jsonb,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.load_mcp_oauth_client(text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.begin_mcp_authorization(text,text,text,text,text[],text,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.exchange_mcp_authorization_code(text,text,text,text,text,text,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.refresh_mcp_token(text,text,text,text[],text,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.revoke_mcp_grant(text,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.authenticate_mcp_token(text,text)', 'EXECUTE'),
  'the worker runtime can call all seven OAuth doors');
select ok(not exists(
  select 1 from (values
    ('private.mcp_revoke_grant(uuid,text,uuid)'),
    ('private.issue_mcp_authorization_code(text,uuid,uuid,text)'),
    ('private.mcp_oauth_redirect_uris_valid(jsonb)'),
    ('private.mcp_oauth_redirect_key(text)')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role, the worker included, can call an OAuth helper');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class
  where oid = any(array['app.mcp_oauth_clients'::regclass, 'app.mcp_oauth_authorization_requests'::regclass,
    'app.mcp_oauth_grants'::regclass, 'app.mcp_oauth_tokens'::regclass]) and relrowsecurity), 4,
  'row-level security is on for all four OAuth tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.mcp_oauth_clients'::regclass, 'app.mcp_oauth_authorization_requests'::regclass,
    'app.mcp_oauth_grants'::regclass, 'app.mcp_oauth_tokens'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no table privilege on the OAuth tables');
select is((select pg_catalog.array_agg(distinct polname::text) from pg_catalog.pg_policy
  where polrelid = any(array['app.mcp_oauth_clients'::regclass, 'app.mcp_oauth_authorization_requests'::regclass,
    'app.mcp_oauth_grants'::regclass, 'app.mcp_oauth_tokens'::regclass])), array['backup_select'],
  'only the backup read policy exists on the OAuth tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policy
  where polrelid = any(array['app.mcp_oauth_clients'::regclass, 'app.mcp_oauth_authorization_requests'::regclass,
    'app.mcp_oauth_grants'::regclass, 'app.mcp_oauth_tokens'::regclass])), 4,
  'each OAuth table has its backup read policy');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.mcp_oauth_clients', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.mcp_oauth_authorization_requests', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.mcp_oauth_grants', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.mcp_oauth_tokens', 'select'),
  'the backup role can read all four OAuth tables');

-- Fixtures.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1));
set local role provena_migrator;

-- Pure helpers.
select is(private.mcp_oauth_redirect_key('http://localhost:8080/callback'), 'http://localhost/callback',
  'a loopback redirect loses its port in the comparison key');
select is(private.mcp_oauth_redirect_key('http://127.0.0.1:1/cb'), 'http://127.0.0.1/cb', 'IPv4 loopback loses its port');
select is(private.mcp_oauth_redirect_key('http://[::1]:65535/cb'), 'http://[::1]/cb', 'IPv6 loopback loses its port');
select is(private.mcp_oauth_redirect_key('http://localhost.evil.com:80/cb'), 'http://localhost.evil.com:80/cb',
  'a look-alike host keeps its port and so never matches loopback');
select is(private.mcp_oauth_redirect_key('https://claude.ai:8443/cb'), 'https://claude.ai:8443/cb',
  'an https redirect is its own key');
select is(private.mcp_oauth_redirect_uris_valid('["https://claude.ai/cb", "http://localhost:8080/cb"]'::jsonb), true,
  'https and loopback redirects are storable');
select is(private.mcp_oauth_redirect_uris_valid('[]'::jsonb), false, 'an empty list is not storable');
select is(private.mcp_oauth_redirect_uris_valid('[null]'::jsonb), false, 'a null entry is not storable');
select is(private.mcp_oauth_redirect_uris_valid('["http://example.com/cb"]'::jsonb), false,
  'plain http off loopback is not storable');
select is(private.mcp_oauth_redirect_uris_valid(null), false, 'null is not storable');

insert into app.members(id, auth_user_id, email, display_name)
values (pg_temp.c(11), pg_temp.c(1), 'owner@example.test', 'Olive Owner');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Client', 'acme-client', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Client', 'beta-client', 'UTC', pg_temp.c(11)),
  (pg_temp.c(24), 'Soon Archived', 'soon-archived', 'UTC', pg_temp.c(11)),
  (pg_temp.c(25), 'Later Archived', 'later-archived', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived', 'gamma-archived', 'UTC', 'archived', pg_catalog.now(), pg_temp.c(11));

-- Table constraints, by direct insert as the owner.
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://direct.example.test/meta', 'cimd', 'Direct',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('direct'), pg_catalog.now());
insert into app.mcp_oauth_clients (id, client_id, kind, redirect_uris_json, metadata_checksum)
values (pg_temp.c(102), '8f9b3d6e-6d2f-4c4e-9a0a-1b7b4c9d0e11', 'dynamic',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('dup'));

-- A grant names a real connection of its own Company, so each one needs an accepted
-- invitation and a connection, inserted here as the owner.
create function pg_temp.mkconn(p_connection uuid, p_company uuid, p_client uuid) returns void
language sql as $fn$
  insert into app.client_connect_invitations (id, company_id, contact_email, token_hash, status,
    opened_at, accepted_at, created_by_member_id, correlation_id)
  values (p_connection, p_company, 'c' || pg_catalog.right(p_connection::text, 12) || '@example.test',
    pg_temp.h(p_connection::text), 'accepted', pg_catalog.now(), pg_catalog.now(), pg_temp.c(11),
    pg_catalog.gen_random_uuid());
  insert into app.client_connections (id, company_id, invitation_id, oauth_client_id, contact_email,
    contact_name, contact_title, assistant, company_domain_mismatch, correlation_id)
  values (p_connection, p_company, p_connection, p_client,
    'c' || pg_catalog.right(p_connection::text, 12) || '@example.test',
    'Fixture Contact', 'Fixture Title', 'other', false, pg_catalog.gen_random_uuid());
$fn$;
select pg_temp.mkconn(pg_temp.c(31), pg_temp.c(21), pg_temp.c(101));

select is(pg_temp.try_client('{}'::jsonb), 'none', 'a well-formed metadata document client is accepted');
select is(pg_temp.try_client('{"kind":"dynamic","client_id":"8f9b3d6e-6d2f-4c4e-9a0a-1b7b4c9d0e22","metadata_fetched_at":null}'::jsonb),
  'none', 'a well-formed dynamic client is accepted');
select is(pg_temp.try_client('{"client_id":"http://try.example.test/meta"}'::jsonb), 'mcp_oauth_clients_kind_shape',
  'a metadata document client id must be https');
select is(pg_temp.try_client('{"client_id":"https://try.example.test/"}'::jsonb), 'mcp_oauth_clients_kind_shape',
  'a metadata document client id needs a path');
select is(pg_temp.try_client('{"client_id":"https://try.example.test/meta?x=1"}'::jsonb), 'mcp_oauth_clients_kind_shape',
  'a metadata document client id carries no query');
select is(pg_temp.try_client('{"metadata_fetched_at":null}'::jsonb), 'mcp_oauth_clients_kind_shape',
  'a metadata document client records when it was fetched');
select is(pg_temp.try_client('{"kind":"dynamic","metadata_fetched_at":null}'::jsonb), 'mcp_oauth_clients_kind_shape',
  'a dynamic client id must be a uuid string');
select is(pg_temp.try_client('{"kind":"dynamic","client_id":"8f9b3d6e-6d2f-4c4e-9a0a-1b7b4c9d0e33"}'::jsonb),
  'mcp_oauth_clients_kind_shape', 'a dynamic client has no fetch time');
select is(pg_temp.try_client('{"kind":"other"}'::jsonb), 'mcp_oauth_clients_kind_shape', 'an unknown kind is refused');
select is(pg_temp.try_client(pg_catalog.jsonb_build_object('client_name', E'Bad\nName')), 'mcp_oauth_clients_name_check',
  'a client name with a control character is refused');
select is(pg_temp.try_client(pg_catalog.jsonb_build_object('client_name', pg_catalog.repeat('n', 101))),
  'mcp_oauth_clients_name_check', 'a client name over 100 characters is refused');
select is(pg_temp.try_client('{"client_name":" Padded"}'::jsonb), 'mcp_oauth_clients_name_check',
  'an untrimmed client name is refused');
select is(pg_temp.try_client('{"client_name":""}'::jsonb), 'mcp_oauth_clients_name_check', 'an empty client name is refused');
select is(pg_temp.try_client('{"redirect_uris_json":[]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'an empty redirect list is refused');
select is(pg_temp.try_client(pg_catalog.jsonb_build_object('redirect_uris_json',
  (select pg_catalog.jsonb_agg('https://claude.ai/cb/' || i) from pg_catalog.generate_series(1, 11) as i))),
  'mcp_oauth_clients_redirects_check', 'eleven redirect URIs are refused');
select is(pg_temp.try_client('{"redirect_uris_json":"https://claude.ai/cb"}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a redirect scalar is refused');
select is(pg_temp.try_client('{"redirect_uris_json":{"a":"https://claude.ai/cb"}}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a redirect object is refused');
select is(pg_temp.try_client('{"redirect_uris_json":["http://evil.example/cb"]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'plain http off loopback is refused');
select is(pg_temp.try_client('{"redirect_uris_json":["https://user@claude.ai/cb"]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a redirect with userinfo is refused');
select is(pg_temp.try_client('{"redirect_uris_json":["https://claude.ai/cb#frag"]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a redirect with a fragment is refused');
select is(pg_temp.try_client('{"redirect_uris_json":["javascript:alert(1)"]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a script URI is refused');
select is(pg_temp.try_client('{"redirect_uris_json":["https://claude.ai/a b"]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a redirect with a space is refused');
select is(pg_temp.try_client('{"redirect_uris_json":[1]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a numeric redirect entry is refused');
select is(pg_temp.try_client('{"redirect_uris_json":[null]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a null redirect entry is refused');
select is(pg_temp.try_client('{"redirect_uris_json":["http://localhost.evil.com/cb"]}'::jsonb), 'mcp_oauth_clients_redirects_check',
  'a look-alike loopback host is refused');
select is(pg_temp.try_client('{"redirect_uris_json":["http://localhost:8080/cb","http://[::1]/cb","http://127.0.0.1/cb"]}'::jsonb),
  'none', 'loopback redirects are accepted with or without a port');
select is(pg_temp.try_client('{"metadata_checksum":"ABC"}'::jsonb), 'mcp_oauth_clients_checksum_check',
  'a checksum that is not 64 lowercase hex characters is refused');
select is(pg_temp.try_client('{"client_id":"https://direct.example.test/meta"}'::jsonb), 'mcp_oauth_clients_client_id_key',
  'a client id is unique');
select is(pg_temp.try_client(pg_catalog.jsonb_build_object('kind', 'dynamic',
  'client_id', '8f9b3d6e-6d2f-4c4e-9a0a-1b7b4c9d0e44', 'metadata_fetched_at', null, 'metadata_checksum', pg_temp.h('dup'))),
  'mcp_oauth_clients_dynamic_checksum_key', 'two dynamic clients cannot share a checksum');
select is(pg_temp.try_client(pg_catalog.jsonb_build_object('metadata_checksum', pg_temp.h('dup'))), 'none',
  'a metadata document client may share a checksum with a dynamic client');

insert into app.mcp_oauth_authorization_requests (id, handle_hash, oauth_client_id, redirect_uri, code_challenge, resource, scopes, state)
values (pg_temp.c(111), pg_temp.h('base-request'), pg_temp.c(101), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('base'), 'https://mcp.example.test/mcp', array['context:write', 'offline_access'], 'state');

select is(pg_temp.try_request('{}'::jsonb), 'none', 'a well-formed authorize request is accepted');
select is(pg_temp.try_request('{"scopes":["context:write","offline_access"]}'::jsonb), 'none',
  'the two scopes together are accepted');
select is(pg_temp.try_request('{"handle_hash":"ABC"}'::jsonb), 'mcp_oauth_authorization_requests_handle_check',
  'a handle hash that is not 64 lowercase hex characters is refused');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('handle_hash', pg_temp.h('base-request'))),
  'mcp_oauth_authorization_requests_handle_key', 'a handle hash is unique');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('code_challenge', pg_catalog.repeat('a', 44))),
  'mcp_oauth_authorization_requests_challenge_check', 'a 44-character challenge is refused');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('code_challenge', pg_catalog.repeat('a', 42) || '=')),
  'mcp_oauth_authorization_requests_challenge_check', 'a padded challenge is refused');
select is(pg_temp.try_request('{"scopes":["offline_access"]}'::jsonb), 'mcp_oauth_authorization_requests_scopes_check',
  'a scope set without context:write is refused');
select is(pg_temp.try_request('{"scopes":["context:write","admin"]}'::jsonb), 'mcp_oauth_authorization_requests_scopes_check',
  'an unknown scope is refused');
select is(pg_temp.try_request('{"scopes":["offline_access","context:write"]}'::jsonb), 'mcp_oauth_authorization_requests_scopes_check',
  'a non-canonical scope order is refused');
select is(pg_temp.try_request('{"scopes":[]}'::jsonb), 'mcp_oauth_authorization_requests_scopes_check', 'no scopes are refused');
select is(pg_temp.try_request('{"state":""}'::jsonb), 'mcp_oauth_authorization_requests_state_check', 'an empty state is refused');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('state', E'a\nb')), 'mcp_oauth_authorization_requests_state_check',
  'a state with a newline is refused');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('state', pg_catalog.repeat('s', 1025))),
  'mcp_oauth_authorization_requests_state_check', 'a state over 1024 characters is refused');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('state', pg_catalog.repeat('s', 1024))), 'none',
  'a state of 1024 characters is accepted');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('expires_at',
  pg_catalog.transaction_timestamp() + interval '11 minutes')), 'mcp_oauth_authorization_requests_expiry_check',
  'an expiry other than ten minutes after creation is refused');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('expires_at',
  pg_catalog.transaction_timestamp() + interval '9 minutes')), 'mcp_oauth_authorization_requests_expiry_check',
  'an expiry earlier than ten minutes is refused');
select is(pg_temp.try_request('{"resource":""}'::jsonb), 'mcp_oauth_authorization_requests_resource_check',
  'an empty resource is refused');
select is(pg_temp.try_request('{"redirect_uri":""}'::jsonb), 'mcp_oauth_authorization_requests_redirect_check',
  'an empty redirect URI is refused');
select is(pg_temp.try_request(pg_catalog.jsonb_build_object('oauth_client_id', pg_temp.c(999))),
  'mcp_oauth_authorization_requests_client_fkey', 'a request needs a stored client');

insert into app.mcp_oauth_grants (id, oauth_client_id, authorization_request_id, company_id, connection_id,
  redirect_uri, code_challenge, resource, scopes, code_hash)
values (pg_temp.c(121), pg_temp.c(101), pg_temp.c(111), pg_temp.c(21), pg_temp.c(31),
  'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('base'), 'https://mcp.example.test/mcp',
  array['context:write', 'offline_access'], pg_temp.h('base-code'));

select is(pg_temp.try_grant('{}'::jsonb), 'none', 'a well-formed grant is accepted');
select is(pg_temp.try_grant('{"code_hash":"xyz"}'::jsonb), 'mcp_oauth_grants_code_check', 'a malformed code hash is refused');
select is(pg_temp.try_grant(pg_catalog.jsonb_build_object('code_hash', pg_temp.h('base-code'))), 'mcp_oauth_grants_code_key',
  'a code hash is unique');
select is(pg_temp.try_grant(pg_catalog.jsonb_build_object('authorization_request_id', pg_temp.c(111))),
  'mcp_oauth_grants_request_key', 'an authorize request yields at most one grant');
select is(pg_temp.try_grant(pg_catalog.jsonb_build_object('code_challenge', pg_catalog.repeat('a', 44))),
  'mcp_oauth_grants_challenge_check', 'a malformed challenge is refused');
select is(pg_temp.try_grant('{"scopes":["offline_access"]}'::jsonb), 'mcp_oauth_grants_scopes_check',
  'a scope set without context:write is refused');
select is(pg_temp.try_grant(pg_catalog.jsonb_build_object('code_expires_at',
  pg_catalog.transaction_timestamp() + interval '10 minutes')), 'mcp_oauth_grants_code_expiry_check',
  'a code expiry other than five minutes after creation is refused');
select is(pg_temp.try_grant(pg_catalog.jsonb_build_object('revoked_at', pg_catalog.transaction_timestamp(),
  'revoke_reason', 'client_revocation')), 'none', 'a revoked grant with its reason is accepted');
select is(pg_temp.try_grant(pg_catalog.jsonb_build_object('revoked_at', pg_catalog.transaction_timestamp(),
  'revoke_reason', 'curiosity')), 'mcp_oauth_grants_revoke_reason_check', 'an unknown revoke reason is refused');
select is(pg_temp.try_grant('{"revoke_reason":"client_revocation"}'::jsonb), 'mcp_oauth_grants_revoked_check',
  'a revoke reason needs revoked_at');
select is(pg_temp.try_grant(pg_catalog.jsonb_build_object('revoked_at', pg_catalog.transaction_timestamp())),
  'mcp_oauth_grants_revoked_check', 'revoked_at needs a revoke reason');
select ok(pg_temp.try_grant(pg_catalog.jsonb_build_object('company_id', pg_temp.c(999)))
  in ('mcp_oauth_grants_company_fkey', 'mcp_oauth_grants_connection_fkey'),
  'a grant needs an existing Company, refused by the Company key or by the connection key that now covers it');

insert into app.mcp_oauth_tokens (id, grant_id, access_hash, refresh_hash)
values (pg_temp.c(131), pg_temp.c(121), pg_temp.h('base-access'), pg_temp.h('base-refresh'));

select is(pg_temp.try_token('{}'::jsonb), 'none', 'a well-formed token pair is accepted');
select is(pg_temp.try_token('{"access_hash":"bad"}'::jsonb), 'mcp_oauth_tokens_access_check', 'a malformed access hash is refused');
select is(pg_temp.try_token('{"refresh_hash":"bad"}'::jsonb), 'mcp_oauth_tokens_refresh_check', 'a malformed refresh hash is refused');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('access_hash', pg_temp.h('same'), 'refresh_hash', pg_temp.h('same'))),
  'mcp_oauth_tokens_distinct_check', 'the access and refresh hashes must differ');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('access_expires_at',
  pg_catalog.transaction_timestamp() + interval '2 hours')), 'mcp_oauth_tokens_access_expiry_check',
  'an access token lifetime other than one hour is refused');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('refresh_expires_at',
  pg_catalog.transaction_timestamp() + interval '61 days')), 'mcp_oauth_tokens_refresh_expiry_check',
  'a refresh token lifetime other than 60 days is refused');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('access_hash', pg_temp.h('base-access'))), 'mcp_oauth_tokens_access_key',
  'an access hash is unique');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('refresh_hash', pg_temp.h('base-refresh'))), 'mcp_oauth_tokens_refresh_key',
  'a refresh hash is unique');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('grant_id', pg_temp.c(121))), 'mcp_oauth_tokens_initial_key',
  'a second initial token pair for one grant is refused');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('grant_id', pg_temp.c(121), 'rotated_from_id', pg_temp.c(131))),
  'none', 'a first rotation child of a token pair is accepted');
insert into app.mcp_oauth_tokens (id, grant_id, access_hash, refresh_hash, rotated_from_id)
values (pg_temp.c(132), pg_temp.c(121), pg_temp.h('child-access'), pg_temp.h('child-refresh'), pg_temp.c(131));
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('grant_id', pg_temp.c(121), 'rotated_from_id', pg_temp.c(131))),
  'mcp_oauth_tokens_rotated_from_key', 'a second child of the same parent is refused');
select is(pg_temp.try_token(pg_catalog.jsonb_build_object('grant_id', pg_temp.c(121), 'rotated_from_id', pg_temp.c(132))),
  'none', 'a rotation chain continues from the child');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_tokens where grant_id = pg_temp.c(121)), 2,
  'the rejected and rolled back inserts left only the direct rows');

delete from app.mcp_oauth_tokens;
delete from app.mcp_oauth_grants;
delete from app.mcp_oauth_authorization_requests;
delete from app.client_connections;
delete from app.client_connect_invitations;
delete from app.mcp_oauth_clients;
set local role provena_migrator;

-- Test flow helpers. The begin door and the issue helper run as their owner here; the
-- worker runtime's own privileges on the doors are asserted above.
create function pg_temp.req(p_name text, p_client text, p_redirect text default null) returns jsonb
language sql as $fn$
  select private.begin_mcp_authorization(p_client,
    coalesce(p_redirect, 'https://claude.ai/api/mcp/auth_callback'), pg_temp.chal('v-' || p_name),
    'https://mcp.example.test/mcp', array['context:write', 'offline_access'], 'state-' || p_name,
    pg_temp.h('handle-' || p_name));
$fn$;
create function pg_temp.mkgrant(p_name text, p_client text, p_company uuid, p_connection uuid,
  p_redirect text default null, p_scopes text[] default array['context:write', 'offline_access']) returns uuid
language plpgsql as $fn$
declare began jsonb; issued jsonb;
begin
  began := private.begin_mcp_authorization(p_client,
    coalesce(p_redirect, 'https://claude.ai/api/mcp/auth_callback'), pg_temp.chal('v-' || p_name),
    'https://mcp.example.test/mcp', p_scopes, 'state-' || p_name, pg_temp.h('handle-' || p_name));
  if began->>'outcome' <> 'accepted' then
    raise exception 'begin failed: %', began;
  end if;
  issued := private.issue_mcp_authorization_code(pg_temp.h('handle-' || p_name), p_company, p_connection,
    pg_temp.h('code-' || p_name));
  if issued->>'outcome' <> 'issued' then
    raise exception 'issue failed: %', issued;
  end if;
  return (issued->>'grantId')::uuid;
end
$fn$;
create function pg_temp.xchg(p_name text, p_client text, p_redirect text default null,
  p_verifier text default null, p_resource text default null) returns jsonb language sql as $fn$
  select private.exchange_mcp_authorization_code(pg_temp.h('code-' || p_name), p_client,
    coalesce(p_redirect, 'https://claude.ai/api/mcp/auth_callback'),
    pg_temp.chal(coalesce(p_verifier, 'v-' || p_name)),
    coalesce(p_resource, 'https://mcp.example.test/mcp'),
    pg_temp.h('a-' || p_name), pg_temp.h('r-' || p_name), pg_temp.c(90));
$fn$;
create function pg_temp.rfsh(p_old text, p_client text, p_new text, p_resource text default null,
  p_scopes text[] default null) returns jsonb language sql as $fn$
  select private.refresh_mcp_token(pg_temp.h('r-' || p_old), p_client, p_resource, p_scopes,
    pg_temp.h('a-' || p_new), pg_temp.h('r-' || p_new), pg_temp.c(91));
$fn$;
create function pg_temp.authn(p_access text, p_resource text default 'https://mcp.example.test/mcp')
returns jsonb language sql as $fn$
  select private.authenticate_mcp_token(pg_temp.h('a-' || p_access), p_resource);
$fn$;

do $grant_helpers$
declare helper regprocedure;
begin
  for helper in select proc.oid::regprocedure from pg_catalog.pg_proc as proc
    where proc.pronamespace = pg_catalog.pg_my_temp_schema()
      and not pg_catalog.has_function_privilege('provena_worker', proc.oid, 'execute') loop
    execute pg_catalog.format('grant execute on function %s to public', helper);
  end loop;
end
$grant_helpers$;

-- Register.
set local role provena_worker;
insert into k select 'd1', private.register_mcp_oauth_client('dynamic', null, 'Claude',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('d1'));
insert into k select 'd1-again', private.register_mcp_oauth_client('dynamic', null, 'Claude',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('d1'));
insert into k select 'd2', private.register_mcp_oauth_client('dynamic', null, null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('d2'));
insert into k select 'c1', private.register_mcp_oauth_client('cimd',
  'https://claude.ai/oauth/claude-code-client-metadata', 'Claude Code',
  '["http://localhost/callback", "http://127.0.0.1/callback"]'::jsonb, pg_temp.h('c1'));
set local role provena_migrator;

select is((select v->>'outcome' from k where name = 'd1'), 'registered', 'a dynamic client is registered');
select ok((select (v->>'clientId') ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  from k where name = 'd1'), 'a dynamic client gets a generated uuid client id');
select is((select pg_catalog.jsonb_build_object('kind', v->>'kind', 'name', v->>'clientName',
    'redirects', v->'redirectUris') from k where name = 'd1'),
  pg_catalog.jsonb_build_object('kind', 'dynamic', 'name', 'Claude',
    'redirects', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb),
  'the registration echoes its kind, name and redirects');
select is((select v->>'clientId' from k where name = 'd1-again'), (select v->>'clientId' from k where name = 'd1'),
  'an identical registration returns the same client id');
select isnt((select v->>'clientId' from k where name = 'd2'), (select v->>'clientId' from k where name = 'd1'),
  'a different checksum gives a new client');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_clients where kind = 'dynamic'), 2,
  'two distinct dynamic registrations are two rows');
select is((select v->>'clientName' from k where name = 'd2'), null, 'a client may have no name');
select is((select v->>'clientId' from k where name = 'c1'), 'https://claude.ai/oauth/claude-code-client-metadata',
  'a metadata document client keeps its URL as its client id');
select ok((select metadata_fetched_at is not null from app.mcp_oauth_clients
  where client_id = 'https://claude.ai/oauth/claude-code-client-metadata'),
  'a metadata document client records its fetch time');

update app.mcp_oauth_clients set metadata_fetched_at = metadata_fetched_at - interval '2 days'
where kind = 'cimd';
set local role provena_worker;
insert into k select 'c1-again', private.register_mcp_oauth_client('cimd',
  'https://claude.ai/oauth/claude-code-client-metadata', 'Claude Code',
  '["http://localhost/callback", "http://127.0.0.1/callback", "https://claude.ai/api/mcp/auth_callback"]'::jsonb,
  pg_temp.h('c1-changed'));
set local role provena_migrator;
select is((select pg_catalog.jsonb_array_length(redirect_uris_json) from app.mcp_oauth_clients
  where kind = 'cimd'), 3, 'a new fetch of a metadata document replaces the redirect list');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_clients where kind = 'cimd'), 1,
  'a repeat fetch updates the same client row');
select ok((select metadata_fetched_at > pg_catalog.transaction_timestamp() - interval '1 hour'
  from app.mcp_oauth_clients where kind = 'cimd'), 'a repeat fetch bumps the fetch time');
select is((select metadata_checksum from app.mcp_oauth_clients where kind = 'cimd'), pg_temp.h('c1-changed'),
  'a repeat fetch stores the new checksum');
update app.mcp_oauth_clients set redirect_uris_json = '["http://localhost/callback", "http://127.0.0.1/callback"]'::jsonb
where kind = 'cimd';

set local role provena_worker;
select is(private.register_mcp_oauth_client('dynamic', 'https://x.example.test/meta', null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r1'))->>'outcome', 'invalid_request',
  'a dynamic client takes no client id from the caller');
select is(private.register_mcp_oauth_client('dynamic', null, null, '[]'::jsonb, pg_temp.h('r2'))->>'outcome',
  'invalid_request', 'no redirect URIs are refused');
select is(private.register_mcp_oauth_client('dynamic', null, null,
  (select pg_catalog.jsonb_agg('https://claude.ai/cb/' || i) from pg_catalog.generate_series(1, 11) as i),
  pg_temp.h('r3'))->>'outcome', 'invalid_request', 'eleven redirect URIs are refused');
select is(private.register_mcp_oauth_client('dynamic', null, null, '["http://evil.example/cb"]'::jsonb,
  pg_temp.h('r4'))->>'outcome', 'invalid_request', 'a redirect URI of a bad shape is refused');
select is(private.register_mcp_oauth_client('dynamic', null, null, '"https://claude.ai/cb"'::jsonb,
  pg_temp.h('r5'))->>'outcome', 'invalid_request', 'a redirect scalar is refused');
select is(private.register_mcp_oauth_client('dynamic', null, null, null, pg_temp.h('r6'))->>'outcome',
  'invalid_request', 'a missing redirect list is refused');
select is(private.register_mcp_oauth_client('weird', null, null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r7'))->>'outcome', 'invalid_request',
  'an unknown kind is refused');
select is(private.register_mcp_oauth_client(null, null, null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r8'))->>'outcome', 'invalid_request',
  'a missing kind is refused');
select is(private.register_mcp_oauth_client('dynamic', null, null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, 'nope')->>'outcome', 'invalid_request',
  'a malformed checksum is refused');
select is(private.register_mcp_oauth_client('dynamic', null, E'Bad\nName',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r9'))->>'outcome', 'invalid_request',
  'a name with a control character is refused');
select is(private.register_mcp_oauth_client('dynamic', null, pg_catalog.repeat('n', 101),
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r10'))->>'outcome', 'invalid_request',
  'a name over 100 characters is refused');
select is(private.register_mcp_oauth_client('dynamic', null, ' Padded',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r11'))->>'outcome', 'invalid_request',
  'an untrimmed name is refused');
select is(private.register_mcp_oauth_client('cimd', 'http://claude.ai/oauth/meta', null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r12'))->>'outcome', 'invalid_request',
  'a metadata document client id must be https');
select is(private.register_mcp_oauth_client('cimd', 'https://claude.ai/oauth/meta?x=1', null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r13'))->>'outcome', 'invalid_request',
  'a metadata document client id has no query');
select is(private.register_mcp_oauth_client('cimd', 'https://claude.ai/', null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r14'))->>'outcome', 'invalid_request',
  'a metadata document client id has a path');
select is(private.register_mcp_oauth_client('cimd', null, null,
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('r15'))->>'outcome', 'invalid_request',
  'a metadata document client needs its URL');
select is(private.register_mcp_oauth_client('dynamic', null, 'Other name',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('d1'))->>'outcome', 'invalid_request',
  'a checksum that matches a client with different metadata is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_clients), 3,
  'no refused registration wrote a row');

-- Load.
set local role provena_worker;
insert into k select 'load-c1', private.load_mcp_oauth_client('https://claude.ai/oauth/claude-code-client-metadata');
insert into k select 'load-d1', private.load_mcp_oauth_client(pg_temp.cid('d1'));
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'kind', v->>'kind',
    'fetched', v->>'metadataFetchedAt' is not null, 'redirects', v->'redirectUris') from k where name = 'load-c1'),
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'kind', 'cimd', 'fetched', true,
    'redirects', '["http://localhost/callback", "http://127.0.0.1/callback"]'::jsonb),
  'a stored metadata document client loads with its fetch time');
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'fetched', v->'metadataFetchedAt')
  from k where name = 'load-d1'), pg_catalog.jsonb_build_object('outcome', 'loaded', 'fetched', null),
  'a dynamic client loads with no fetch time');
select is((select pg_catalog.array_agg(key order by key) from k, pg_catalog.jsonb_object_keys(v) as key
  where name = 'load-d1'), array['clientId','clientName','kind','metadataFetchedAt','outcome','redirectUris'],
  'the load result has exactly the documented keys');
set local role provena_worker;
select is(private.load_mcp_oauth_client('https://unknown.example.test/meta')->>'outcome', 'not_found',
  'an unknown client is not found');
select is(private.load_mcp_oauth_client(null)->>'outcome', 'not_found', 'a null client id is not found');
set local role provena_migrator;

-- Begin.
set local role provena_worker;
select is(private.begin_mcp_authorization('https://unknown.example.test/meta',
  'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('b'), 'https://mcp.example.test/mcp',
  array['context:write'], 's', pg_temp.h('begin-unknown'))->>'outcome', 'unknown_client', 'an unknown client is refused');
select is(pg_temp.req('b-other', pg_temp.cid('d1'), 'https://claude.ai/other')->>'outcome', 'invalid_request',
  'a redirect URI the client did not register is refused');
select is(pg_temp.req('b-slash', pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback/')->>'outcome',
  'invalid_request', 'a registered redirect with a trailing slash is refused');
select is(pg_temp.req('b-query', pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback?x=1')->>'outcome',
  'invalid_request', 'a registered redirect with a query is refused');
select is(pg_temp.req('b-port', pg_temp.cid('d1'), 'https://claude.ai:8443/api/mcp/auth_callback')->>'outcome',
  'invalid_request', 'an https redirect on another port is refused');
select is(pg_temp.req('b-lb1', pg_temp.cid('c1'), 'http://localhost:53682/callback')->>'outcome', 'accepted',
  'a loopback redirect on any port is accepted');
select is(pg_temp.req('b-lb2', pg_temp.cid('c1'), 'http://127.0.0.1:9/callback')->>'outcome', 'accepted',
  'an IPv4 loopback redirect on another port is accepted');
select is(pg_temp.req('b-lb3', pg_temp.cid('c1'), 'http://localhost/callback')->>'outcome', 'accepted',
  'the portless loopback redirect is accepted');
select is(pg_temp.req('b-lb4', pg_temp.cid('c1'), 'http://localhost.evil.com:53682/callback')->>'outcome',
  'invalid_request', 'a look-alike loopback host is refused');
select is(pg_temp.req('b-lb5', pg_temp.cid('c1'), 'http://localhost:53682/other')->>'outcome', 'invalid_request',
  'a different loopback path is refused');
select is(pg_temp.req('b-lb6', pg_temp.cid('c1'), 'http://[::1]:5/callback')->>'outcome', 'invalid_request',
  'a loopback host the client did not register is refused');
select is(pg_temp.req('b-lb7', pg_temp.cid('c1'), 'https://localhost:5/callback')->>'outcome', 'invalid_request',
  'https on loopback is refused');
select is(pg_temp.req('b-lb8', pg_temp.cid('c1'), 'http://localhost:53682/callback?x=1')->>'outcome',
  'invalid_request', 'a loopback redirect with a query is refused');
select is(pg_temp.req('b-lb9', pg_temp.cid('c1'), 'https://claude.ai/api/mcp/auth_callback')->>'outcome',
  'invalid_request', 'a client that registered only loopback cannot use an https redirect');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('b'), 'https://mcp.example.test/mcp', array['offline_access'], 's', pg_temp.h('b-s1'))->>'outcome',
  'invalid_request', 'scopes without context:write are refused');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('b'), 'https://mcp.example.test/mcp', array['offline_access', 'context:write'], 's', pg_temp.h('b-s2'))->>'outcome',
  'invalid_request', 'scopes in a non-canonical order are refused');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('b'), 'https://mcp.example.test/mcp', null, 's', pg_temp.h('b-s3'))->>'outcome',
  'invalid_request', 'missing scopes are refused');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  'short', 'https://mcp.example.test/mcp', array['context:write'], 's', pg_temp.h('b-c1'))->>'outcome',
  'invalid_request', 'a malformed challenge is refused');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('b'), 'https://mcp.example.test/mcp', array['context:write'], '', pg_temp.h('b-st1'))->>'outcome',
  'invalid_request', 'an empty state is refused');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('b'), 'https://mcp.example.test/mcp', array['context:write'], E'a\nb', pg_temp.h('b-st2'))->>'outcome',
  'invalid_request', 'a state with a newline is refused');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('b'), '', array['context:write'], 's', pg_temp.h('b-r1'))->>'outcome',
  'invalid_request', 'an empty resource is refused');
select is(private.begin_mcp_authorization(pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('b'), 'https://mcp.example.test/mcp', array['context:write'], 's', 'handle')->>'outcome',
  'invalid_request', 'a raw handle instead of its hash is refused');
select is((pg_temp.req('b-ok', pg_temp.cid('c1'), 'http://localhost:53682/callback')->>'expiresAt')::timestamptz,
  pg_catalog.transaction_timestamp() + interval '10 minutes', 'an accepted request lives ten minutes');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('redirect', redirect_uri, 'state', state,
    'scopes', scopes, 'resource', resource, 'challenge', code_challenge,
    'consumed', consumed_at is not null, 'tenMinutes', expires_at = created_at + interval '10 minutes')
  from app.mcp_oauth_authorization_requests where handle_hash = pg_temp.h('handle-b-ok')),
  pg_catalog.jsonb_build_object('redirect', 'http://localhost:53682/callback', 'state', 'state-b-ok',
    'scopes', array['context:write', 'offline_access'], 'resource', 'https://mcp.example.test/mcp',
    'challenge', pg_temp.chal('v-b-ok'), 'consumed', false, 'tenMinutes', true),
  'the stored request keeps the loopback port and the exact values, unconsumed');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_authorization_requests
  where handle_hash = 'handle-b-ok'), 0, 'the raw handle is never stored');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_authorization_requests), 4,
  'only the four accepted requests were stored');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_authorization_requests
  where handle_hash !~ '^[a-f0-9]{64}$'), 0, 'every stored handle is a SHA-256 hex digest');

select pg_temp.mkconn(pg_temp.c(31), pg_temp.c(21), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(32), pg_temp.c(22), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(34), pg_temp.c(24), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(35), pg_temp.c(25), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
-- Revoking a grant ends its connection, so each grant a case revokes has a connection of its own and
-- the cases that follow still find their connections active.
select pg_temp.mkconn(pg_temp.c(36), pg_temp.c(21), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(37), pg_temp.c(21), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(38), pg_temp.c(21), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(39), pg_temp.c(21), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(40), pg_temp.c(21), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));
select pg_temp.mkconn(pg_temp.c(41), pg_temp.c(22), (select id from app.mcp_oauth_clients where client_id = pg_temp.cid('d1')));

-- Issue helper.
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-nope'), pg_temp.c(21), pg_temp.c(31), pg_temp.h('code-x'))->>'outcome',
  'unavailable', 'an unknown handle is unavailable');
select is(private.issue_mcp_authorization_code('nope', pg_temp.c(21), pg_temp.c(31), pg_temp.h('code-x'))->>'outcome',
  'invalid_request', 'a malformed handle hash is refused');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-b-ok'), pg_temp.c(21), pg_temp.c(31), 'nope')->>'outcome',
  'invalid_request', 'a malformed code hash is refused');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-b-ok'), null, pg_temp.c(31), pg_temp.h('code-x'))->>'outcome',
  'invalid_request', 'a missing Company is refused');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-b-ok'), pg_temp.c(21), null, pg_temp.h('code-x'))->>'outcome',
  'invalid_request', 'a missing connection is refused');

select is(pg_temp.req('iss1', pg_temp.cid('d1'))->>'outcome', 'accepted', 'a request to issue against is stored');
select is((private.issue_mcp_authorization_code(pg_temp.h('handle-iss1'), pg_temp.c(21), pg_temp.c(31), pg_temp.h('code-iss1'))
  - 'grantId' - 'codeExpiresAt'), pg_catalog.jsonb_build_object('outcome', 'issued',
  'redirectUri', 'https://claude.ai/api/mcp/auth_callback', 'state', 'state-iss1'),
  'issuing returns the redirect URI and the state to echo');
select is((select pg_catalog.jsonb_build_object('company', company_id, 'connection', connection_id,
    'code', code_hash, 'redirect', redirect_uri, 'challenge', code_challenge, 'resource', resource,
    'scopes', scopes, 'fiveMinutes', code_expires_at = created_at + interval '5 minutes',
    'consumed', code_consumed_at is not null, 'revoked', revoked_at is not null)
  from app.mcp_oauth_grants where code_hash = pg_temp.h('code-iss1')),
  pg_catalog.jsonb_build_object('company', pg_temp.c(21), 'connection', pg_temp.c(31),
    'code', pg_temp.h('code-iss1'), 'redirect', 'https://claude.ai/api/mcp/auth_callback',
    'challenge', pg_temp.chal('v-iss1'), 'resource', 'https://mcp.example.test/mcp',
    'scopes', array['context:write', 'offline_access'], 'fiveMinutes', true,
    'consumed', false, 'revoked', false),
  'the grant is bound to its Company and connection and copies the request');
select ok((select consumed_at is not null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.h('handle-iss1')), 'issuing consumes the authorize request');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-iss1'), pg_temp.c(21), pg_temp.c(31), pg_temp.h('code-iss1b'))->>'outcome',
  'unavailable', 'a request cannot issue a second code');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants
  where authorization_request_id = (select id from app.mcp_oauth_authorization_requests
    where handle_hash = pg_temp.h('handle-iss1'))), 1, 'a second use created no second grant');

select is(pg_temp.req('iss2', pg_temp.cid('d1'))->>'outcome', 'accepted', 'a second request is stored');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-iss2'), pg_temp.c(23), pg_temp.c(31), pg_temp.h('code-iss2'))->>'outcome',
  'unavailable', 'an archived Company is unavailable');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-iss2'), pg_temp.c(999), pg_temp.c(31), pg_temp.h('code-iss2'))->>'outcome',
  'unavailable', 'an unknown Company is unavailable');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.h('handle-iss2')), 'an unavailable Company leaves the request unconsumed');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-iss2'), pg_temp.c(21), pg_temp.c(31), pg_temp.h('code-iss2'))->>'outcome',
  'issued', 'the same request issues for an active Company');

select is(pg_temp.req('iss3', pg_temp.cid('d1'))->>'outcome', 'accepted', 'a third request is stored');
update app.mcp_oauth_authorization_requests
set created_at = created_at - interval '11 minutes', expires_at = expires_at - interval '11 minutes'
where handle_hash = pg_temp.h('handle-iss3');
select is(private.issue_mcp_authorization_code(pg_temp.h('handle-iss3'), pg_temp.c(21), pg_temp.c(31), pg_temp.h('code-iss3'))->>'outcome',
  'unavailable', 'an expired request is unavailable');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants where code_hash = pg_temp.h('code-iss3')), 0,
  'an expired request created no grant');

-- Exchange.
insert into k select 'grant-ex1', pg_catalog.to_jsonb(pg_temp.mkgrant('ex1', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(36)));
insert into k select 'grant-ex2', pg_catalog.to_jsonb(pg_temp.mkgrant('ex2', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31)));
insert into k select 'grant-ex3', pg_catalog.to_jsonb(pg_temp.mkgrant('ex3', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(37)));
insert into k select 'grant-ex4', pg_catalog.to_jsonb(pg_temp.mkgrant('ex4', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31)));
insert into k select 'grant-ex5', pg_catalog.to_jsonb(pg_temp.mkgrant('ex5', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31)));
insert into k select 'grant-ex6', pg_catalog.to_jsonb(pg_temp.mkgrant('ex6', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31)));
insert into k select 'grant-ex7', pg_catalog.to_jsonb(pg_temp.mkgrant('ex7', pg_temp.cid('d1'), pg_temp.c(24), pg_temp.c(34)));
insert into k select 'grant-ex8', pg_catalog.to_jsonb(pg_temp.mkgrant('ex8', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31)));
insert into k select 'grant-ex9', pg_catalog.to_jsonb(pg_temp.mkgrant('ex9', pg_temp.cid('c1'), pg_temp.c(21), pg_temp.c(31), 'http://localhost:53682/callback'));
insert into k select 'grant-ex10', pg_catalog.to_jsonb(pg_temp.mkgrant('ex10', pg_temp.cid('c1'), pg_temp.c(21), pg_temp.c(31), 'http://localhost:53682/callback'));

set local role provena_worker;
insert into k select 'ex1', pg_temp.xchg('ex1', pg_temp.cid('d1'));
insert into k select 'ex1-replay', pg_temp.xchg('ex1', pg_temp.cid('d1'));
set local role provena_migrator;
select is((select v - 'accessExpiresAt' - 'refreshExpiresAt' from k where name = 'ex1'),
  pg_catalog.jsonb_build_object('outcome', 'issued', 'scope', 'context:write offline_access'),
  'the right code, verifier, client, redirect and resource issue tokens');
select is((select pg_catalog.array_agg(key order by key) from k, pg_catalog.jsonb_object_keys(v) as key where name = 'ex1'),
  array['accessExpiresAt','outcome','refreshExpiresAt','scope'], 'the issued result has exactly the documented keys');
select is((select pg_catalog.jsonb_build_object('access', access_hash, 'refresh', refresh_hash,
    'oneHour', access_expires_at = issued_at + interval '1 hour',
    'sixtyDays', refresh_expires_at = issued_at + interval '60 days',
    'initial', rotated_from_id is null, 'refreshed', refreshed_at is not null)
  from app.mcp_oauth_tokens where access_hash = pg_temp.h('a-ex1')),
  pg_catalog.jsonb_build_object('access', pg_temp.h('a-ex1'), 'refresh', pg_temp.h('r-ex1'),
    'oneHour', true, 'sixtyDays', true, 'initial', true, 'refreshed', false),
  'the token row holds only hashes, a one-hour access life and a 60-day refresh life');
select ok((select (v->>'accessExpiresAt')::timestamptz = pg_catalog.transaction_timestamp() + interval '1 hour'
    and (v->>'refreshExpiresAt')::timestamptz = pg_catalog.transaction_timestamp() + interval '60 days'
  from k where name = 'ex1'), 'the result reports the same expiries');
select is((select v->>'outcome' from k where name = 'ex1-replay'), 'invalid_grant', 'a second exchange of the code is refused');
select is((select pg_catalog.jsonb_build_object('reason', revoke_reason, 'revoked', revoked_at is not null,
    'consumed', code_consumed_at is not null)
  from app.mcp_oauth_grants where code_hash = pg_temp.h('code-ex1')),
  pg_catalog.jsonb_build_object('reason', 'authorization_code_reuse', 'revoked', true, 'consumed', true),
  'reusing a code revokes the grant');
select is(pg_temp.authn('ex1')->>'outcome', 'unauthenticated', 'the first access token no longer authenticates after code reuse');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_tokens
  where grant_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-ex1'))), 1,
  'code reuse issued no second token pair');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'resource', resource_type,
    'after', after_json, 'member', member_id, 'correlation', correlation_id)
  from app.audit_events where action = 'mcp_oauth.grant_revoked'
    and resource_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-ex1'))),
  pg_catalog.jsonb_build_object('actor', 'system', 'resource', 'mcp_oauth_grant',
    'after', pg_catalog.jsonb_build_object('reason', 'authorization_code_reuse', 'companyId', pg_temp.c(21)),
    'member', null, 'correlation', pg_temp.c(90)),
  'the revocation audit row is a system row holding only the reason and the Company id');
select is((select pg_catalog.jsonb_build_object('status', status, 'reason', end_reason, 'ended', ended_at is not null,
    'member', ended_by_member_id, 'lock', lock_version)
  from app.client_connections where id = pg_temp.c(36)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'authorization_code_reuse', 'ended', true,
    'member', null, 'lock', 1),
  'reusing a code ends the grant''s connection with the same reason, once');

update app.mcp_oauth_grants
set created_at = created_at - interval '6 minutes', code_expires_at = code_expires_at - interval '6 minutes'
where code_hash = pg_temp.h('code-ex2');
update app.mcp_oauth_grants set revoked_at = pg_catalog.now(), revoke_reason = 'client_revocation'
where code_hash = pg_temp.h('code-ex8');
update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.c(24);

set local role provena_worker;
insert into k select 'ex2', pg_temp.xchg('ex2', pg_temp.cid('d1'));
insert into k select 'ex3', pg_temp.xchg('ex3', pg_temp.cid('d1'), p_verifier => 'not-the-verifier');
insert into k select 'ex4', pg_temp.xchg('ex4', pg_temp.cid('d2'));
insert into k select 'ex5', pg_temp.xchg('ex5', pg_temp.cid('d1'), p_redirect => 'https://claude.ai/api/mcp/other');
insert into k select 'ex6', pg_temp.xchg('ex6', pg_temp.cid('d1'), p_resource => 'https://mcp.example.test/other');
insert into k select 'ex7', pg_temp.xchg('ex7', pg_temp.cid('d1'));
insert into k select 'ex8', pg_temp.xchg('ex8', pg_temp.cid('d1'));
insert into k select 'ex9', pg_temp.xchg('ex9', pg_temp.cid('c1'), 'http://localhost:53682/callback');
insert into k select 'ex10', pg_temp.xchg('ex10', pg_temp.cid('c1'), 'http://localhost:53683/callback');
set local role provena_migrator;

select is((select v->>'outcome' from k where name = 'ex2'), 'invalid_grant', 'an expired code is refused');
select is((select pg_catalog.jsonb_build_object('consumed', code_consumed_at is not null, 'revoked', revoked_at is not null)
  from app.mcp_oauth_grants where code_hash = pg_temp.h('code-ex2')),
  pg_catalog.jsonb_build_object('consumed', false, 'revoked', false), 'an expired code is neither consumed nor revoked');
select is((select v->>'outcome' from k where name = 'ex3'), 'invalid_grant', 'a wrong verifier is refused');
select is((select v->>'outcome' from k where name = 'ex4'), 'invalid_grant', 'another client''s exchange is refused');
select is((select v->>'outcome' from k where name = 'ex5'), 'invalid_grant', 'a different redirect URI is refused');
select is((select v->>'outcome' from k where name = 'ex6'), 'invalid_grant', 'a different resource is refused');
select is((select v->>'outcome' from k where name = 'ex7'), 'invalid_grant', 'an archived Company is refused');
select is((select v->>'outcome' from k where name = 'ex8'), 'invalid_grant', 'a revoked grant is refused');
select is((select v->>'outcome' from k where name = 'ex9'), 'issued', 'a loopback exchange with the authorized redirect is accepted');
select is((select v->>'outcome' from k where name = 'ex10'), 'invalid_grant', 'a loopback exchange on another port is refused');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants
  where code_hash in (pg_temp.h('code-ex3'), pg_temp.h('code-ex4'), pg_temp.h('code-ex5'),
    pg_temp.h('code-ex6'), pg_temp.h('code-ex7'), pg_temp.h('code-ex10'))
    and code_consumed_at is not null and revoked_at is null), 6,
  'each mismatch burns the code without revoking the grant');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_tokens
  where access_hash in (pg_temp.h('a-ex2'), pg_temp.h('a-ex3'), pg_temp.h('a-ex4'), pg_temp.h('a-ex5'),
    pg_temp.h('a-ex6'), pg_temp.h('a-ex7'), pg_temp.h('a-ex8'), pg_temp.h('a-ex10'))), 0,
  'no refused exchange issued a token');
set local role provena_worker;
select is(pg_temp.xchg('ex3', pg_temp.cid('d1'))->>'outcome', 'invalid_grant',
  'the correct values cannot redeem a code a mismatch already burned');
set local role provena_migrator;
select is((select revoke_reason from app.mcp_oauth_grants where code_hash = pg_temp.h('code-ex3')),
  'authorization_code_reuse', 'retrying a burned code revokes the grant');
select is((select pg_catalog.jsonb_build_object('status', status, 'reason', end_reason, 'lock', lock_version)
  from app.client_connections where id = pg_temp.c(37)),
  pg_catalog.jsonb_build_object('status', 'active', 'reason', null, 'lock', 0),
  'retrying a burned code leaves the connection active, because that grant never issued tokens');

set local role provena_worker;
select is(pg_temp.xchg('ex-nobody', 'https://unknown.example.test/meta')->>'outcome', 'invalid_client',
  'an unknown client is refused as invalid_client');
select is(pg_temp.xchg('ex-nobody', pg_temp.cid('d1'))->>'outcome', 'invalid_grant', 'an unknown code is refused');
select is(private.exchange_mcp_authorization_code('nope', pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('x'), 'https://mcp.example.test/mcp', pg_temp.h('a'), pg_temp.h('r'), pg_temp.c(90))->>'outcome',
  'invalid_request', 'a malformed code hash is refused');
select is(private.exchange_mcp_authorization_code(pg_temp.h('code-ex1'), pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  'short', 'https://mcp.example.test/mcp', pg_temp.h('a'), pg_temp.h('r'), pg_temp.c(90))->>'outcome',
  'invalid_request', 'a malformed challenge is refused');
select is(private.exchange_mcp_authorization_code(pg_temp.h('code-ex1'), pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('x'), 'https://mcp.example.test/mcp', pg_temp.h('same'), pg_temp.h('same'), pg_temp.c(90))->>'outcome',
  'invalid_request', 'the same hash for both tokens is refused');
select is(private.exchange_mcp_authorization_code(pg_temp.h('code-ex1'), pg_temp.cid('d1'), 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('x'), 'https://mcp.example.test/mcp', pg_temp.h('a'), pg_temp.h('r'), null)->>'outcome',
  'invalid_request', 'a missing correlation id is refused');
select is(private.exchange_mcp_authorization_code(pg_temp.h('code-ex1'), null, 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('x'), 'https://mcp.example.test/mcp', pg_temp.h('a'), pg_temp.h('r'), pg_temp.c(90))->>'outcome',
  'invalid_request', 'a missing client id is refused');
set local role provena_migrator;

-- Refresh.
insert into k select 'grant-rf1', pg_catalog.to_jsonb(pg_temp.mkgrant('rf1', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(38)));
insert into k select 'grant-rf2', pg_catalog.to_jsonb(pg_temp.mkgrant('rf2', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31), null, array['context:write']));
insert into k select 'grant-rf3', pg_catalog.to_jsonb(pg_temp.mkgrant('rf3', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31)));
insert into k select 'grant-rf4', pg_catalog.to_jsonb(pg_temp.mkgrant('rf4', pg_temp.cid('d1'), pg_temp.c(25), pg_temp.c(35)));
set local role provena_worker;
insert into k select 'rf1', pg_temp.xchg('rf1', pg_temp.cid('d1'));
insert into k select 'rf2', pg_temp.xchg('rf2', pg_temp.cid('d1'));
insert into k select 'rf3', pg_temp.xchg('rf3', pg_temp.cid('d1'));
insert into k select 'rf4', pg_temp.xchg('rf4', pg_temp.cid('d1'));
set local role provena_migrator;
select is((select pg_catalog.array_agg(v->>'outcome' order by name) from k where name in ('rf1', 'rf2', 'rf3', 'rf4')),
  array['issued', 'issued', 'issued', 'issued'], 'four grants exchanged for tokens');

set local role provena_worker;
select is(pg_temp.rfsh('rf1', pg_temp.cid('d2'), 'rf1x')->>'outcome', 'invalid_grant', 'another client cannot refresh the token');
select is(pg_temp.rfsh('rf1', pg_temp.cid('d1'), 'rf1x', 'https://mcp.example.test/other')->>'outcome', 'invalid_grant',
  'a different resource is refused');
select is(pg_temp.rfsh('rf1', 'https://unknown.example.test/meta', 'rf1x')->>'outcome', 'invalid_client',
  'an unknown client is refused as invalid_client');
select is(pg_temp.rfsh('rf-nobody', pg_temp.cid('d1'), 'rf1x')->>'outcome', 'invalid_grant', 'an unknown refresh token is refused');
select is(pg_temp.rfsh('rf1', pg_temp.cid('d1'), 'rf1x', null, array['admin'])->>'outcome', 'invalid_scope',
  'a scope the grant does not hold is refused');
select is(private.refresh_mcp_token('nope', pg_temp.cid('d1'), null, null, pg_temp.h('a'), pg_temp.h('r'), pg_temp.c(91))->>'outcome',
  'invalid_request', 'a malformed refresh hash is refused');
select is(private.refresh_mcp_token(pg_temp.h('r-rf1'), pg_temp.cid('d1'), null, null, pg_temp.h('same'), pg_temp.h('same'), pg_temp.c(91))->>'outcome',
  'invalid_request', 'the same hash for both new tokens is refused');
select is(private.refresh_mcp_token(pg_temp.h('r-rf1'), pg_temp.cid('d1'), null, null, pg_temp.h('a'), pg_temp.h('r'), null)->>'outcome',
  'invalid_request', 'a missing correlation id is refused');
select is(private.refresh_mcp_token(pg_temp.h('r-rf1'), null, null, null, pg_temp.h('a'), pg_temp.h('r'), pg_temp.c(91))->>'outcome',
  'invalid_request', 'a missing client id is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_tokens
  where grant_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rf1'))), 1,
  'no refused refresh wrote a token row');
select ok((select refreshed_at is null from app.mcp_oauth_tokens where access_hash = pg_temp.h('a-rf1')),
  'no refused refresh marked the token refreshed');
select ok((select revoked_at is null from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rf1')),
  'no refused refresh revoked the grant');

set local role provena_worker;
insert into k select 'rf1x', pg_temp.rfsh('rf1', pg_temp.cid('d1'), 'rf1x', 'https://mcp.example.test/mcp', array['context:write']);
insert into k select 'rf1y', pg_temp.rfsh('rf1x', pg_temp.cid('d1'), 'rf1y');
set local role provena_migrator;
select is((select v - 'accessExpiresAt' - 'refreshExpiresAt' from k where name = 'rf1x'),
  pg_catalog.jsonb_build_object('outcome', 'issued', 'scope', 'context:write offline_access'),
  'a refresh with the right client, resource and a narrower scope issues a new pair');
select is((select v->>'outcome' from k where name = 'rf1y'), 'issued', 'the rotated refresh token refreshes in turn');
select is((select pg_catalog.jsonb_build_object('refreshed', refreshed_at is not null)
  from app.mcp_oauth_tokens where access_hash = pg_temp.h('a-rf1')),
  pg_catalog.jsonb_build_object('refreshed', true), 'the old row is marked refreshed');
select is((select pg_catalog.jsonb_build_object('parent', child.rotated_from_id = old.id,
    'oneHour', child.access_expires_at = child.issued_at + interval '1 hour',
    'sixtyDays', child.refresh_expires_at = child.issued_at + interval '60 days',
    'access', child.access_hash, 'refresh', child.refresh_hash)
  from app.mcp_oauth_tokens child, app.mcp_oauth_tokens old
  where child.access_hash = pg_temp.h('a-rf1x') and old.access_hash = pg_temp.h('a-rf1')),
  pg_catalog.jsonb_build_object('parent', true, 'oneHour', true, 'sixtyDays', true,
    'access', pg_temp.h('a-rf1x'), 'refresh', pg_temp.h('r-rf1x')),
  'the new row points at its parent and starts fresh one-hour and 60-day lives');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_tokens
  where grant_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rf1'))), 3,
  'two rotations leave a chain of three rows');
select is(pg_temp.authn('rf1')->>'outcome', 'authenticated', 'the old access token still authenticates until it expires');
select is(pg_temp.authn('rf1x')->>'outcome', 'authenticated', 'the rotated access token authenticates');
select is(pg_temp.authn('rf1y')->>'outcome', 'authenticated', 'the newest access token authenticates');

set local role provena_worker;
insert into k select 'rf1-reuse', pg_temp.rfsh('rf1', pg_temp.cid('d1'), 'rf1z');
insert into k select 'rf1-after', pg_temp.rfsh('rf1y', pg_temp.cid('d1'), 'rf1w');
set local role provena_migrator;
select is((select v->>'outcome' from k where name = 'rf1-reuse'), 'invalid_grant', 'reusing a rotated refresh token is refused');
select is((select revoke_reason from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rf1')), 'refresh_token_reuse',
  'reusing a rotated refresh token revokes the whole grant');
select is((select v->>'outcome' from k where name = 'rf1-after'), 'invalid_grant',
  'the newest refresh token is dead once the grant is revoked');
select is((select pg_catalog.array_agg(pg_temp.authn(name)->>'outcome' order by name)
  from (values ('rf1'), ('rf1x'), ('rf1y')) as tokens(name)),
  array['unauthenticated', 'unauthenticated', 'unauthenticated'],
  'every access token of a reused grant fails authentication');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_tokens
  where grant_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rf1'))), 3,
  'the refused refreshes issued no further rows');
select is((select after_json from app.audit_events where action = 'mcp_oauth.grant_revoked'
    and resource_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rf1'))),
  pg_catalog.jsonb_build_object('reason', 'refresh_token_reuse', 'companyId', pg_temp.c(21)),
  'the reuse audit row holds the reason and the Company id only');
select is((select pg_catalog.jsonb_build_object('status', status, 'reason', end_reason, 'lock', lock_version)
  from app.client_connections where id = pg_temp.c(38)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'refresh_token_reuse', 'lock', 1),
  'reusing a refresh token ends the grant''s connection with the same reason, once');

set local role provena_worker;
insert into k select 'rf2-wide', pg_temp.rfsh('rf2', pg_temp.cid('d1'), 'rf2x', null, array['context:write', 'offline_access']);
set local role provena_migrator;
select is((select v->>'outcome' from k where name = 'rf2-wide'), 'invalid_scope', 'a scope wider than the grant is refused');
select ok((select refreshed_at is null from app.mcp_oauth_tokens where access_hash = pg_temp.h('a-rf2')),
  'a refused scope leaves the refresh token usable');
set local role provena_worker;
insert into k select 'rf2-ok', pg_temp.rfsh('rf2', pg_temp.cid('d1'), 'rf2x', null, array['context:write']);
set local role provena_migrator;
select is((select v->>'scope' from k where name = 'rf2-ok'), 'context:write', 'a grant of one scope refreshes with that scope');

update app.mcp_oauth_tokens
set issued_at = issued_at - interval '61 days', access_expires_at = access_expires_at - interval '61 days',
  refresh_expires_at = refresh_expires_at - interval '61 days'
where access_hash = pg_temp.h('a-rf3');
update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.c(25);
set local role provena_worker;
insert into k select 'rf3-late', pg_temp.rfsh('rf3', pg_temp.cid('d1'), 'rf3x');
insert into k select 'rf4-archived', pg_temp.rfsh('rf4', pg_temp.cid('d1'), 'rf4x');
set local role provena_migrator;
select is((select v->>'outcome' from k where name = 'rf3-late'), 'invalid_grant', 'an expired refresh token is refused');
select ok((select revoked_at is null from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rf3')),
  'an expired refresh token does not revoke the grant');
select is((select v->>'outcome' from k where name = 'rf4-archived'), 'invalid_grant',
  'a refresh for an archived Company is refused');
select is(pg_temp.authn('rf4')->>'outcome', 'unauthenticated', 'an access token of an archived Company is unauthenticated');

-- Authenticate and Company binding.
insert into k select 'grant-au1', pg_catalog.to_jsonb(pg_temp.mkgrant('au1', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(31)));
insert into k select 'grant-au2', pg_catalog.to_jsonb(pg_temp.mkgrant('au2', pg_temp.cid('d1'), pg_temp.c(22), pg_temp.c(32)));
set local role provena_worker;
insert into k select 'au1', pg_temp.xchg('au1', pg_temp.cid('d1'));
insert into k select 'au2', pg_temp.xchg('au2', pg_temp.cid('d1'));
insert into k select 'au1-auth', pg_temp.authn('au1');
insert into k select 'au2-auth', pg_temp.authn('au2');
set local role provena_migrator;
select is((select v - 'grantId' - 'accessExpiresAt' from k where name = 'au1-auth'),
  pg_catalog.jsonb_build_object('outcome', 'authenticated', 'connectionId', pg_temp.c(31),
    'companyId', pg_temp.c(21), 'scopes', array['context:write', 'offline_access']),
  'a token authenticates for its grant''s own connection and Company');
select is((select v - 'grantId' - 'accessExpiresAt' from k where name = 'au2-auth'),
  pg_catalog.jsonb_build_object('outcome', 'authenticated', 'connectionId', pg_temp.c(32),
    'companyId', pg_temp.c(22), 'scopes', array['context:write', 'offline_access']),
  'a token of another Company''s grant authenticates only for that Company');
select is((select v->>'grantId' from k where name = 'au1-auth')::uuid,
  (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-au1')), 'the result names the grant');
select is((select pg_catalog.array_agg(key order by key) from k, pg_catalog.jsonb_object_keys(v) as key
  where name = 'au1-auth'), array['accessExpiresAt','companyId','connectionId','grantId','outcome','scopes'],
  'the authenticated result has exactly the documented keys');
select ok((select (v->>'accessExpiresAt')::timestamptz = pg_catalog.transaction_timestamp() + interval '1 hour'
  from k where name = 'au1-auth'), 'the result reports the access expiry');
set local role provena_worker;
select is(pg_temp.authn('au1', 'https://mcp.example.test/mcp/')->>'outcome', 'unauthenticated', 'a resource with a trailing slash is refused');
select is(pg_temp.authn('au1', 'https://other.example.test/mcp')->>'outcome', 'unauthenticated', 'another resource is refused');
select is(pg_temp.authn('au1', 'https://MCP.example.test/mcp')->>'outcome', 'unauthenticated', 'the resource must match exactly');
select is(private.authenticate_mcp_token(pg_temp.h('a-au1'), null)->>'outcome', 'unauthenticated', 'no resource is unauthenticated');
select is(private.authenticate_mcp_token('nope', 'https://mcp.example.test/mcp')->>'outcome', 'unauthenticated',
  'a malformed hash is unauthenticated');
select is(private.authenticate_mcp_token(null, 'https://mcp.example.test/mcp')->>'outcome', 'unauthenticated',
  'a null hash is unauthenticated');
select is(pg_temp.authn('nobody')->>'outcome', 'unauthenticated', 'an unknown token is unauthenticated');
select is(private.authenticate_mcp_token(pg_temp.h('r-au1'), 'https://mcp.example.test/mcp')->>'outcome', 'unauthenticated',
  'a refresh token is not an access token');
set local role provena_migrator;
update app.mcp_oauth_tokens
set issued_at = issued_at - interval '2 hours', access_expires_at = access_expires_at - interval '2 hours',
  refresh_expires_at = refresh_expires_at - interval '2 hours'
where access_hash = pg_temp.h('a-au2');
select is(pg_temp.authn('au2')->>'outcome', 'unauthenticated', 'an expired access token is unauthenticated');
select is(pg_temp.authn('au1')->>'outcome', 'authenticated', 'another grant''s token is unaffected');
set local role provena_worker;
select is(pg_temp.rfsh('au2', pg_temp.cid('d1'), 'au2x')->>'outcome', 'issued',
  'an expired access token''s refresh token still refreshes');
set local role provena_migrator;
select is(pg_temp.authn('au2x')->>'outcome', 'authenticated', 'the refreshed access token authenticates');

-- Revoke.
insert into k select 'grant-rv1', pg_catalog.to_jsonb(pg_temp.mkgrant('rv1', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(39)));
insert into k select 'grant-rv2', pg_catalog.to_jsonb(pg_temp.mkgrant('rv2', pg_temp.cid('d1'), pg_temp.c(21), pg_temp.c(40)));
insert into k select 'grant-rv3', pg_catalog.to_jsonb(pg_temp.mkgrant('rv3', pg_temp.cid('d1'), pg_temp.c(22), pg_temp.c(32)));
insert into k select 'grant-rv4', pg_catalog.to_jsonb(pg_temp.mkgrant('rv4', pg_temp.cid('d1'), pg_temp.c(22), pg_temp.c(41)));
set local role provena_worker;
insert into k select 'rv1', pg_temp.xchg('rv1', pg_temp.cid('d1'));
insert into k select 'rv2', pg_temp.xchg('rv2', pg_temp.cid('d1'));
insert into k select 'rv3', pg_temp.xchg('rv3', pg_temp.cid('d1'));
insert into k select 'rv4', pg_temp.xchg('rv4', pg_temp.cid('d1'));
insert into k select 'rv1-by-access', private.revoke_mcp_grant(pg_temp.h('a-rv1'), null, pg_temp.c(92));
insert into k select 'rv1-again', private.revoke_mcp_grant(pg_temp.h('a-rv1'), null, pg_temp.c(92));
insert into k select 'rv2-by-refresh', private.revoke_mcp_grant(pg_temp.h('r-rv2'), pg_temp.cid('d1'), pg_temp.c(92));
insert into k select 'rv3-other-client', private.revoke_mcp_grant(pg_temp.h('a-rv3'), pg_temp.cid('d2'), pg_temp.c(92));
insert into k select 'rv3-other-refresh', private.revoke_mcp_grant(pg_temp.h('r-rv3'), pg_temp.cid('c1'), pg_temp.c(92));
insert into k select 'rv3-unknown-client', private.revoke_mcp_grant(pg_temp.h('r-rv3'), 'https://unknown.example.test/meta', pg_temp.c(92));
insert into k select 'unknown', private.revoke_mcp_grant(pg_temp.h('a-nobody'), null, pg_temp.c(92));
set local role provena_migrator;
select is((select pg_catalog.array_agg(v->>'outcome' order by name) from k
  where name in ('rv1-by-access', 'rv1-again', 'rv2-by-refresh')), array['revoked', 'revoked', 'revoked'],
  'either token revokes its grant, and revoking again is accepted');
select is((select pg_catalog.array_agg(v->>'outcome' order by name) from k
  where name in ('rv3-other-client', 'rv3-other-refresh', 'rv3-unknown-client', 'unknown')),
  array['ignored', 'ignored', 'ignored', 'ignored'],
  'another client''s token, an unknown client and an unknown token are all ignored');
select is((select pg_catalog.jsonb_build_object('rv1', g1.revoke_reason, 'rv2', g2.revoke_reason,
    'rv3', g3.revoked_at is null, 'rv4', g4.revoked_at is null)
  from app.mcp_oauth_grants g1, app.mcp_oauth_grants g2, app.mcp_oauth_grants g3, app.mcp_oauth_grants g4
  where g1.code_hash = pg_temp.h('code-rv1') and g2.code_hash = pg_temp.h('code-rv2')
    and g3.code_hash = pg_temp.h('code-rv3') and g4.code_hash = pg_temp.h('code-rv4')),
  pg_catalog.jsonb_build_object('rv1', 'client_revocation', 'rv2', 'client_revocation', 'rv3', true, 'rv4', true),
  'revocation ends only the presenting client''s grant and ignored requests change nothing');
select is((select pg_catalog.jsonb_build_object('rv1', c1.status || ':' || c1.end_reason || ':' || c1.lock_version,
    'rv2', c2.status || ':' || c2.end_reason || ':' || c2.lock_version,
    'rv3', c3.status, 'rv4', c4.status)
  from app.client_connections c1, app.client_connections c2, app.client_connections c3, app.client_connections c4
  where c1.id = pg_temp.c(39) and c2.id = pg_temp.c(40) and c3.id = pg_temp.c(32) and c4.id = pg_temp.c(41)),
  pg_catalog.jsonb_build_object('rv1', 'inactive:client_revocation:1', 'rv2', 'inactive:client_revocation:1',
    'rv3', 'active', 'rv4', 'active'),
  'a client revocation ends only the revoked grant''s connection, with the revocation reason');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'mcp_oauth.grant_revoked'
  and resource_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rv1'))), 1,
  'revoking twice writes one audit row');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'after', after_json, 'correlation', correlation_id)
  from app.audit_events where action = 'mcp_oauth.grant_revoked'
    and resource_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rv2'))),
  pg_catalog.jsonb_build_object('actor', 'system',
    'after', pg_catalog.jsonb_build_object('reason', 'client_revocation', 'companyId', pg_temp.c(21)),
    'correlation', pg_temp.c(92)),
  'a client revocation audit row holds the reason and the Company id only');
select is((select pg_catalog.array_agg(pg_temp.authn(name)->>'outcome' order by name)
  from (values ('rv1'), ('rv2'), ('rv3'), ('rv4')) as tokens(name)),
  array['unauthenticated', 'unauthenticated', 'authenticated', 'authenticated'],
  'revoked grants stop authenticating and the others keep working');
set local role provena_worker;
select is(pg_temp.rfsh('rv1', pg_temp.cid('d1'), 'rv1x')->>'outcome', 'invalid_grant', 'a revoked grant cannot refresh');
select is(private.revoke_mcp_grant('nope', null, pg_temp.c(92))->>'outcome', 'invalid_request', 'a malformed token hash is refused');
select is(private.revoke_mcp_grant(pg_temp.h('a-rv4'), null, null)->>'outcome', 'invalid_request', 'a missing correlation id is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'mcp_oauth.grant_revoked'
  and (after_json::text ~ '[a-f0-9]{64}' or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(after_json)) <> 2
    or not (after_json ?& array['reason', 'companyId']) or actor_kind <> 'system'
    or resource_type <> 'mcp_oauth_grant')), 0,
  'every revocation audit row is a system row of exactly a reason and a Company id');

-- Helper behavior that has no door.
select is(private.mcp_revoke_grant(null, 'client_revocation', pg_temp.c(93)), false, 'revoking no grant does nothing');
select is(private.mcp_revoke_grant((select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rv4')),
  'because', pg_temp.c(93)), false, 'an unknown reason does nothing');
create function pg_temp.member_revoke_message(p_code text) returns text language plpgsql as $fn$
begin
  perform private.mcp_revoke_grant((select id from app.mcp_oauth_grants where code_hash = pg_temp.h(p_code)),
    'member_disconnect', pg_temp.c(93));
  return 'accepted';
exception when others then
  return sqlerrm;
end
$fn$;
select is(pg_temp.member_revoke_message('code-rv4'),
  'member disconnect must end the connection before it revokes the grant',
  'a Member disconnect is refused while the connection is still active');
select is((select pg_catalog.jsonb_build_object('revoked', g.revoked_at is not null, 'status', c.status,
    'audit', (select pg_catalog.count(*)::integer from app.audit_events
      where action = 'mcp_oauth.grant_revoked' and resource_id = g.id))
  from app.mcp_oauth_grants g join app.client_connections c on c.id = g.connection_id
  where g.code_hash = pg_temp.h('code-rv4')),
  pg_catalog.jsonb_build_object('revoked', false, 'status', 'active', 'audit', 0),
  'the refused Member disconnect changed nothing');
update app.client_connections
set status = 'inactive', ended_at = pg_catalog.now(), end_reason = 'member_disconnect',
  ended_by_member_id = pg_temp.c(11), disconnect_reason = 'other'
where id = pg_temp.c(41);
select is(private.mcp_revoke_grant((select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rv4')),
  'member_disconnect', pg_temp.c(93)), true, 'a Member disconnect revokes a live grant once its connection has ended');
select is((select lock_version from app.client_connections where id = pg_temp.c(41)), 0::bigint,
  'the helper leaves a connection the Member door already ended as it was');
select is(private.mcp_revoke_grant((select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rv4')),
  'client_revocation', pg_temp.c(93)), false, 'a grant already revoked is not revoked again');
select is((select revoke_reason from app.mcp_oauth_grants where code_hash = pg_temp.h('code-rv4')), 'member_disconnect',
  'the first reason stands');
select is(pg_temp.authn('rv4')->>'outcome', 'unauthenticated', 'a disconnected grant stops authenticating');

-- Secrets at rest.
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants where code_hash !~ '^[a-f0-9]{64}$'), 0,
  'every stored code is a SHA-256 hex digest');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_tokens
  where access_hash !~ '^[a-f0-9]{64}$' or refresh_hash !~ '^[a-f0-9]{64}$'), 0,
  'every stored token is a SHA-256 hex digest');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants
  where code_hash like 'code-%' or code_hash like 'handle-%'), 0, 'no raw code is stored');

select * from finish();
rollback;
