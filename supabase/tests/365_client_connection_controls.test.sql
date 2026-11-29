-- A Member reads a Company's client connections, disconnects one and narrows its sources, and every
-- grant revocation ends the connection it belongs to.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.h(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.chal(value text) returns text language sql immutable as $fn$
  select pg_catalog.rtrim(pg_catalog.translate(
    pg_catalog.encode(extensions.digest(value, 'sha256'), 'base64'), '+/', '-_'), '=');
$fn$;

-- One statement run and rolled back. The result is the violated constraint, the SQLSTATE when no
-- constraint is named, or 'none' when it was accepted.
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

create temp table r (grp text not null, name text not null default '', v jsonb not null);
grant all on r to provena_web, provena_worker, provena_migrator;
create temp view load_run as select name, v from r where grp = 'load';
create temp view disc_run as select name, v from r where grp = 'disc';
create temp view narrow_run as select name, v from r where grp = 'narrow';
create temp view flow_run as select name, v from r where grp = 'flow';
create temp view worker_run as select name, v from r where grp = 'worker';
grant select on load_run, disc_run, narrow_run, flow_run, worker_run to provena_migrator;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129120139'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the connection controls revision is additive and keeps the runtime floor');

select has_function('private', 'load_company_client_connections', array['uuid','uuid','uuid'],
  'the load door exists');
select has_function('private', 'disconnect_client_connection',
  array['uuid','uuid','uuid','uuid','text','bigint','uuid'], 'the disconnect door exists');
select has_function('private', 'narrow_client_connection_sources',
  array['uuid','uuid','uuid','uuid','text[]','bigint','uuid'], 'the narrow door exists');
select has_function('private', 'mcp_revoke_grant', array['uuid','text','uuid'], 'the revoke helper still exists');

