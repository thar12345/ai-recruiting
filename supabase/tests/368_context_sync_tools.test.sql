-- Sync tools: the Role reference, the reported sources, the ask link on submitted items and the
-- re-signed accept door with the two read doors that gained keys.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36800000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;

-- One statement run and rolled back. The result is the violated constraint, the SQLSTATE when none
-- is named, or 'none' when it was accepted.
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
create function pg_temp.res(p_name text) returns jsonb language sql stable as $fn$
  select v from r where name = p_name;
$fn$;
create function pg_temp.keep(p_name text, p_result jsonb) returns void language sql as $fn$
  insert into r (name, v) values (p_name, p_result);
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

-- The request of a kind and scope, and the ask of a request at a catalogue position.
create function pg_temp.req_of(p_kind text, p_company uuid, p_role uuid default null)
returns uuid language sql stable security definer as $fn$
  select request_row.id from app.context_requests as request_row
  where request_row.kind = p_kind and request_row.company_id = p_company
    and request_row.role_id is not distinct from p_role
  order by request_row.queued_at, request_row.id limit 1;
$fn$;
create function pg_temp.ask_at(p_request uuid, p_position integer) returns uuid language sql stable security definer as $fn$
  select ask_row.id from app.context_request_asks as ask_row
  where ask_row.request_id = p_request and ask_row.position = p_position;
$fn$;
-- The opaque reference of a fixture Role, as the assistant is shown it.
create function pg_temp.ref(n integer) returns uuid language sql stable security definer as $fn$
  select role_row.public_id from app.roles as role_row where role_row.id = pg_temp.c(n);
$fn$;

-- The accept door as the worker, with defaults for everything a case does not vary.
create function pg_temp.sub(p_content text, p_idem text, p_ask uuid default null, p_ref uuid default null,
  p_conn uuid default pg_temp.c(301), p_company uuid default pg_temp.c(21),
  p_kind text default 'note', p_group text default 'slack', p_origin text default 'Slack · Hiring',
  p_title text default 'Hiring note', p_key text default null, p_idx integer default 1,
  p_count integer default 1, p_corr uuid default pg_temp.c(900)) returns jsonb language sql as $fn$
  select private.accept_context_item_part(p_conn, p_company, p_ask, p_ref, p_kind, p_group, p_origin, p_title,
    null, null, p_key, p_idx, p_count, p_content, p_idem, p_corr);
$fn$;
create function pg_temp.report(p_connection uuid, p_company uuid, p_groups text[]) returns jsonb language sql as $fn$
  select private.record_reported_context_sources(p_connection, p_company, p_groups);
$fn$;
create function pg_temp.load_asks(p_connection uuid, p_company uuid) returns jsonb language sql as $fn$
  select private.load_open_context_asks(p_connection, p_company);
$fn$;
create function pg_temp.item_of(p_name text) returns app.context_items language sql stable security definer as $fn$
  select item_row from app.context_items as item_row where item_row.id = (pg_temp.res(p_name)->>'itemId')::uuid;
$fn$;
create function pg_temp.request_state(p_request uuid) returns text language sql stable security definer as $fn$
  select request_row.status || ':' || (request_row.first_activity_at is not null)::text
  from app.context_requests as request_row where request_row.id = p_request;
$fn$;
create function pg_temp.keys_of(p_value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate pg_catalog."C") from pg_catalog.jsonb_object_keys(p_value) k;
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129161622'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the sync tools revision is additive and keeps the runtime floor');

select has_function('private', 'accept_context_item_part',
  array['uuid','uuid','uuid','uuid','text','text','text','text','text','date','text','integer','integer','text','text','uuid'],
  'the accept door exists with the ask id and the Role reference');
select hasnt_function('private', 'accept_context_item_part',
  array['uuid','uuid','uuid','text','text','text','text','text','date','text','integer','integer','text','text','uuid'],
  'the old accept door signature is gone');
select has_function('private', 'record_reported_context_sources', array['uuid','uuid','text[]'],
  'the reported sources door exists');
select has_function('private', 'load_open_context_asks', array['uuid','uuid'], 'the open ask read exists');
select has_function('private', 'load_company_client_connections', array['uuid','uuid','uuid'],
  'the Member connection read exists');

select ok(not exists(
  select 1 from (values
    ('private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)'),
    ('private.load_open_context_asks(uuid,uuid)'),
    ('private.record_reported_context_sources(uuid,uuid,text[])')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the worker runtime can call a worker door');
select ok(pg_catalog.has_function_privilege('provena_worker',
    'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.load_open_context_asks(uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.record_reported_context_sources(uuid,uuid,text[])', 'EXECUTE'),
  'the worker runtime can call all three worker doors');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.load_company_client_connections(uuid,uuid,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, 'private.load_company_client_connections(uuid,uuid,uuid)', 'EXECUTE')),
  'only the web runtime can call the Member connection read');
select is((select pg_catalog.array_agg(proc.provolatile::text || proc.prosecdef::text
    order by proc.oid::regprocedure::text collate pg_catalog."C")
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)'::regprocedure,
    'private.record_reported_context_sources(uuid,uuid,text[])'::regprocedure])),
  array['vtrue', 'vtrue'], 'both writers are volatile security definer functions');
select ok(not exists(select 1 from pg_catalog.pg_proc as proc
  where proc.oid = any(array[
    'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)'::regprocedure,
    'private.load_open_context_asks(uuid,uuid)'::regprocedure,
    'private.load_company_client_connections(uuid,uuid,uuid)'::regprocedure,
    'private.record_reported_context_sources(uuid,uuid,text[])'::regprocedure])
    and proc.proconfig is distinct from array['search_path=""']),
  'every replaced or new function has an empty search path');

