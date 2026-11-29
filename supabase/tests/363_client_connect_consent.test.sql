-- The client connect consent step: load, allow, deny, and the connection tables it fills.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.violated(statement text) returns text language plpgsql as $fn$
declare violated_name text;
begin
  execute statement;
  return 'none';
exception when others then
  get stacked diagnostics violated_name = constraint_name;
  return coalesce(violated_name, sqlstate);
end
$fn$;

create temp table r (name text primary key, v jsonb not null);
grant all on r to provena_web, provena_migrator;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129074021'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the consent revision is additive and keeps the runtime floor');

select has_function('private', 'load_client_connect_consent', array['text','text'], 'the load door exists');
select has_function('private', 'accept_client_connection',
  array['text','text','text','text','text','text','text[]','text','uuid'], 'the accept door exists');
select has_function('private', 'decline_client_connect_consent', array['text'], 'the decline door exists');

select ok(not exists(
  select 1 from (values
    ('private.load_client_connect_consent(text,text)'),
    ('private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)'),
    ('private.decline_client_connect_consent(text)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the web runtime can call a consent door');
select ok(
  pg_catalog.has_function_privilege('provena_web', 'private.load_client_connect_consent(text,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.decline_client_connect_consent(text)', 'EXECUTE'),
  'the web runtime can call all three consent doors');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class
  where oid = any(array['app.client_connections'::regclass, 'app.client_connection_source_grants'::regclass])
    and relrowsecurity), 2, 'row-level security is on for both connection tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.client_connections'::regclass, 'app.client_connection_source_grants'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no table privilege on the connection tables');
select is((select pg_catalog.array_agg(distinct polname::text) from pg_catalog.pg_policy
  where polrelid = any(array['app.client_connections'::regclass, 'app.client_connection_source_grants'::regclass])),
  array['backup_select'], 'only the backup read policy exists on the connection tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.client_connections', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.client_connection_source_grants', 'select'),
  'the backup role can read both connection tables');

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'consent-inviter@example.test', 'Ivy Inviter'),
  (pg_temp.c(12), pg_temp.c(2), 'consent-leaver@example.test', 'Lee Leaver');
insert into app.companies(id, name, slug, primary_domain, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Client', 'acme-client', 'acme.example', 'UTC', pg_temp.c(11)),
  (pg_temp.c(23), 'Beta Client', 'beta-client', null, 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(22), 'Archived Client', 'archived-client', 'UTC', 'archived', pg_catalog.now(), pg_temp.c(11));

insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at) values
  (pg_temp.c(101), '8f9b3d6e-6d2f-4c4e-9a0a-1b7b4c9d0e01', 'dynamic', 'Self Named Claude',
    '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.hash('client-101'), null),
  (pg_temp.c(102), 'https://claude.ai/oauth/claude-code-client-metadata', 'cimd', 'Self Named Code',
    '["http://localhost/callback"]'::jsonb, pg_temp.hash('client-102'), pg_catalog.now()),
  (pg_temp.c(103), '8f9b3d6e-6d2f-4c4e-9a0a-1b7b4c9d0e03', 'dynamic', null,
    '["http://127.0.0.1/callback"]'::jsonb, pg_temp.hash('client-103'), null),
  (pg_temp.c(104), '8f9b3d6e-6d2f-4c4e-9a0a-1b7b4c9d0e04', 'dynamic', null,
    '["https://chatgpt.com/connector/oauth/abc"]'::jsonb, pg_temp.hash('client-104'), null),
  (pg_temp.c(105), 'https://assistant.example.test/meta', 'cimd', null,
    '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.hash('client-105'), pg_catalog.now());

create function pg_temp.mkreq(p_name text, p_client uuid default pg_temp.c(101),
  p_redirect text default 'https://claude.ai/api/mcp/auth_callback') returns void language sql as $fn$
  insert into app.mcp_oauth_authorization_requests (handle_hash, oauth_client_id, redirect_uri,
    code_challenge, resource, scopes, state)
  values (pg_temp.hash('handle-' || p_name), p_client, p_redirect, pg_catalog.repeat('a', 43),
    'https://mcp.example.test/mcp', array['context:write'], 'state-' || p_name);
$fn$;
create function pg_temp.mkinv(p_n integer, p_company uuid, p_proposed text default null,
  p_status text default 'pending', p_member uuid default pg_temp.c(11), p_email text default null,
  p_contact_name text default null) returns void language sql as $fn$
  insert into app.client_connect_invitations (id, company_id, proposed_company_name, proposed_training_use,
    contact_email, contact_name, token_hash, status, opened_at, accepted_at, revoked_at,
    created_by_member_id, correlation_id)
  values (pg_temp.c(200 + p_n), p_company, p_proposed, case when p_proposed is null then null else 'allowed' end,
    coalesce(p_email, 'inv' || p_n || '@example.test'), p_contact_name, pg_temp.hash('invite-' || p_n), p_status,
    case when p_status in ('opened', 'accepted') then pg_catalog.now() end,
    case when p_status = 'accepted' then pg_catalog.now() end,
    case when p_status = 'revoked' then pg_catalog.now() end,
    p_member, pg_temp.c(900));
$fn$;
create function pg_temp.accept(p_req text, p_inv integer, p_sources text[] default array['slack', 'gmail'],
  p_name text default 'Pat Contact', p_title text default 'Head of People', p_company text default null,
  p_domain text default null, p_code text default null) returns jsonb language sql as $fn$
  select private.accept_client_connection(pg_temp.hash('handle-' || p_req), pg_temp.hash('invite-' || p_inv),
    p_name, p_title, p_company, p_domain, p_sources, pg_temp.hash(coalesce(p_code, 'code-' || p_req)), pg_temp.c(900));
$fn$;
create function pg_temp.load(p_req text, p_inv integer) returns jsonb language sql as $fn$
  select private.load_client_connect_consent(pg_temp.hash('handle-' || p_req), pg_temp.hash('invite-' || p_inv));
$fn$;

-- Temp-schema functions are not executable by other roles, so the helpers the web
-- runtime calls are opened to it before the first role switch. A role can grant only
-- the functions it owns, so the block runs once as the session user and once as the
-- owner role.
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

-- Table constraints, by direct insert as the owner.
select pg_temp.mkinv(1, pg_temp.c(21), p_status => 'accepted');
select pg_temp.mkinv(2, pg_temp.c(21), p_status => 'accepted');
select pg_temp.mkinv(3, pg_temp.c(21), p_status => 'accepted');
select pg_temp.mkinv(4, pg_temp.c(21), p_status => 'accepted');

select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000201',
    '36300000-0000-4000-8000-000000000101', 'direct@example.test', 'Dee Direct', 'CTO', 'claude', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'none', 'a well-formed connection is accepted');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000201',
    '36300000-0000-4000-8000-000000000101', 'again@example.test', 'Dee Direct', 'CTO', 'claude', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_invitation_key',
  'one invitation yields at most one connection');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000202',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', 'CTO', 'gemini', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_assistant_check',
  'an assistant outside claude, chatgpt and other is refused');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, status,
   assistant, company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000202',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', 'CTO', 'paused',
    'other', false, '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_status_check',
  'a status outside active and inactive is refused');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, status,
   assistant, company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000202',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', 'CTO', 'inactive',
    'other', false, '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_ended',
  'an inactive connection needs its end time');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, status,
   ended_at, assistant, company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000202',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', 'CTO', 'inactive',
    pg_catalog.now(), 'other', false, '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connections_end_reason_pair', 'an end time needs an end reason');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, status,
   ended_at, end_reason, assistant, company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000202',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', 'CTO', 'inactive',
    pg_catalog.now(), 'boredom', 'other', false, '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connections_end_reason_check', 'an unknown end reason is refused');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, status,
   ended_at, end_reason, assistant, company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000204',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', 'CTO', 'inactive',
    pg_catalog.now(), 'refresh_token_expired', 'other', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'none', 'an ended connection with a known reason is accepted');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000203',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee  Direct', 'CTO', 'other', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_name_check',
  'a contact name with a double space is refused');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000203',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', '', 'other', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_title_check',
  'an empty contact title is refused');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000203',
    '36300000-0000-4000-8000-000000000101', 'Not An Email', 'Dee Direct', 'CTO', 'other', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_email_check',
  'a malformed contact email is refused');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id, lock_version)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000203',
    '36300000-0000-4000-8000-000000000101', 'x@example.test', 'Dee Direct', 'CTO', 'other', false,
    '36300000-0000-4000-8000-000000000900', -1)$sql$), 'client_connections_lock_version_check',
  'a negative lock version is refused');