select ok(not exists(
  select 1 from (values
    ('private.load_company_client_connections(uuid,uuid,uuid)'),
    ('private.disconnect_client_connection(uuid,uuid,uuid,uuid,text,bigint,uuid)'),
    ('private.narrow_client_connection_sources(uuid,uuid,uuid,uuid,text[],bigint,uuid)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the web runtime can call a control door');
select ok(
  pg_catalog.has_function_privilege('provena_web', 'private.load_company_client_connections(uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.disconnect_client_connection(uuid,uuid,uuid,uuid,text,bigint,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.narrow_client_connection_sources(uuid,uuid,uuid,uuid,text[],bigint,uuid)', 'EXECUTE'),
  'the web runtime can call all three control doors');
select ok(not exists(
  select 1 from (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, 'private.mcp_revoke_grant(uuid,text,uuid)', 'EXECUTE')),
  'no runtime role can call the revoke helper');
select is((select pg_catalog.array_agg(proc.provolatile::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc proc where proc.oid = any(array[
    'private.load_company_client_connections(uuid,uuid,uuid)'::regprocedure,
    'private.disconnect_client_connection(uuid,uuid,uuid,uuid,text,bigint,uuid)'::regprocedure,
    'private.narrow_client_connection_sources(uuid,uuid,uuid,uuid,text[],bigint,uuid)'::regprocedure])),
  array['v', 's', 'v'], 'disconnect and narrow are volatile and the read is stable');
select ok(not exists(select 1 from pg_catalog.pg_proc proc
  where proc.oid = any(array[
    'private.load_company_client_connections(uuid,uuid,uuid)'::regprocedure,
    'private.disconnect_client_connection(uuid,uuid,uuid,uuid,text,bigint,uuid)'::regprocedure,
    'private.narrow_client_connection_sources(uuid,uuid,uuid,uuid,text[],bigint,uuid)'::regprocedure,
    'private.mcp_revoke_grant(uuid,text,uuid)'::regprocedure])
    and (not proc.prosecdef or proc.proconfig is distinct from array['search_path=""'])),
  'every control door and the helper are security definer with an empty search path');
select is((select pg_catalog.array_agg(column_name::text order by column_name collate pg_catalog."C")
  from information_schema.columns where table_schema = 'app' and table_name = 'client_connections'
    and column_name in ('ended_by_member_id', 'disconnect_reason')),
  array['disconnect_reason', 'ended_by_member_id'], 'the connection has the two new columns');
select ok(not exists(select 1 from information_schema.columns
  where table_schema = 'app' and table_name = 'client_connections'
    and column_name in ('ended_by_member_id', 'disconnect_reason') and is_nullable = 'NO'),
  'both new columns are nullable, so an older build still writes connections');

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

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'controls-owner@example.test', 'Controls Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'controls-revoked@example.test', 'Controls Revoked');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Controls', 'acme-controls', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Controls', 'beta-controls', 'UTC', pg_temp.c(11)),
  (pg_temp.c(24), 'Delta Controls', 'delta-controls', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived Controls', 'gamma-archived-controls', 'UTC', 'archived', pg_catalog.now(),
  pg_temp.c(11));
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://controls.example.test/meta', 'cimd', 'Controls Client',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('client-101'), pg_catalog.now());

-- A connection needs an accepted invitation and six source grant rows. The groups named are the ones granted.
create function pg_temp.mkconn(p_connection uuid, p_company uuid, p_name text, p_granted text[] default
  array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents']) returns void
language sql as $fn$
  insert into app.client_connect_invitations (id, company_id, contact_email, token_hash, status,
    opened_at, accepted_at, created_by_member_id, correlation_id)
  values (p_connection, p_company, 'c' || pg_catalog.right(p_connection::text, 12) || '@example.test',
    pg_temp.h(p_connection::text), 'accepted', pg_catalog.now(), pg_catalog.now(), pg_temp.c(11),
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
select pg_temp.mkconn(pg_temp.c(31), pg_temp.c(21), 'Ada Active');
select pg_temp.mkconn(pg_temp.c(32), pg_temp.c(22), 'Bo Beta');
select pg_temp.mkconn(pg_temp.c(33), pg_temp.c(21), 'Ivy Inactive');
select pg_temp.mkconn(pg_temp.c(34), pg_temp.c(21), 'Dee Disconnect');
select pg_temp.mkconn(pg_temp.c(35), pg_temp.c(21), 'Stan Stale');
select pg_temp.mkconn(pg_temp.c(36), pg_temp.c(21), 'Eddie Expired');
select pg_temp.mkconn(pg_temp.c(37), pg_temp.c(21), 'Rex Refresh');
select pg_temp.mkconn(pg_temp.c(38), pg_temp.c(21), 'Cody Code');
select pg_temp.mkconn(pg_temp.c(39), pg_temp.c(21), 'Cleo Client');
select pg_temp.mkconn(pg_temp.c(40), pg_temp.c(21), 'Nia Narrow', array['slack', 'google_drive', 'gmail', 'notion']);
select pg_temp.mkconn(pg_temp.c(41), pg_temp.c(22), 'Wes Wrong', array['slack', 'gmail']);
select pg_temp.mkconn(pg_temp.c(42), pg_temp.c(21), 'Pia Pending', array['slack']);

update app.client_connections
set status = 'inactive', ended_at = pg_catalog.now() - interval '1 day', end_reason = 'client_revocation'
where id = pg_temp.c(33);

-- The sign-in flow behind a connection, through the real doors, so the tokens are real.
create function pg_temp.mkgrant(p_name text, p_connection uuid, p_company uuid, p_exchange boolean default true)
returns void language plpgsql as $fn$
declare began jsonb; issued jsonb; exchanged jsonb;
begin
  began := private.begin_mcp_authorization('https://controls.example.test/meta',
    'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('v-' || p_name),
    'https://mcp.example.test/mcp', array['context:write', 'offline_access'], 'state-' || p_name,
    pg_temp.h('handle-' || p_name));
  if began->>'outcome' <> 'accepted' then raise exception 'begin failed: %', began; end if;
  issued := private.issue_mcp_authorization_code(pg_temp.h('handle-' || p_name), p_company, p_connection,
    pg_temp.h('code-' || p_name));
  if issued->>'outcome' <> 'issued' then raise exception 'issue failed: %', issued; end if;
  if p_exchange then
    exchanged := private.exchange_mcp_authorization_code(pg_temp.h('code-' || p_name),
      'https://controls.example.test/meta', 'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('v-' || p_name),
      'https://mcp.example.test/mcp', pg_temp.h('a-' || p_name), pg_temp.h('r-' || p_name), pg_temp.c(90));
    if exchanged->>'outcome' <> 'issued' then raise exception 'exchange failed: %', exchanged; end if;
  end if;
end
$fn$;
create function pg_temp.authn(p_name text) returns jsonb language sql as $fn$
  select private.authenticate_mcp_token(pg_temp.h('a-' || p_name), 'https://mcp.example.test/mcp');
$fn$;
select pg_temp.mkgrant('ada', pg_temp.c(31), pg_temp.c(21));
select pg_temp.mkgrant('bo', pg_temp.c(32), pg_temp.c(22));
select pg_temp.mkgrant('dee', pg_temp.c(34), pg_temp.c(21));
select pg_temp.mkgrant('stan', pg_temp.c(35), pg_temp.c(21));
select pg_temp.mkgrant('eddie', pg_temp.c(36), pg_temp.c(21));
select pg_temp.mkgrant('rex', pg_temp.c(37), pg_temp.c(21));
select pg_temp.mkgrant('cody', pg_temp.c(38), pg_temp.c(21));
select pg_temp.mkgrant('cleo', pg_temp.c(39), pg_temp.c(21));
select pg_temp.mkgrant('nia', pg_temp.c(40), pg_temp.c(21));
select pg_temp.mkgrant('pia', pg_temp.c(42), pg_temp.c(21), false);

-- Door wrappers run as the calling role.
create function pg_temp.load(p_company uuid, p_member uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1))
returns jsonb language sql as $fn$
  select private.load_company_client_connections(p_member, p_auth, p_company);
$fn$;
create function pg_temp.disc(p_company uuid, p_connection uuid, p_reason text, p_version bigint, p_corr uuid,
  p_member uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1))
returns jsonb language sql as $fn$
  select private.disconnect_client_connection(p_member, p_auth, p_company, p_connection, p_reason, p_version, p_corr);
$fn$;
create function pg_temp.narrow(p_company uuid, p_connection uuid, p_groups text[], p_version bigint, p_corr uuid,
  p_member uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1))
returns jsonb language sql as $fn$
  select private.narrow_client_connection_sources(p_member, p_auth, p_company, p_connection, p_groups, p_version, p_corr);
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

-- Constraints, by direct update as the owner.
select is(pg_temp.try_sql($sql$update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(),
  end_reason = 'member_disconnect', ended_by_member_id = '36500000-0000-4000-8000-000000000011',
  disconnect_reason = 'person_left' where id = '36500000-0000-4000-8000-000000000031'$sql$), 'none',
  'a Member disconnect with the Member and a reason is accepted');
select is(pg_temp.try_sql($sql$update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(),
  end_reason = 'member_disconnect', disconnect_reason = 'person_left'
  where id = '36500000-0000-4000-8000-000000000031'$sql$), 'client_connections_member_end',
  'a member_disconnect without a Member is refused');
select is(pg_temp.try_sql($sql$update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(),
  end_reason = 'member_disconnect', ended_by_member_id = '36500000-0000-4000-8000-000000000011'
  where id = '36500000-0000-4000-8000-000000000031'$sql$), 'client_connections_member_end_reason',
  'a Member without a reason is refused');
select is(pg_temp.try_sql($sql$update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(),
  end_reason = 'member_disconnect', ended_by_member_id = '36500000-0000-4000-8000-000000000011',
  disconnect_reason = 'because' where id = '36500000-0000-4000-8000-000000000031'$sql$),
  'client_connections_disconnect_reason_check', 'a reason outside the closed six is refused');
select is((select pg_catalog.count(*)::integer from (values ('client_request'), ('person_left'), ('wrong_person'),
    ('security_concern'), ('engagement_ended'), ('other')) reason(code)
  where pg_temp.try_sql(pg_catalog.format($sql$update app.client_connections set status = 'inactive',
    ended_at = pg_catalog.now(), end_reason = 'member_disconnect',
    ended_by_member_id = '36500000-0000-4000-8000-000000000011', disconnect_reason = %L
    where id = '36500000-0000-4000-8000-000000000031'$sql$, reason.code)) = 'none'), 6,
  'each of the six reasons is accepted');
select is(pg_temp.try_sql($sql$update app.client_connections set ended_by_member_id = '36500000-0000-4000-8000-000000000011',
  disconnect_reason = 'other' where id = '36500000-0000-4000-8000-000000000031'$sql$),
  'client_connections_member_end', 'an active connection cannot name a Member');
select is(pg_temp.try_sql($sql$update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(),
  end_reason = 'client_revocation', ended_by_member_id = '36500000-0000-4000-8000-000000000011',
  disconnect_reason = 'other' where id = '36500000-0000-4000-8000-000000000031'$sql$),
  'client_connections_member_end', 'a client revocation cannot name a Member');
select is(pg_temp.try_sql($sql$update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(),
  end_reason = 'client_revocation', disconnect_reason = 'other'
  where id = '36500000-0000-4000-8000-000000000031'$sql$),
  'client_connections_member_end_reason', 'a reason without a Member is refused');
select is(pg_temp.try_sql($sql$update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(),
  end_reason = 'member_disconnect', ended_by_member_id = pg_catalog.gen_random_uuid(),
  disconnect_reason = 'other' where id = '36500000-0000-4000-8000-000000000031'$sql$),
  'client_connections_ended_by_member_fkey', 'the Member must exist');
select is((select pg_catalog.count(*)::integer from app.client_connections where ended_by_member_id is not null), 0,
  'the rolled back updates left no Member on any connection');

-- Calls, an expired token and invitations for the read.
insert into app.client_connection_calls (connection_id, company_id, tool, outcome, duration_ms, correlation_id, occurred_at)
values
  (pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', 5, pg_temp.c(801), pg_catalog.now() - interval '1 hour'),
  (pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'rate_limited', 0, pg_temp.c(802), pg_catalog.now() - interval '3 days'),
  (pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'tool_failed', 7, pg_temp.c(803),
    pg_catalog.now() - interval '6 days 23 hours'),
  (pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', 5, pg_temp.c(804), pg_catalog.now() - interval '8 days'),
  (pg_temp.c(32), pg_temp.c(22), 'provena_connection_status', 'ok', 5, pg_temp.c(805), pg_catalog.now() - interval '1 hour');
update app.client_connections set last_seen_at = pg_catalog.now() - interval '1 hour' where id = pg_temp.c(31);
update app.client_connections set connected_at = pg_catalog.now() - interval '5 days' where id = pg_temp.c(31);
update app.client_connections set connected_at = pg_catalog.now() - interval '4 days' where id = pg_temp.c(33);
update app.client_connections set connected_at = pg_catalog.now() - interval '3 days' where id = pg_temp.c(34);

insert into app.client_connect_invitations (id, company_id, contact_email, contact_name, token_hash, status,
  created_at, expires_at, opened_at, revoked_at, created_by_member_id, correlation_id)
values
  (pg_temp.c(51), pg_temp.c(21), 'pending-a@example.test', 'Pending Person', pg_temp.h('inv-51'), 'pending',
    pg_catalog.now() - interval '1 hour', pg_catalog.now() - interval '1 hour' + interval '7 days', null, null,
    pg_temp.c(11), pg_catalog.gen_random_uuid()),
  (pg_temp.c(52), pg_temp.c(21), 'opened-a@example.test', null, pg_temp.h('inv-52'), 'opened',
    pg_catalog.now() - interval '2 hours', pg_catalog.now() - interval '2 hours' + interval '7 days',
    pg_catalog.now() - interval '1 hour', null, pg_temp.c(11), pg_catalog.gen_random_uuid()),
  (pg_temp.c(53), pg_temp.c(21), 'stale-a@example.test', null, pg_temp.h('inv-53'), 'pending',
    pg_catalog.now() - interval '8 days', pg_catalog.now() - interval '8 days' + interval '7 days', null, null,
    pg_temp.c(11), pg_catalog.gen_random_uuid()),
  (pg_temp.c(54), pg_temp.c(21), 'revoked-a@example.test', null, pg_temp.h('inv-54'), 'revoked',
    pg_catalog.now() - interval '3 hours', pg_catalog.now() - interval '3 hours' + interval '7 days', null,
    pg_catalog.now() - interval '2 hours', pg_temp.c(11), pg_catalog.gen_random_uuid()),
  (pg_temp.c(55), pg_temp.c(22), 'pending-b@example.test', null, pg_temp.h('inv-55'), 'pending',
    pg_catalog.now() - interval '1 hour', pg_catalog.now() - interval '1 hour' + interval '7 days', null, null,
    pg_temp.c(11), pg_catalog.gen_random_uuid());

-- Eddie's refresh token expired yesterday and nothing recorded it.
update app.mcp_oauth_tokens
set issued_at = pg_catalog.now() - interval '61 days',
  access_expires_at = pg_catalog.now() - interval '61 days' + interval '1 hour',
  refresh_expires_at = pg_catalog.now() - interval '61 days' + interval '60 days'
where access_hash = pg_temp.h('a-eddie');

-- Ada's refresh token rotates. The rotated parent is given a later expiry than the leaf, so only a
-- read that follows the leaf returns the leaf's.
select is(private.refresh_mcp_token(pg_temp.h('r-ada'), 'https://controls.example.test/meta',
  'https://mcp.example.test/mcp', null, pg_temp.h('a-ada2'), pg_temp.h('r-ada2'), pg_temp.c(91))->>'outcome', 'issued',
  'Ada''s refresh token rotates');
update app.mcp_oauth_tokens
set issued_at = pg_catalog.now() + interval '5 days',
  access_expires_at = pg_catalog.now() + interval '5 days' + interval '1 hour',
  refresh_expires_at = pg_catalog.now() + interval '5 days' + interval '60 days'
where access_hash = pg_temp.h('a-ada');

-- Load.
set local role provena_web;
insert into r (grp, name, v) values
  ('load', 'acme', pg_temp.load(pg_temp.c(21))),
  ('load', 'beta', pg_temp.load(pg_temp.c(22))),
  ('load', 'delta', pg_temp.load(pg_temp.c(24))),
  ('load', 'archived', pg_temp.load(pg_temp.c(23))),
  ('load', 'unknown', pg_temp.load(pg_catalog.gen_random_uuid())),
  ('load', 'null company', pg_temp.load(null)),
  ('load', 'revoked member', pg_temp.load(pg_temp.c(21), pg_temp.c(12), pg_temp.c(2))),
  ('load', 'wrong auth user', pg_temp.load(pg_temp.c(21), pg_temp.c(11), pg_temp.c(2))),
  ('load', 'unknown member', pg_temp.load(pg_temp.c(21), pg_catalog.gen_random_uuid(), pg_temp.c(1))),
  ('load', 'null member', pg_temp.load(pg_temp.c(21), null, null));
set local role provena_migrator;

select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from load_run, pg_catalog.jsonb_object_keys(v) k where name = 'acme'),
  array['companyId', 'connections', 'invitations', 'outcome'], 'the read has exactly its top-level keys');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C") from (select distinct k
  from load_run, pg_catalog.jsonb_array_elements(v->'connections') element, pg_catalog.jsonb_object_keys(element) k
  where name = 'acme') distinct_keys),
  array['assistant', 'callsLast7Days', 'companyDomainMismatch', 'connectedAt', 'connectionId', 'contactEmail',
    'contactName', 'contactTitle', 'disconnectReason', 'endReason', 'endedAt', 'lastSeenAt', 'lockVersion',
    'openRequest', 'pendingCodeExpiresAt', 'refreshExpiresAt', 'reportedSourceGroups', 'sourceGroups',
    'sourcesReportedAt', 'status'],
  'every connection has exactly its documented keys');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C") from (select distinct k
  from load_run, pg_catalog.jsonb_array_elements(v->'invitations') element, pg_catalog.jsonb_object_keys(element) k
  where name = 'acme') distinct_keys),
  array['contactEmail', 'contactName', 'createdAt', 'expiresAt', 'invitationId', 'invitedByName', 'openedAt', 'status'],
  'every open invitation has exactly its documented keys');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C") from (select distinct k
  from load_run, pg_catalog.jsonb_array_elements(v->'connections') element,
    pg_catalog.jsonb_array_elements(element->'sourceGroups') grant_row, pg_catalog.jsonb_object_keys(grant_row) k
  where name = 'acme') distinct_keys),
  array['changedAt', 'changedByKind', 'granted', 'sourceGroup'], 'every source group row has exactly its keys');