select is((select pg_catalog.array_agg(attribute.attname || ':' || pg_catalog.format_type(attribute.atttypid, attribute.atttypmod)
    || ':' || attribute.attnotnull::text order by attribute.attname collate pg_catalog."C")
  from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'app.roles'::regclass and attribute.attname = 'public_id'),
  array['public_id:uuid:true'], 'a Role has a not null uuid public id');
select ok((select pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid) like '%gen_random_uuid()'
  from pg_catalog.pg_attrdef as default_row
  where default_row.adrelid = 'app.roles'::regclass
    and default_row.adnum = (select attnum from pg_catalog.pg_attribute
      where attrelid = 'app.roles'::regclass and attname = 'public_id')),
  'the Role reference defaults to a random uuid');
select is((select pg_catalog.array_agg(attribute.attrelid::regclass::text || '.' || attribute.attname || ':'
    || pg_catalog.format_type(attribute.atttypid, attribute.atttypmod) || ':' || attribute.attnotnull::text
    order by attribute.attrelid::regclass::text collate pg_catalog."C", attribute.attname collate pg_catalog."C")
  from pg_catalog.pg_attribute as attribute
  where (attribute.attrelid = 'app.client_connections'::regclass
      and attribute.attname in ('reported_source_groups', 'sources_reported_at'))
    or (attribute.attrelid = 'app.context_items'::regclass and attribute.attname in ('ask_id', 'ask_linked'))),
  array['app.client_connections.reported_source_groups:text[]:false',
    'app.client_connections.sources_reported_at:timestamp with time zone:false',
    'app.context_items.ask_id:uuid:false', 'app.context_items.ask_linked:boolean:false'],
  'the new columns have the documented types and are nullable');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = any(array['roles_public_id_key', 'client_connections_reported_sources_check',
    'client_connections_reported_sources_at', 'context_items_ask_fkey', 'context_items_ask_link'])),
  array['client_connections_reported_sources_at', 'client_connections_reported_sources_check', 'context_items_ask_fkey',
    'context_items_ask_link', 'roles_public_id_key'],
  'the key, checks and foreign key exist under their names');
select ok(exists(select 1 from pg_catalog.pg_indexes where schemaname = 'app' and indexname = 'context_items_ask_idx'),
  'the ask index exists');

