-- Context requests: the fixed ask catalogue's tables, the three ways a request is queued (a client
-- connecting, a Member's doors and the sweep), per-connection results, expiry, and the three replaced doors.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36700000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;

-- One statement run and rolled back. The result is the violated constraint or index, the SQLSTATE when
-- none is named, or 'none' when it was accepted.
create function pg_temp.try_sql(p_statement text) returns text language plpgsql as $fn$
declare violated_name text; msg text;
begin
  execute p_statement;
  raise exception 'statement accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'statement accepted' then 'none' else coalesce(nullif(violated_name, ''), sqlstate) end;
end
$fn$;

create temp table r (name text primary key, v jsonb not null);
grant all on r to provena_web, provena_worker, provena_migrator;

-- The consent flow behind a connection made through the real accept door.
create function pg_temp.mkreq(p_name text) returns void language sql as $fn$
  insert into app.mcp_oauth_authorization_requests (handle_hash, oauth_client_id, redirect_uri,
    code_challenge, resource, scopes, state)
  values (pg_temp.hash('handle-' || p_name), pg_temp.c(101), 'https://claude.ai/api/mcp/auth_callback',
    pg_catalog.repeat('a', 43), 'https://mcp.example.test/mcp', array['context:write'], 'state-' || p_name);
$fn$;
create function pg_temp.mkinv(p_n integer, p_company uuid, p_email text) returns void language sql as $fn$
  insert into app.client_connect_invitations (id, company_id, contact_email, token_hash, status,
    created_by_member_id, correlation_id)
  values (pg_temp.c(200 + p_n), p_company, p_email, pg_temp.hash('invite-' || p_n), 'pending',
    pg_temp.c(11), pg_temp.c(900));
$fn$;
create function pg_temp.accept(p_req text, p_inv integer, p_sources text[]) returns jsonb language sql as $fn$
  select private.accept_client_connection(pg_temp.hash('handle-' || p_req), pg_temp.hash('invite-' || p_inv),
    'Pat Contact', 'Head of People', null, null, p_sources, pg_temp.hash('code-' || p_req), pg_temp.c(900));
$fn$;

-- A connection inserted directly: an accepted invitation, the connection and six source grant rows,
-- of which the groups named are granted.
create function pg_temp.mkconn(p_connection uuid, p_company uuid, p_name text, p_granted text[]) returns void
language sql as $fn$
  insert into app.client_connect_invitations (id, company_id, contact_email, token_hash, status,
    opened_at, accepted_at, created_by_member_id, correlation_id)
  values (p_connection, p_company, 'c' || pg_catalog.right(p_connection::text, 12) || '@example.test',
    pg_temp.hash(p_connection::text), 'accepted', pg_catalog.now(), pg_catalog.now(), pg_temp.c(11),
    pg_catalog.gen_random_uuid());
  insert into app.client_connections (id, company_id, invitation_id, oauth_client_id, contact_email,
    contact_name, contact_title, assistant, company_domain_mismatch, correlation_id)
  values (p_connection, p_company, p_connection, pg_temp.c(101),
    'c' || pg_catalog.right(p_connection::text, 12) || '@example.test',
    p_name, 'Fixture Title', 'claude', false, pg_catalog.gen_random_uuid());
  insert into app.client_connection_source_grants (connection_id, source_group, granted, changed_by_kind)
  select p_connection, every_group.source_group, every_group.source_group = any (p_granted), 'client'
  from (values ('slack'), ('google_drive'), ('gmail'), ('notion'), ('meeting_notes'), ('other_documents'))
    every_group(source_group);
$fn$;

-- The doors as the calling runtime, with the usual member and correlation filled in.
create function pg_temp.role_ctx(p_role uuid, p_member uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1))
returns jsonb language sql as $fn$
  select private.request_role_context(p_member, p_auth, p_role, pg_temp.c(901));
$fn$;
create function pg_temp.refresh(p_company uuid, p_role uuid default null, p_member uuid default pg_temp.c(11),
  p_auth uuid default pg_temp.c(1)) returns jsonb language sql as $fn$
  select private.request_context_refresh(p_member, p_auth, p_company, p_role, pg_temp.c(902));
$fn$;
create function pg_temp.load_asks(p_connection uuid, p_company uuid) returns jsonb language sql as $fn$
  select private.load_open_context_asks(p_connection, p_company);
$fn$;
create function pg_temp.sweep(p_limit integer) returns jsonb language sql as $fn$
  select private.sweep_context_requests(p_limit, pg_temp.c(903));
$fn$;

-- The ask of a request at a catalogue position, and a report of positions from..to with one outcome.
create function pg_temp.record(p_connection uuid, p_company uuid, p_request uuid, p_results jsonb)
returns jsonb language sql as $fn$
  select private.record_context_ask_results(p_connection, p_company, p_request, p_results, pg_temp.c(904));
$fn$;

-- The request of a kind and scope.
create function pg_temp.denied(p_statement text) returns text language plpgsql as $fn$
begin
  execute p_statement;
  return 'allowed';
exception when others then
  return sqlstate;
end
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261130133843'
  and minimum_runtime_revision = '20261130074140' and release_sha is null),
  'the context request revision is additive and keeps the runtime floor');