select is(pg_temp.violated($sql$insert into app.client_connections
  (company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title, assistant,
   company_domain_mismatch, correlation_id)
  values ('36300000-0000-4000-8000-000000000021', '36300000-0000-4000-8000-000000000203',
    '36300000-0000-4000-8000-000000000999', 'x@example.test', 'Dee Direct', 'CTO', 'other', false,
    '36300000-0000-4000-8000-000000000900')$sql$), 'client_connections_oauth_client_fkey',
  'a connection needs a stored assistant client');

insert into app.client_connections (id, company_id, invitation_id, oauth_client_id, contact_email,
  contact_name, contact_title, assistant, company_domain_mismatch, correlation_id)
values (pg_temp.c(301), pg_temp.c(21), pg_temp.c(202), pg_temp.c(101), 'owner-a@example.test',
  'Owner A', 'CEO', 'other', false, pg_temp.c(900));
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind)
  values ('36300000-0000-4000-8000-000000000301', 'slack', true, 'client')$sql$), 'none',
  'a client source grant is accepted');
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind)
  values ('36300000-0000-4000-8000-000000000301', 'slack', false, 'client')$sql$),
  'client_connection_source_grants_pkey', 'a connection has one row per source group');
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind)
  values ('36300000-0000-4000-8000-000000000301', 'dropbox', true, 'client')$sql$),
  'client_connection_source_grants_group_check', 'a source group outside the closed set is refused');
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind)
  values ('36300000-0000-4000-8000-000000000301', 'gmail', true, 'robot')$sql$),
  'client_connection_source_grants_kind_check', 'a changer other than client or member is refused');
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind)
  values ('36300000-0000-4000-8000-000000000301', 'gmail', true, 'member')$sql$),
  'client_connection_source_grants_member_pair', 'a Member change names the Member');
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind, changed_by_member_id)
  values ('36300000-0000-4000-8000-000000000301', 'gmail', true, 'client',
    '36300000-0000-4000-8000-000000000011')$sql$),
  'client_connection_source_grants_member_pair', 'a client change names no Member');
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind, changed_by_member_id)
  values ('36300000-0000-4000-8000-000000000301', 'gmail', false, 'member',
    '36300000-0000-4000-8000-000000000011')$sql$), 'none', 'a Member narrowing is accepted');
select is(pg_temp.violated($sql$insert into app.client_connection_source_grants
  (connection_id, source_group, granted, changed_by_kind)
  values ('36300000-0000-4000-8000-000000000999', 'notion', true, 'client')$sql$),
  'client_connection_source_grants_connection_fkey', 'a source grant needs a stored connection');