-- Fixtures: two Companies, Roles in every state, a Member and the assistant client.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'sync-owner@example.test', 'Sync Owner');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Sync', 'acme-sync', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Sync', 'beta-sync', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Active Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(52), pg_temp.c(21), 'Acme Draft Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(21), 'Acme Archived Role', 'archived', 'UTC', pg_catalog.now(), pg_temp.c(11)),
  (pg_temp.c(54), pg_temp.c(22), 'Beta Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(55), pg_temp.c(21), 'Acme Cancelled Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(56), pg_temp.c(21), 'Acme Fulfilled Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(57), pg_temp.c(21), 'Acme Slow Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(58), pg_temp.c(21), 'Acme Duplicate Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(59), pg_temp.c(21), 'Acme Superseded Role', 'draft', null, null, pg_temp.c(11));
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://sync.example.test/meta', 'cimd', 'Sync Client',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.hash('client-101'), pg_catalog.now());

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

select pg_temp.mkconn(pg_temp.c(301), pg_temp.c(21), 'Acme One', array['slack', 'google_drive']);
select pg_temp.mkconn(pg_temp.c(302), pg_temp.c(21), 'Acme Two', array['gmail']);
select pg_temp.mkconn(pg_temp.c(303), pg_temp.c(21), 'Acme Gone', array['slack']);
select pg_temp.mkconn(pg_temp.c(311), pg_temp.c(22), 'Beta One', array['slack', 'notion']);
update app.client_connections
set status = 'inactive', ended_at = pg_catalog.now() - interval '1 day', end_reason = 'client_revocation'
where id = pg_temp.c(303);

select ok((select pg_catalog.count(*) = pg_catalog.count(distinct public_id) and pg_catalog.bool_and(public_id is not null)
  from app.roles where id in (select pg_temp.c(n) from generate_series(51, 59) n)),
  'every Role has its own non-null public id, none of them its row id');
select ok((select pg_catalog.bool_and(public_id <> id) from app.roles where id in (select pg_temp.c(n) from generate_series(51, 59) n)),
  'a Role reference is never the row id');

-- Constraints, by direct update as the owner.
select is(pg_temp.try_sql($sql$update app.client_connections set reported_source_groups = array['sharepoint'],
  sources_reported_at = pg_catalog.now() where id = '36800000-0000-4000-8000-000000000301'$sql$),
  'client_connections_reported_sources_check', 'an unknown reported group is refused');
select is(pg_temp.try_sql($sql$update app.client_connections set reported_source_groups = array['slack', null],
  sources_reported_at = pg_catalog.now() where id = '36800000-0000-4000-8000-000000000301'$sql$),
  'client_connections_reported_sources_check', 'a null reported group is refused');
select is(pg_temp.try_sql($sql$update app.client_connections set reported_source_groups = array['slack', 'google_drive',
  'gmail', 'notion', 'meeting_notes', 'other_documents', 'slack'], sources_reported_at = pg_catalog.now()
  where id = '36800000-0000-4000-8000-000000000301'$sql$),
  'client_connections_reported_sources_check', 'seven reported groups are refused');
select is(pg_temp.try_sql($sql$update app.client_connections set sources_reported_at = pg_catalog.now()
  where id = '36800000-0000-4000-8000-000000000301'$sql$),
  'client_connections_reported_sources_at', 'a report time without groups is refused');
select is(pg_temp.try_sql($sql$update app.client_connections set reported_source_groups = array['slack']
  where id = '36800000-0000-4000-8000-000000000301'$sql$),
  'client_connections_reported_sources_at', 'groups without a report time are refused');
select is(pg_temp.try_sql($sql$update app.client_connections set reported_source_groups = '{}',
  sources_reported_at = pg_catalog.now() where id = '36800000-0000-4000-8000-000000000301'$sql$),
  'none', 'an empty report is accepted');

-- The Company and Role requests the cases below answer.
select private.queue_context_request(pg_temp.c(21), null, 'company_initial', 'client_connect', null, pg_temp.c(900)) as queued_1
\gset
select private.queue_context_request(pg_temp.c(21), pg_temp.c(51), 'role_initial', 'client_connect', null, pg_temp.c(900)) as queued_2
\gset
select private.queue_context_request(pg_temp.c(21), pg_temp.c(52), 'role_initial', 'client_connect', null, pg_temp.c(900)) as queued_3
\gset
select private.queue_context_request(pg_temp.c(21), pg_temp.c(55), 'role_initial', 'client_connect', null, pg_temp.c(900)) as queued_4
\gset
select private.queue_context_request(pg_temp.c(21), pg_temp.c(56), 'role_initial', 'client_connect', null, pg_temp.c(900)) as queued_5
\gset
select private.queue_context_request(pg_temp.c(21), pg_temp.c(57), 'role_initial', 'client_connect', null, pg_temp.c(900)) as queued_6
\gset
select private.queue_context_request(pg_temp.c(21), pg_temp.c(59), 'role_initial', 'client_connect', null, pg_temp.c(900)) as queued_x
\gset
select private.queue_context_request(pg_temp.c(21), pg_temp.c(58), 'role_initial', 'client_connect', null, pg_temp.c(900)) as queued_7
\gset
select private.queue_context_request(pg_temp.c(22), null, 'company_initial', 'client_connect', null, pg_temp.c(900)) as queued_8
\gset

-- Constraints that need an ask.
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_items (company_id, connection_id, ask_id,
    provenance, kind, source_group, origin_label, title, part_count, status, received_at, receiving_expires_at,
    correlation_id)
  values ('36800000-0000-4000-8000-000000000021', '36800000-0000-4000-8000-000000000301', %L,
    'assistant_reported', 'note', 'slack', 'Slack', 'Fixture', 1, 'receiving', pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours', '36800000-0000-4000-8000-000000000900')$sql$,
  pg_temp.ask_at(pg_temp.req_of('company_initial', pg_temp.c(21)), 1))),
  'context_items_ask_link', 'an ask without its linked flag is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_items (company_id, connection_id, ask_linked,
    provenance, kind, source_group, origin_label, title, part_count, status, received_at, receiving_expires_at,
    correlation_id)
  values ('36800000-0000-4000-8000-000000000021', '36800000-0000-4000-8000-000000000301', true,
    'assistant_reported', 'note', 'slack', 'Slack', 'Fixture', 1, 'receiving', pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours', '36800000-0000-4000-8000-000000000900')$sql$)),
  'context_items_ask_link', 'a linked flag without an ask is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_items (company_id, connection_id, ask_id, ask_linked,
    provenance, kind, source_group, origin_label, title, part_count, status, received_at, receiving_expires_at,
    correlation_id)
  values ('36800000-0000-4000-8000-000000000021', '36800000-0000-4000-8000-000000000301', %L, true,
    'assistant_reported', 'note', 'slack', 'Slack', 'Fixture', 1, 'receiving', pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours', '36800000-0000-4000-8000-000000000900')$sql$,
  pg_temp.ask_at(pg_temp.req_of('company_initial', pg_temp.c(22)), 1))),
  'context_items_ask_fkey', 'an item of one Company cannot name another Company''s ask');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_items (company_id, connection_id, ask_id, ask_linked,
    provenance, kind, source_group, origin_label, title, part_count, status, received_at, receiving_expires_at,
    correlation_id)
  values ('36800000-0000-4000-8000-000000000021', '36800000-0000-4000-8000-000000000301', %L, true,
    'assistant_reported', 'note', 'slack', 'Slack', 'Fixture', 1, 'receiving', pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours', '36800000-0000-4000-8000-000000000900')$sql$,
  pg_temp.ask_at(pg_temp.req_of('company_initial', pg_temp.c(21)), 1))),
  'none', 'an item with its own Company''s ask and the linked flag is accepted');

-- Reported sources. Nothing is reported yet.
set local role provena_web;
insert into r select 'conns-before', private.load_company_client_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21));
set local role provena_migrator;
select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(element->'reportedSourceGroups', element->'sourcesReportedAt'))
  from r, pg_catalog.jsonb_array_elements(v->'connections') element
  where name = 'conns-before' and (element->>'connectionId')::uuid = pg_temp.c(301)),
  '[[null, null]]'::jsonb, 'the Member read shows no reported sources before the first report');
select lock_version as lock_before from app.client_connections where id = pg_temp.c(301)
\gset