select has_function('private', 'context_ask_codes', array['text'], 'the code list exists');
select has_function('private', 'context_request_answerable', array['text', 'timestamp with time zone', 'timestamp with time zone', 'timestamp with time zone', 'timestamp with time zone'], 'the answerability rule exists');
select has_function('private', 'queue_context_request', array['uuid', 'uuid', 'text', 'text', 'uuid', 'uuid'], 'the one request writer exists');
select has_function('private', 'queue_initial_context_requests', array['uuid', 'text', 'uuid', 'integer'], 'the initial queue helper exists');
select has_function('private', 'context_request_sweep_companies', array['integer'], 'the sweep candidate helper exists');
select has_function('private', 'open_context_asks_for_connection', array['uuid', 'uuid'], 'the open ask helper exists');
select has_function('private', 'request_role_context', array['uuid', 'uuid', 'uuid', 'uuid'], 'the Role request door exists');
select has_function('private', 'request_context_refresh', array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'], 'the refresh door exists');
select has_function('private', 'sweep_context_requests', array['integer', 'uuid'], 'the sweep door exists');
select has_function('private', 'load_open_context_asks', array['uuid', 'uuid'], 'the open ask read exists');
select has_function('private', 'record_context_ask_results', array['uuid', 'uuid', 'uuid', 'jsonb', 'uuid'], 'the report door exists');

select ok(not exists(
  select 1 from (values
    ('private.request_role_context(uuid,uuid,uuid,uuid)'),
    ('private.request_context_refresh(uuid,uuid,uuid,uuid,uuid)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the web runtime can call a Member door');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.request_role_context(uuid,uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.request_context_refresh(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE'),
  'the web runtime can call both Member doors');
select ok(not exists(
  select 1 from (values
    ('private.sweep_context_requests(integer,uuid)'),
    ('private.load_open_context_asks(uuid,uuid)'),
    ('private.record_context_ask_results(uuid,uuid,uuid,jsonb,uuid)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the worker runtime can call a worker door');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.sweep_context_requests(integer,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.load_open_context_asks(uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.record_context_ask_results(uuid,uuid,uuid,jsonb,uuid)', 'EXECUTE'),
  'the worker runtime can call all three worker doors');
select ok(not exists(
  select 1 from (values
    ('private.context_ask_codes(text)'),
    ('private.context_request_answerable(text,timestamptz,timestamptz,timestamptz,timestamptz)'),
    ('private.queue_context_request(uuid,uuid,text,text,uuid,uuid)'),
    ('private.queue_initial_context_requests(uuid,text,uuid,integer)'),
    ('private.context_request_sweep_companies(integer)'),
    ('private.open_context_asks_for_connection(uuid,uuid)')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role can call an internal helper');
select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.load_company_client_connections(uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.load_client_connection_status(uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.load_company_client_connections(uuid,uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web', 'private.load_client_connection_status(uuid,uuid)', 'EXECUTE'),
  'the three replaced doors keep their runtimes');
select is((select pg_catalog.array_agg(proc.provolatile::text || proc.prosecdef::text
    order by proc.oid::regprocedure::text collate pg_catalog."C")
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)'::regprocedure,
    'private.load_client_connection_status(uuid,uuid)'::regprocedure,
    'private.load_company_client_connections(uuid,uuid,uuid)'::regprocedure])),
  array['vtrue', 'strue', 'strue'], 'the replaced doors keep their volatility and security definer');
select ok(not exists(select 1 from pg_catalog.pg_proc as proc
  where proc.oid = any(array[
    'private.context_ask_codes(text)'::regprocedure,
    'private.context_request_answerable(text,timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure,
    'private.queue_context_request(uuid,uuid,text,text,uuid,uuid)'::regprocedure,
    'private.queue_initial_context_requests(uuid,text,uuid,integer)'::regprocedure,
    'private.context_request_sweep_companies(integer)'::regprocedure,
    'private.open_context_asks_for_connection(uuid,uuid)'::regprocedure,
    'private.request_role_context(uuid,uuid,uuid,uuid)'::regprocedure,
    'private.request_context_refresh(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
    'private.sweep_context_requests(integer,uuid)'::regprocedure,
    'private.load_open_context_asks(uuid,uuid)'::regprocedure,
    'private.record_context_ask_results(uuid,uuid,uuid,jsonb,uuid)'::regprocedure])
    and proc.proconfig is distinct from array['search_path=""']),
  'every new function has an empty search path');
select ok((select pg_catalog.strpos(proc.prosrc, 'private.queue_initial_context_requests')
    < pg_catalog.strpos(proc.prosrc, 'skip locked')
    and pg_catalog.strpos(proc.prosrc, 'skip locked') > 0
  from pg_catalog.pg_proc as proc where proc.oid = 'private.sweep_context_requests(integer,uuid)'::regprocedure),
  'the sweep queues, which takes a scope lock first, before it takes any request row');
select ok(not exists(select 1 from pg_catalog.pg_proc as proc
  where proc.oid = any(array[
    'private.queue_context_request(uuid,uuid,text,text,uuid,uuid)'::regprocedure,
    'private.queue_initial_context_requests(uuid,text,uuid,integer)'::regprocedure,
    'private.request_role_context(uuid,uuid,uuid,uuid)'::regprocedure,
    'private.request_context_refresh(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
    'private.sweep_context_requests(integer,uuid)'::regprocedure,
    'private.record_context_ask_results(uuid,uuid,uuid,jsonb,uuid)'::regprocedure])
    and (proc.provolatile <> 'v' or not proc.prosecdef)),
  'the writers are volatile security definer functions');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class
  where oid = any(array['app.context_requests'::regclass, 'app.context_request_asks'::regclass,
    'app.context_ask_results'::regclass]) and relrowsecurity), 3,
  'row-level security is on for all three context request tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.context_requests'::regclass, 'app.context_request_asks'::regclass,
    'app.context_ask_results'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no table privilege on the context request tables');
select is((select pg_catalog.array_agg(distinct polname::text) from pg_catalog.pg_policy
  where polrelid = any(array['app.context_requests'::regclass, 'app.context_request_asks'::regclass,
    'app.context_ask_results'::regclass])),
  array['backup_select'], 'only the backup read policy exists on the context request tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.context_requests', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_request_asks', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_ask_results', 'select'),
  'the backup role can read all three context request tables');

set local role provena_migrator;
select is(private.context_ask_codes('company'), array['company_overview_product', 'company_customers_market',
  'company_competitors', 'company_technology', 'company_stage_funding', 'company_momentum_plans',
  'company_team_structure', 'company_past_hire_sources', 'company_why_join'],
  'the company codes are the nine catalogue codes in catalogue order');
select is(private.context_ask_codes('role'), array['role_job_description', 'role_intake_notes',
  'role_hire_discussions', 'role_must_haves_dealbreakers', 'role_target_backgrounds', 'role_compensation_level',
  'role_location_setup', 'role_interview_process', 'role_why_attractive'],
  'the role codes are the nine catalogue codes in catalogue order');
select is(private.context_ask_codes('candidate'), null, 'any other scope has no codes');

select is(private.context_request_answerable('queued', pg_catalog.now() + interval '1 second', null, null, pg_catalog.now()), true,
  'an open request is answerable before its expiry');
select is(private.context_request_answerable('in_progress', pg_catalog.now(), null, null, pg_catalog.now()), false,
  'an open request is not answerable at its expiry');
select is(private.context_request_answerable('fulfilled', pg_catalog.now() + interval '1 day',
  pg_catalog.now() - interval '7 days' + interval '1 second', null, pg_catalog.now()), true,
  'a fulfilled request is answerable until 7 days after fulfilment');
select is(private.context_request_answerable('fulfilled', pg_catalog.now() + interval '1 day',
  pg_catalog.now() - interval '7 days', null, pg_catalog.now()), false,
  'a fulfilled request is not answerable exactly 7 days after fulfilment');
select is(private.context_request_answerable('fulfilled', pg_catalog.now() + interval '1 day',
  pg_catalog.now() - interval '1 day', pg_catalog.now() + interval '1 second', pg_catalog.now()), true,
  'a fulfilled request is answerable until a newer request supersedes it');
select is(private.context_request_answerable('fulfilled', pg_catalog.now() + interval '1 day',
  pg_catalog.now() - interval '1 day', pg_catalog.now(), pg_catalog.now()), false,
  'a fulfilled request is not answerable from the moment a newer request supersedes it');
select is(private.context_request_answerable('expired', pg_catalog.now() + interval '1 day', null, null, pg_catalog.now()), false,
  'an expired request is never answerable');
select is(private.context_request_answerable('cancelled', pg_catalog.now() + interval '1 day', null, null, pg_catalog.now()), false,
  'a cancelled request is never answerable');
select is(private.context_request_answerable('fulfilled', pg_catalog.now() + interval '1 day', null, null, pg_catalog.now()), false,
  'a fulfilled request with no fulfilment time is not answerable');
select is(private.context_request_answerable(null, null, null, null, null), false, 'nulls are not answerable');

-- Fixtures: three Companies, Roles in every state, two Members and the assistant client.
reset role;
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'requests-owner@example.test', 'Requests Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'requests-leaver@example.test', 'Requests Leaver');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Requests', 'acme-requests', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Requests', 'beta-requests', 'UTC', pg_temp.c(11)),
  (pg_temp.c(23), 'Gamma Requests', 'gamma-requests', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Draft Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(52), pg_temp.c(21), 'Acme Active Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(21), 'Acme Paused Role', 'paused', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(54), pg_temp.c(21), 'Acme Archived Role', 'archived', 'UTC', pg_catalog.now(), pg_temp.c(11)),
  (pg_temp.c(55), pg_temp.c(22), 'Beta Draft Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(56), pg_temp.c(23), 'Gamma Draft Role', 'draft', null, null, pg_temp.c(11));
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://requests.example.test/meta', 'cimd', 'Requests Client',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.hash('client-101'), pg_catalog.now());

-- These helpers read tables and call private functions, so the owner role creates them and they run as it.
create function pg_temp.ask_at(p_request uuid, p_position integer) returns uuid language sql stable security definer as $fn$
  select ask_row.id from app.context_request_asks as ask_row
  where ask_row.request_id = p_request and ask_row.position = p_position;
$fn$;
create function pg_temp.results(p_request uuid, p_from integer, p_to integer, p_outcome text default 'found')
returns jsonb language sql stable security definer as $fn$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('askId', ask_row.id, 'outcome', p_outcome)
    order by ask_row.position)
  from app.context_request_asks as ask_row
  where ask_row.request_id = p_request and ask_row.position between p_from and p_to;
$fn$;
create function pg_temp.req_of(p_kind text, p_company uuid, p_role uuid default null)
returns uuid language sql stable security definer as $fn$
  select request_row.id from app.context_requests as request_row
  where request_row.kind = p_kind and request_row.company_id = p_company
    and request_row.role_id is not distinct from p_role
  order by request_row.queued_at, request_row.id limit 1;
$fn$;
create function pg_temp.open_count(p_connection uuid, p_company uuid, p_request uuid default null)
returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer
  from private.open_context_asks_for_connection(p_connection, p_company) as open_ask
  where p_request is null or open_ask.request_id = p_request;
$fn$;
create function pg_temp.outbox_count(p_request uuid default null) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.outbox_events as outbox_row
  where outbox_row.event_type = 'provena/context-request.queued.v1'
    and (p_request is null or outbox_row.aggregate_id = p_request);
$fn$;

-- Temp-schema functions are not executable by other roles, so the helpers the runtimes call are
-- opened to them before the first role switch. A role can grant only the functions it owns, so the
-- block runs once as the session user and once as the owner role.
reset role;
do $grant_helpers$
declare helper regprocedure;
begin
  for helper in select proc.oid::regprocedure from pg_catalog.pg_proc as proc
    where proc.pronamespace = pg_catalog.pg_my_temp_schema()
      and pg_catalog.pg_get_userbyid(proc.proowner) = current_user
      and not pg_catalog.has_function_privilege('provena_web', proc.oid, 'execute') loop
    execute pg_catalog.format('grant execute on function %s to public', helper);
  end loop;
end
$grant_helpers$;
set local role provena_migrator;
do $grant_helpers$
declare helper regprocedure;
begin
  for helper in select proc.oid::regprocedure from pg_catalog.pg_proc as proc
    where proc.pronamespace = pg_catalog.pg_my_temp_schema()
      and pg_catalog.pg_get_userbyid(proc.proowner) = current_user
      and not pg_catalog.has_function_privilege('provena_web', proc.oid, 'execute') loop
    execute pg_catalog.format('grant execute on function %s to public', helper);
  end loop;
end
$grant_helpers$;

-- Company B is connected and already asked, so its asks can be told apart from Acme's. Gamma has Roles and
-- no connection.
select pg_temp.mkconn(pg_temp.c(302), pg_temp.c(21), 'Dana Direct', array['gmail', 'notion']);
select pg_temp.mkconn(pg_temp.c(311), pg_temp.c(22), 'Bo Beta', array['slack', 'notion']);
select pg_temp.mkconn(pg_temp.c(303), pg_temp.c(21), 'Ina Inactive', array['slack']);
update app.client_connections
set status = 'inactive', ended_at = pg_catalog.now() - interval '1 day', end_reason = 'client_revocation'
where id = pg_temp.c(303);
select private.queue_initial_context_requests(pg_temp.c(22), 'client_connect', pg_temp.c(900), 200) as beta_queue
\gset

-- Constraints, by direct insert as the owner.
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'follow_up', 'sweep', pg_catalog.transaction_timestamp() + interval '14 days',
    '36700000-0000-4000-8000-000000000900')$sql$), 'context_requests_follow_up',
  'a follow-up request is written only for a build or a Member, so the sweep cannot queue one');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, role_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000021', '36700000-0000-4000-8000-000000000051', 'company_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_scope', 'a company_initial request with a Role is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000021', 'role_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_scope', 'a role_initial request without a Role is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'refresh', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_member', 'a refresh not queued by a Member is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'refresh', 'member',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_member', 'a Member request must name the Member');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id,
    expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'sweep', '36700000-0000-4000-8000-000000000011',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_member', 'a request that is not a Member''s names no Member');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '13 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_expiry', 'an expiry other than 14 days after queueing is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, first_activity_at,
    expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'fulfilled', 'sweep', pg_catalog.now(),
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_fulfilled', 'a fulfilled request needs its fulfilment time');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, first_activity_at,
    fulfilled_at, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'fulfilled', 'sweep', pg_catalog.now(), pg_catalog.now(),
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'none', 'a fulfilled request with its times is accepted');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, first_activity_at,
    expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'queued', 'sweep', pg_catalog.now(),
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_activity', 'a queued request has had no activity');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'in_progress', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_activity', 'an in-progress request has had activity');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'expired', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_expired', 'an expired request needs its expiry record');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'cancelled', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_cancelled', 'a cancelled request needs its time and reason');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, cancel_reason, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'sweep', 'role_archived',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_cancelled', 'a reason on a request that is not cancelled is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, cancelled_at, cancel_reason,
    expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'cancelled', 'sweep', pg_catalog.now(), 'whim',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_cancel_reason_check', 'an unknown cancel reason is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'question', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_kind_check', 'an unknown kind is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'done', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_status_check', 'an unknown status is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'robot',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_queued_by_check', 'an unknown queueing source is refused');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, role_id, kind, queued_by, requested_by_member_id,
    expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000021', '36700000-0000-4000-8000-000000000055', 'follow_up', 'member',
    '36700000-0000-4000-8000-000000000011', pg_catalog.transaction_timestamp() + interval '14 days',
    '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_role_fkey', 'a request cannot pair a Company with another Company''s Role');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id,
    expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'refresh', 'member', gen_random_uuid(),
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_member_fkey', 'a request needs a stored Member');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000021', 'company_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'none', 'Acme has no company_initial request yet, so the table accepts one');

select is(pg_temp.try_sql($sql$do $block$ begin
  insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900');
  insert into app.context_requests (company_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900');
end $block$$sql$), 'context_requests_company_initial_key', 'a Company has one company_initial request, ever');
select is(pg_temp.try_sql($sql$do $block$ begin
  insert into app.context_requests (company_id, role_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', '36700000-0000-4000-8000-000000000056', 'role_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900');
  insert into app.context_requests (company_id, role_id, kind, queued_by, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', '36700000-0000-4000-8000-000000000056', 'role_initial', 'sweep',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900');
end $block$$sql$), 'context_requests_role_initial_key', 'a Role has one role_initial request, ever');
select is(pg_temp.try_sql($sql$do $block$ begin
  insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'refresh', 'member', '36700000-0000-4000-8000-000000000011',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900');
  insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'refresh', 'member', '36700000-0000-4000-8000-000000000011',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900');
end $block$$sql$), 'context_requests_open_refresh_key', 'a Company scope has one open refresh, with no Role counting as one scope');
select is(pg_temp.try_sql($sql$do $block$ begin
  insert into app.context_requests (company_id, role_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', '36700000-0000-4000-8000-000000000056', 'refresh', 'member',
    '36700000-0000-4000-8000-000000000011', pg_catalog.transaction_timestamp() + interval '14 days',
    '36700000-0000-4000-8000-000000000900');
  insert into app.context_requests (company_id, role_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', '36700000-0000-4000-8000-000000000056', 'refresh', 'member',
    '36700000-0000-4000-8000-000000000011', pg_catalog.transaction_timestamp() + interval '14 days',
    '36700000-0000-4000-8000-000000000900');
end $block$$sql$), 'context_requests_open_refresh_key', 'a Role scope has one open refresh');
select is(pg_temp.try_sql($sql$do $block$ begin
  insert into app.context_requests (company_id, kind, status, queued_by, requested_by_member_id, first_activity_at,
    fulfilled_at, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'refresh', 'fulfilled', 'member', '36700000-0000-4000-8000-000000000011',
    pg_catalog.now(), pg_catalog.now(), pg_catalog.transaction_timestamp() + interval '14 days',
    '36700000-0000-4000-8000-000000000900');
  insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'refresh', 'member', '36700000-0000-4000-8000-000000000011',
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900');
end $block$$sql$), 'none', 'a closed refresh does not block a new open one');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, first_activity_at,
    superseded_at, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'in_progress', 'sweep', pg_catalog.now(), pg_catalog.now(),
    pg_catalog.transaction_timestamp() + interval '14 days', '36700000-0000-4000-8000-000000000900')$sql$),
  'context_requests_superseded', 'only a fulfilled request can be superseded');
select is(pg_temp.try_sql($sql$insert into app.context_requests (company_id, kind, status, queued_by, first_activity_at,
    fulfilled_at, superseded_at, expires_at, correlation_id)
  values ('36700000-0000-4000-8000-000000000023', 'company_initial', 'fulfilled', 'sweep', pg_catalog.now(), pg_catalog.now(),
    pg_catalog.now(), pg_catalog.transaction_timestamp() + interval '14 days',
    '36700000-0000-4000-8000-000000000900')$sql$),
  'none', 'a fulfilled request can be superseded');

-- On connect: Acme allows through the real accept door and gets its requests in the same transaction.
select pg_temp.mkinv(1, pg_temp.c(21), 'pat@acme.example');
select pg_temp.mkreq('a1');
select pg_temp.mkinv(2, pg_temp.c(21), 'second@acme.example');
select pg_temp.mkreq('a2');
set local role provena_web;
insert into r select 'accept-1', pg_temp.accept('a1', 1, array['slack', 'google_drive']);
set local role provena_migrator;

select is((select v->>'outcome' from r where name = 'accept-1'), 'connected', 'allowing for Acme connects');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from r, pg_catalog.jsonb_object_keys(v) k where name = 'accept-1'),
  array['outboxEventId', 'outcome', 'redirectUri', 'state'], 'the accept door returns the same four keys');