-- The invitation review columns.
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, created_by_member_id, correlation_id)
  values ('36300000-0000-4000-8000-000000000251', 'Rev Inc', 'allowed', 'rev1@example.test',
    '$sql$ || pg_temp.hash('rev-1') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(),
    '36300000-0000-4000-8000-000000000011', '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_review', 'needs_review without a reason is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   review_reason, created_by_member_id, correlation_id)
  values ('36300000-0000-4000-8000-000000000252', 'Rev Inc', 'allowed', 'rev2@example.test',
    '$sql$ || pg_temp.hash('rev-2') || $sql$', 'opened', pg_catalog.now(), 'inviter_inactive',
    '36300000-0000-4000-8000-000000000011', '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_review', 'a reason on an invitation that is not needs_review is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, review_reason, created_by_member_id, correlation_id)
  values ('36300000-0000-4000-8000-000000000253', 'Rev Inc', 'allowed', 'rev3@example.test',
    '$sql$ || pg_temp.hash('rev-3') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(), 'whim',
    '36300000-0000-4000-8000-000000000011', '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_review_reason_check', 'an unknown review reason is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, review_reason, review_company_id, created_by_member_id, correlation_id)
  values ('36300000-0000-4000-8000-000000000254', 'Rev Inc', 'allowed', 'rev4@example.test',
    '$sql$ || pg_temp.hash('rev-4') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(),
    'inviter_inactive', '36300000-0000-4000-8000-000000000021',
    '36300000-0000-4000-8000-000000000011', '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_review_company', 'a matched Company on an inactive-inviter review is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, review_reason, confirmed_company_name, created_by_member_id, correlation_id)
  values ('36300000-0000-4000-8000-000000000255', 'Rev Inc', 'allowed', 'rev5@example.test',
    '$sql$ || pg_temp.hash('rev-5') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(),
    'inviter_inactive', 'Typed Inc', '36300000-0000-4000-8000-000000000011',
    '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_confirmed_name', 'a confirmed name on an inactive-inviter review is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, review_reason, created_by_member_id, correlation_id)
  values ('36300000-0000-4000-8000-000000000256', 'Rev Inc', 'allowed', 'rev6@example.test',
    '$sql$ || pg_temp.hash('rev-6') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(),
    'company_name_collision', '36300000-0000-4000-8000-000000000011',
    '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_confirmed_name', 'a collision review without the confirmed name is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, review_reason, confirmed_company_name, created_by_member_id, correlation_id)
  values ('36300000-0000-4000-8000-000000000257', 'Rev Inc', 'allowed', 'rev7@example.test',
    '$sql$ || pg_temp.hash('rev-7') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(),
    'company_name_collision', 'Bad  Name', '36300000-0000-4000-8000-000000000011',
    '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_confirmed_name_check', 'a confirmed name with a double space is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, review_reason, review_company_id, confirmed_company_name, created_by_member_id,
   correlation_id)
  values ('36300000-0000-4000-8000-000000000258', 'Rev Inc', 'allowed', 'rev8@example.test',
    '$sql$ || pg_temp.hash('rev-8') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(),
    'company_name_collision', '36300000-0000-4000-8000-000000000999', 'Acme Client',
    '36300000-0000-4000-8000-000000000011', '36300000-0000-4000-8000-000000000900')$sql$),
  'client_connect_invitations_review_company_fkey', 'a matched Company must exist');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (id, proposed_company_name, proposed_training_use, contact_email, token_hash, status, opened_at,
   accepted_at, review_reason, review_company_id, confirmed_company_name, created_by_member_id,
   correlation_id)
  values ('36300000-0000-4000-8000-000000000259', 'Rev Inc', 'allowed', 'rev9@example.test',
    '$sql$ || pg_temp.hash('rev-9') || $sql$', 'needs_review', pg_catalog.now(), pg_catalog.now(),
    'company_name_collision', '36300000-0000-4000-8000-000000000021', 'Acme Client',
    '36300000-0000-4000-8000-000000000011', '36300000-0000-4000-8000-000000000900')$sql$), 'none',
  'a collision review with its Company and typed name is accepted');

-- A grant can never pair one Company with another Company's connection.
select pg_temp.mkreq('fk-bad');
select pg_temp.mkreq('fk-good');
select is(pg_temp.violated($sql$insert into app.mcp_oauth_grants
  (oauth_client_id, authorization_request_id, company_id, connection_id, redirect_uri, code_challenge,
   resource, scopes, code_hash)
  select '36300000-0000-4000-8000-000000000101', request.id, '36300000-0000-4000-8000-000000000023',
    '36300000-0000-4000-8000-000000000301', request.redirect_uri, request.code_challenge,
    request.resource, request.scopes, '$sql$ || pg_temp.hash('fk-bad-code') || $sql$'
  from app.mcp_oauth_authorization_requests as request
  where request.handle_hash = '$sql$ || pg_temp.hash('handle-fk-bad') || $sql$'$sql$),
  'mcp_oauth_grants_connection_fkey',
  'a grant for Company B on Company A''s connection is refused');
select is(pg_temp.violated($sql$insert into app.mcp_oauth_grants
  (oauth_client_id, authorization_request_id, company_id, connection_id, redirect_uri, code_challenge,
   resource, scopes, code_hash)
  select '36300000-0000-4000-8000-000000000101', request.id, '36300000-0000-4000-8000-000000000021',
    '36300000-0000-4000-8000-000000000301', request.redirect_uri, request.code_challenge,
    request.resource, request.scopes, '$sql$ || pg_temp.hash('fk-good-code') || $sql$'
  from app.mcp_oauth_authorization_requests as request
  where request.handle_hash = '$sql$ || pg_temp.hash('handle-fk-good') || $sql$'$sql$), 'none',
  'a grant for the connection''s own Company is accepted');

-- Load.
select pg_temp.mkreq('load-ok');
select pg_temp.mkreq('load-cimd', pg_temp.c(102), 'http://localhost:5000/callback');
select pg_temp.mkreq('load-consumed');
select pg_temp.mkreq('load-expired');
select pg_temp.mkinv(10, pg_temp.c(21), p_contact_name => 'Pat Contact');
select pg_temp.mkinv(11, null, 'Nova Labs');
select pg_temp.mkinv(12, pg_temp.c(21), p_status => 'opened');
select pg_temp.mkinv(13, pg_temp.c(21), p_status => 'revoked');
select pg_temp.mkinv(14, pg_temp.c(21), p_status => 'accepted');
select pg_temp.mkinv(15, pg_temp.c(21));
select pg_temp.mkinv(16, pg_temp.c(22));
update app.mcp_oauth_authorization_requests set consumed_at = pg_catalog.now()
where handle_hash = pg_temp.hash('handle-load-consumed');
update app.mcp_oauth_authorization_requests
set created_at = created_at - interval '11 minutes', expires_at = expires_at - interval '11 minutes'
where handle_hash = pg_temp.hash('handle-load-expired');
update app.client_connect_invitations
set created_at = created_at - interval '8 days', expires_at = expires_at - interval '8 days'
where id = pg_temp.c(215);

set local role provena_web;
select is(private.load_client_connect_consent('nope', pg_temp.hash('invite-10')), '{"outcome":"unavailable"}'::jsonb,
  'a malformed handle is unavailable');
select is(private.load_client_connect_consent(null, pg_temp.hash('invite-10')), '{"outcome":"unavailable"}'::jsonb,
  'a missing handle is unavailable');
select is(pg_temp.load('unknown-handle', 10), '{"outcome":"unavailable"}'::jsonb, 'an unknown handle is unavailable');
select is(private.load_client_connect_consent(pg_temp.hash('handle-load-consumed'), null),
  '{"outcome":"unavailable"}'::jsonb, 'a dead handle is unavailable even with no invite');
select is(private.load_client_connect_consent(pg_temp.hash('handle-load-expired'), 'nope'),
  '{"outcome":"unavailable"}'::jsonb, 'an expired handle is unavailable even with a malformed invite');
select is(pg_temp.load('load-consumed', 10), '{"outcome":"unavailable"}'::jsonb, 'a consumed handle is unavailable');
select is(pg_temp.load('load-expired', 10), '{"outcome":"unavailable"}'::jsonb, 'an expired handle is unavailable');
select is(private.load_client_connect_consent(pg_temp.hash('handle-load-ok'), null),
  '{"outcome":"invite_required"}'::jsonb, 'a live handle without an invite is invite_required');
select is(private.load_client_connect_consent(pg_temp.hash('handle-load-ok'), 'nope'),
  '{"outcome":"invite_required"}'::jsonb, 'a malformed invite hash is invite_required');
select is(pg_temp.load('load-ok', 999), '{"outcome":"invite_required"}'::jsonb, 'an unknown invite is invite_required');
select is(pg_temp.load('load-ok', 13), '{"outcome":"invite_required"}'::jsonb, 'a revoked invite is invite_required');
select is(pg_temp.load('load-ok', 14), '{"outcome":"invite_required"}'::jsonb, 'an accepted invite is invite_required');
select is(pg_temp.load('load-ok', 15), '{"outcome":"invite_required"}'::jsonb, 'an expired invite is invite_required');
select is(pg_temp.load('load-ok', 16), '{"outcome":"invite_required"}'::jsonb,
  'an invite for an archived Company is invite_required');
insert into r select 'ready-existing', pg_temp.load('load-ok', 10);
insert into r select 'ready-opened', pg_temp.load('load-ok', 12);
insert into r select 'ready-new', pg_temp.load('load-cimd', 11);
set local role provena_migrator;

select is((select v - 'handleExpiresAt' from r where name = 'ready-existing'),
  pg_catalog.jsonb_build_object('outcome', 'ready', 'clientKind', 'dynamic', 'cimdClientId', null,
    'redirectUri', 'https://claude.ai/api/mcp/auth_callback', 'contactEmail', 'inv10@example.test',
    'contactName', 'Pat Contact', 'companyMode', 'existing', 'companyName', 'Acme Client',
    'inviterName', 'Ivy Inviter'),
  'a live handle with a live existing-Company invite is ready');
select is((select pg_catalog.array_agg(key order by key collate "C") from r
  cross join pg_catalog.jsonb_object_keys(r.v) as key where r.name = 'ready-existing'),
  array['cimdClientId', 'clientKind', 'companyMode', 'companyName', 'contactEmail', 'contactName',
    'handleExpiresAt', 'inviterName', 'outcome', 'redirectUri'],
  'ready carries exactly its reviewed keys, no state, client name, hash or id');
select ok((select (v->>'handleExpiresAt')::timestamptz > pg_catalog.now() from r where name = 'ready-existing'),
  'ready reports when the handle expires');
select is((select v->>'outcome' from r where name = 'ready-opened'), 'ready', 'an opened invite is ready too');
select is((select v - 'handleExpiresAt' from r where name = 'ready-new'),
  pg_catalog.jsonb_build_object('outcome', 'ready', 'clientKind', 'cimd',
    'cimdClientId', 'https://claude.ai/oauth/claude-code-client-metadata',
    'redirectUri', 'http://localhost:5000/callback', 'contactEmail', 'inv11@example.test',
    'contactName', null, 'companyMode', 'new', 'companyName', 'Nova Labs', 'inviterName', 'Ivy Inviter'),
  'a metadata document client shows its document URL and a new company shows the proposed name');
select ok((select pg_catalog.count(*) = 0 from app.audit_events where action like 'client_connect.%'),
  'loading wrote nothing');

-- Allow, existing Company.
select pg_temp.mkreq('ex');
select pg_temp.mkinv(20, pg_temp.c(21), p_email => 'pat@acme.example');
select pg_temp.mkreq('ex-second');
set local role provena_web;
insert into r select 'ex', pg_temp.accept('ex', 20, array['slack', 'gmail'], '  Pat   Contact ', 'Head of People');
insert into r select 'ex-replay', pg_temp.accept('ex', 20);
set local role provena_migrator;
-- The client redeemed the first code, so the invite is finished.
insert into app.mcp_oauth_tokens (grant_id, access_hash, refresh_hash)
select grant_row.id, pg_temp.hash('access-ex'), pg_temp.hash('refresh-ex')
from app.mcp_oauth_grants as grant_row
join app.client_connections as connection_row on connection_row.id = grant_row.connection_id
where connection_row.invitation_id = pg_temp.c(220);
set local role provena_web;
insert into r select 'ex-second', pg_temp.accept('ex-second', 20);
set local role provena_migrator;

select is((select v - 'state' - 'outboxEventId' from r where name = 'ex'),
  pg_catalog.jsonb_build_object('outcome', 'connected', 'redirectUri', 'https://claude.ai/api/mcp/auth_callback'),
  'allowing for an existing Company connects');
select is((select (v->>'outboxEventId')::uuid from r where name = 'ex'),
  (select outbox_row.id from app.outbox_events as outbox_row
    join app.context_requests as request_row on request_row.id = outbox_row.aggregate_id
    where request_row.company_id = pg_temp.c(21) and request_row.kind = 'company_initial'
      and outbox_row.event_type = 'provena/context-request.queued.v1'),
  'allowing for an existing Company returns the context request event as the first event it wrote, and creates no research event');
select is((select v->>'state' from r where name = 'ex'), 'state-ex', 'the client''s state comes back to echo');
select is((select pg_catalog.jsonb_build_object('company', company_id, 'email', contact_email::text,
    'name', contact_name, 'title', contact_title, 'assistant', assistant, 'status', status,
    'mismatch', company_domain_mismatch, 'invitation', invitation_id)
  from app.client_connections where invitation_id = pg_temp.c(220)),
  pg_catalog.jsonb_build_object('company', pg_temp.c(21), 'email', 'pat@acme.example',
    'name', 'Pat Contact', 'title', 'Head of People', 'assistant', 'claude', 'status', 'active',
    'mismatch', false, 'invitation', pg_temp.c(220)),
  'the connection carries the invite''s Company and email and the cleaned name');
select is((select pg_catalog.jsonb_object_agg(source_group, granted) from app.client_connection_source_grants
  where connection_id = (select id from app.client_connections where invitation_id = pg_temp.c(220))),
  '{"slack":true,"gmail":true,"notion":false,"google_drive":false,"meeting_notes":false,"other_documents":false}'::jsonb,
  'six source rows record each group as granted or not');
select is((select pg_catalog.count(*)::integer from app.client_connection_source_grants
  where connection_id = (select id from app.client_connections where invitation_id = pg_temp.c(220))
    and changed_by_kind = 'client' and changed_by_member_id is null), 6,
  'every source row was set by the client');
select is((select status from app.client_connect_invitations where id = pg_temp.c(220)), 'accepted',
  'the invite is accepted');
select ok((select accepted_at is not null and opened_at is not null and lock_version = 1
  from app.client_connect_invitations where id = pg_temp.c(220)),
  'accepting stamps the invite and moves its version');
select is((select pg_catalog.jsonb_build_object('company', grant_row.company_id,
    'connection', grant_row.connection_id, 'consumed', request.consumed_at is not null)
  from app.mcp_oauth_grants grant_row
  join app.mcp_oauth_authorization_requests request on request.id = grant_row.authorization_request_id
  where request.handle_hash = pg_temp.hash('handle-ex')),
  pg_catalog.jsonb_build_object('company', pg_temp.c(21),
    'connection', (select id from app.client_connections where invitation_id = pg_temp.c(220)),
    'consumed', true),
  'the grant names the same connection and Company, and the request is consumed');
select is((select code_hash from app.mcp_oauth_grants where connection_id =
  (select id from app.client_connections where invitation_id = pg_temp.c(220))), pg_temp.hash('code-ex'),
  'the grant stores the hash of the code, not the code');
select is((select pg_catalog.count(*)::integer from app.companies), 3, 'no new Company was created');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'member', member_id,
    'keys', (select pg_catalog.array_agg(key order by key collate "C")
      from pg_catalog.jsonb_object_keys(after_json) key),
    'noEmail', after_json::text !~ 'example',
    'created', after_json->'companyCreated', 'sources', after_json->'sourceGroups')
  from app.audit_events where action = 'client_connect.connection_created'
    and resource_id = (select id from app.client_connections where invitation_id = pg_temp.c(220))),
  pg_catalog.jsonb_build_object('actor', 'system', 'member', null,
    'keys', array['companyCreated', 'companyId', 'connectionId', 'invitationId', 'sourceGroups'],
    'noEmail', true, 'created', false, 'sources', array['gmail', 'slack']),
  'the audit row is a system row with identifiers only and no email');