select is((select v->>'outcome' from load_run where name = 'acme'), 'loaded', 'a Member loads an active Company');
select is((select v->>'companyId' from load_run where name = 'acme'), pg_temp.c(21)::text, 'the read names the Company');

create function pg_temp.el(p_name text, p_connection uuid) returns jsonb language sql stable as $fn$
  select element from load_run, pg_catalog.jsonb_array_elements(v->'connections') element
  where load_run.name = p_name and element->>'connectionId' = p_connection::text;
$fn$;
create function pg_temp.ids(p_name text, p_key text) returns text[] language sql stable as $fn$
  select pg_catalog.array_agg(element->>(case p_key when 'connections' then 'connectionId' else 'invitationId' end)
    order by ordinality)
  from load_run, pg_catalog.jsonb_array_elements(v->p_key) with ordinality element(element, ordinality)
  where load_run.name = p_name;
$fn$;

select is(pg_temp.ids('acme', 'connections'),
  array[pg_temp.c(35), pg_temp.c(36), pg_temp.c(37), pg_temp.c(38), pg_temp.c(39), pg_temp.c(40), pg_temp.c(42),
    pg_temp.c(34), pg_temp.c(33), pg_temp.c(31)]::text[],
  'the Company''s connections are newest first, then by id, and are exactly its own');
select is(pg_temp.ids('beta', 'connections'), array[pg_temp.c(32), pg_temp.c(41)]::text[],
  'another Company reads only its own connections');
select is(pg_temp.ids('acme', 'invitations'), array[pg_temp.c(51), pg_temp.c(52)]::text[],
  'only live links are listed, newest first: not the expired, revoked, accepted or another Company''s');
select is(pg_temp.ids('beta', 'invitations'), array[pg_temp.c(55)]::text[], 'another Company reads only its own links');
select is((select v->'connections' from load_run where name = 'delta'), '[]'::jsonb,
  'a Company with no connection reads an empty list');
select is((select v->'invitations' from load_run where name = 'delta'), '[]'::jsonb,
  'a Company with no link reads an empty list');
select is((select v from load_run where name = 'archived'), '{"outcome":"not_found"}'::jsonb,
  'an archived Company is not found');
select is((select v from load_run where name = 'unknown'), '{"outcome":"not_found"}'::jsonb,
  'an unknown Company is not found');
select is((select v from load_run where name = 'null company'), '{"outcome":"invalid_request"}'::jsonb,
  'a null Company is an invalid request');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from load_run
  where v = '{"outcome":"actor_forbidden"}'::jsonb),
  array['null member', 'revoked member', 'unknown member', 'wrong auth user'],
  'a revoked, unknown, null or mismatched Member is forbidden');

select is((select pg_catalog.jsonb_build_object('a', (pg_temp.el('acme', pg_temp.c(31))->'callsLast7Days'),
    'b', (pg_temp.el('beta', pg_temp.c(32))->'callsLast7Days'), 'd', (pg_temp.el('acme', pg_temp.c(34))->'callsLast7Days'))),
  pg_catalog.jsonb_build_object('a', 3, 'b', 1, 'd', 0),
  'the seven-day count holds every outcome in a rolling window, leaves out an 8-day-old call and another connection''s calls');
select is((select pg_temp.el('acme', pg_temp.c(31))->>'refreshExpiresAt')::timestamptz,
  (select refresh_expires_at from app.mcp_oauth_tokens where access_hash = pg_temp.h('a-ada2')),
  'the refresh expiry follows the leaf token after a refresh');
select isnt((select pg_temp.el('acme', pg_temp.c(31))->>'refreshExpiresAt')::timestamptz,
  (select refresh_expires_at from app.mcp_oauth_tokens where access_hash = pg_temp.h('a-ada')),
  'a rotated token''s expiry is not the connection''s expiry, even when it is later');
select is(pg_temp.el('acme', pg_temp.c(31))->'pendingCodeExpiresAt', 'null'::jsonb,
  'a connection whose code was exchanged has no pending code');
select is((select pg_catalog.jsonb_build_array(el->'refreshExpiresAt', (el->>'pendingCodeExpiresAt')::timestamptz)
  from (select pg_temp.el('acme', pg_temp.c(42)) el) e),
  pg_catalog.jsonb_build_array('null'::jsonb,
    (select code_expires_at from app.mcp_oauth_grants where code_hash = pg_temp.h('code-pia'))),
  'a connection whose code is not yet exchanged reports the code expiry and no refresh expiry');
select ok((select (pg_temp.el('acme', pg_temp.c(36))->>'refreshExpiresAt')::timestamptz < pg_catalog.now()
  and pg_temp.el('acme', pg_temp.c(36))->>'status' = 'active'),
  'an expired refresh token is reported as it is while the stored status stays active');
select is((select pg_catalog.jsonb_build_object('status', e->>'status', 'reason', e->>'endReason',
    'ended', e->>'endedAt' is not null, 'disconnect', e->'disconnectReason', 'refresh', e->'refreshExpiresAt',
    'pending', e->'pendingCodeExpiresAt') from (select pg_temp.el('acme', pg_temp.c(33)) e) x),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'client_revocation', 'ended', true,
    'disconnect', null, 'refresh', null, 'pending', null),
  'an ended connection reports why and when, and has no expiry facts');