select is((select pg_catalog.jsonb_build_object('kind', kind, 'status', status, 'queuedBy', queued_by,
    'member', requested_by_member_id, 'role', role_id,
    'asks', (select pg_catalog.count(*) from app.context_request_asks as ask_row where ask_row.request_id = request_row.id),
    'window', expires_at - queued_at)
  from app.context_requests as request_row
  where company_id = pg_temp.c(21) and kind = 'company_initial'),
  pg_catalog.jsonb_build_object('kind', 'company_initial', 'status', 'queued', 'queuedBy', 'client_connect',
    'member', null, 'role', null, 'asks', 9, 'window', '14 days'),
  'allowing queues one company_initial with nine asks that expires after 14 days');
select is((select pg_catalog.array_agg(ask_row.ask_code order by ask_row.position)
  from app.context_request_asks as ask_row where ask_row.request_id = pg_temp.req_of('company_initial', pg_temp.c(21))),
  private.context_ask_codes('company'), 'the company asks are in catalogue order');
select is((select pg_catalog.array_agg(request_row.role_id order by request_row.role_id)
  from app.context_requests as request_row where request_row.company_id = pg_temp.c(21) and request_row.kind = 'role_initial'),
  array[pg_temp.c(51), pg_temp.c(52)], 'allowing queues a role_initial for the draft and the active Role only');
select is((select pg_catalog.count(*)::integer from app.context_request_asks as ask_row
  join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.kind = 'role_initial' and request_row.company_id = pg_temp.c(21)
    and ask_row.ask_code = any (private.context_ask_codes('role'))), 18,
  'each Role request holds the nine role asks');
select is((select pg_catalog.count(*)::integer from app.context_requests
  where company_id = pg_temp.c(21) and role_id in (pg_temp.c(53), pg_temp.c(54))), 0,
  'a paused and an archived Role get no request');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(21)), 3,
  'Acme has exactly three requests');
select is((select pg_catalog.count(*)::integer from app.context_requests as request_row
  where request_row.company_id = pg_temp.c(21) and request_row.queued_by = 'client_connect'), 3,
  'all three were queued by the connection');
select is((select pg_catalog.array_agg(distinct k collate pg_catalog."C" order by k collate pg_catalog."C")
  from app.outbox_events as outbox_row, pg_catalog.jsonb_object_keys(outbox_row.payload_json) k
  where outbox_row.event_type = 'provena/context-request.queued.v1'
    and outbox_row.payload_json->>'companyId' = pg_temp.c(21)::text),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'each event carries exactly the eight envelope keys');
select is((select pg_catalog.count(*)::integer from app.outbox_events as outbox_row
  join app.context_requests as request_row on request_row.id = outbox_row.aggregate_id
  where outbox_row.event_type = 'provena/context-request.queued.v1' and request_row.company_id = pg_temp.c(21)
    and outbox_row.payload_json->>'recordId' = request_row.id::text
    and outbox_row.payload_json->>'companyId' = pg_temp.c(21)::text
    and outbox_row.payload_json->>'outboxEventId' = outbox_row.id::text
    and outbox_row.payload_json->'roleId' is not distinct from
      case when request_row.role_id is null then 'null'::jsonb else pg_catalog.to_jsonb(request_row.role_id) end), 3,
  'there is one event per request, naming its request, Company and Role');
select is((select pg_catalog.count(*)::integer from app.outbox_events where aggregate_type = 'context_request'
  and payload_schema_version = 1 and idempotency_key like 'context-request.queued.v1:%'), 5,
  'every request event is version 1 with an idempotency key naming its request (three for Acme, two for Beta)');
select is((select (v->>'outboxEventId')::uuid from r where name = 'accept-1'),
  (select outbox_row.id from app.outbox_events as outbox_row
    where outbox_row.aggregate_id = pg_temp.req_of('company_initial', pg_temp.c(21))),
  'the returned event is the first one the transaction wrote, the company_initial event');
select ok((select pg_catalog.bool_and(outbox_row.payload_json::text !~ 'example|Pat|Acme')
  from app.outbox_events as outbox_row where outbox_row.event_type = 'provena/context-request.queued.v1'),
  'the events carry identifiers only');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'context_request.queued'), 0,
  'an automatic queue writes no audit row');

-- A second invite for the same Company adds a connection and no request.
set local role provena_web;
insert into r select 'accept-2', pg_temp.accept('a2', 2, array['gmail']);
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'accept-2'), 'connected', 'a second connection for Acme connects');
select is((select v->'outboxEventId' from r where name = 'accept-2'), 'null'::jsonb,
  'a second connection returns no event, because it wrote none');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(21)), 3,
  'a second connection queues no further request');
select is(pg_temp.outbox_count(), 5, 'a second connection writes no further event');
select is((select pg_catalog.count(*)::integer from app.client_connections
  where company_id = pg_temp.c(21) and status = 'active'), 3, 'Acme now has three active connections');

-- A Role made later, then the first sign-in resumed: only the missing request is queued.
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
values (pg_temp.c(57), pg_temp.c(21), 'Acme Later Role', 'draft', null, pg_temp.c(11));
select pg_temp.mkreq('a1-resume');
set local role provena_web;
insert into r select 'resume', pg_temp.accept('a1-resume', 1, array['slack', 'google_drive']);
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'resume'), 'connected', 'a resumed sign-in connects');
select is((select pg_catalog.jsonb_build_object('company', (select pg_catalog.count(*) from app.context_requests
      where company_id = pg_temp.c(21) and kind = 'company_initial'),
    'roles', (select pg_catalog.count(*) from app.context_requests
      where company_id = pg_temp.c(21) and kind = 'role_initial'),
    'distinctRoles', (select pg_catalog.count(distinct role_id) from app.context_requests
      where company_id = pg_temp.c(21) and kind = 'role_initial'))),
  pg_catalog.jsonb_build_object('company', 1, 'roles', 3, 'distinctRoles', 3),
  'a resume queues no second company_initial and no duplicate role_initial, only the new Role''s');
select is((select (v->>'outboxEventId')::uuid from r where name = 'resume'),
  (select outbox_row.id from app.outbox_events as outbox_row
    where outbox_row.aggregate_id = pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(57))),
  'a resume returns the event of the one request it queued');
select is(pg_temp.outbox_count(), 6, 'a resume writes one event for the one request it queued');
select pg_temp.mkreq('a1-resume-again');
set local role provena_web;
insert into r select 'resume-again', pg_temp.accept('a1-resume-again', 1, array['slack', 'google_drive']);
set local role provena_migrator;
select is((select v->'outboxEventId' from r where name = 'resume-again'), 'null'::jsonb,
  'a second resume with nothing missing returns no event');
select is(pg_temp.outbox_count(), 6, 'a second resume writes no event');

select id as conn_a1 from app.client_connections where invitation_id = pg_temp.c(201)
\gset
select id as conn_a2 from app.client_connections where invitation_id = pg_temp.c(202)
\gset
select pg_temp.c(302) as conn_a3
\gset
select pg_temp.c(311) as conn_b
\gset
select pg_temp.c(303) as conn_inactive
\gset