select is((select v from r where name = 'ex-replay'), '{"outcome":"unavailable"}'::jsonb,
  'a second allow with the same handle is unavailable');
select is((select v from r where name = 'ex-second'), '{"outcome":"invite_required"}'::jsonb,
  'a second handle cannot use an accepted invite once a token pair was issued');
select is((select pg_catalog.count(*)::integer from app.client_connections where company_id = pg_temp.c(21)
    and invitation_id = pg_temp.c(220)), 1, 'the replay and the second handle created no second connection');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-ex-second')), 'a refused invite leaves the second handle unconsumed');

select is((select pg_catalog.jsonb_build_object('kind', request_row.kind, 'status', request_row.status,
    'queuedBy', request_row.queued_by, 'asks', (select pg_catalog.count(*) from app.context_request_asks as ask_row
      where ask_row.request_id = request_row.id))
  from app.context_requests as request_row where request_row.company_id = pg_temp.c(21)),
  pg_catalog.jsonb_build_object('kind', 'company_initial', 'status', 'queued', 'queuedBy', 'client_connect', 'asks', 9),
  'allowing queues the Company''s one first context request with its nine asks');

-- Allow, new company.
select pg_temp.mkreq('new', pg_temp.c(102), 'http://localhost:5000/callback');
select pg_temp.mkinv(21, null, 'Nova Labs', p_email => 'sam@nova-mail.example');
set local role provena_web;
insert into r select 'new', pg_temp.accept('new', 21, array['notion'], 'Sam Roe', 'CEO', ' Nova  Labs ', 'NOVA.example');
set local role provena_migrator;

select is((select v->>'outcome' from r where name = 'new'), 'connected', 'allowing for a new company connects');
select ok((select (v->>'outboxEventId') is not null from r where name = 'new'),
  'a new company returns its research outbox event');