set local role provena_worker;
select pg_temp.keep('report-ok', pg_temp.report(pg_temp.c(301), pg_temp.c(21), array['slack', 'gmail']));
set local role provena_migrator;
select is(pg_temp.res('report-ok'), '{"outcome":"recorded","reportedSourceGroups":["gmail","slack"]}'::jsonb,
  'a report is recorded and answered sorted');
select is((select reported_source_groups from app.client_connections where id = pg_temp.c(301)), array['gmail', 'slack'],
  'the groups are stored sorted');
select ok((select sources_reported_at is not null from app.client_connections where id = pg_temp.c(301)),
  'the report time is stored');
select is((select lock_version from app.client_connections where id = pg_temp.c(301)), :'lock_before'::bigint,
  'reporting leaves lock_version alone');
select is((select pg_catalog.array_agg(source_group order by source_group collate pg_catalog."C")
  from app.client_connection_source_grants where connection_id = pg_temp.c(301) and granted),
  array['google_drive', 'slack'], 'reporting leaves the grants alone');
set local role provena_worker;
select pg_temp.keep('report-empty', pg_temp.report(pg_temp.c(301), pg_temp.c(21), array[]::text[]));
set local role provena_migrator;
select is(pg_temp.res('report-empty'), '{"outcome":"recorded","reportedSourceGroups":[]}'::jsonb, 'an empty report is recorded');
select is((select reported_source_groups from app.client_connections where id = pg_temp.c(301)), '{}'::text[],
  'an empty report is stored as an empty list');
set local role provena_worker;
select pg_temp.keep('report-dup', pg_temp.report(pg_temp.c(301), pg_temp.c(21), array['slack', 'slack']));
select pg_temp.keep('report-unknown', pg_temp.report(pg_temp.c(301), pg_temp.c(21), array['sharepoint']));
select pg_temp.keep('report-null-element', pg_temp.report(pg_temp.c(301), pg_temp.c(21), array['slack', null]));
select pg_temp.keep('report-seven', pg_temp.report(pg_temp.c(301), pg_temp.c(21),
  array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents', 'slack']));
select pg_temp.keep('report-null-groups', pg_temp.report(pg_temp.c(301), pg_temp.c(21), null));
select pg_temp.keep('report-null-connection', pg_temp.report(null, pg_temp.c(21), array['slack']));
select pg_temp.keep('report-null-company', pg_temp.report(pg_temp.c(301), null, array['slack']));
select pg_temp.keep('report-other-company', pg_temp.report(pg_temp.c(301), pg_temp.c(22), array['slack']));
select pg_temp.keep('report-inactive', pg_temp.report(pg_temp.c(303), pg_temp.c(21), array['slack']));
select pg_temp.keep('report-unknown-connection', pg_temp.report(pg_catalog.gen_random_uuid(), pg_temp.c(21), array['slack']));
set local role provena_migrator;
select is((select pg_catalog.array_agg(name order by name) from r
  where name in ('report-dup', 'report-unknown', 'report-null-element', 'report-seven', 'report-null-groups',
    'report-null-connection', 'report-null-company') and v = '{"outcome":"invalid_request"}'::jsonb),
  array['report-dup', 'report-null-company', 'report-null-connection', 'report-null-element', 'report-null-groups',
    'report-seven', 'report-unknown'], 'a repeated, unknown, null or oversized report is invalid');
select is((select pg_catalog.array_agg(name order by name) from r
  where name in ('report-other-company', 'report-inactive', 'report-unknown-connection')
    and v = '{"outcome":"not_found"}'::jsonb),
  array['report-inactive', 'report-other-company', 'report-unknown-connection'],
  'a connection of another Company, an inactive one and an unknown one are not found');
select is((select reported_source_groups from app.client_connections where id = pg_temp.c(301)), '{}'::text[],
  'the refused reports changed nothing');
select is((select reported_source_groups from app.client_connections where id = pg_temp.c(303)), null,
  'an inactive connection stays unreported');
set local role provena_worker;
select pg_temp.keep('report-final', pg_temp.report(pg_temp.c(301), pg_temp.c(21), array['notion', 'slack']));
set local role provena_web;
insert into r select 'conns-after', private.load_company_client_connections(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21));
set local role provena_migrator;
select is((select element->'reportedSourceGroups' from r, pg_catalog.jsonb_array_elements(v->'connections') element
  where name = 'conns-after' and (element->>'connectionId')::uuid = pg_temp.c(301)),
  '["notion", "slack"]'::jsonb, 'the Member read shows the reported groups');
select ok((select (element->>'sourcesReportedAt') is not null from r, pg_catalog.jsonb_array_elements(v->'connections') element
  where name = 'conns-after' and (element->>'connectionId')::uuid = pg_temp.c(301)),
  'the Member read shows when they were reported');
select is((select element->'reportedSourceGroups' from r, pg_catalog.jsonb_array_elements(v->'connections') element
  where name = 'conns-after' and (element->>'connectionId')::uuid = pg_temp.c(302)),
  'null'::jsonb, 'a connection that never reported shows null');

-- The open ask read.
set local role provena_worker;
insert into r select 'asks-a1', pg_temp.load_asks(pg_temp.c(301), pg_temp.c(21));
insert into r select 'asks-b', pg_temp.load_asks(pg_temp.c(311), pg_temp.c(22));
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('asks-a1')), array['allowedSourceGroups', 'asks', 'companyName', 'outcome', 'truncated'],
  'the read has exactly its keys');