-- Ask and result constraints.
select is(pg_temp.try_sql($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select id, company_id, 'role_job_description', 40 from app.context_requests
  where kind = 'company_initial' and company_id = '36700000-0000-4000-8000-000000000021'$sql$), 'none',
  'a well-formed ask is accepted');
select is(pg_temp.try_sql($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select id, '36700000-0000-4000-8000-000000000022', 'role_job_description', 40 from app.context_requests
  where kind = 'company_initial' and company_id = '36700000-0000-4000-8000-000000000021'$sql$),
  'context_request_asks_request_fkey', 'an ask cannot carry another Company than its request');
select is(pg_temp.try_sql($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select id, company_id, 'company_golf_handicap', 40 from app.context_requests
  where kind = 'company_initial' and company_id = '36700000-0000-4000-8000-000000000021'$sql$),
  'context_request_asks_code_check', 'an ask outside the catalogue is refused');
select is(pg_temp.try_sql($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select id, company_id, 'role_job_description', 0 from app.context_requests
  where kind = 'company_initial' and company_id = '36700000-0000-4000-8000-000000000021'$sql$),
  'context_request_asks_position_check', 'an ask position below 1 is refused');
select is(pg_temp.try_sql($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select id, company_id, 'role_job_description', 51 from app.context_requests
  where kind = 'company_initial' and company_id = '36700000-0000-4000-8000-000000000021'$sql$),
  'context_request_asks_position_check', 'an ask position above 50 is refused');
select is(pg_temp.try_sql($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select id, company_id, 'company_why_join', 41 from app.context_requests
  where kind = 'company_initial' and company_id = '36700000-0000-4000-8000-000000000021'$sql$),
  'context_request_asks_request_code_key', 'a request holds each ask code once');
select is(pg_temp.try_sql($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select id, company_id, 'role_job_description', 1 from app.context_requests
  where kind = 'company_initial' and company_id = '36700000-0000-4000-8000-000000000021'$sql$),
  'context_request_asks_request_position_key', 'a request holds each position once');

select is(pg_temp.try_sql($sql$insert into app.context_ask_results (ask_id, connection_id, company_id, outcome, correlation_id)
  select ask_row.id, '36700000-0000-4000-8000-000000000302', ask_row.company_id, 'found',
    '36700000-0000-4000-8000-000000000900'
  from app.context_request_asks as ask_row join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.kind = 'company_initial' and request_row.company_id = '36700000-0000-4000-8000-000000000021'
    and ask_row.position = 1$sql$), 'none', 'a well-formed result is accepted');
select is(pg_temp.try_sql($sql$insert into app.context_ask_results (ask_id, connection_id, company_id, outcome, correlation_id)
  select ask_row.id, '36700000-0000-4000-8000-000000000311', ask_row.company_id, 'found',
    '36700000-0000-4000-8000-000000000900'
  from app.context_request_asks as ask_row join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.kind = 'company_initial' and request_row.company_id = '36700000-0000-4000-8000-000000000021'
    and ask_row.position = 1$sql$), 'context_ask_results_connection_fkey',
  'a result cannot pair Acme''s ask with Beta''s connection');
select is(pg_temp.try_sql($sql$insert into app.context_ask_results (ask_id, connection_id, company_id, outcome, correlation_id)
  select ask_row.id, '36700000-0000-4000-8000-000000000311', '36700000-0000-4000-8000-000000000022', 'found',
    '36700000-0000-4000-8000-000000000900'
  from app.context_request_asks as ask_row join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.kind = 'company_initial' and request_row.company_id = '36700000-0000-4000-8000-000000000021'
    and ask_row.position = 1$sql$), 'context_ask_results_ask_fkey',
  'a result cannot name Beta for Acme''s ask');
select is(pg_temp.try_sql($sql$insert into app.context_ask_results (ask_id, connection_id, company_id, outcome, correlation_id)
  select ask_row.id, '36700000-0000-4000-8000-000000000302', ask_row.company_id, 'maybe',
    '36700000-0000-4000-8000-000000000900'
  from app.context_request_asks as ask_row join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.kind = 'company_initial' and request_row.company_id = '36700000-0000-4000-8000-000000000021'
    and ask_row.position = 1$sql$), 'context_ask_results_outcome_check', 'an unknown outcome is refused');
select is(pg_temp.try_sql($sql$do $block$ begin
  insert into app.context_ask_results (ask_id, connection_id, company_id, outcome, correlation_id)
  select ask_row.id, '36700000-0000-4000-8000-000000000302', ask_row.company_id, 'found',
    '36700000-0000-4000-8000-000000000900'
  from app.context_request_asks as ask_row join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.kind = 'company_initial' and request_row.company_id = '36700000-0000-4000-8000-000000000021'
    and ask_row.position = 2;
  insert into app.context_ask_results (ask_id, connection_id, company_id, outcome, correlation_id)
  select ask_row.id, '36700000-0000-4000-8000-000000000302', ask_row.company_id, 'declined',
    '36700000-0000-4000-8000-000000000900'
  from app.context_request_asks as ask_row join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.kind = 'company_initial' and request_row.company_id = '36700000-0000-4000-8000-000000000021'
    and ask_row.position = 2;
end $block$$sql$), 'context_ask_results_pkey', 'a connection reports one result per ask');

-- On role creation: the Role door, as the web runtime.
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
values (pg_temp.c(58), pg_temp.c(21), 'Acme New Role', 'draft', null, pg_temp.c(11));
select pg_temp.outbox_count() as events_before
\gset
set local role provena_web;
insert into r select 'role-new', pg_temp.role_ctx(pg_temp.c(58));
insert into r select 'role-again', pg_temp.role_ctx(pg_temp.c(58));
insert into r select 'role-paused', pg_temp.role_ctx(pg_temp.c(53));
insert into r select 'role-archived', pg_temp.role_ctx(pg_temp.c(54));
insert into r select 'role-unknown', pg_temp.role_ctx(pg_catalog.gen_random_uuid());
insert into r select 'role-gamma', pg_temp.role_ctx(pg_temp.c(56));
insert into r select 'role-leaver', pg_temp.role_ctx(pg_temp.c(58), pg_temp.c(12), pg_temp.c(2));
insert into r select 'role-wrong-auth', pg_temp.role_ctx(pg_temp.c(58), pg_temp.c(11), pg_temp.c(2));
insert into r select 'role-null-role', private.request_role_context(pg_temp.c(11), pg_temp.c(1), null, pg_temp.c(901));
insert into r select 'role-null-corr', private.request_role_context(pg_temp.c(11), pg_temp.c(1), pg_temp.c(58), null);
set local role provena_migrator;

select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'kind', v->>'kind', 'status', v->>'status')
  from r where name = 'role-new'),
  pg_catalog.jsonb_build_object('outcome', 'queued', 'kind', 'role_initial', 'status', 'queued'),
  'a new draft Role gets a role_initial request');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from r, pg_catalog.jsonb_object_keys(v) k where name = 'role-new'),
  array['kind', 'outboxEventId', 'outcome', 'requestId', 'status'], 'the answer has exactly its keys');
select is((select pg_catalog.jsonb_build_object('company', company_id, 'role', role_id, 'by', queued_by,
    'member', requested_by_member_id,
    'asks', (select pg_catalog.count(*) from app.context_request_asks as ask_row where ask_row.request_id = request_row.id))
  from app.context_requests as request_row where id = (select (v->>'requestId')::uuid from r where name = 'role-new')),
  pg_catalog.jsonb_build_object('company', pg_temp.c(21), 'role', pg_temp.c(58), 'by', 'member',
    'member', pg_temp.c(11), 'asks', 9),
  'the request is for the Role''s Company, queued by the Member, with nine asks');
select is(pg_temp.outbox_count(), :events_before + 1, 'queueing writes one event');
select is((select (v->>'outboxEventId')::uuid from r where name = 'role-new'),
  (select outbox_row.id from app.outbox_events as outbox_row
    where outbox_row.aggregate_id = (select (v->>'requestId')::uuid from r where name = 'role-new')),
  'the answer names the event it wrote');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'member', member_id,
    'resource', resource_type, 'after', after_json,
    'request', resource_id = (select (v->>'requestId')::uuid from r where name = 'role-new'))
  from app.audit_events where action = 'context_request.queued'),
  pg_catalog.jsonb_build_object('actor', 'member', 'member', pg_temp.c(11), 'resource', 'context_request',
    'after', pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'roleId', pg_temp.c(58), 'kind', 'role_initial'),
    'request', true),
  'a Member queue writes one audit row holding identifiers only');
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'same',
    v->>'requestId' = (select r2.v->>'requestId' from r as r2 where r2.name = 'role-new'), 'event', v->'outboxEventId')
  from r where name = 'role-again'),
  pg_catalog.jsonb_build_object('outcome', 'already_queued', 'same', true, 'event', null),
  'asking again returns the first request and no event');
select is(pg_temp.outbox_count(), :events_before + 1, 'asking again writes no event');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'context_request.queued'), 1,
  'asking again writes no audit row');
select is((select pg_catalog.count(*)::integer from app.context_requests where role_id = pg_temp.c(58)), 1,
  'a Role has one request');
select is((select v from r where name = 'role-paused'), '{"outcome":"not_found"}'::jsonb, 'a paused Role is not found');
select is((select v from r where name = 'role-archived'), '{"outcome":"not_found"}'::jsonb, 'an archived Role is not found');
select is((select v from r where name = 'role-unknown'), '{"outcome":"not_found"}'::jsonb, 'an unknown Role is not found');
select is((select v from r where name = 'role-gamma'), '{"outcome":"no_active_connection"}'::jsonb,
  'a Role of a Company with no active connection is not queued, so the screen can offer the manual path');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(23)
  and kind <> 'follow_up'), 0, 'a Company with no connection has no request');
select is((select v from r where name = 'role-leaver'), '{"outcome":"actor_forbidden"}'::jsonb, 'a revoked Member is forbidden');
select is((select v from r where name = 'role-wrong-auth'), '{"outcome":"actor_forbidden"}'::jsonb,
  'a Member with another sign-in is forbidden');
select is((select pg_catalog.array_agg(name order by name) from r
  where name in ('role-null-role', 'role-null-corr') and v = '{"outcome":"invalid_request"}'::jsonb),
  array['role-null-corr', 'role-null-role'], 'a missing Role or correlation id is invalid');
select is((select pg_catalog.count(*)::integer from app.context_requests
  where company_id not in (pg_temp.c(21), pg_temp.c(22))), 0, 'the refused calls wrote nothing outside Acme and Beta');

set local role provena_worker;
insert into r select 'role-by-worker', pg_catalog.to_jsonb(pg_temp.denied(
  $sql$select private.request_role_context('36700000-0000-4000-8000-000000000011', '36700000-0000-4000-8000-000000000001', '36700000-0000-4000-8000-000000000058', '36700000-0000-4000-8000-000000000901')$sql$));