select is((select pg_catalog.jsonb_build_object('name', name, 'domain', primary_domain::text,
    'creator', created_by_member_id) from app.companies where name = 'Nova Labs'),
  pg_catalog.jsonb_build_object('name', 'Nova Labs', 'domain', 'nova.example', 'creator', pg_temp.c(11)),
  'the company has the cleaned name and the lowercase domain, created by the inviter');
select is((select training_use from app.company_data_use_policies
  where company_id = (select id from app.companies where name = 'Nova Labs')), 'allowed',
  'the company carries the invite''s training-use choice');
select is((select pg_catalog.count(*)::integer from app.company_brains
  where company_id = (select id from app.companies where name = 'Nova Labs')), 1, 'one Company Brain exists');
select is((select pg_catalog.count(*)::integer from app.job_runs where job_type = 'generate-company-brain-v1'
  and subject_type = 'company_brain' and subject_id = (select id from app.company_brains
    where company_id = (select id from app.companies where name = 'Nova Labs'))), 1,
  'one research job is queued');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where id = ((select v->>'outboxEventId' from r where name = 'new'))::uuid
    and event_type = 'provena/company-brain.generate.requested.v1'
    and aggregate_id = (select id from app.company_brains
      where company_id = (select id from app.companies where name = 'Nova Labs'))), 1,
  'the returned outbox event hands research off');
select is((select pg_catalog.jsonb_build_object('kind', request_row.kind, 'queuedBy', request_row.queued_by,
    'events', (select pg_catalog.count(*) from app.outbox_events as outbox_row
      where outbox_row.aggregate_id = request_row.id and outbox_row.event_type = 'provena/context-request.queued.v1'))
  from app.context_requests as request_row
  where request_row.company_id = (select id from app.companies where name = 'Nova Labs')),
  pg_catalog.jsonb_build_object('kind', 'company_initial', 'queuedBy', 'client_connect', 'events', 1),
  'a new company gets its first context request with one event, and the research event stays the one returned');
select is((select member_id from app.audit_events where action = 'company.created'
  and resource_id = (select id from app.companies where name = 'Nova Labs')), pg_temp.c(11),
  'the company.created audit row is attributed to the inviting Member');
select is((select pg_catalog.jsonb_build_object('assistant', assistant, 'mismatch', company_domain_mismatch,
    'company', company_id = (select id from app.companies where name = 'Nova Labs'))
  from app.client_connections where invitation_id = pg_temp.c(221)),
  pg_catalog.jsonb_build_object('assistant', 'claude', 'mismatch', true, 'company', true),
  'the connection is bound to the new company, with the domain warning raised');
select is((select (after_json->>'companyCreated')::boolean from app.audit_events
  where action = 'client_connect.connection_created'
    and resource_id = (select id from app.client_connections where invitation_id = pg_temp.c(221))), true,
  'the audit row says a company was created');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants
  where company_id = (select id from app.companies where name = 'Nova Labs')), 1,
  'the grant is for the new company');

-- Name collision and inactive inviter stop for review.
select pg_temp.mkreq('coll');
select pg_temp.mkreq('coll-archived');
select pg_temp.mkreq('gone-existing');
select pg_temp.mkreq('gone-new');
select pg_temp.mkinv(30, null, 'Gamma Works', p_email => 'kim@gamma.example');
select pg_temp.mkinv(31, null, 'Delta Works', p_email => 'kay@delta.example');
select pg_temp.mkinv(32, pg_temp.c(21), p_member => pg_temp.c(12), p_email => 'lee1@acme.example');
select pg_temp.mkinv(33, null, 'Epsilon Works', p_member => pg_temp.c(12), p_email => 'lee2@epsilon.example');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
select is((select pg_catalog.count(*)::integer from app.companies), 4, 'four Companies exist before the stops');
select (select pg_catalog.count(*)::integer from app.context_requests) as requests_mid
\gset
select (select pg_catalog.count(*)::integer from app.client_connections) as connections_mid
\gset
set local role provena_web;
insert into r select 'coll', pg_temp.accept('coll', 30, array['gmail'], 'Kim Poe', 'VP', 'Acme  Client');
insert into r select 'coll-archived', pg_temp.accept('coll-archived', 31, array['gmail'], 'Kay Poe', 'VP', 'ARCHIVED client');
insert into r select 'gone-existing', pg_temp.accept('gone-existing', 32);
insert into r select 'gone-new', pg_temp.accept('gone-new', 33, array['slack'], 'Lee Poe', 'VP', 'Epsilon Works');
set local role provena_migrator;

select is((select v from r where name = 'coll'), '{"outcome":"needs_review"}'::jsonb,
  'a confirmed name matching an active Company stops for review');
select is((select pg_catalog.jsonb_build_object('status', status, 'reason', review_reason,
    'matched', review_company_id, 'typed', confirmed_company_name, 'stamped', accepted_at is not null,
    'version', lock_version)
  from app.client_connect_invitations where id = pg_temp.c(230)),
  pg_catalog.jsonb_build_object('status', 'needs_review', 'reason', 'company_name_collision',
    'matched', pg_temp.c(21), 'typed', 'Acme Client', 'stamped', true, 'version', 1),
  'the invite records the reason, the matched Company and the cleaned typed name');
select is((select v from r where name = 'coll-archived'), '{"outcome":"needs_review"}'::jsonb,
  'a confirmed name matching an archived Company stops for review too');
select is((select pg_catalog.jsonb_build_object('reason', review_reason, 'matched', review_company_id,
    'typed', confirmed_company_name) from app.client_connect_invitations where id = pg_temp.c(231)),
  pg_catalog.jsonb_build_object('reason', 'company_name_collision', 'matched', pg_temp.c(22),
    'typed', 'ARCHIVED client'), 'the archived match is recorded');
select is((select pg_catalog.count(*)::integer from app.client_connections), :connections_mid,
  'a review attaches no connection');
select is((select pg_catalog.count(*)::integer from app.context_requests), :requests_mid,
  'a review queues no context request');
select ok((select pg_catalog.count(*) = 0 from app.mcp_oauth_grants grant_row
  join app.mcp_oauth_authorization_requests request on request.id = grant_row.authorization_request_id
  where request.handle_hash = any(array[pg_temp.hash('handle-coll'), pg_temp.hash('handle-coll-archived'),
    pg_temp.hash('handle-gone-existing'), pg_temp.hash('handle-gone-new')])), 'a review issues no code');
select ok((select pg_catalog.count(*) = 4 from app.mcp_oauth_authorization_requests
  where handle_hash = any(array[pg_temp.hash('handle-coll'), pg_temp.hash('handle-coll-archived'),
    pg_temp.hash('handle-gone-existing'), pg_temp.hash('handle-gone-new')]) and consumed_at is not null),
  'a review consumes the handle');
select is((select pg_catalog.count(*)::integer from app.companies), 4, 'a review creates no Company');
select is((select v from r where name = 'gone-existing'), '{"outcome":"needs_review"}'::jsonb,
  'an inactive inviter stops an existing-Company invite for review');
select is((select v from r where name = 'gone-new'), '{"outcome":"needs_review"}'::jsonb,
  'an inactive inviter stops a new-company invite for review');
select is((select pg_catalog.jsonb_build_object('a', review_reason, 'b', review_company_id,
    'c', confirmed_company_name) from app.client_connect_invitations where id = pg_temp.c(232)),
  pg_catalog.jsonb_build_object('a', 'inviter_inactive', 'b', null, 'c', null),
  'the inactive-inviter reason stores no matched Company or typed name');