select is((select pg_catalog.jsonb_build_object('title', e->>'contactTitle', 'name', e->>'contactName',
    'email', e->>'contactEmail', 'assistant', e->>'assistant', 'mismatch', e->'companyDomainMismatch',
    'lock', e->'lockVersion', 'seen', e->>'lastSeenAt' is not null, 'connected', e->>'connectedAt' is not null)
  from (select pg_temp.el('acme', pg_temp.c(31)) e) x),
  pg_catalog.jsonb_build_object('title', 'Fixture Title', 'name', 'Ada Active',
    'email', 'c000000000031@example.test', 'assistant', 'claude', 'mismatch', false, 'lock', 0,
    'seen', true, 'connected', true),
  'a connection carries the person, title, email, assistant, domain warning, version and dates');
select is(pg_temp.el('acme', pg_temp.c(35))->'lastSeenAt', 'null'::jsonb, 'a connection never heard from has no last seen time');
select is((select pg_catalog.bool_and((e->'openRequest') = 'false'::jsonb)
  from load_run, pg_catalog.jsonb_array_elements(v->'connections') e where name = 'acme'), true,
  'no request is open for a connection when no context request was queued for its Company');
select is((select pg_catalog.jsonb_agg(grant_row->'sourceGroup' order by ordinality)
  from (select pg_temp.el('acme', pg_temp.c(40)) e) x,
    pg_catalog.jsonb_array_elements(e->'sourceGroups') with ordinality grant_row(grant_row, ordinality)),
  '["gmail", "google_drive", "meeting_notes", "notion", "other_documents", "slack"]'::jsonb,
  'every connection lists all six source groups, sorted by name');
select is((select pg_catalog.jsonb_agg(grant_row->'granted' order by ordinality)
  from (select pg_temp.el('acme', pg_temp.c(40)) e) x,
    pg_catalog.jsonb_array_elements(e->'sourceGroups') with ordinality grant_row(grant_row, ordinality)),
  '[true, true, false, true, false, true]'::jsonb, 'each group says whether the client allowed it');
select is((select pg_catalog.count(*)::integer
  from load_run, pg_catalog.jsonb_array_elements(v->'connections') e
  where name = 'acme' and pg_catalog.jsonb_array_length(e->'sourceGroups') <> 6), 0,
  'no connection lists fewer than six groups');
select is((select pg_catalog.jsonb_build_object('by', i->>'invitedByName', 'name', i->'contactName',
    'opened', i->>'openedAt' is not null, 'status', i->>'status')
  from load_run, pg_catalog.jsonb_array_elements(v->'invitations') i
  where name = 'acme' and i->>'invitationId' = pg_temp.c(51)::text),
  pg_catalog.jsonb_build_object('by', 'Controls Owner', 'name', 'Pending Person', 'opened', false, 'status', 'pending'),
  'a pending link names who sent it and has not been opened');
select is((select pg_catalog.jsonb_build_object('name', i->'contactName', 'opened', i->>'openedAt' is not null,
    'status', i->>'status')
  from load_run, pg_catalog.jsonb_array_elements(v->'invitations') i
  where name = 'acme' and i->>'invitationId' = pg_temp.c(52)::text),
  pg_catalog.jsonb_build_object('name', null, 'opened', true, 'status', 'opened'),
  'an opened link keeps a missing name missing and says when it was opened');
select is((select pg_catalog.count(*)::integer from load_run
  where v::text ~* '(hash|token|grantid|secret|code_)'), 0,
  'no read carries a hash, a token, a grant id or a secret');
select is((select pg_catalog.count(*)::integer from app.audit_events where action like 'client_connection.%'), 0,
  'reading writes no audit row');

-- Disconnect. Dee has called once before she is disconnected.
set local role provena_worker;
insert into r (grp, name, v) values
  ('worker', 'dee-admit-before', private.admit_client_connection_call(pg_temp.c(34), pg_temp.c(21)));
insert into r (grp, name, v) values
  ('worker', 'dee-record-before', private.record_client_connection_call(pg_temp.c(34), pg_temp.c(21),
    'provena_connection_status', 'ok', 4, pg_temp.c(811)));
insert into r (grp, name, v) values ('worker', 'dee-auth-before', pg_temp.authn('dee'));
set local role provena_migrator;
create temp table dee_seen on commit drop as
select last_seen_at from app.client_connections where id = pg_temp.c(34);
select is((select v->>'outcome' from worker_run where name = 'dee-admit-before'), 'admitted', 'before: an active connection is admitted');
select is((select v->>'outcome' from worker_run where name = 'dee-auth-before'), 'authenticated', 'before: its token authenticates');
select ok((select last_seen_at is not null from dee_seen), 'before: its call moved the last seen time');

set local role provena_web;
insert into r (grp, name, v) values ('disc', 'dee', pg_temp.disc(pg_temp.c(21), pg_temp.c(34), 'person_left', 0, pg_temp.c(821)));
set local role provena_migrator;
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from disc_run, pg_catalog.jsonb_object_keys(v) k where name = 'dee'),
  array['connectionId', 'endedAt', 'lockVersion', 'outcome'], 'the disconnect result has exactly its keys');
select is((select v->>'outcome' from disc_run where name = 'dee'), 'disconnected', 'a Member disconnects an active connection');
select is((select v->>'lockVersion' from disc_run where name = 'dee'), '1', 'the result carries the new version');
select is((select pg_catalog.jsonb_build_object('status', status, 'reason', end_reason, 'ended', ended_at is not null,
    'member', ended_by_member_id, 'why', disconnect_reason, 'lock', lock_version)
  from app.client_connections where id = pg_temp.c(34)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'member_disconnect', 'ended', true,
    'member', pg_temp.c(11), 'why', 'person_left', 'lock', 1),
  'the connection is inactive with the Member, the reason code and the next version');
select is((select pg_catalog.jsonb_build_object('revoked', revoked_at is not null, 'reason', revoke_reason)
  from app.mcp_oauth_grants where code_hash = pg_temp.h('code-dee')),
  pg_catalog.jsonb_build_object('revoked', true, 'reason', 'member_disconnect'),
  'the grant is revoked with the same reason');

set local role provena_worker;
insert into r (grp, name, v) values ('worker', 'dee-auth-after', pg_temp.authn('dee'));
insert into r (grp, name, v) values
  ('worker', 'dee-admit-after', private.admit_client_connection_call(pg_temp.c(34), pg_temp.c(21)));
insert into r (grp, name, v) values
  ('worker', 'dee-record-after', private.record_client_connection_call(pg_temp.c(34), pg_temp.c(21),
    'provena_connection_status', 'not_found', 2, pg_temp.c(812)));
set local role provena_migrator;
select is((select v from worker_run where name = 'dee-auth-after'), '{"outcome":"unauthenticated"}'::jsonb,
  'after: the next call''s token is refused, so the client gets 401');
select is((select v from worker_run where name = 'dee-admit-after'), '{"outcome":"not_found"}'::jsonb,
  'after: a call that was already in flight is refused at admission, before any tool code');
select is((select v from worker_run where name = 'dee-record-after'), '{"outcome":"recorded"}'::jsonb,
  'after: the refused call is still logged');
select is((select pg_catalog.count(*)::integer from app.client_connection_calls where connection_id = pg_temp.c(34)), 2,
  'the calls before the disconnect are kept and the refused one was added');
select is((select last_seen_at from app.client_connections where id = pg_temp.c(34)),
  (select last_seen_at from dee_seen), 'a refused call does not move an ended connection''s last seen time');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'member', member_id,
    'resource', resource_type, 'after', after_json, 'correlation', correlation_id)
  from app.audit_events where action = 'client_connection.disconnected' and resource_id = pg_temp.c(34)),
  pg_catalog.jsonb_build_object('actor', 'member', 'member', pg_temp.c(11), 'resource', 'client_connection',
    'after', pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'reason', 'person_left',
      'revokedGrantCount', 1, 'lockVersion', 1), 'correlation', pg_temp.c(821)),
  'one member audit row holds only the Company, the reason code and counts');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'client_connection.disconnected' and after_json::text ~ '[@]'), 0,
  'no disconnect audit row carries an email address');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'after', after_json, 'correlation', correlation_id)
  from app.audit_events where action = 'mcp_oauth.grant_revoked'
    and resource_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-dee'))),
  pg_catalog.jsonb_build_object('actor', 'system',
    'after', pg_catalog.jsonb_build_object('reason', 'member_disconnect', 'companyId', pg_temp.c(21)),
    'correlation', pg_temp.c(821)),
  'the revoked grant has its one system audit row');