set local role provena_web;
insert into r select 'sweep-by-web', pg_catalog.to_jsonb(pg_temp.denied(
  $sql$select private.sweep_context_requests(10, '36700000-0000-4000-8000-000000000903')$sql$));
insert into r select 'load-by-web', pg_catalog.to_jsonb(pg_temp.denied(
  $sql$select private.load_open_context_asks('36700000-0000-4000-8000-000000000302', '36700000-0000-4000-8000-000000000021')$sql$));
insert into r select 'queue-by-web', pg_catalog.to_jsonb(pg_temp.denied(
  $sql$select private.queue_context_request('36700000-0000-4000-8000-000000000021', null, 'refresh', 'member', '36700000-0000-4000-8000-000000000011', '36700000-0000-4000-8000-000000000901')$sql$));
set local role provena_migrator;
select is((select pg_catalog.jsonb_agg(v order by name) from r
  where name in ('role-by-worker', 'sweep-by-web', 'load-by-web', 'queue-by-web')),
  '["42501", "42501", "42501", "42501"]'::jsonb,
  'the worker cannot call a Member door, and the web runtime cannot call a worker door or the writer');

-- Open asks and allowed sources, as the worker runtime.
set local role provena_worker;
insert into r select 'load-a1', pg_temp.load_asks(:'conn_a1'::uuid, pg_temp.c(21));
insert into r select 'load-a2', pg_temp.load_asks(:'conn_a2'::uuid, pg_temp.c(21));
insert into r select 'load-b', pg_temp.load_asks(:'conn_b'::uuid, pg_temp.c(22));
insert into r select 'load-crossed', pg_temp.load_asks(:'conn_a1'::uuid, pg_temp.c(22));
insert into r select 'load-inactive', pg_temp.load_asks(:'conn_inactive'::uuid, pg_temp.c(21));
insert into r select 'load-unknown', pg_temp.load_asks(pg_catalog.gen_random_uuid(), pg_temp.c(21));
insert into r select 'load-null-connection', pg_temp.load_asks(null, pg_temp.c(21));
insert into r select 'load-null-company', pg_temp.load_asks(:'conn_a1'::uuid, null);
set local role provena_migrator;

select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from r, pg_catalog.jsonb_object_keys(v) k where name = 'load-a1'),
  array['allowedSourceGroups', 'asks', 'companyName', 'outcome', 'truncated'], 'the read has exactly its keys');
select is((select v->'allowedSourceGroups' from r where name = 'load-a1'), '["google_drive", "slack"]'::jsonb,
  'the read lists only the source groups the connection allows, sorted by name');
select is((select v->'allowedSourceGroups' from r where name = 'load-a2'), '["gmail"]'::jsonb,
  'another connection of the Company lists its own groups');
select is((select v->'allowedSourceGroups' from r where name = 'load-b'), '["notion", "slack"]'::jsonb,
  'Beta''s connection lists its groups');
select is((select pg_catalog.jsonb_array_length(v->'asks') from r where name = 'load-a1'), 45,
  'Acme''s connection sees all 45 asks: the company request and four Role requests');
select is((select v->'truncated' from r where name = 'load-a1'), 'false'::jsonb, 'a short list is not truncated');
select is((select pg_catalog.array_agg(distinct k collate pg_catalog."C" order by k collate pg_catalog."C")
  from r, pg_catalog.jsonb_array_elements(v->'asks') element, pg_catalog.jsonb_object_keys(element) k
  where name = 'load-a1'),
  array['askCode', 'askId', 'expiresAt', 'fulfilledAt', 'questionText', 'requestId', 'requestKind', 'requestStatus',
    'roleId', 'roleReference', 'roleTitle'],
  'every ask has exactly its documented keys');
select is((select pg_catalog.count(*)::integer from r, pg_catalog.jsonb_array_elements(v->'asks') element
  join app.context_request_asks as ask_row on ask_row.id = (element->>'askId')::uuid
  where name = 'load-a1' and ask_row.company_id <> pg_temp.c(21)), 0, 'Acme''s connection never sees an ask of another Company');
select is((select pg_catalog.count(*)::integer from r, pg_catalog.jsonb_array_elements(v->'asks') element
  join app.context_request_asks as ask_row on ask_row.id = (element->>'askId')::uuid
  where name = 'load-b' and ask_row.company_id = pg_temp.c(22)), 18, 'Beta''s connection sees its own 18 asks');
select is((select pg_catalog.jsonb_agg(distinct element->'roleTitle' order by element->'roleTitle')
  from r, pg_catalog.jsonb_array_elements(v->'asks') element
  where name = 'load-a1' and element->>'requestKind' = 'role_initial' and element->>'roleId' = pg_temp.c(52)::text),
  '["Acme Active Role"]'::jsonb, 'a Role ask carries the Role''s title');
select is((select pg_catalog.count(*)::integer from r, pg_catalog.jsonb_array_elements(v->'asks') element
  where name = 'load-a1' and element->>'requestKind' = 'company_initial' and element->'roleId' = 'null'::jsonb
    and element->'roleTitle' = 'null'::jsonb), 9, 'a company ask has no Role');
select is((select pg_catalog.array_agg(element->>'askCode' order by ordinality)
  from r, pg_catalog.jsonb_array_elements(v->'asks') with ordinality as asks(element, ordinality)
  where name = 'load-a1' and element->>'requestId' = pg_temp.req_of('company_initial', pg_temp.c(21))::text),
  private.context_ask_codes('company'), 'a request''s asks are listed in catalogue order');
select is((select pg_catalog.array_agg(element->>'requestId' order by ordinality)
  from r, pg_catalog.jsonb_array_elements(v->'asks') with ordinality as asks(element, ordinality)
  where name = 'load-a1'),
  (select pg_catalog.array_agg(open_ask.request_id::text order by open_ask.queued_at, open_ask.request_id, open_ask.ask_position)
    from private.open_context_asks_for_connection(:'conn_a1'::uuid, pg_temp.c(21)) as open_ask),
  'the asks are listed oldest request first, then in catalogue order');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from r
  where name in ('load-crossed', 'load-inactive', 'load-unknown') and v = '{"outcome":"not_found"}'::jsonb),
  array['load-crossed', 'load-inactive', 'load-unknown'],
  'a connection paired with another Company, an inactive connection and an unknown one are not found');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from r
  where name in ('load-null-connection', 'load-null-company') and v = '{"outcome":"invalid_request"}'::jsonb),
  array['load-null-company', 'load-null-connection'], 'a missing connection or Company is invalid');

-- Per-connection results.
select pg_temp.req_of('company_initial', pg_temp.c(21)) as req_company
\gset
select pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(51)) as req_role_a1
\gset
select pg_temp.req_of('company_initial', pg_temp.c(22)) as req_company_b
\gset
set local role provena_worker;
insert into r select 'rec-a1-3', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), :'req_company'::uuid,
  pg_temp.results(:'req_company'::uuid, 1, 3));
set local role provena_migrator;
select is((select v from r where name = 'rec-a1-3') - 'requestId', pg_catalog.jsonb_build_object('outcome', 'recorded',
  'status', 'in_progress', 'recordedCount', 3, 'alreadyReportedCount', 0, 'openAskCount', 6),
  'three results are recorded, the request is in progress and six asks remain open for the connection');
select is((select pg_catalog.jsonb_build_object('status', status, 'started', first_activity_at is not null,
    'fulfilled', fulfilled_at)
  from app.context_requests where id = :'req_company'::uuid),
  pg_catalog.jsonb_build_object('status', 'in_progress', 'started', true, 'fulfilled', null),
  'the first result starts the request');
select is(pg_temp.open_count(:'conn_a1'::uuid, pg_temp.c(21), :'req_company'::uuid), 6,
  'the reporting connection no longer sees the three it answered');
select is(pg_temp.open_count(:'conn_a2'::uuid, pg_temp.c(21), :'req_company'::uuid), 9,
  'another connection still sees all nine');
select is(pg_temp.open_count(:'conn_a1'::uuid, pg_temp.c(21), :'req_role_a1'::uuid), 9,
  'the other requests are untouched');

set local role provena_worker;
insert into r select 'rec-a1-again', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), :'req_company'::uuid,
  pg_temp.results(:'req_company'::uuid, 1, 1, 'declined'));
set local role provena_migrator;
select is((select v - 'requestId' from r where name = 'rec-a1-again'), pg_catalog.jsonb_build_object('outcome', 'recorded',
  'status', 'in_progress', 'recordedCount', 0, 'alreadyReportedCount', 1, 'openAskCount', 6),
  'a repeated report is counted, not stored');
select is((select outcome from app.context_ask_results
  where ask_id = pg_temp.ask_at(:'req_company'::uuid, 1) and connection_id = :'conn_a1'::uuid), 'found',
  'the first report wins');

set local role provena_worker;
insert into r select 'rec-a3-rest', pg_temp.record(:'conn_a3'::uuid, pg_temp.c(21), :'req_company'::uuid,
  pg_temp.results(:'req_company'::uuid, 4, 9, 'nothing_found'));
set local role provena_migrator;
select is((select v - 'requestId' from r where name = 'rec-a3-rest'), pg_catalog.jsonb_build_object('outcome', 'recorded',
  'status', 'fulfilled', 'recordedCount', 6, 'alreadyReportedCount', 0, 'openAskCount', 3),
  'the other connection''s results complete the request, so it is fulfilled');
select is((select pg_catalog.jsonb_build_object('status', status, 'fulfilled', fulfilled_at is not null,
    'started', first_activity_at is not null)
  from app.context_requests where id = :'req_company'::uuid),
  pg_catalog.jsonb_build_object('status', 'fulfilled', 'fulfilled', true, 'started', true), 'the request is fulfilled and stamped');
select is(pg_temp.open_count(:'conn_a3'::uuid, pg_temp.c(21), :'req_company'::uuid), 3,
  'the connection that answered six still sees the three the first one answered');
select is(pg_temp.open_count(:'conn_a1'::uuid, pg_temp.c(21), :'req_company'::uuid), 6,
  'a fulfilled request stays open for a connection that has not answered it');
select is(pg_temp.open_count(:'conn_a2'::uuid, pg_temp.c(21), :'req_company'::uuid), 9,
  'and for a connection that has answered none of it');
select fulfilled_at as fulfilled_first from app.context_requests where id = :'req_company'::uuid
\gset
set local role provena_worker;
insert into r select 'rec-a3-late', pg_temp.record(:'conn_a3'::uuid, pg_temp.c(21), :'req_company'::uuid,
  pg_temp.results(:'req_company'::uuid, 1, 3, 'source_unavailable'));