select is((select review_reason from app.client_connect_invitations where id = pg_temp.c(233)), 'inviter_inactive',
  'the new-company invite records the same reason');
select is((select after_json - 'invitationId' from app.audit_events
  where action = 'client_connect.invitation_needs_review' and resource_id = pg_temp.c(230)),
  pg_catalog.jsonb_build_object('reason', 'company_name_collision', 'matchedCompanyId', pg_temp.c(21)),
  'the review audit row holds identifiers and the reason only');
select is((select actor_kind::text from app.audit_events where action = 'client_connect.invitation_needs_review'
  and resource_id = pg_temp.c(230)), 'system', 'the review audit row is a system row');

-- Expired invite, missing binding, validation.
select pg_temp.mkreq('inv-expired');
select pg_temp.mkreq('no-bind');
select pg_temp.mkreq('invalid');
select pg_temp.mkinv(40, pg_temp.c(21), p_email => 'late@acme.example');
select pg_temp.mkinv(41, pg_temp.c(21), p_email => 'valid@acme.example');
select pg_temp.mkinv(42, null, 'Zeta Works', p_email => 'zed@zeta.example');
update app.client_connect_invitations
set created_at = created_at - interval '8 days', expires_at = expires_at - interval '8 days'
where id = pg_temp.c(240);
set local role provena_web;
insert into r select 'inv-expired', pg_temp.accept('inv-expired', 40);
insert into r select 'no-bind', private.accept_client_connection(pg_temp.hash('handle-no-bind'), null,
  'Pat Contact', 'CEO', null, null, array['slack'], pg_temp.hash('code-no-bind'), pg_temp.c(900));
insert into r select 'bad-handle', private.accept_client_connection('nope', pg_temp.hash('invite-41'),
  'Pat Contact', 'CEO', null, null, array['slack'], pg_temp.hash('code-x'), pg_temp.c(900));
insert into r select 'v-empty', pg_temp.accept('invalid', 41, array[]::text[]);
insert into r select 'v-null', pg_temp.accept('invalid', 41, null);
insert into r select 'v-unknown', pg_temp.accept('invalid', 41, array['slack', 'dropbox']);
insert into r select 'v-duplicate', pg_temp.accept('invalid', 41, array['slack', 'slack']);
insert into r select 'v-title', pg_temp.accept('invalid', 41, p_title => '   ');
insert into r select 'v-name', pg_temp.accept('invalid', 41, p_name => 'Pat' || pg_catalog.chr(1) || 'Contact');
insert into r select 'v-company-name', pg_temp.accept('invalid', 41, p_company => 'Other Name');
insert into r select 'v-company-domain', pg_temp.accept('invalid', 41, p_domain => 'acme.example');
insert into r select 'v-code', private.accept_client_connection(pg_temp.hash('handle-invalid'),
  pg_temp.hash('invite-41'), 'Pat Contact', 'CEO', null, null, array['slack'], 'XYZ', pg_temp.c(900));
insert into r select 'v-correlation', private.accept_client_connection(pg_temp.hash('handle-invalid'),
  pg_temp.hash('invite-41'), 'Pat Contact', 'CEO', null, null, array['slack'], pg_temp.hash('code-x'), null);
insert into r select 'v-new-blank', pg_temp.accept('invalid', 42, p_company => '   ');
insert into r select 'v-new-null', pg_temp.accept('invalid', 42);
insert into r select 'v-domain', pg_temp.accept('invalid', 42, p_company => 'Zeta Works', p_domain => 'not a domain');
insert into r select 'v-ip', pg_temp.accept('invalid', 42, p_company => 'Zeta Works', p_domain => '10.0.0.1');
insert into r select 'v-long', pg_temp.accept('invalid', 42, p_company => pg_catalog.repeat('z', 201));
set local role provena_migrator;

select is((select v from r where name = 'inv-expired'), '{"outcome":"invite_required"}'::jsonb,
  'an expired invite is invite_required');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-inv-expired')), 'an expired invite leaves the handle unconsumed');
select ok((select status = 'pending' and lock_version = 0 from app.client_connect_invitations where id = pg_temp.c(240)),
  'an expired invite is not rewritten');
select is((select v from r where name = 'no-bind'), '{"outcome":"invite_required"}'::jsonb,
  'a missing invite binding is invite_required');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-no-bind')), 'a missing binding leaves the handle unconsumed');
select is((select v from r where name = 'bad-handle'), '{"outcome":"unavailable"}'::jsonb,
  'a malformed handle is unavailable');
select is((select pg_catalog.array_agg(name order by name) from r
  where name like 'v-%' and v <> '{"outcome":"invalid_request"}'::jsonb), null,
  'every invalid field is invalid_request');
select is((select pg_catalog.count(*)::integer from r where name like 'v-%'), 15, 'fifteen invalid requests were made');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-invalid')), 'invalid requests leave the handle unconsumed');
select ok(not exists(select 1 from app.client_connect_invitations
  where id = any(array[pg_temp.c(241), pg_temp.c(242)]) and (status <> 'pending' or lock_version <> 0)),
  'invalid requests leave the invites alone');
select is((select pg_catalog.count(*)::integer from app.client_connections where invitation_id = any(
  array[pg_temp.c(240), pg_temp.c(241), pg_temp.c(242)])), 0, 'invalid requests wrote no connection');
select is((select pg_catalog.count(*)::integer from app.companies where name = 'Zeta Works'), 0,
  'invalid requests created no company');

-- Domain mismatch and assistant derivation.
select pg_temp.mkreq('dm-same');
select pg_temp.mkreq('dm-sub');
select pg_temp.mkreq('dm-other');
select pg_temp.mkreq('dm-lookalike');
select pg_temp.mkreq('dm-null');
select pg_temp.mkreq('as-cimd', pg_temp.c(102), 'http://localhost:5000/callback');
select pg_temp.mkreq('as-loop', pg_temp.c(103), 'http://127.0.0.1:6000/callback');
select pg_temp.mkreq('as-chat', pg_temp.c(104), 'https://chatgpt.com/connector/oauth/abc');
select pg_temp.mkreq('as-other-cimd', pg_temp.c(105));
select pg_temp.mkinv(50, pg_temp.c(21), p_email => 'a@acme.example');
select pg_temp.mkinv(51, pg_temp.c(21), p_email => 'b@mail.acme.example');
select pg_temp.mkinv(52, pg_temp.c(21), p_email => 'c@elsewhere.example');
select pg_temp.mkinv(53, pg_temp.c(21), p_email => 'd@notacme.example');
select pg_temp.mkinv(54, pg_temp.c(23), p_email => 'e@anything.example');
select pg_temp.mkinv(55, pg_temp.c(21), p_email => 'f@acme.example');
select pg_temp.mkinv(56, pg_temp.c(21), p_email => 'g@acme.example');
select pg_temp.mkinv(57, pg_temp.c(21), p_email => 'h@acme.example');
select pg_temp.mkinv(58, pg_temp.c(21), p_email => 'i@acme.example');
set local role provena_web;
insert into r select 'dm-same', pg_temp.accept('dm-same', 50);
insert into r select 'dm-sub', pg_temp.accept('dm-sub', 51);
insert into r select 'dm-other', pg_temp.accept('dm-other', 52);
insert into r select 'dm-lookalike', pg_temp.accept('dm-lookalike', 53);
insert into r select 'dm-null', pg_temp.accept('dm-null', 54);
insert into r select 'as-cimd', pg_temp.accept('as-cimd', 55);
insert into r select 'as-loop', pg_temp.accept('as-loop', 56);
insert into r select 'as-chat', pg_temp.accept('as-chat', 57);
insert into r select 'as-other-cimd', pg_temp.accept('as-other-cimd', 58);
set local role provena_migrator;