-- A second disconnect, a stale one and every refusal write nothing.
set local role provena_web;
insert into r (grp, name, v) values ('disc', 'dee-again', pg_temp.disc(pg_temp.c(21), pg_temp.c(34), 'other', 1, pg_temp.c(822)));
insert into r (grp, name, v) values ('disc', 'dee-again-stale', pg_temp.disc(pg_temp.c(21), pg_temp.c(34), 'other', 0, pg_temp.c(822)));
insert into r (grp, name, v) values ('disc', 'stale', pg_temp.disc(pg_temp.c(21), pg_temp.c(35), 'other', 5, pg_temp.c(823)));
insert into r (grp, name, v) values ('disc', 'crossed company', pg_temp.disc(pg_temp.c(22), pg_temp.c(31), 'other', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'crossed connection', pg_temp.disc(pg_temp.c(21), pg_temp.c(32), 'other', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'archived', pg_temp.disc(pg_temp.c(23), pg_temp.c(31), 'other', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'unknown company', pg_temp.disc(pg_catalog.gen_random_uuid(), pg_temp.c(31), 'other', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'unknown connection', pg_temp.disc(pg_temp.c(21), pg_catalog.gen_random_uuid(), 'other', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'revoked member', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), 'other', 0, pg_temp.c(824), pg_temp.c(12), pg_temp.c(2)));
insert into r (grp, name, v) values ('disc', 'wrong auth user', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), 'other', 0, pg_temp.c(824), pg_temp.c(11), pg_temp.c(2)));
insert into r (grp, name, v) values ('disc', 'bad reason', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), 'because', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'empty reason', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), '', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'null reason', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), null, 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'negative version', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), 'other', -1, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'null version', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), 'other', null, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'null connection', pg_temp.disc(pg_temp.c(21), null, 'other', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'null company', pg_temp.disc(null, pg_temp.c(31), 'other', 0, pg_temp.c(824)));
insert into r (grp, name, v) values ('disc', 'null correlation', pg_temp.disc(pg_temp.c(21), pg_temp.c(31), 'other', 0, null));
set local role provena_migrator;
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from disc_run, pg_catalog.jsonb_object_keys(v) k where name = 'dee-again'),
  array['endReason', 'endedAt', 'outcome'], 'an already ended answer has exactly its keys');
select is((select v->>'outcome' || ':' || (v->>'endReason') from disc_run where name = 'dee-again'),
  'already_inactive:member_disconnect', 'a second disconnect is already inactive and names how it ended');
select is((select v->>'outcome' from disc_run where name = 'dee-again-stale'), 'already_inactive',
  'an ended connection is reported as ended even to a stale caller');
select is((select pg_catalog.count(*)::integer from app.audit_events where resource_id = pg_temp.c(34)
  and action = 'client_connection.disconnected'), 1, 'a second disconnect wrote no second audit row');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'mcp_oauth.grant_revoked' and resource_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-dee'))),
  1, 'a second disconnect did not revoke the grant again');
select is((select lock_version from app.client_connections where id = pg_temp.c(34)), 1::bigint,
  'a second disconnect left the version where it was');
select is((select v from disc_run where name = 'stale'), '{"outcome":"stale","lockVersion":0}'::jsonb,
  'a stale version is refused with the current one');
select is((select pg_catalog.jsonb_build_object('status', status, 'lock', lock_version, 'member', ended_by_member_id,
    'revoked', (select pg_catalog.count(*)::integer from app.mcp_oauth_grants where code_hash = pg_temp.h('code-stan')
      and revoked_at is not null))
  from app.client_connections where id = pg_temp.c(35)),
  pg_catalog.jsonb_build_object('status', 'active', 'lock', 0, 'member', null, 'revoked', 0),
  'a stale disconnect changed nothing');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from disc_run
  where v = '{"outcome":"not_found"}'::jsonb),
  array['archived', 'crossed company', 'crossed connection', 'unknown company', 'unknown connection'],
  'another Company''s connection, an archived Company and unknown ids are not found');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from disc_run
  where v = '{"outcome":"actor_forbidden"}'::jsonb), array['revoked member', 'wrong auth user'],
  'a revoked or mismatched Member is forbidden');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from disc_run
  where v = '{"outcome":"invalid_request"}'::jsonb),
  array['bad reason', 'empty reason', 'negative version', 'null company', 'null connection', 'null correlation',
    'null reason', 'null version'],
  'a bad reason, version or id is an invalid request');
select is((select pg_catalog.jsonb_build_object('status', status, 'lock', lock_version, 'member', ended_by_member_id,
    'revoked', (select pg_catalog.count(*)::integer from app.mcp_oauth_grants where code_hash = pg_temp.h('code-ada')
      and revoked_at is not null))
  from app.client_connections where id = pg_temp.c(31)),
  pg_catalog.jsonb_build_object('status', 'active', 'lock', 0, 'member', null, 'revoked', 0),
  'no refusal touched Ada''s connection or grant');
select is((select pg_catalog.jsonb_build_object('status', status, 'lock', lock_version)
  from app.client_connections where id = pg_temp.c(32)),
  pg_catalog.jsonb_build_object('status', 'active', 'lock', 0), 'no refusal touched another Company''s connection');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'client_connection.disconnected'), 1,
  'only the one real disconnect has been audited');

-- A connection that only reads as expired can still be disconnected, and a live unexchanged code dies with it.
set local role provena_web;
insert into r (grp, name, v) values ('disc', 'eddie', pg_temp.disc(pg_temp.c(21), pg_temp.c(36), 'engagement_ended', 0, pg_temp.c(825)));
insert into r (grp, name, v) values ('disc', 'pia', pg_temp.disc(pg_temp.c(21), pg_temp.c(42), 'wrong_person', 0, pg_temp.c(826)));
set local role provena_worker;
insert into r (grp, name, v) values ('worker', 'pia-exchange', private.exchange_mcp_authorization_code(
  pg_temp.h('code-pia'), 'https://controls.example.test/meta', 'https://claude.ai/api/mcp/auth_callback',
  pg_temp.chal('v-pia'), 'https://mcp.example.test/mcp', pg_temp.h('a-pia'), pg_temp.h('r-pia'), pg_temp.c(90)));
set local role provena_migrator;
select is((select v->>'outcome' from disc_run where name = 'eddie'), 'disconnected',
  'a connection whose refresh token expired can still be disconnected');
select is((select pg_catalog.jsonb_build_object('status', status, 'reason', end_reason, 'why', disconnect_reason)
  from app.client_connections where id = pg_temp.c(36)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'member_disconnect', 'why', 'engagement_ended'),
  'its stored state becomes final');
select is((select v->>'outcome' from disc_run where name = 'pia'), 'disconnected', 'a connection that never exchanged its code can be disconnected');
select is((select v->>'outcome' from worker_run where name = 'pia-exchange'), 'invalid_grant',
  'the unexchanged code can no longer be redeemed');
select is((select after_json->>'revokedGrantCount' from app.audit_events
  where action = 'client_connection.disconnected' and resource_id = pg_temp.c(42)), '1',
  'the unexchanged grant was counted as revoked');

-- Every grant revocation ends the connection it belongs to, once, with its own reason.
set local role provena_worker;
insert into r (grp, name, v) values
  ('flow', 'cleo-revoke', private.revoke_mcp_grant(pg_temp.h('a-cleo'), 'https://controls.example.test/meta', pg_temp.c(92)));
insert into r (grp, name, v) values
  ('flow', 'cleo-revoke-again', private.revoke_mcp_grant(pg_temp.h('r-cleo'), 'https://controls.example.test/meta', pg_temp.c(92)));
insert into r (grp, name, v) values
  ('flow', 'rex-refresh', private.refresh_mcp_token(pg_temp.h('r-rex'), 'https://controls.example.test/meta',
    'https://mcp.example.test/mcp', null, pg_temp.h('a-rex2'), pg_temp.h('r-rex2'), pg_temp.c(93)));
insert into r (grp, name, v) values
  ('flow', 'rex-reuse', private.refresh_mcp_token(pg_temp.h('r-rex'), 'https://controls.example.test/meta',
    'https://mcp.example.test/mcp', null, pg_temp.h('a-rex3'), pg_temp.h('r-rex3'), pg_temp.c(93)));
insert into r (grp, name, v) values
  ('flow', 'cody-reuse', private.exchange_mcp_authorization_code(pg_temp.h('code-cody'),
    'https://controls.example.test/meta', 'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('v-cody'),
    'https://mcp.example.test/mcp', pg_temp.h('a-cody2'), pg_temp.h('r-cody2'), pg_temp.c(94)));