set local role provena_migrator;
select is((select v - 'requestId' from r where name = 'rec-a3-late'), pg_catalog.jsonb_build_object('outcome', 'recorded',
  'status', 'fulfilled', 'recordedCount', 3, 'alreadyReportedCount', 0, 'openAskCount', 0),
  'a late result for a fulfilled request is recorded and the status stays fulfilled');
select is((select fulfilled_at from app.context_requests where id = :'req_company'::uuid), :'fulfilled_first'::timestamptz,
  'a late result does not move the fulfilment time');
select is((select pg_catalog.count(*)::integer from app.context_ask_results
  where ask_id in (select id from app.context_request_asks where request_id = :'req_company'::uuid)), 12,
  'every result is stored once: three from the first connection, nine from the other');

-- The seven days after fulfilment, exclusive.
update app.context_requests set fulfilled_at = pg_catalog.transaction_timestamp() - interval '7 days' + interval '1 second'
where id = :'req_company'::uuid;
select is(pg_temp.open_count(:'conn_a1'::uuid, pg_temp.c(21), :'req_company'::uuid), 6,
  'a second before seven days after fulfilment the request is still open for the connection');
update app.context_requests set fulfilled_at = pg_catalog.transaction_timestamp() - interval '7 days'
where id = :'req_company'::uuid;
select is(pg_temp.open_count(:'conn_a1'::uuid, pg_temp.c(21), :'req_company'::uuid), 0,
  'seven days after fulfilment the request is gone from the connection''s asks');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
  pg_temp.load_asks(:'conn_a1'::uuid, pg_temp.c(21))->'asks') element where element->>'requestId' = :'req_company'),
  0, 'and from the read');
select count(*)::integer as results_before from app.context_ask_results
\gset
set local role provena_worker;
insert into r select 'rec-closed', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), :'req_company'::uuid,
  pg_temp.results(:'req_company'::uuid, 4, 6));
set local role provena_migrator;
select is((select v from r where name = 'rec-closed'), pg_catalog.jsonb_build_object('outcome', 'request_closed',
  'requestId', :'req_company'::uuid, 'status', 'fulfilled'), 'a report after the window is request_closed');
select is((select pg_catalog.count(*)::integer from app.context_ask_results), :results_before, 'a closed report writes nothing');

-- Refusals that write nothing.
set local role provena_worker;
insert into r select 'rec-other-request', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), :'req_role_a1'::uuid,
  pg_temp.results(:'req_company'::uuid, 1, 1));
insert into r select 'rec-b-ask', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), :'req_role_a1'::uuid,
  pg_temp.results(:'req_company_b'::uuid, 1, 1));
insert into r select 'rec-a-ask-by-b', pg_temp.record(:'conn_b'::uuid, pg_temp.c(22), :'req_company_b'::uuid,
  pg_temp.results(:'req_company'::uuid, 1, 1));
insert into r select 'rec-b-conn-a-request', pg_temp.record(:'conn_b'::uuid, pg_temp.c(22), :'req_role_a1'::uuid,
  pg_temp.results(:'req_role_a1'::uuid, 1, 1));
insert into r select 'rec-a-conn-b-company', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(22), :'req_company_b'::uuid,
  pg_temp.results(:'req_company_b'::uuid, 1, 1));
insert into r select 'rec-inactive', pg_temp.record(:'conn_inactive'::uuid, pg_temp.c(21), :'req_role_a1'::uuid,
  pg_temp.results(:'req_role_a1'::uuid, 1, 1));
insert into r select 'rec-unknown-request', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), pg_catalog.gen_random_uuid(),
  pg_temp.results(:'req_role_a1'::uuid, 1, 1));
set local role provena_migrator;
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from r
  where name like 'rec-%' and name in ('rec-other-request', 'rec-b-ask', 'rec-a-ask-by-b', 'rec-b-conn-a-request',
    'rec-a-conn-b-company', 'rec-inactive', 'rec-unknown-request') and v = '{"outcome":"not_found"}'::jsonb),
  array['rec-a-ask-by-b', 'rec-a-conn-b-company', 'rec-b-ask', 'rec-b-conn-a-request', 'rec-inactive',
    'rec-other-request', 'rec-unknown-request'],
  'an ask of another request or Company, a request of another Company, a connection paired with another Company, an inactive connection and an unknown request are all not found');
select is((select pg_catalog.count(*)::integer from app.context_ask_results), :results_before, 'the refused reports wrote nothing');

-- Bad report shapes are invalid and lock nothing.
select pg_temp.ask_at(:'req_role_a1'::uuid, 1) as ask_one
\gset
select pg_temp.ask_at(:'req_role_a1'::uuid, 2) as ask_two
\gset
set local role provena_worker;
insert into r select 'shape-' || shape.name, pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), :'req_role_a1'::uuid, shape.body)
from (values
  ('empty', '[]'::jsonb),
  ('object', pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid, 'outcome', 'found')),
  ('scalar entry', '[1]'::jsonb),
  ('missing outcome', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid))),
  ('missing ask', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('outcome', 'found'))),
  ('extra key', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid,
    'outcome', 'found', 'itemCount', 3))),
  ('bad outcome', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid, 'outcome', 'maybe'))),
  ('numeric outcome', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid, 'outcome', 1))),
  ('bad uuid', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', 'not-a-uuid', 'outcome', 'found'))),
  ('upper uuid', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId',
    pg_catalog.upper(:'ask_one'), 'outcome', 'found'))),
  ('numeric ask', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', 7, 'outcome', 'found'))),
  ('duplicate', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid, 'outcome', 'found'),
    pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid, 'outcome', 'declined'))),
  ('fifty-one', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('askId', pg_catalog.gen_random_uuid(),
    'outcome', 'found')) from pg_catalog.generate_series(1, 51))),
  ('null results', null::jsonb)) as shape(name, body);
insert into r select 'shape-null-request', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), null,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid, 'outcome', 'found')));
insert into r select 'shape-null-connection', pg_temp.record(null, pg_temp.c(21), :'req_role_a1'::uuid,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'ask_one'::uuid, 'outcome', 'found')));
insert into r select 'all-asks', pg_temp.record(:'conn_a1'::uuid, pg_temp.c(21), :'req_role_a1'::uuid,
  pg_temp.results(:'req_role_a1'::uuid, 1, 9, 'declined'));
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from r where name like 'shape-%'
  and v = '{"outcome":"invalid_request"}'::jsonb), 16, 'every malformed report is invalid_request');
select is((select v - 'requestId' from r where name = 'all-asks'), pg_catalog.jsonb_build_object('outcome', 'recorded',
  'status', 'fulfilled', 'recordedCount', 9, 'alreadyReportedCount', 0, 'openAskCount', 0),
  'a report of every ask of a request at once fulfils it from queued');
select is((select pg_catalog.jsonb_build_object('started', first_activity_at is not null, 'fulfilled', fulfilled_at is not null)
  from app.context_requests where id = :'req_role_a1'::uuid),
  pg_catalog.jsonb_build_object('started', true, 'fulfilled', true), 'a request fulfilled at once is also stamped as started');
select is((select pg_catalog.count(*)::integer from app.context_ask_results
  where ask_id in (select id from app.context_request_asks where request_id = :'req_role_a1'::uuid)), 9,
  'only the whole valid report was stored');

-- Refresh.
select pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(52)) as req_role_a2
\gset
select pg_temp.outbox_count() as events_before_refresh
\gset
set local role provena_web;
insert into r select 'refresh-company', pg_temp.refresh(pg_temp.c(21));
insert into r select 'refresh-company-again', pg_temp.refresh(pg_temp.c(21));
insert into r select 'refresh-role-open', pg_temp.refresh(pg_temp.c(21), pg_temp.c(52));
insert into r select 'refresh-role-a1', pg_temp.refresh(pg_temp.c(21), pg_temp.c(51));
insert into r select 'refresh-role-a1-again', pg_temp.refresh(pg_temp.c(21), pg_temp.c(51));
insert into r select 'refresh-crossed', pg_temp.refresh(pg_temp.c(21), pg_temp.c(55));
insert into r select 'refresh-gamma', pg_temp.refresh(pg_temp.c(23));
insert into r select 'refresh-gamma-role', pg_temp.refresh(pg_temp.c(23), pg_temp.c(56));
insert into r select 'refresh-paused', pg_temp.refresh(pg_temp.c(21), pg_temp.c(53));
insert into r select 'refresh-archived-role', pg_temp.refresh(pg_temp.c(21), pg_temp.c(54));
insert into r select 'refresh-unknown-company', pg_temp.refresh(pg_catalog.gen_random_uuid());
insert into r select 'refresh-leaver', pg_temp.refresh(pg_temp.c(21), null, pg_temp.c(12), pg_temp.c(2));
insert into r select 'refresh-null-company', private.request_context_refresh(pg_temp.c(11), pg_temp.c(1), null, null, pg_temp.c(902));
insert into r select 'refresh-null-corr', private.request_context_refresh(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null);
set local role provena_migrator;

select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'kind', v->>'kind')
  from r where name = 'refresh-company'),
  pg_catalog.jsonb_build_object('outcome', 'queued', 'kind', 'refresh'),
  'a refresh is queued for the Company once its first request was fulfilled and its window has passed');
select is((select pg_catalog.jsonb_build_object('company', company_id, 'role', role_id, 'by', queued_by,
    'member', requested_by_member_id, 'asks', (select pg_catalog.count(*) from app.context_request_asks as ask_row
      where ask_row.request_id = request_row.id))
  from app.context_requests as request_row where id = (select (v->>'requestId')::uuid from r where name = 'refresh-company')),
  pg_catalog.jsonb_build_object('company', pg_temp.c(21), 'role', null, 'by', 'member', 'member', pg_temp.c(11), 'asks', 9),
  'a Company refresh holds the nine company asks and names the Member');
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'same',
    v->>'requestId' = (select r2.v->>'requestId' from r as r2 where r2.name = 'refresh-company'),
    'event', v->'outboxEventId') from r where name = 'refresh-company-again'),
  pg_catalog.jsonb_build_object('outcome', 'already_open', 'same', true, 'event', null),
  'a second refresh returns the open one and no event');
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'kind', v->>'kind', 'same',
    v->>'requestId' = :'req_role_a2') from r where name = 'refresh-role-open'),
  pg_catalog.jsonb_build_object('outcome', 'already_open', 'kind', 'role_initial', 'same', true),
  'a refresh for a Role whose first request is still open returns that request');
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'kind', v->>'kind')
  from r where name = 'refresh-role-a1'),
  pg_catalog.jsonb_build_object('outcome', 'queued', 'kind', 'refresh'),
  'a refresh for a Role whose first request was fulfilled is queued');
select is((select pg_catalog.jsonb_build_object('role', role_id, 'asks', (select pg_catalog.count(*)
    from app.context_request_asks as ask_row where ask_row.request_id = request_row.id))
  from app.context_requests as request_row where id = (select (v->>'requestId')::uuid from r where name = 'refresh-role-a1')),
  pg_catalog.jsonb_build_object('role', pg_temp.c(51), 'asks', 9), 'a Role refresh holds the nine role asks');