select is((select pg_catalog.array_agg(name order by name) from r where name like 'dm-%' and v->>'outcome' <> 'connected'),
  null, 'every domain case connected: a mismatch is allowed');
select is((select pg_catalog.jsonb_object_agg(contact_email::text, company_domain_mismatch) from app.client_connections
  where invitation_id = any(array[pg_temp.c(250), pg_temp.c(251), pg_temp.c(252), pg_temp.c(253), pg_temp.c(254)])),
  '{"a@acme.example":false,"b@mail.acme.example":false,"c@elsewhere.example":true,"d@notacme.example":true,"e@anything.example":false}'::jsonb,
  'the flag is false for the same domain, a subdomain and a Company without a domain, true for another domain or a look-alike suffix');
select is((select pg_catalog.jsonb_object_agg(contact_email::text, assistant) from app.client_connections
  where invitation_id = any(array[pg_temp.c(255), pg_temp.c(256), pg_temp.c(257), pg_temp.c(258), pg_temp.c(220)])),
  '{"f@acme.example":"claude","g@acme.example":"other","h@acme.example":"chatgpt","i@acme.example":"other","pat@acme.example":"claude"}'::jsonb,
  'a claude.ai document client with a loopback redirect is claude, a loopback registered client is other, a chatgpt.com redirect is chatgpt, and a document on another host is other whatever its redirect');

-- Deny.
select pg_temp.mkreq('deny');
select pg_temp.mkinv(60, pg_temp.c(21), p_email => 'deny@acme.example');
select (select pg_catalog.count(*)::integer from app.client_connections) as connections_before,
  (select pg_catalog.count(*)::integer from app.audit_events) as audits_before,
  (select pg_catalog.count(*)::integer from app.companies) as companies_before
\gset
set local role provena_web;
insert into r select 'deny', private.decline_client_connect_consent(pg_temp.hash('handle-deny'));
insert into r select 'deny-again', private.decline_client_connect_consent(pg_temp.hash('handle-deny'));
insert into r select 'deny-bad', private.decline_client_connect_consent('nope');
insert into r select 'deny-null', private.decline_client_connect_consent(null);
insert into r select 'deny-unknown', private.decline_client_connect_consent(pg_temp.hash('handle-never-made'));
insert into r select 'deny-consumed', private.decline_client_connect_consent(pg_temp.hash('handle-load-consumed'));
insert into r select 'deny-expired', private.decline_client_connect_consent(pg_temp.hash('handle-load-expired'));
insert into r select 'deny-then-allow', pg_temp.accept('deny', 60);
set local role provena_migrator;

select is((select v from r where name = 'deny'),
  pg_catalog.jsonb_build_object('outcome', 'declined', 'redirectUri', 'https://claude.ai/api/mcp/auth_callback',
    'state', 'state-deny'), 'declining returns the redirect and the state');
select ok((select consumed_at is not null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-deny')), 'declining consumes the handle');
select is((select v from r where name = 'deny-again'), '{"outcome":"unavailable"}'::jsonb, 'a second decline is unavailable');
select is((select pg_catalog.array_agg(name order by name) from r where name like 'deny-%'
  and name <> 'deny-again' and v <> '{"outcome":"unavailable"}'::jsonb), null,
  'a bad, null, unknown, consumed or expired handle cannot be declined, and an allow after a decline is unavailable');
select is((select pg_catalog.count(*)::integer from app.client_connections), :connections_before,
  'declining created no connection');
select is((select pg_catalog.count(*)::integer from app.audit_events), :audits_before,
  'declining wrote no audit row');
select is((select pg_catalog.count(*)::integer from app.companies), :companies_before,
  'declining created no company');
select ok((select status = 'pending' and lock_version = 0 from app.client_connect_invitations where id = pg_temp.c(260)),
  'declining leaves the invite alone');

-- Resuming an Allow whose code was never redeemed, and a stale Company at Allow.
select pg_temp.mkreq('rs1');
select pg_temp.mkreq('rs2');
select pg_temp.mkreq('rs3');
select pg_temp.mkreq('rs-other', pg_temp.c(103), 'http://127.0.0.1:6000/callback');
select pg_temp.mkreq('rn1');
select pg_temp.mkreq('rn2');
select pg_temp.mkreq('rn3');
select pg_temp.mkreq('re1');
select pg_temp.mkreq('re2');
select pg_temp.mkreq('re3');
select pg_temp.mkreq('rx1');
select pg_temp.mkreq('rx2');
select pg_temp.mkreq('arch');
select pg_temp.mkinv(70, pg_temp.c(21), p_email => 'resume@acme.example');
select pg_temp.mkinv(71, null, 'Resume Works', p_email => 'resume2@resume-works.example');
select pg_temp.mkinv(72, pg_temp.c(21), p_email => 'resume3@acme.example');
select pg_temp.mkinv(73, pg_temp.c(23), p_email => 'resume4@anything.example');
select pg_temp.mkinv(80, pg_temp.c(22), p_email => 'stale@acme.example');
set local role provena_web;
insert into r select 'rs1', pg_temp.accept('rs1', 70, array['slack']);
insert into r select 'rn1', pg_temp.accept('rn1', 71, array['notion'], 'Rae Roe', 'CTO', 'Resume Works', 'resume-works.example');
insert into r select 're1', pg_temp.accept('re1', 72);
insert into r select 'rx1', pg_temp.accept('rx1', 73);
insert into r select 'rs-load', pg_temp.load('rs2', 70);
insert into r select 'rn-load', pg_temp.load('rn2', 71);
insert into r select 'rs-other-load', pg_temp.load('rs-other', 70);
insert into r select 'rs-other', pg_temp.accept('rs-other', 70);
insert into r select 'rs-bad-company', pg_temp.accept('rs2', 70, array['slack'], 'Pat Contact', 'CTO', 'Other Name');
insert into r select 'arch', pg_temp.accept('arch', 80);
insert into r select 'rs2', pg_temp.accept('rs2', 70, array['notion', 'gmail'], 'Pat Edited', 'Chief People Officer');
insert into r select 'rn2', pg_temp.accept('rn2', 71, array['slack']);
set local role provena_migrator;

select is((select v->>'outcome' from r where name = 'rs1'), 'connected', 'the first allow connects');
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'mode', v->>'companyMode',
    'company', v->>'companyName') from r where name = 'rs-load'),
  pg_catalog.jsonb_build_object('outcome', 'ready', 'mode', 'existing', 'company', 'Acme Client'),
  'a new handle for an accepted invite whose code was never redeemed loads the consent page');
select is((select pg_catalog.jsonb_build_object('outcome', v->>'outcome', 'mode', v->>'companyMode',
    'company', v->>'companyName') from r where name = 'rn-load'),
  pg_catalog.jsonb_build_object('outcome', 'ready', 'mode', 'existing', 'company', 'Resume Works'),
  'a company created by the first allow loads as an existing Company on resume');
select is((select v from r where name = 'rs-other-load'), '{"outcome":"invite_required"}'::jsonb,
  'a handle from another client cannot resume the invite');