set local role provena_migrator;
select is((select v->>'outcome' from flow_run where name = 'cleo-revoke'), 'revoked', 'the client revokes its token');
select is((select v->>'outcome' from flow_run where name = 'cleo-revoke-again'), 'revoked', 'revoking the same grant again is accepted');
select is((select v->>'outcome' from flow_run where name = 'rex-refresh'), 'issued', 'a refresh token rotates once');
select is((select v->>'outcome' from flow_run where name = 'rex-reuse'), 'invalid_grant', 'a rotated refresh token is refused');
select is((select v->>'outcome' from flow_run where name = 'cody-reuse'), 'invalid_grant', 'a used code is refused');
select is((select pg_catalog.jsonb_build_object(
    'cleo', c1.status || ':' || c1.end_reason || ':' || c1.lock_version,
    'rex', c2.status || ':' || c2.end_reason || ':' || c2.lock_version,
    'cody', c3.status || ':' || c3.end_reason || ':' || c3.lock_version)
  from app.client_connections c1, app.client_connections c2, app.client_connections c3
  where c1.id = pg_temp.c(39) and c2.id = pg_temp.c(37) and c3.id = pg_temp.c(38)),
  pg_catalog.jsonb_build_object('cleo', 'inactive:client_revocation:1', 'rex', 'inactive:refresh_token_reuse:1',
    'cody', 'inactive:authorization_code_reuse:1'),
  'a client revocation, a reused refresh token and a reused code each end the connection once with their reason');
select is((select pg_catalog.count(*)::integer from app.client_connections
  where id = any(array[pg_temp.c(39), pg_temp.c(37), pg_temp.c(38)])
    and (ended_by_member_id is not null or disconnect_reason is not null or ended_at is null)), 0,
  'none of them names a Member, and each has an end time');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'mcp_oauth.grant_revoked' and resource_id = (select id from app.mcp_oauth_grants where code_hash = pg_temp.h('code-cleo'))),
  1, 'revoking twice wrote one audit row');
select is((select pg_catalog.array_agg(pg_temp.authn(name)->>'outcome' order by name)
  from (values ('cleo'), ('rex'), ('rex2'), ('cody')) as tokens(name)),
  array['unauthenticated', 'unauthenticated', 'unauthenticated', 'unauthenticated'],
  'every token of an ended connection fails authentication');
select is((select pg_catalog.jsonb_build_object('nia', pg_temp.authn('nia')->>'outcome', 'ada', pg_temp.authn('ada2')->>'outcome')),
  pg_catalog.jsonb_build_object('nia', 'authenticated', 'ada', 'authenticated'),
  'other connections keep authenticating');

set local role provena_web;
insert into r (grp, name, v) values ('load', 'acme-after', pg_temp.load(pg_temp.c(21)));
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object(
    'dee', pg_temp.el('acme-after', pg_temp.c(34))->>'endReason',
    'deeWhy', pg_temp.el('acme-after', pg_temp.c(34))->>'disconnectReason',
    'cleo', pg_temp.el('acme-after', pg_temp.c(39))->>'endReason',
    'rex', pg_temp.el('acme-after', pg_temp.c(37))->>'endReason',
    'cody', pg_temp.el('acme-after', pg_temp.c(38))->>'endReason')),
  pg_catalog.jsonb_build_object('dee', 'member_disconnect', 'deeWhy', 'person_left', 'cleo', 'client_revocation',
    'rex', 'refresh_token_reuse', 'cody', 'authorization_code_reuse'),
  'the read tells a Member''s disconnect and each revocation apart');
select is((select pg_catalog.count(*)::integer
  from load_run, pg_catalog.jsonb_array_elements(v->'connections') e
  where name = 'acme-after' and e->>'status' = 'inactive'
    and (e->'refreshExpiresAt' <> 'null'::jsonb or e->'pendingCodeExpiresAt' <> 'null'::jsonb)
    and e->>'connectionId' <> pg_temp.c(33)::text), 0,
  'an ended connection has no live expiry to derive from');
select is((select pg_catalog.count(*)::integer from app.client_connection_calls where connection_id = pg_temp.c(34)), 2,
  'revocations left the call log alone');

-- A revocation ends a connection only when the revoked grant ever issued tokens. A refused or burnt
-- code leaves the connection active, so its client can resume, and a revoked session takes every
-- other live grant of its connection with it.
select pg_temp.mkconn(pg_temp.c(43), pg_temp.c(21), 'Bea Burnt');
select pg_temp.mkconn(pg_temp.c(44), pg_temp.c(21), 'Sid Sibling');
select pg_temp.mkconn(pg_temp.c(45), pg_temp.c(21), 'Rita Refresh');
select pg_temp.mkconn(pg_temp.c(46), pg_temp.c(21), 'Cass Code');
select pg_temp.mkconn(pg_temp.c(47), pg_temp.c(21), 'Reese Resume');
select pg_temp.mkconn(pg_temp.c(48), pg_temp.c(21), 'Dan Duo');
select pg_temp.mkgrant('burn', pg_temp.c(43), pg_temp.c(21), false);
select pg_temp.mkgrant('siba', pg_temp.c(44), pg_temp.c(21));
select pg_temp.mkgrant('sibb', pg_temp.c(44), pg_temp.c(21), false);
select pg_temp.mkgrant('rfa', pg_temp.c(45), pg_temp.c(21));
select pg_temp.mkgrant('rfb', pg_temp.c(45), pg_temp.c(21));
select pg_temp.mkgrant('cda', pg_temp.c(46), pg_temp.c(21));
select pg_temp.mkgrant('cdb', pg_temp.c(46), pg_temp.c(21), false);
select pg_temp.mkgrant('resa', pg_temp.c(47), pg_temp.c(21), false);
select pg_temp.mkgrant('dua', pg_temp.c(48), pg_temp.c(21));
select pg_temp.mkgrant('dub', pg_temp.c(48), pg_temp.c(21));
create function pg_temp.cstate(p_connection uuid) returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_build_object('status', c.status, 'reason', c.end_reason, 'lock', c.lock_version,
    'grants', (select pg_catalog.jsonb_agg(coalesce(g.revoke_reason, 'live') order by g.created_at, g.code_hash)
      from app.mcp_oauth_grants g where g.connection_id = c.id))
  from app.client_connections c where c.id = p_connection;
$fn$;
create function pg_temp.audits(p_connection uuid) returns integer language sql stable as $fn$
  select pg_catalog.count(*)::integer from app.audit_events
  where action = 'mcp_oauth.grant_revoked'
    and resource_id in (select id from app.mcp_oauth_grants where connection_id = p_connection);
$fn$;
create function pg_temp.burn(p_name text, p_redirect text) returns jsonb language sql as $fn$
  select private.exchange_mcp_authorization_code(pg_temp.h('code-' || p_name),
    'https://controls.example.test/meta', p_redirect, pg_temp.chal('v-' || p_name),
    'https://mcp.example.test/mcp', pg_temp.h('a-' || p_name || '-x'), pg_temp.h('r-' || p_name || '-x'),
    pg_temp.c(96));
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
insert into r (grp, name, v) values ('flow', 'siba-before', pg_temp.authn('siba'));
insert into r (grp, name, v) values ('flow', 'rfb-before', pg_temp.authn('rfb'));
select is((select v->>'outcome' from flow_run where name = 'siba-before'), 'authenticated', 'before: the first session authenticates');
select is((select v->>'outcome' from flow_run where name = 'rfb-before'), 'authenticated', 'before: the second session authenticates');

set local role provena_worker;
insert into r (grp, name, v) values
  ('flow', 'burn-wrong', pg_temp.burn('burn', 'https://claude.ai/api/mcp/other'));
insert into r (grp, name, v) values
  ('flow', 'burn-retry', pg_temp.burn('burn', 'https://claude.ai/api/mcp/auth_callback'));
insert into r (grp, name, v) values
  ('flow', 'siba-revoke', private.revoke_mcp_grant(pg_temp.h('a-siba'), 'https://controls.example.test/meta', pg_temp.c(97)));
insert into r (grp, name, v) values
  ('flow', 'rfa-refresh', private.refresh_mcp_token(pg_temp.h('r-rfa'), 'https://controls.example.test/meta',
    'https://mcp.example.test/mcp', null, pg_temp.h('a-rfa2'), pg_temp.h('r-rfa2'), pg_temp.c(98)));
insert into r (grp, name, v) values
  ('flow', 'rfa-reuse', private.refresh_mcp_token(pg_temp.h('r-rfa'), 'https://controls.example.test/meta',
    'https://mcp.example.test/mcp', null, pg_temp.h('a-rfa3'), pg_temp.h('r-rfa3'), pg_temp.c(98)));