select is((select v->>'outcome' from r where name = 'refresh-role-a1-again'), 'already_open',
  'a second Role refresh returns the open one');
select is((select pg_catalog.count(*)::integer from app.context_requests
  where kind = 'refresh' and company_id = pg_temp.c(21)), 2, 'two refreshes exist for Acme, one per scope');
select is(pg_temp.outbox_count(), :events_before_refresh + 2, 'each queued refresh wrote one event and no other call wrote one');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'context_request.queued'
  and after_json->>'kind' = 'refresh'), 2, 'each queued refresh wrote one audit row');
select is((select v from r where name = 'refresh-crossed'), '{"outcome":"not_found"}'::jsonb,
  'a Role of another Company is not found for this Company');
select is((select v from r where name = 'refresh-gamma'), '{"outcome":"no_active_connection"}'::jsonb,
  'a Company with no active connection cannot be refreshed');
select is((select v from r where name = 'refresh-gamma-role'), '{"outcome":"no_active_connection"}'::jsonb,
  'nor can its Role');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from r
  where name in ('refresh-paused', 'refresh-archived-role', 'refresh-unknown-company') and v = '{"outcome":"not_found"}'::jsonb),
  array['refresh-archived-role', 'refresh-paused', 'refresh-unknown-company'],
  'a paused or archived Role and an unknown Company are not found');
select is((select v from r where name = 'refresh-leaver'), '{"outcome":"actor_forbidden"}'::jsonb, 'a revoked Member is forbidden');
select is((select pg_catalog.array_agg(name order by name) from r
  where name in ('refresh-null-company', 'refresh-null-corr') and v = '{"outcome":"invalid_request"}'::jsonb),
  array['refresh-null-company', 'refresh-null-corr'], 'a missing Company or correlation id is invalid');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(23)
  and kind <> 'follow_up'), 0, 'the refused refreshes wrote no request for Gamma');

-- A refresh ends the answer window of the earlier fulfilled request of its scope.
select is((select pg_catalog.jsonb_build_object('roleInitial', superseded_at is not null)
  from app.context_requests where id = :'req_role_a1'::uuid),
  pg_catalog.jsonb_build_object('roleInitial', true),
  'a refresh supersedes the fulfilled request it follows');
select is((select superseded_at is not null from app.context_requests where id = :'req_company'::uuid), true,
  'a Company refresh supersedes the fulfilled company_initial');
select is((select superseded_at is null from app.context_requests where id = :'req_role_a2'::uuid), true,
  'an open request is not superseded');
select is(pg_temp.open_count(:'conn_a2'::uuid, pg_temp.c(21), :'req_role_a1'::uuid), 0,
  'a connection that never reported no longer sees the superseded request''s asks');
select is((select pg_catalog.jsonb_build_object('asks', pg_catalog.count(*), 'codes', pg_catalog.count(distinct open_ask.ask_code))
  from private.open_context_asks_for_connection(:'conn_a2'::uuid, pg_temp.c(21)) as open_ask
  where open_ask.role_id = pg_temp.c(51)),
  pg_catalog.jsonb_build_object('asks', 9, 'codes', 9), 'the Role''s asks are open once, in the refresh');
set local role provena_worker;
insert into r select 'rec-superseded', pg_temp.record(:'conn_a2'::uuid, pg_temp.c(21), :'req_role_a1'::uuid,
  pg_temp.results(:'req_role_a1'::uuid, 1, 1));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'rec-superseded'), 'request_closed',
  'a report on a superseded request is request_closed');

-- A refresh past its window expires, and a new one is queued.
select (v->>'requestId')::uuid as refresh_role_request from r where name = 'refresh-role-a1'
\gset
update app.context_requests
set queued_at = queued_at - interval '15 days', expires_at = expires_at - interval '15 days'
where id = :'refresh_role_request'::uuid;
set local role provena_web;
insert into r select 'refresh-after-expiry', pg_temp.refresh(pg_temp.c(21), pg_temp.c(51));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'refresh-after-expiry'), 'queued',
  'a refresh queues again once the open one is past its window');
select is((select pg_catalog.jsonb_build_object('status', status, 'recorded', expired_at is not null)
  from app.context_requests where id = :'refresh_role_request'::uuid),
  pg_catalog.jsonb_build_object('status', 'expired', 'recorded', true), 'the old refresh is recorded as expired');
select is((select v->>'requestId' <> :'refresh_role_request' from r where name = 'refresh-after-expiry'), true,
  'the new refresh is a new request');

-- Expiry: Company E has one connection and one request, 14 days old.
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(24), 'Echo Requests', 'echo-requests', 'UTC', pg_temp.c(11));
select pg_temp.mkconn(pg_temp.c(321), pg_temp.c(24), 'Eve Echo', array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents']);
select private.queue_initial_context_requests(pg_temp.c(24), 'client_connect', pg_temp.c(900), 200) as echo_queue
\gset
select pg_temp.req_of('company_initial', pg_temp.c(24)) as req_echo
\gset
select pg_temp.c(321) as conn_e
\gset
set local role provena_worker;
insert into r select 'echo-status-open', private.load_client_connection_status(:'conn_e'::uuid, pg_temp.c(24));
set local role provena_web;
insert into r select 'echo-company-open', private.load_company_client_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(24));
set local role provena_migrator;
select is((select v->'openRequest' from r where name = 'echo-status-open'), 'true'::jsonb,
  'a connection with an open ask reads openRequest true in the status door');
select is((select v->'connections'->0->'openRequest' from r where name = 'echo-company-open'), 'true'::jsonb,
  'and in the Member''s connection read');

update app.context_requests
set queued_at = pg_catalog.transaction_timestamp() - interval '14 days', expires_at = pg_catalog.transaction_timestamp()
where id = :'req_echo'::uuid;
set local role provena_worker;
insert into r select 'echo-load', pg_temp.load_asks(:'conn_e'::uuid, pg_temp.c(24));
insert into r select 'echo-record', pg_temp.record(:'conn_e'::uuid, pg_temp.c(24), :'req_echo'::uuid,
  pg_temp.results(:'req_echo'::uuid, 1, 2));
insert into r select 'echo-status-expired', private.load_client_connection_status(:'conn_e'::uuid, pg_temp.c(24));
set local role provena_web;
insert into r select 'echo-company-expired', private.load_company_client_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(24));
set local role provena_migrator;
select is((select v->'asks' from r where name = 'echo-load'), '[]'::jsonb, 'a request 14 days old is not listed');
select is((select v from r where name = 'echo-record'), pg_catalog.jsonb_build_object('outcome', 'request_closed',
  'requestId', :'req_echo'::uuid, 'status', 'expired'), 'a result for it is request_closed, reported as expired');
select is((select v->'openRequest' from r where name = 'echo-status-expired'), 'false'::jsonb,
  'an expired request does not make openRequest true');
select is((select v->'connections'->0->'openRequest' from r where name = 'echo-company-expired'), 'false'::jsonb,
  'nor in the Member''s connection read');
select is((select status from app.context_requests where id = :'req_echo'::uuid), 'queued',
  'time decides: nothing has recorded the expiry yet');
select is((select pg_catalog.count(*)::integer from app.context_ask_results
  where ask_id in (select id from app.context_request_asks where request_id = :'req_echo'::uuid)), 0,
  'a closed report wrote nothing');

-- Sweep: expire, cancel, then queue what is missing.
select pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(57)) as req_role_57
\gset
update app.roles set status = 'archived', archived_at = pg_catalog.now(), time_zone = 'UTC' where id = pg_temp.c(57);
select is(pg_temp.open_count(:'conn_a2'::uuid, pg_temp.c(21), :'req_role_57'::uuid), 0,
  'the asks of a Role archived after its request was queued are no longer open');
set local role provena_worker;
insert into r select 'archived-role-record', pg_temp.record(:'conn_a2'::uuid, pg_temp.c(21), :'req_role_57'::uuid,
  pg_temp.results(:'req_role_57'::uuid, 1, 1));
insert into r select 'sweep-1', pg_temp.sweep(500);
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'archived-role-record'), 'request_closed',
  'a result for a request of an archived Role is request_closed');
select is((select v from r where name = 'sweep-1'), pg_catalog.jsonb_build_object('outcome', 'swept', 'expiredCount', 1,
  'cancelledCount', 1, 'queuedCount', 0, 'hasMore', false),
  'the first sweep expires the old request, cancels the archived Role''s and queues nothing');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from r, pg_catalog.jsonb_object_keys(v) k where name = 'sweep-1'),
  array['cancelledCount', 'expiredCount', 'hasMore', 'outcome', 'queuedCount'], 'the sweep answers with counts only');
select is((select v::text !~ '[a-f0-9]{8}-[a-f0-9]{4}' from r where name = 'sweep-1'), true, 'the sweep answer holds no identifier');
select is((select pg_catalog.jsonb_build_object('status', status, 'expired', expired_at is not null)
  from app.context_requests where id = :'req_echo'::uuid),
  pg_catalog.jsonb_build_object('status', 'expired', 'expired', true), 'the sweep records the expiry');
select is((select pg_catalog.jsonb_build_object('status', status, 'reason', cancel_reason, 'at', cancelled_at is not null)
  from app.context_requests where id = :'req_role_57'::uuid),
  pg_catalog.jsonb_build_object('status', 'cancelled', 'reason', 'role_archived', 'at', true),
  'the sweep cancels the request of an archived Role');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(24)), 1,
  'an expired company_initial is not queued again: a Company gets one, ever');