select is(pg_temp.res('asks-a1')->>'companyName', 'Acme Sync', 'the read names the Company');
select is(pg_temp.res('asks-b')->>'companyName', 'Beta Sync', 'Beta''s read names Beta');
select is((select pg_catalog.count(*)::integer from r, pg_catalog.jsonb_array_elements(v->'asks') element
  join app.context_request_asks ask_row on ask_row.id = (element->>'askId')::uuid
  where name = 'asks-a1' and ask_row.company_id <> pg_temp.c(21)), 0, 'no ask of another Company is listed');
select is((select pg_catalog.count(*)::integer from r, pg_catalog.jsonb_array_elements(v->'asks') element
  where name = 'asks-b'), 9, 'Beta sees only its own nine asks');
select is((select pg_catalog.array_agg(distinct element->'roleReference')
  from r, pg_catalog.jsonb_array_elements(v->'asks') element
  where name = 'asks-a1' and element->>'requestKind' = 'company_initial'), array['null'::jsonb],
  'Company asks carry a null Role reference');
select is((select pg_catalog.array_agg(distinct element->>'roleReference')
  from r, pg_catalog.jsonb_array_elements(v->'asks') element
  where name = 'asks-a1' and (element->>'roleId')::uuid = pg_temp.c(51)), array[pg_temp.ref(51)::text],
  'a Role ask carries the Role''s public id');
select ok((select pg_catalog.bool_and(element->>'roleReference' is distinct from element->>'roleId')
  from r, pg_catalog.jsonb_array_elements(v->'asks') element
  where name = 'asks-a1' and element->>'roleId' is not null),
  'the Role reference is never the Role id');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C") from (select distinct k
  from r, pg_catalog.jsonb_array_elements(v->'asks') element, pg_catalog.jsonb_object_keys(element) k
  where name = 'asks-a1') keys),
  array['askCode', 'askId', 'expiresAt', 'fulfilledAt', 'questionText', 'requestId', 'requestKind', 'requestStatus',
    'roleId', 'roleReference', 'roleTitle'], 'every ask has exactly its documented keys');

-- A Company ask answered by a connection: linked, and the request starts.
select pg_temp.req_of('company_initial', pg_temp.c(21)) as company_request,
  pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(51)) as role_request,
  pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(52)) as expired_request,
  pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(55)) as cancelled_request,
  pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(56)) as fulfilled_request,
  pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(57)) as slow_request,
  pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(58)) as duplicate_request,
  pg_temp.req_of('role_initial', pg_temp.c(21), pg_temp.c(59)) as superseded_request,
  pg_temp.req_of('company_initial', pg_temp.c(22)) as beta_request
\gset
select is(pg_temp.request_state(:'company_request'::uuid), 'queued:false', 'the Company request starts queued');

set local role provena_worker;
select pg_temp.keep('company-1', pg_temp.sub('Acme builds payroll software for small shops.', 'company-1',
  p_ask => pg_temp.ask_at(:'company_request'::uuid, 1)));
set local role provena_migrator;
select first_activity_at as first_activity from app.context_requests where id = :'company_request'::uuid
\gset
select is(pg_temp.res('company-1')->>'outcome', 'accepted', 'an item for a Company ask is accepted');
select is(pg_temp.res('company-1')->>'askStatus', 'linked', 'and linked to the ask');
select is(pg_temp.keys_of(pg_temp.res('company-1')), array['askStatus', 'itemId', 'outboxEventId', 'outcome'],
  'an accepted result has exactly its four keys');
select is((select pg_catalog.jsonb_build_array(ask_id, ask_linked, role_id)
  from pg_temp.item_of('company-1')),
  pg_catalog.jsonb_build_array(pg_temp.ask_at(:'company_request'::uuid, 1), true, null),
  'the item holds the ask, the linked flag and the whole-Company scope');
select is(pg_temp.request_state(:'company_request'::uuid), 'in_progress:true',
  'the first linked item moves the request to in_progress');
set local role provena_worker;
select pg_temp.keep('company-2', pg_temp.sub('Acme sells to bakeries and cafes.', 'company-2',
  p_ask => pg_temp.ask_at(:'company_request'::uuid, 2)));
set local role provena_migrator;
select is(pg_temp.res('company-2')->>'askStatus', 'linked', 'a second linked item is accepted');
select is((select first_activity_at from app.context_requests where id = :'company_request'::uuid), :'first_activity'::timestamptz,
  'a second linked item leaves the first activity time alone');

-- A Role ask: the Role comes from the ask, and a reference may only repeat it.
set local role provena_worker;
select pg_temp.keep('role-noref', pg_temp.sub('The Platform Engineer owns the payments core.', 'role-noref',
  p_ask => pg_temp.ask_at(:'role_request'::uuid, 1)));
select pg_temp.keep('role-ref', pg_temp.sub('The Platform Engineer leads two squads.', 'role-ref',
  p_ask => pg_temp.ask_at(:'role_request'::uuid, 2), p_ref => pg_temp.ref(51)));
select pg_temp.keep('role-other-ref', pg_temp.sub('A draft Role is not this Role.', 'role-other-ref',
  p_ask => pg_temp.ask_at(:'role_request'::uuid, 3), p_ref => pg_temp.ref(52)));
select pg_temp.keep('company-ask-role-ref', pg_temp.sub('A Role reference on a Company ask.', 'company-ask-role-ref',
  p_ask => pg_temp.ask_at(:'company_request'::uuid, 3), p_ref => pg_temp.ref(51)));