insert into r (grp, name, v) values
  ('flow', 'cda-replay', private.exchange_mcp_authorization_code(pg_temp.h('code-cda'),
    'https://controls.example.test/meta', 'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('v-cda'),
    'https://mcp.example.test/mcp', pg_temp.h('a-cda2'), pg_temp.h('r-cda2'), pg_temp.c(99)));
insert into r (grp, name, v) values
  ('flow', 'resa-burn', pg_temp.burn('resa', 'https://claude.ai/api/mcp/other'));
set local role provena_migrator;

-- Burnt code: the retry revokes only that grant and the connection stays active and resumable.
select is((select v->>'outcome' from flow_run where name = 'burn-wrong'), 'invalid_grant', 'a mismatched exchange is refused');
select is((select v->>'outcome' from flow_run where name = 'burn-retry'), 'invalid_grant', 'the retry of a burnt code is refused');
select is(pg_temp.cstate(pg_temp.c(43)),
  pg_catalog.jsonb_build_object('status', 'active', 'reason', null, 'lock', 0,
    'grants', pg_catalog.jsonb_build_array('authorization_code_reuse')),
  'a retried burnt code revokes its grant and leaves the connection active, with its version unchanged');
select is(private.client_connection_resumable(pg_temp.c(43)), true,
  'the connection is still resumable after the burnt code was retried');
select is(pg_temp.audits(pg_temp.c(43)), 1, 'the burnt grant has its one audit row');

-- A client revocation of a session that had tokens takes its sibling grant and the connection.
select is((select v->>'outcome' from flow_run where name = 'siba-revoke'), 'revoked', 'the client revokes a session with tokens');
select is(pg_temp.cstate(pg_temp.c(44)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'client_revocation', 'lock', 1,
    'grants', pg_catalog.jsonb_build_array('client_revocation', 'client_revocation')),
  'revoking a grant that had tokens revokes its sibling and ends the connection once');
select is(pg_temp.audits(pg_temp.c(44)), 2, 'each revoked grant has one audit row');

-- A refresh reuse does the same.
select is((select v->>'outcome' from flow_run where name = 'rfa-refresh'), 'issued', 'the first session rotates once');
select is((select v->>'outcome' from flow_run where name = 'rfa-reuse'), 'invalid_grant', 'the rotated token is refused');
select is(pg_temp.cstate(pg_temp.c(45)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'refresh_token_reuse', 'lock', 1,
    'grants', pg_catalog.jsonb_build_array('refresh_token_reuse', 'refresh_token_reuse')),
  'a refresh token reuse ends the connection and revokes the other session');
select is(pg_temp.audits(pg_temp.c(45)), 2, 'both grants of the reused session are audited once');

-- A replay of a redeemed code does the same, even for a sibling that never redeemed its own.
select is((select v->>'outcome' from flow_run where name = 'cda-replay'), 'invalid_grant', 'a redeemed code is refused');
select is(pg_temp.cstate(pg_temp.c(46)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'authorization_code_reuse', 'lock', 1,
    'grants', pg_catalog.jsonb_build_array('authorization_code_reuse', 'authorization_code_reuse')),
  'a redeemed code replayed ends the connection and revokes its unredeemed sibling');

set local role provena_worker;
insert into r (grp, name, v) values ('worker', 'sibling-auth', pg_temp.authn('rfb'));
set local role provena_migrator;
select is((select v from worker_run where name = 'sibling-auth'), '{"outcome":"unauthenticated"}'::jsonb,
  'the sibling session that was live before is refused after its connection ended');

-- After a resume the old burnt code cannot touch the live session on the connection.
select pg_temp.mkgrant('resb', pg_temp.c(47), pg_temp.c(21));
set local role provena_worker;
insert into r (grp, name, v) values
  ('flow', 'resa-replay', pg_temp.burn('resa', 'https://claude.ai/api/mcp/auth_callback'));
insert into r (grp, name, v) values ('worker', 'resb-auth', pg_temp.authn('resb'));
set local role provena_migrator;
select is((select v->>'outcome' from flow_run where name = 'resa-burn'), 'invalid_grant', 'the first sign-in burnt its code');
select is((select v->>'outcome' from flow_run where name = 'resa-replay'), 'invalid_grant', 'replaying the old code is refused');
select is(pg_temp.cstate(pg_temp.c(47)),
  pg_catalog.jsonb_build_object('status', 'active', 'reason', null, 'lock', 0,
    'grants', pg_catalog.jsonb_build_array('authorization_code_reuse', 'live')),
  'replaying the old burnt code revokes only that grant, not the live session of the resumed sign-in');
select is((select v->>'outcome' from worker_run where name = 'resb-auth'), 'authenticated',
  'the resumed session still authenticates');

-- A Member disconnect still ends every live grant itself, and counts each one.
set local role provena_web;
insert into r (grp, name, v) values ('disc', 'duo', pg_temp.disc(pg_temp.c(21), pg_temp.c(48), 'other', 0, pg_temp.c(851)));
set local role provena_migrator;
select is((select v->>'outcome' from disc_run where name = 'duo'), 'disconnected', 'a connection with two sessions is disconnected');
select is(pg_temp.cstate(pg_temp.c(48)),
  pg_catalog.jsonb_build_object('status', 'inactive', 'reason', 'member_disconnect', 'lock', 1,
    'grants', pg_catalog.jsonb_build_array('member_disconnect', 'member_disconnect')),
  'a Member disconnect revokes both sessions with the Member reason');
select is((select after_json->>'revokedGrantCount' from app.audit_events
  where action = 'client_connection.disconnected' and resource_id = pg_temp.c(48)), '2',
  'the audit row counts both revoked grants');
select is(pg_temp.audits(pg_temp.c(48)), 2, 'each grant has one audit row');

-- Narrowing. Nia's client allowed Slack, Drive, Gmail and Notion.
set local role provena_web;
insert into r (grp, name, v) values
  ('narrow', 'narrow-drive', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack', 'gmail', 'notion'], 0, pg_temp.c(831)));
set local role provena_migrator;
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from narrow_run, pg_catalog.jsonb_object_keys(v) k where name = 'narrow-drive'),
  array['allowedSourceGroups', 'lockVersion', 'outcome'], 'the narrowed result has exactly its keys');
select is((select v->>'outcome' from narrow_run where name = 'narrow-drive'), 'narrowed', 'a Member unticks one source group');
select is((select v->'allowedSourceGroups' from narrow_run where name = 'narrow-drive'), '["gmail", "notion", "slack"]'::jsonb,
  'the result lists what is still allowed, sorted');
select is((select v->>'lockVersion' from narrow_run where name = 'narrow-drive'), '1', 'the result carries the new version');
select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('group', source_group, 'granted', granted,
    'kind', changed_by_kind, 'member', changed_by_member_id) order by source_group collate pg_catalog."C")
  from app.client_connection_source_grants where connection_id = pg_temp.c(40)),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('group', 'gmail', 'granted', true, 'kind', 'client', 'member', null),
    pg_catalog.jsonb_build_object('group', 'google_drive', 'granted', false, 'kind', 'member', 'member', pg_temp.c(11)),
    pg_catalog.jsonb_build_object('group', 'meeting_notes', 'granted', false, 'kind', 'client', 'member', null),
    pg_catalog.jsonb_build_object('group', 'notion', 'granted', true, 'kind', 'client', 'member', null),
    pg_catalog.jsonb_build_object('group', 'other_documents', 'granted', false, 'kind', 'client', 'member', null),
    pg_catalog.jsonb_build_object('group', 'slack', 'granted', true, 'kind', 'client', 'member', null)),
  'only the unticked group changed, and it records the Member who changed it');
select is((select lock_version from app.client_connections where id = pg_temp.c(40)), 1::bigint,
  'narrowing moves the connection''s version');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'member', member_id,
    'resource', resource_type, 'after', after_json, 'correlation', correlation_id)
  from app.audit_events where action = 'client_connection.sources_narrowed' and resource_id = pg_temp.c(40)),
  pg_catalog.jsonb_build_object('actor', 'member', 'member', pg_temp.c(11), 'resource', 'client_connection',
    'after', pg_catalog.jsonb_build_object('companyId', pg_temp.c(21),
      'removedSourceGroups', '["google_drive"]'::jsonb,
      'allowedSourceGroups', '["gmail", "notion", "slack"]'::jsonb, 'lockVersion', 1),
    'correlation', pg_temp.c(831)),
  'a member audit row records who removed which groups and what remains');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'client_connection.sources_narrowed' and after_json::text ~ '[@]'), 0,
  'no narrowing audit row carries an email address');
set local role provena_worker;
insert into r (grp, name, v) values
  ('worker', 'nia-status', private.load_client_connection_status(pg_temp.c(40), pg_temp.c(21)));