select is((select v from r where name = 'rs-other'), '{"outcome":"invite_required"}'::jsonb,
  'allowing from another client cannot resume the invite');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-rs-other')), 'a refused resume leaves the handle unconsumed');
select is((select v from r where name = 'rs-bad-company'), '{"outcome":"invalid_request"}'::jsonb,
  'a resume that names a company is invalid');
select is((select v - 'state' from r where name = 'rs2'),
  pg_catalog.jsonb_build_object('outcome', 'connected', 'redirectUri', 'https://claude.ai/api/mcp/auth_callback',
    'outboxEventId', null), 'allowing again from a new handle connects');
select is((select pg_catalog.count(*)::integer from app.client_connections where invitation_id = pg_temp.c(270)), 1,
  'a resume reuses the connection and adds no second one');
select is((select pg_catalog.count(*)::integer from app.context_requests where company_id = pg_temp.c(21)), 1,
  'a resume queues no second context request for an existing Company');
select is((select pg_catalog.jsonb_build_object('name', contact_name, 'title', contact_title,
    'version', lock_version, 'company', company_id)
  from app.client_connections where invitation_id = pg_temp.c(270)),
  pg_catalog.jsonb_build_object('name', 'Pat Edited', 'title', 'Chief People Officer', 'version', 1,
    'company', pg_temp.c(21)), 'a resume replaces the name and title and keeps the Company');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants where connection_id =
  (select id from app.client_connections where invitation_id = pg_temp.c(270))
  and company_id = pg_temp.c(21)), 2, 'the connection holds the dead grant and the fresh one for its own Company');
select is((select pg_catalog.jsonb_object_agg(source_group, granted) from app.client_connection_source_grants
  where connection_id = (select id from app.client_connections where invitation_id = pg_temp.c(270))),
  '{"slack":false,"gmail":true,"notion":true,"google_drive":false,"meeting_notes":false,"other_documents":false}'::jsonb,
  'a resume replaces the six source choices with the submitted ones');
select is((select pg_catalog.count(*)::integer from app.client_connection_source_grants
  where connection_id = (select id from app.client_connections where invitation_id = pg_temp.c(270))), 6,
  'a resume keeps one row per source group');
select ok((select consumed_at is not null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-rs2')), 'a resume consumes its handle');
select is((select status from app.client_connect_invitations where id = pg_temp.c(270)), 'accepted',
  'the resumed invite stays accepted');
select is((select pg_catalog.jsonb_build_object('actor', actor_kind::text, 'sources', after_json->'sourceGroups',
    'noEmail', after_json::text !~ 'example')
  from app.audit_events where action = 'client_connect.connection_resumed'
    and resource_id = (select id from app.client_connections where invitation_id = pg_temp.c(270))),
  pg_catalog.jsonb_build_object('actor', 'system', 'sources', array['gmail', 'notion'], 'noEmail', true),
  'a resume writes one system audit row with identifiers only');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'client_connect.connection_created'
  and resource_id = (select id from app.client_connections where invitation_id = pg_temp.c(270))), 1,
  'a resume writes no second creation row');
select is((select v->>'outcome' from r where name = 'rn2'), 'connected', 'a new company resumes too');
select is((select v->'outboxEventId' from r where name = 'rn2'), 'null'::jsonb,
  'a resume queues no second research event');
select is((select pg_catalog.count(*)::integer from app.companies where name = 'Resume Works'), 1,
  'a resume creates no second Company');
select is((select pg_catalog.count(*)::integer from app.context_requests
  where company_id = (select id from app.companies where name = 'Resume Works')), 1,
  'a resume of a new Company queues no second context request');
select is((select pg_catalog.count(*)::integer from app.client_connections where invitation_id = pg_temp.c(271)), 1,
  'a resumed new company has one connection');

-- Once a token pair exists the invite is finished.
insert into app.mcp_oauth_tokens (grant_id, access_hash, refresh_hash)
select grant_row.id, pg_temp.hash('access-rs'), pg_temp.hash('refresh-rs')
from app.mcp_oauth_grants as grant_row
join app.mcp_oauth_authorization_requests as request on request.id = grant_row.authorization_request_id
where request.handle_hash = pg_temp.hash('handle-rs2');
set local role provena_web;
insert into r select 'rs3-load', pg_temp.load('rs3', 70);
insert into r select 'rs3', pg_temp.accept('rs3', 70);
set local role provena_migrator;
select is((select v from r where name = 'rs3-load'), '{"outcome":"invite_required"}'::jsonb,
  'an invite whose connection has a token pair no longer loads');
select is((select v from r where name = 'rs3'), '{"outcome":"invite_required"}'::jsonb,
  'an invite whose connection has a token pair cannot be allowed again');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-rs3')), 'a finished invite leaves the new handle unconsumed');
select is((select pg_catalog.count(*)::integer from app.mcp_oauth_grants where connection_id =
  (select id from app.client_connections where invitation_id = pg_temp.c(270))), 2,
  'a finished invite issued no further grant');

-- An ended connection, an expired invite or a stale Company cannot resume.
update app.client_connections set status = 'inactive', ended_at = pg_catalog.now(), end_reason = 'client_revocation'
where invitation_id = pg_temp.c(271);
update app.client_connect_invitations
set created_at = created_at - interval '8 days', expires_at = expires_at - interval '8 days'
where id = pg_temp.c(272);
update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.c(23);
set local role provena_web;
insert into r select 'rn3-load', pg_temp.load('rn3', 71);
insert into r select 'rn3', pg_temp.accept('rn3', 71);
insert into r select 're2-load', pg_temp.load('re2', 72);
insert into r select 're2', pg_temp.accept('re2', 72);
insert into r select 'rx2-load', pg_temp.load('rx2', 73);
insert into r select 'rx2', pg_temp.accept('rx2', 73);
insert into r select 'arch-load', pg_temp.load('arch', 80);
set local role provena_migrator;
select is((select pg_catalog.array_agg(name order by name) from r
  where name in ('rn3-load', 'rn3', 're2-load', 're2', 'rx2-load', 'rx2') and v <> '{"outcome":"invite_required"}'::jsonb),
  null, 'an ended connection, an expired invite and an archived Company are all invite_required');
select ok((select pg_catalog.count(*) = 3 from app.mcp_oauth_authorization_requests
  where handle_hash = any(array[pg_temp.hash('handle-rn3'), pg_temp.hash('handle-re2'), pg_temp.hash('handle-rx2')])
    and consumed_at is null), 'refused resumes leave their handles unconsumed');

select is((select v from r where name = 'arch'), '{"outcome":"invite_required"}'::jsonb,
  'allowing for an archived existing Company is invite_required');
select is((select v from r where name = 'arch-load'), '{"outcome":"invite_required"}'::jsonb,
  'loading for an archived existing Company is invite_required');
select ok((select consumed_at is null from app.mcp_oauth_authorization_requests
  where handle_hash = pg_temp.hash('handle-arch')), 'an archived Company leaves the handle unconsumed');
select is((select pg_catalog.jsonb_build_object('connections',
    (select pg_catalog.count(*) from app.client_connections where invitation_id = pg_temp.c(280)),
    'status', status, 'version', lock_version, 'review', review_reason)
  from app.client_connect_invitations where id = pg_temp.c(280)),
  pg_catalog.jsonb_build_object('connections', 0, 'status', 'pending', 'version', 0, 'review', null),
  'an archived Company writes nothing');

select * from finish();
rollback;