select pg_temp.keep('company-ask-unknown-ref', pg_temp.sub('An unknown reference on a Company ask.', 'company-ask-unknown-ref',
  p_ask => pg_temp.ask_at(:'company_request'::uuid, 3), p_ref => pg_catalog.gen_random_uuid()));
set local role provena_migrator;
select is(pg_temp.res('role-noref')->>'outcome', 'accepted', 'a Role ask without a reference is accepted');
select is((select role_id from pg_temp.item_of('role-noref')), pg_temp.c(51), 'its Role comes from the ask');
select is(pg_temp.res('role-ref')->>'outcome', 'accepted', 'a Role ask with its Role''s reference is accepted');
select is((select role_id from pg_temp.item_of('role-ref')), pg_temp.c(51), 'and has the same Role');
select is(pg_temp.res('role-other-ref'), '{"outcome":"not_found"}'::jsonb, 'another Role''s reference on a Role ask is not found');
select is(pg_temp.res('company-ask-role-ref'), '{"outcome":"not_found"}'::jsonb, 'a Role reference on a Company ask is not found');
select is(pg_temp.res('company-ask-unknown-ref'), '{"outcome":"not_found"}'::jsonb,
  'an unknown reference on a Company ask is not found');
select is((select pg_catalog.count(*)::integer from app.context_items
  where ask_id in (pg_temp.ask_at(:'role_request'::uuid, 3), pg_temp.ask_at(:'company_request'::uuid, 3))), 0,
  'the refused items wrote nothing');
select is(pg_temp.request_state(:'role_request'::uuid), 'in_progress:true', 'the Role request moved with its first linked item');

-- Items without an ask: a Role reference sets the scope, none means the whole Company.
set local role provena_worker;
select pg_temp.keep('free-company', pg_temp.sub('Context nobody asked for.', 'free-company'));
select pg_temp.keep('free-role', pg_temp.sub('Context about one Role nobody asked for.', 'free-role', p_ref => pg_temp.ref(51)));
set local role provena_migrator;
select is(pg_temp.res('free-company')->>'askStatus', 'none', 'an item with no ask says none');
select is((select pg_catalog.jsonb_build_array(ask_id, ask_linked, role_id) from pg_temp.item_of('free-company')),
  pg_catalog.jsonb_build_array(null, null, null), 'it has Company scope and no ask');
select is((select pg_catalog.jsonb_build_array(ask_id, ask_linked, role_id) from pg_temp.item_of('free-role')),
  pg_catalog.jsonb_build_array(null, null, pg_temp.c(51)), 'a Role reference alone gives Role scope');

-- Scope: nothing of another Company, an archived Role or an unknown id is stored.
select pg_catalog.count(*) as items_before from app.context_items
\gset
select pg_catalog.count(*) as records_before from app.idempotency_records where scope = 'context_item.submit'
\gset
set local role provena_worker;
select pg_temp.keep('scope-b-ask', pg_temp.sub('Scope text one.', 'scope-b-ask', p_ask => pg_temp.ask_at(:'beta_request'::uuid, 1)));
select pg_temp.keep('scope-b-ask-replay', pg_temp.sub('Scope text one.', 'scope-b-ask', p_ask => pg_temp.ask_at(:'beta_request'::uuid, 1)));
select pg_temp.keep('scope-b-ref', pg_temp.sub('Scope text two.', 'scope-b-ref', p_ref => pg_temp.ref(54)));
select pg_temp.keep('scope-archived-ref', pg_temp.sub('Scope text three.', 'scope-archived-ref', p_ref => pg_temp.ref(53)));
select pg_temp.keep('scope-unknown-ref', pg_temp.sub('Scope text four.', 'scope-unknown-ref', p_ref => pg_catalog.gen_random_uuid()));
select pg_temp.keep('scope-unknown-ask', pg_temp.sub('Scope text five.', 'scope-unknown-ask', p_ask => pg_catalog.gen_random_uuid()));
select pg_temp.keep('scope-b-connection', pg_temp.sub('Scope text six.', 'scope-b-connection', p_conn => pg_temp.c(311)));
set local role provena_migrator;
select is((select pg_catalog.array_agg(name order by name) from r
  where name in ('scope-b-ask', 'scope-b-ask-replay', 'scope-b-ref', 'scope-archived-ref', 'scope-unknown-ref',
    'scope-unknown-ask', 'scope-b-connection') and v = '{"outcome":"not_found"}'::jsonb),
  array['scope-archived-ref', 'scope-b-ask', 'scope-b-ask-replay', 'scope-b-connection', 'scope-b-ref',
    'scope-unknown-ask', 'scope-unknown-ref'],
  'an ask or Role reference of another Company, an archived Role''s reference and unknown ids are not found');
select is((select pg_catalog.count(*) from app.context_items), :'items_before'::bigint, 'the refused submissions stored nothing');
select is((select pg_catalog.count(*) from app.idempotency_records where scope = 'context_item.submit'),
  :'records_before'::bigint + 5, 'each refusal of a known connection is recorded once and the replay adds none');
select is(pg_temp.request_state(:'beta_request'::uuid), 'queued:false', 'another Company''s request did not move');

-- Closed asks: an expired, a cancelled and a fulfilled request.
update app.context_requests
set queued_at = queued_at - interval '15 days', expires_at = expires_at - interval '15 days'
where id = :'expired_request'::uuid;
update app.context_requests
set status = 'cancelled', cancelled_at = pg_catalog.now(), cancel_reason = 'role_archived'
where id = :'cancelled_request'::uuid;
update app.context_requests
set status = 'fulfilled', first_activity_at = pg_catalog.now(), fulfilled_at = pg_catalog.now()
where id = :'fulfilled_request'::uuid;
update app.context_requests
set status = 'fulfilled', first_activity_at = pg_catalog.now() - interval '2 days',
  fulfilled_at = pg_catalog.now() - interval '2 days', superseded_at = pg_catalog.now() - interval '1 day'