insert into r (grp, name, v) values ('worker', 'nia-auth', pg_temp.authn('nia'));
set local role provena_migrator;
select is((select v->'sourceGroups' from worker_run where name = 'nia-status'), '["gmail", "notion", "slack"]'::jsonb,
  'the assistant''s status no longer lists the group');
select is((select v->>'outcome' from worker_run where name = 'nia-auth'), 'authenticated',
  'narrowing leaves the connection signed in');

set local role provena_web;
insert into r (grp, name, v) values
  ('narrow', 'widen-drive', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack', 'gmail', 'notion', 'google_drive'], 1, pg_temp.c(832)));
insert into r (grp, name, v) values
  ('narrow', 'widen-never', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack', 'meeting_notes', 'other_documents'], 1, pg_temp.c(833)));
insert into r (grp, name, v) values
  ('narrow', 'same-set', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack', 'notion', 'gmail'], 1, pg_temp.c(834)));
insert into r (grp, name, v) values
  ('narrow', 'stale', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack'], 0, pg_temp.c(835)));
insert into r (grp, name, v) values
  ('narrow', 'crossed company', pg_temp.narrow(pg_temp.c(22), pg_temp.c(40), array['slack'], 1, pg_temp.c(836)));
insert into r (grp, name, v) values
  ('narrow', 'crossed connection', pg_temp.narrow(pg_temp.c(21), pg_temp.c(41), array['slack'], 0, pg_temp.c(836)));
insert into r (grp, name, v) values
  ('narrow', 'inactive', pg_temp.narrow(pg_temp.c(21), pg_temp.c(33), array['slack'], 0, pg_temp.c(837)));
insert into r (grp, name, v) values
  ('narrow', 'disconnected', pg_temp.narrow(pg_temp.c(21), pg_temp.c(34), array['slack'], 1, pg_temp.c(837)));
insert into r (grp, name, v) values
  ('narrow', 'archived', pg_temp.narrow(pg_temp.c(23), pg_temp.c(40), array['slack'], 1, pg_temp.c(838)));
insert into r (grp, name, v) values
  ('narrow', 'unknown connection', pg_temp.narrow(pg_temp.c(21), pg_catalog.gen_random_uuid(), array['slack'], 0, pg_temp.c(838)));
insert into r (grp, name, v) values
  ('narrow', 'revoked member', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack'], 1, pg_temp.c(838), pg_temp.c(12), pg_temp.c(2)));
insert into r (grp, name, v) values
  ('narrow', 'wrong auth user', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack'], 1, pg_temp.c(838), pg_temp.c(11), pg_temp.c(2)));
insert into r (grp, name, v) values
  ('narrow', 'empty set', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array[]::text[], 1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'duplicate group', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack', 'slack'], 1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'unknown group', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack', 'dropbox'], 1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'null group', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack', null], 1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'null set', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), null, 1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'negative version', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack'], -1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'null version', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack'], null, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'null connection', pg_temp.narrow(pg_temp.c(21), null, array['slack'], 1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'null company', pg_temp.narrow(null, pg_temp.c(40), array['slack'], 1, pg_temp.c(839)));
insert into r (grp, name, v) values
  ('narrow', 'null correlation', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack'], 1, null));
set local role provena_migrator;
select is((select v from narrow_run where name = 'widen-drive'),
  '{"outcome":"cannot_widen","sourceGroups":["google_drive"]}'::jsonb,
  'a group the Member unticked cannot be ticked again');
select is((select v from narrow_run where name = 'widen-never'),
  '{"outcome":"cannot_widen","sourceGroups":["meeting_notes","other_documents"]}'::jsonb,
  'a group the client never allowed cannot be added, and every such group is named');
select is((select v from narrow_run where name = 'same-set'), '{"outcome":"unchanged","lockVersion":1}'::jsonb,
  'the same set in another order changes nothing');
select is((select v from narrow_run where name = 'stale'), '{"outcome":"stale","lockVersion":1}'::jsonb,
  'a stale version is refused with the current one');
select is((select v from narrow_run where name = 'inactive'), '{"outcome":"inactive"}'::jsonb,
  'an ended connection cannot be narrowed');
select is((select v from narrow_run where name = 'disconnected'), '{"outcome":"inactive"}'::jsonb,
  'a disconnected connection cannot be narrowed');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from narrow_run
  where v = '{"outcome":"not_found"}'::jsonb),
  array['archived', 'crossed company', 'crossed connection', 'unknown connection'],
  'another Company''s connection, an archived Company and an unknown connection are not found');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from narrow_run
  where v = '{"outcome":"actor_forbidden"}'::jsonb), array['revoked member', 'wrong auth user'],
  'a revoked or mismatched Member is forbidden');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C") from narrow_run
  where v = '{"outcome":"invalid_request"}'::jsonb),
  array['duplicate group', 'empty set', 'negative version', 'null company', 'null connection', 'null correlation',
    'null group', 'null set', 'null version', 'unknown group'],
  'an empty, repeated, unknown or null set, or a bad version or id, is an invalid request');
select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('group', source_group, 'granted', granted)
    order by source_group collate pg_catalog."C")
  from app.client_connection_source_grants where connection_id = pg_temp.c(40)),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('group', 'gmail', 'granted', true),
    pg_catalog.jsonb_build_object('group', 'google_drive', 'granted', false),
    pg_catalog.jsonb_build_object('group', 'meeting_notes', 'granted', false),
    pg_catalog.jsonb_build_object('group', 'notion', 'granted', true),
    pg_catalog.jsonb_build_object('group', 'other_documents', 'granted', false),
    pg_catalog.jsonb_build_object('group', 'slack', 'granted', true)),
  'no refused narrowing changed a group');
select is((select lock_version from app.client_connections where id = pg_temp.c(40)), 1::bigint,
  'no refused or unchanged narrowing moved the version');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'client_connection.sources_narrowed'), 1,
  'only the one real narrowing has been audited');
select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('group', source_group, 'granted', granted)
    order by source_group collate pg_catalog."C")
  from app.client_connection_source_grants where connection_id = pg_temp.c(41)),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('group', 'gmail', 'granted', true),
    pg_catalog.jsonb_build_object('group', 'google_drive', 'granted', false),
    pg_catalog.jsonb_build_object('group', 'meeting_notes', 'granted', false),
    pg_catalog.jsonb_build_object('group', 'notion', 'granted', false),
    pg_catalog.jsonb_build_object('group', 'other_documents', 'granted', false),
    pg_catalog.jsonb_build_object('group', 'slack', 'granted', true)),
  'another Company''s connection kept its groups');

-- A Member can keep narrowing down to one group, and a connection with one group left cannot go lower.
set local role provena_web;
insert into r (grp, name, v) values
  ('narrow', 'down-to-slack', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array['slack'], 1, pg_temp.c(840)));
insert into r (grp, name, v) values
  ('narrow', 'down-to-none', pg_temp.narrow(pg_temp.c(21), pg_temp.c(40), array[]::text[], 2, pg_temp.c(841)));
insert into r (grp, name, v) values ('load', 'acme-final', pg_temp.load(pg_temp.c(21)));
set local role provena_migrator;
select is((select v from narrow_run where name = 'down-to-slack'),
  '{"outcome":"narrowed","allowedSourceGroups":["slack"],"lockVersion":2}'::jsonb,
  'a Member can narrow further, to a single group');
select is((select v->>'outcome' from narrow_run where name = 'down-to-none'), 'invalid_request',
  'a connection cannot be narrowed to nothing; disconnecting is the way to end it');
select is((select pg_catalog.jsonb_agg(grant_row->'granted' order by ordinality)
  from (select pg_temp.el('acme-final', pg_temp.c(40)) e) x,
    pg_catalog.jsonb_array_elements(e->'sourceGroups') with ordinality grant_row(grant_row, ordinality)),
  '[false, false, false, false, false, true]'::jsonb, 'the read shows the narrowed groups');
select is((select pg_catalog.array_agg(removed order by removed collate pg_catalog."C")
  from app.audit_events, pg_catalog.jsonb_array_elements_text(after_json->'removedSourceGroups') removed
  where action = 'client_connection.sources_narrowed' and resource_id = pg_temp.c(40)),
  array['gmail', 'google_drive', 'notion'], 'the audit trail names every group that was removed, once');
select is((select pg_catalog.count(*)::integer from app.client_connection_source_grants
  where connection_id = pg_temp.c(40) and changed_by_kind = 'member' and changed_by_member_id = pg_temp.c(11)), 3,
  'each removed group records the Member');

select * from finish();
rollback;