-- Roles made elsewhere, and a connected Company that no door has seen.
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(25), 'Delta Requests', 'delta-requests', 'UTC', pg_temp.c(11));
select pg_temp.mkconn(pg_temp.c(331), pg_temp.c(25), 'Dev Delta', array['slack', 'google_drive']);
select pg_temp.c(331) as conn_d
\gset
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.c(59), pg_temp.c(21), 'Acme Chat Role', 'draft', null, pg_temp.c(11)),
  (pg_temp.c(61), pg_temp.c(25), 'Delta Draft Role', 'draft', null, pg_temp.c(11)),
  (pg_temp.c(62), pg_temp.c(25), 'Delta Active Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(63), pg_temp.c(25), 'Delta Paused Role', 'paused', 'UTC', pg_temp.c(11));
select pg_temp.outbox_count() as events_before_sweep
\gset
set local role provena_worker;
insert into r select 'sweep-limit', pg_temp.sweep(1);
set local role provena_migrator;
select is((select v from r where name = 'sweep-limit'), pg_catalog.jsonb_build_object('outcome', 'swept', 'expiredCount', 0,
  'cancelledCount', 0, 'queuedCount', 1, 'hasMore', true), 'a sweep limited to one queues one request and says more is left');
select is((select pg_catalog.jsonb_build_object('kind', kind, 'role', role_id, 'by', queued_by, 'member', requested_by_member_id)
  from app.context_requests where company_id = pg_temp.c(21) and role_id = pg_temp.c(59)),
  pg_catalog.jsonb_build_object('kind', 'role_initial', 'role', pg_temp.c(59), 'by', 'sweep', 'member', null),
  'it queued the missing role_initial of the Role made elsewhere, as the sweep');
set local role provena_worker;
insert into r select 'sweep-rest', pg_temp.sweep(500);
insert into r select 'sweep-quiet', pg_temp.sweep(500);
insert into r select 'sweep-zero', pg_temp.sweep(0);
insert into r select 'sweep-big', pg_temp.sweep(501);
insert into r select 'sweep-null', private.sweep_context_requests(10, null);
set local role provena_migrator;
select is((select v from r where name = 'sweep-rest'), pg_catalog.jsonb_build_object('outcome', 'swept', 'expiredCount', 0,
  'cancelledCount', 0, 'queuedCount', 3, 'hasMore', false),
  'the next sweep queues the connected Company''s company_initial and the requests of its draft and active Roles');
select is((select v from r where name = 'sweep-quiet'), pg_catalog.jsonb_build_object('outcome', 'swept', 'expiredCount', 0,
  'cancelledCount', 0, 'queuedCount', 0, 'hasMore', false), 'a further sweep queues nothing');
select is((select pg_catalog.array_agg(name order by name) from r
  where name in ('sweep-zero', 'sweep-big', 'sweep-null') and v = '{"outcome":"invalid_request"}'::jsonb),
  array['sweep-big', 'sweep-null', 'sweep-zero'], 'a limit outside 1 to 500 or no correlation id is invalid');
select is((select pg_catalog.jsonb_object_agg(kind, n) from (select kind, pg_catalog.count(*)::integer as n
  from app.context_requests where company_id = pg_temp.c(25) group by kind) counts),
  '{"company_initial": 1, "role_initial": 2}'::jsonb, 'Delta has a company_initial and a request for each draft and active Role');
select is((select pg_catalog.count(*)::integer from app.context_requests
  where company_id = pg_temp.c(25) and queued_by = 'sweep' and role_id is distinct from pg_temp.c(63)), 3,
  'the sweep queued all of them');
select is((select pg_catalog.count(*)::integer from app.context_requests where role_id = pg_temp.c(63)), 0,
  'a paused Role is skipped');
select is(pg_temp.outbox_count(), :events_before_sweep + 4, 'each queued request wrote one event');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(23)
  and kind <> 'follow_up'), 0, 'the sweep never touches a Company with no active connection');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(22)), 2,
  'the sweep adds nothing to a Company that already has its requests');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'context_request.queued'), 4,
  'the sweep writes no audit row: only the Role door and the three queued refreshes did');

-- A past-due open Company request and a Role with none, swept together.
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(26), 'Foxtrot Requests', 'foxtrot-requests', 'UTC', pg_temp.c(11));
select pg_temp.mkconn(pg_temp.c(341), pg_temp.c(26), 'Fay Foxtrot', array['slack']);
select private.queue_context_request(pg_temp.c(26), null, 'company_initial', 'client_connect', null, pg_temp.c(900));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
values (pg_temp.c(65), pg_temp.c(26), 'Foxtrot Draft Role', 'draft', null, pg_temp.c(11));
update app.context_requests
set queued_at = queued_at - interval '15 days', expires_at = expires_at - interval '15 days'
where company_id = pg_temp.c(26) and kind = 'company_initial';
set local role provena_worker;
insert into r select 'sweep-foxtrot', pg_temp.sweep(500);
set local role provena_migrator;
select is((select v->>'queuedCount' from r where name = 'sweep-foxtrot'), '1',
  'a sweep queues the Role''s request while it records the Company request''s expiry');
select is((select pg_catalog.jsonb_build_object('company', (select status from app.context_requests
      where company_id = pg_temp.c(26) and kind = 'company_initial'),
    'role', (select pg_catalog.count(*) from app.context_requests where role_id = pg_temp.c(65) and kind = 'role_initial')))
  , pg_catalog.jsonb_build_object('company', 'expired', 'role', 1),
  'the past-due Company request is expired and the Role has its request');

-- openRequest in the replaced doors.
set local role provena_worker;
insert into r select 'd-status-open', private.load_client_connection_status(:'conn_d'::uuid, pg_temp.c(25));
set local role provena_web;
insert into r select 'd-company-open', private.load_company_client_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(25));
insert into r select 'a-company', private.load_company_client_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21));
set local role provena_migrator;
select is((select v->'openRequest' from r where name = 'd-status-open'), 'true'::jsonb,
  'the status door says an ask is open for the connection');
select is((select v->'connections'->0->'openRequest' from r where name = 'd-company-open'), 'true'::jsonb,
  'the connection read says so too');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from r, pg_catalog.jsonb_object_keys(v) k where name = 'd-status-open'),
  array['companyName', 'contactName', 'openRequest', 'outcome', 'sourceGroups'], 'the status door keeps its exact keys');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C") from (select distinct k
  from r, pg_catalog.jsonb_array_elements(v->'connections') element, pg_catalog.jsonb_object_keys(element) k
  where name = 'a-company') distinct_keys),
  array['assistant', 'callsLast7Days', 'companyDomainMismatch', 'connectedAt', 'connectionId', 'contactEmail',
    'contactName', 'contactTitle', 'disconnectReason', 'endReason', 'endedAt', 'lastSeenAt', 'lockVersion',
    'openRequest', 'pendingCodeExpiresAt', 'refreshExpiresAt', 'reportedSourceGroups', 'sourceGroups',
    'sourcesReportedAt', 'status'],
  'the connection read keeps its exact keys');
select is((select pg_catalog.jsonb_object_agg(element->>'connectionId', element->'openRequest')
  from r, pg_catalog.jsonb_array_elements(v->'connections') element where name = 'a-company'),
  pg_catalog.jsonb_build_object(:'conn_a1', true, :'conn_a2', true, :'conn_a3', true, :'conn_inactive', false),
  'in Acme every active connection with an unanswered ask reads true and the inactive one reads false');

set local role provena_worker;
insert into r select 'd-rec-company', pg_temp.record(:'conn_d'::uuid, pg_temp.c(25),
  pg_temp.req_of('company_initial', pg_temp.c(25)), pg_temp.results(pg_temp.req_of('company_initial', pg_temp.c(25)), 1, 9, 'declined'));
insert into r select 'd-rec-role-1', pg_temp.record(:'conn_d'::uuid, pg_temp.c(25),
  pg_temp.req_of('role_initial', pg_temp.c(25), pg_temp.c(61)),
  pg_temp.results(pg_temp.req_of('role_initial', pg_temp.c(25), pg_temp.c(61)), 1, 9, 'found'));
insert into r select 'd-status-partial', private.load_client_connection_status(:'conn_d'::uuid, pg_temp.c(25));
insert into r select 'd-rec-role-2', pg_temp.record(:'conn_d'::uuid, pg_temp.c(25),
  pg_temp.req_of('role_initial', pg_temp.c(25), pg_temp.c(62)),
  pg_temp.results(pg_temp.req_of('role_initial', pg_temp.c(25), pg_temp.c(62)), 1, 9, 'nothing_found'));
insert into r select 'd-status-done', private.load_client_connection_status(:'conn_d'::uuid, pg_temp.c(25));
set local role provena_web;
insert into r select 'd-company-done', private.load_company_client_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(25));
set local role provena_migrator;
select is((select v->'openRequest' from r where name = 'd-status-partial'), 'true'::jsonb,
  'one unanswered request is enough to keep openRequest true');
select is((select v->'openRequest' from r where name = 'd-status-done'), 'false'::jsonb,
  'once the connection has reported every open ask the status door says false');
select is((select v->'connections'->0->'openRequest' from r where name = 'd-company-done'), 'false'::jsonb,
  'and so does the connection read');
select is((select pg_catalog.array_agg(status order by status) from app.context_requests where company_id = pg_temp.c(25)),
  array['fulfilled', 'fulfilled', 'fulfilled'], 'every request of Delta is fulfilled');

-- Cancelling with the Company, and the limit on how many asks one read returns.
update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.c(22);
set local role provena_worker;
insert into r select 'sweep-archived-company', pg_temp.sweep(500);
insert into r select 'load-archived-company', pg_temp.load_asks(:'conn_b'::uuid, pg_temp.c(22));
set local role provena_web;
insert into r select 'role-archived-company', pg_temp.role_ctx(pg_temp.c(55));
set local role provena_migrator;
select is((select v->>'cancelledCount' from r where name = 'sweep-archived-company'), '2',
  'the sweep cancels the open requests of an archived Company');
select is((select pg_catalog.array_agg(distinct cancel_reason) from app.context_requests where company_id = pg_temp.c(22)),
  array['company_archived'], 'with the reason company_archived');
select is((select v from r where name = 'load-archived-company'), '{"outcome":"not_found"}'::jsonb,
  'an archived Company''s connection reads nothing');
select is((select v from r where name = 'role-archived-company'), '{"outcome":"not_found"}'::jsonb,
  'a Role of an archived Company cannot be asked about');

insert into app.roles(id, company_id, title, status, created_by_member_id)
select pg_catalog.gen_random_uuid(), pg_temp.c(21), 'Acme Bulk Role ' || series.n, 'draft', pg_temp.c(11)
from pg_catalog.generate_series(1, 25) as series(n);
select private.queue_initial_context_requests(pg_temp.c(21), 'sweep', pg_temp.c(900), 10) as bulk_first
\gset
select is(:'bulk_first'::jsonb - 'firstOutboxEventId', '{"queuedCount": 10, "hasMore": true}'::jsonb,
  'the initial queue stops at its limit and says Roles are left over');
select private.queue_initial_context_requests(pg_temp.c(21), 'sweep', pg_temp.c(900), 200) as bulk_rest
\gset
select is(:'bulk_rest'::jsonb - 'firstOutboxEventId', '{"queuedCount": 15, "hasMore": false}'::jsonb,
  'the rest are queued by the next call');
set local role provena_worker;
insert into r select 'load-bulk', pg_temp.load_asks(:'conn_a2'::uuid, pg_temp.c(21));
set local role provena_migrator;
select is((select pg_catalog.jsonb_array_length(v->'asks') from r where name = 'load-bulk'), 200,
  'a read returns at most 200 asks');
select is((select v->'truncated' from r where name = 'load-bulk'), 'true'::jsonb, 'and says it was cut short');

select * from finish();
rollback;