where id = :'superseded_request'::uuid;
set local role provena_worker;
select pg_temp.keep('closed-expired', pg_temp.sub('Late context for an expired request.', 'closed-expired',
  p_ask => pg_temp.ask_at(:'expired_request'::uuid, 1)));
select pg_temp.keep('closed-expired-ref', pg_temp.sub('A mismatching reference on a closed ask.', 'closed-expired-ref',
  p_ask => pg_temp.ask_at(:'expired_request'::uuid, 2), p_ref => pg_temp.ref(51)));
select pg_temp.keep('closed-cancelled', pg_temp.sub('Late context for a cancelled request.', 'closed-cancelled',
  p_ask => pg_temp.ask_at(:'cancelled_request'::uuid, 1)));
select pg_temp.keep('closed-superseded', pg_temp.sub('Context for a request a newer one superseded.', 'closed-superseded',
  p_ask => pg_temp.ask_at(:'superseded_request'::uuid, 1)));
select pg_temp.keep('closed-fulfilled', pg_temp.sub('Context for a fulfilled request inside its week.', 'closed-fulfilled',
  p_ask => pg_temp.ask_at(:'fulfilled_request'::uuid, 1)));
set local role provena_migrator;
select is(pg_temp.res('closed-expired')->>'outcome', 'accepted', 'an item for an expired ask is still accepted');
select is(pg_temp.res('closed-expired')->>'askStatus', 'closed', 'and says the ask is closed');
select is((select pg_catalog.jsonb_build_array(ask_id, ask_linked, role_id, status) from pg_temp.item_of('closed-expired')),
  pg_catalog.jsonb_build_array(pg_temp.ask_at(:'expired_request'::uuid, 1), false, pg_temp.c(52), 'complete'),
  'the item keeps the ask, is unlinked and sits in the ask''s Role scope');
select is(pg_temp.request_state(:'expired_request'::uuid), 'queued:false', 'an expired request is not moved by the item');
select is(pg_temp.res('closed-expired-ref'), '{"outcome":"not_found"}'::jsonb,
  'a Role reference that disagrees with a closed ask is not found');
select is(pg_temp.res('closed-cancelled')->>'askStatus', 'closed', 'an item for a cancelled request is closed');
select is((select ask_linked from pg_temp.item_of('closed-cancelled')), false, 'and stored unlinked');
select is(pg_temp.request_state(:'cancelled_request'::uuid), 'cancelled:false', 'a cancelled request is not moved');
select is(pg_temp.res('closed-fulfilled')->>'askStatus', 'linked', 'a fulfilled request inside its week still links');
select is(pg_temp.request_state(:'fulfilled_request'::uuid), 'fulfilled:true', 'and stays fulfilled');
select is(pg_temp.res('closed-superseded')->>'askStatus', 'closed',
  'a fulfilled request a newer request superseded no longer links, though it is inside its week');
select is((select ask_linked from pg_temp.item_of('closed-superseded')), false, 'and its item is stored unlinked');

-- A duplicate links a second ask to the earlier item through the refused row.
set local role provena_worker;
select pg_temp.keep('dup-first', pg_temp.sub('Context the Duplicate Role needs.', 'dup-first', p_ref => pg_temp.ref(58)));
select pg_temp.keep('dup-ask', pg_temp.sub('Context the Duplicate Role needs.', 'dup-ask',
  p_ask => pg_temp.ask_at(:'duplicate_request'::uuid, 1), p_conn => pg_temp.c(302), p_group => 'gmail'));
set local role provena_migrator;
select is(pg_temp.request_state(:'duplicate_request'::uuid), 'in_progress:true', 'a duplicate moves its ask''s request to in_progress');
select is(pg_temp.res('dup-ask'),
  pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', pg_temp.res('dup-first')->>'itemId', 'askStatus', 'linked'),
  'the same text for an ask is a duplicate of the earlier item and linked');
select is((select pg_catalog.jsonb_build_array(status, refusal_reason, duplicate_of_item_id::text, ask_id, ask_linked)
  from app.context_items
  where connection_id = pg_temp.c(302) and ask_id = pg_temp.ask_at(:'duplicate_request'::uuid, 1)),
  pg_catalog.jsonb_build_array('refused', 'duplicate', pg_temp.res('dup-first')->>'itemId',
    pg_temp.ask_at(:'duplicate_request'::uuid, 1), true),
  'the refused row keeps the ask and points at the earlier item');

-- Several parts under one item key.
set local role provena_worker;
select pg_temp.keep('mp-3', pg_temp.sub('part three. ', 'mp-3', p_ask => pg_temp.ask_at(:'company_request'::uuid, 5),
  p_key => 'long-item', p_idx => 3, p_count => 3, p_kind => 'document', p_title => 'Long item'));
select pg_temp.keep('mp-1', pg_temp.sub('part one. ', 'mp-1', p_ask => pg_temp.ask_at(:'company_request'::uuid, 5),
  p_key => 'long-item', p_idx => 1, p_count => 3, p_kind => 'document', p_title => 'Long item'));
select pg_temp.keep('mp-other-ask', pg_temp.sub('part two. ', 'mp-other-ask', p_ask => pg_temp.ask_at(:'company_request'::uuid, 6),
  p_key => 'long-item', p_idx => 2, p_count => 3, p_kind => 'document', p_title => 'Long item'));
select pg_temp.keep('mp-no-ask', pg_temp.sub('part two. ', 'mp-no-ask',
  p_key => 'long-item', p_idx => 2, p_count => 3, p_kind => 'document', p_title => 'Long item'));
select pg_temp.keep('mp-2', pg_temp.sub('part two. ', 'mp-2', p_ask => pg_temp.ask_at(:'company_request'::uuid, 5),
  p_key => 'long-item', p_idx => 2, p_count => 3, p_kind => 'document', p_title => 'Long item'));
set local role provena_migrator;
select is(pg_temp.res('mp-3'), pg_catalog.jsonb_build_object('outcome', 'received', 'itemId', pg_temp.res('mp-3')->>'itemId',
  'receivedPartCount', 1, 'partCount', 3, 'askStatus', 'linked'), 'the first of three parts is received and linked');
select is(pg_temp.res('mp-1')->>'receivedPartCount', '2', 'a second part makes two of three');
select is(pg_temp.res('mp-other-ask')->>'outcome', 'part_conflict', 'a part naming another ask is a part conflict');
select is(pg_temp.res('mp-no-ask')->>'outcome', 'part_conflict', 'a part naming no ask for an item with one is a part conflict');
select is(pg_temp.res('mp-2')->>'outcome', 'accepted', 'the last part completes the item');
select is(pg_temp.res('mp-2')->>'askStatus', 'linked', 'and the completed item is linked');
select is((select pg_catalog.jsonb_build_array(ask_id, ask_linked, content)
  from pg_temp.item_of('mp-2')),
  pg_catalog.jsonb_build_array(pg_temp.ask_at(:'company_request'::uuid, 5), true, 'part one. part two. part three. '),
  'the parts joined in order under the one ask');

-- A request that expires while an item is still arriving: the item keeps the link it started with.
set local role provena_worker;
select pg_temp.keep('slow-1', pg_temp.sub('slow one. ', 'slow-1', p_ask => pg_temp.ask_at(:'slow_request'::uuid, 1),
  p_key => 'slow-item', p_idx => 1, p_count => 3, p_kind => 'document', p_title => 'Slow item'));
set local role provena_migrator;
update app.context_requests
set queued_at = queued_at - interval '15 days', expires_at = expires_at - interval '15 days'
where id = :'slow_request'::uuid;
set local role provena_worker;
select pg_temp.keep('slow-2', pg_temp.sub('slow two. ', 'slow-2', p_ask => pg_temp.ask_at(:'slow_request'::uuid, 1),
  p_key => 'slow-item', p_idx => 2, p_count => 3, p_kind => 'document', p_title => 'Slow item'));
select pg_temp.keep('slow-3', pg_temp.sub('slow three. ', 'slow-3', p_ask => pg_temp.ask_at(:'slow_request'::uuid, 1),
  p_key => 'slow-item', p_idx => 3, p_count => 3, p_kind => 'document', p_title => 'Slow item'));
set local role provena_migrator;
select is(pg_temp.res('slow-1')->>'askStatus', 'linked', 'the first part arrived while the ask was open');
select is(pg_temp.res('slow-3')->>'outcome', 'accepted', 'the item completes after the window closed');
select is(pg_temp.res('slow-3')->>'askStatus', 'linked', 'and stays linked to its ask');
select is(pg_temp.request_state(:'slow_request'::uuid), 'queued:false', 'but an expired request is never moved');

-- Idempotency covers the ask.
set local role provena_worker;
select pg_temp.keep('company-1-replay', pg_temp.sub('Acme builds payroll software for small shops.', 'company-1',
  p_ask => pg_temp.ask_at(:'company_request'::uuid, 1)));
select pg_temp.keep('company-1-other-ask', pg_temp.sub('Acme builds payroll software for small shops.', 'company-1',
  p_ask => pg_temp.ask_at(:'company_request'::uuid, 7)));
select pg_temp.keep('company-1-no-ask', pg_temp.sub('Acme builds payroll software for small shops.', 'company-1'));
set local role provena_migrator;
select is(pg_temp.res('company-1-replay')::text, pg_temp.res('company-1')::text,
  'the same key and arguments replay the first answer, ask status included');
select is(pg_temp.res('company-1-other-ask'), '{"outcome":"idempotency_conflict"}'::jsonb, 'the same key with another ask conflicts');
select is(pg_temp.res('company-1-no-ask'), '{"outcome":"idempotency_conflict"}'::jsonb, 'the same key with no ask conflicts');

-- The extraction event keeps its envelope and names the resolved Role.
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from app.outbox_events event_row, pg_catalog.jsonb_object_keys(event_row.payload_json) k
  where event_row.aggregate_id = (pg_temp.res('role-noref')->>'itemId')::uuid),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'the extraction event has exactly its eight envelope keys');
select is((select event_row.payload_json->>'roleId' from app.outbox_events event_row
  where event_row.aggregate_id = (pg_temp.res('role-noref')->>'itemId')::uuid), pg_temp.c(51)::text,
  'the event names the Role the ask resolved to');
select is((select event_row.payload_json->>'roleId' from app.outbox_events event_row
  where event_row.aggregate_id = (pg_temp.res('free-company')->>'itemId')::uuid), null,
  'an item with no Role has a null Role in the event');

select * from finish();
rollback;
