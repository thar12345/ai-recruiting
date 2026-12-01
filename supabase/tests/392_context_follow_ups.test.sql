-- Context follow-ups: the columns, checks and indexes the change adds, the plan read and the follow-up door the
-- build function calls, the question door and the status read the web runtime calls, the one-open rule per scope and
-- origin, idempotency per build, the open-ask read that now carries a question, the note that answers a question, and
-- the retention clearing of question text.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('37500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.h(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;

-- One statement run and rolled back. The result is the violated constraint, the SQLSTATE when none is named,
-- or 'none' when it was accepted.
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
create function pg_temp.keys_of(p_value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate pg_catalog."C") from pg_catalog.jsonb_object_keys(p_value) k;
$fn$;

-- Which of PUBLIC and the nine roles the migrations revoke from can execute a function, as one text. Empty when none.
create function pg_temp.executors(p_signature text) returns text language sql stable as $fn$
  select coalesce(pg_catalog.string_agg(coalesce(grantee_role.rolname::text, 'public'), ','
    order by coalesce(grantee_role.rolname::text, 'public') collate pg_catalog."C"), '')
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.aclexplode(coalesce(proc.proacl, pg_catalog.acldefault('f', proc.proowner))) as acl
  left join pg_catalog.pg_roles as grantee_role on grantee_role.oid = acl.grantee
  where proc.oid = p_signature::pg_catalog.regprocedure and acl.privilege_type = 'EXECUTE' and acl.grantee <> proc.proowner
    and (acl.grantee = 0 or grantee_role.rolname in ('anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup'));
$fn$;

-- A connection needs an accepted invitation and six source grant rows.
create function pg_temp.mkconn(p_connection integer, p_company integer) returns void language sql as $fn$
  insert into app.client_connect_invitations (id, company_id, contact_email, token_hash, status,
    opened_at, accepted_at, created_by_member_id, correlation_id)
  values (pg_temp.c(p_connection), pg_temp.c(p_company), 'c' || p_connection::text || '@example.test',
    pg_temp.h(p_connection::text), 'accepted', pg_catalog.now(), pg_catalog.now(), pg_temp.c(11),
    pg_catalog.gen_random_uuid());
  insert into app.client_connections (id, company_id, invitation_id, oauth_client_id, contact_email,
    contact_name, contact_title, assistant, company_domain_mismatch, correlation_id)
  values (pg_temp.c(p_connection), pg_temp.c(p_company), pg_temp.c(p_connection), pg_temp.c(101),
    'c' || p_connection::text || '@example.test', 'Contact ' || p_connection::text, 'Fixture Title', 'claude', false,
    pg_catalog.gen_random_uuid());
  insert into app.client_connection_source_grants (connection_id, source_group, granted, changed_by_kind)
  select pg_temp.c(p_connection), every_group.source_group, true, 'client'
  from (values ('slack'), ('google_drive'), ('gmail'), ('notion'), ('meeting_notes'), ('other_documents'))
    every_group(source_group);
$fn$;

-- A settled build of a Brain, and the version it made. Build N has the id c(2000 + N). Age is in minutes, so a
-- smaller age is a later build. A published build makes the Brain's next version live with the given coverage and,
-- for a Role, a seniority band or none; an unchanged build names the live version; the others name none.
create function pg_temp.mkbuild(p_n integer, p_company integer, p_role integer default null,
  p_status text default 'published', p_age_minutes integer default 10, p_covered text[] default '{}',
  p_band boolean default false) returns void language plpgsql as $fn$
declare
  scope_value constant text := case when p_role is null then 'company' else 'role' end;
  role_value constant uuid := case when p_role is null then null else pg_temp.c(p_role) end;
  brain constant uuid := pg_temp.c(1000 + coalesce(p_role, p_company));
  new_version constant uuid := pg_temp.c(1100 + p_n);
  live_version uuid;
  next_number integer;
  completed constant timestamptz := pg_catalog.statement_timestamp() - pg_catalog.make_interval(mins => p_age_minutes);
begin
  insert into app.context_brains (id, company_id, role_id, scope)
  values (brain, pg_temp.c(p_company), role_value, scope_value) on conflict do nothing;
  if p_status = 'published' then
    select coalesce(pg_catalog.max(version_row.version_number), 0) + 1 into next_number
    from app.context_brain_versions as version_row where version_row.brain_id = brain;
    insert into app.context_brain_versions (id, brain_id, company_id, role_id, scope, version_number, source, build_id,
      seniority_band_json, content_checksum, item_count, correlation_id)
    values (new_version, brain, pg_temp.c(p_company), role_value, scope_value, next_number, 'composed',
      pg_temp.c(2000 + p_n),
      case when scope_value = 'role' and p_band
        then '{"levelMin":"senior","levelMax":"lead","yearsMin":4,"yearsMax":10}'::jsonb end,
      pg_temp.h('version-' || p_n::text), 1, pg_temp.c(900));
    insert into app.context_brain_sections (version_id, company_id, scope, section_key, coverage)
    select new_version, pg_temp.c(p_company), scope_value, section_key,
      case when section_key = any (p_covered) then 'covered' else 'not_covered' end
    from pg_catalog.unnest(private.context_brain_section_keys(scope_value)) as listed(section_key);
    update app.context_brains set current_version_id = new_version, lock_version = lock_version + 1 where id = brain;
    live_version := new_version;
  elsif p_status = 'unchanged' then
    select brain_row.current_version_id into live_version from app.context_brains as brain_row where brain_row.id = brain;
  end if;
  insert into app.context_brain_builds (id, brain_id, company_id, role_id, scope, reason, last_requested_at, status,
    version_id, error_code, completed_at, correlation_id)
  values (pg_temp.c(2000 + p_n), brain, pg_temp.c(p_company), role_value, scope_value, 'extraction_finished', completed,
    p_status, live_version, case when p_status = 'failed' then 'provider_timeout' end, completed, pg_temp.c(900));
end
$fn$;

-- A Member question already past its window, queued N days ago, with its text.
create function pg_temp.mkquestion(p_n integer, p_age_days integer, p_text text) returns void language plpgsql as $fn$
declare queued constant timestamptz := pg_catalog.statement_timestamp() - pg_catalog.make_interval(days => p_age_days);
begin
  insert into app.context_requests (id, company_id, role_id, kind, status, queued_by, requested_by_member_id,
    queued_at, expires_at, expired_at, correlation_id)
  values (pg_temp.c(3000 + p_n), pg_temp.c(21), null, 'follow_up', 'expired', 'member', pg_temp.c(11),
    queued, queued + interval '14 days', queued + interval '14 days', pg_temp.c(900));
  insert into app.context_request_asks (id, request_id, company_id, ask_code, position, question_text)
  values (pg_temp.c(3100 + p_n), pg_temp.c(3000 + p_n), pg_temp.c(21), 'member_question', 1, p_text);
end
$fn$;

create function pg_temp.ask_id(p_request uuid, p_code text) returns uuid language sql stable as $fn$
  select ask_row.id from app.context_request_asks as ask_row where ask_row.request_id = p_request and ask_row.ask_code = p_code;
$fn$;
create function pg_temp.askdoc(p_state jsonb, p_code text) returns jsonb language sql immutable as $fn$
  select element from pg_catalog.jsonb_array_elements(p_state -> 'asks') as element where element ->> 'askCode' = p_code;
$fn$;

-- The doors under test, with defaults for everything a case does not vary.
create function pg_temp.plan(p_build integer) returns jsonb language sql as $fn$
  select private.load_context_follow_up_plan(pg_temp.c(2000 + p_build));
$fn$;
create function pg_temp.follow_up(p_build integer, p_codes text[], p_correlation uuid default pg_temp.c(900))
returns jsonb language sql as $fn$
  select private.request_context_follow_up(pg_temp.c(2000 + p_build), p_codes, p_correlation);
$fn$;
create function pg_temp.question(p_text text, p_company integer default 21, p_role integer default null,
  p_member integer default 11, p_auth integer default 1, p_correlation uuid default pg_temp.c(901))
returns jsonb language sql as $fn$
  select private.ask_client_assistant(pg_temp.c(p_member), pg_temp.c(p_auth), pg_temp.c(p_company),
    case when p_role is null then null else pg_temp.c(p_role) end, p_text, p_correlation);
$fn$;
create function pg_temp.status(p_company integer default 21, p_role integer default null, p_member integer default 11,
  p_auth integer default 1) returns jsonb language sql as $fn$
  select private.load_context_follow_up_status(pg_temp.c(p_member), pg_temp.c(p_auth), pg_temp.c(p_company),
    case when p_role is null then null else pg_temp.c(p_role) end);
$fn$;
create function pg_temp.sweep(p_limit integer default 1000) returns jsonb language sql as $fn$
  select private.delete_expired_context_records(p_limit, pg_temp.c(900));
$fn$;

-- What the doors keep, as text, read as the owner.
create function pg_temp.requests_of(p_company integer, p_role integer, p_queued_by text) returns integer language sql stable as $fn$
  select pg_catalog.count(*)::integer from app.context_requests as request_row
  where request_row.company_id = pg_temp.c(p_company)
    and request_row.role_id is not distinct from case when p_role is null then null else pg_temp.c(p_role) end
    and request_row.kind = 'follow_up' and request_row.queued_by = p_queued_by;
$fn$;
create function pg_temp.event_count(p_request uuid) returns integer language sql stable as $fn$
  select pg_catalog.count(*)::integer from app.outbox_events as event_row where event_row.aggregate_id = p_request;
$fn$;

-- Temp-schema functions are not executable by other roles, so the helpers the runtimes call are opened to them
-- before the first role switch.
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

-- Fixtures: two Members (one revoked) and these Companies.
--   Acme 21: connections 31 (reported gmail and slack) and 32 (reported nothing), a Company Brain with builds 1 (older)
--   and 2 (newer), a failed build 3 and a build 5 with nothing to build; Role 51 (Brain build 11 with a band, an initial
--   request), Role 52 (archived, build 41), Role 53 (build 21, no band), Role 54 (build 31, archived later).
--   Beta 22: no connection, build 51. Delta 24: Role 55 only.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'follow-up-owner@example.test', 'Follow Up Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'follow-up-revoked@example.test', 'Follow Up Revoked');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Follow Up', 'acme-follow-up', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Follow Up', 'beta-follow-up', 'UTC', pg_temp.c(11)),
  (pg_temp.c(24), 'Delta Follow Up', 'delta-follow-up', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Platform Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(52), pg_temp.c(21), 'Acme Archived Role', 'archived', 'UTC', pg_catalog.now() - interval '30 days', pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(21), 'Acme Data Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(54), pg_temp.c(21), 'Acme Later Archived Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(55), pg_temp.c(24), 'Delta Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(57), pg_temp.c(22), 'Beta Role', 'active', 'UTC', null, pg_temp.c(11));
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://follow-up.example.test/meta', 'cimd', 'Follow Up Client',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('client-101'), pg_catalog.now());
select pg_temp.mkconn(31, 21);
select pg_temp.mkconn(32, 21);
update app.client_connections set reported_source_groups = array['gmail', 'slack'],
  sources_reported_at = pg_catalog.now() - interval '1 hour' where id = pg_temp.c(31);

select pg_temp.mkbuild(1, 21, null, 'published', 60, array['what_they_do']);
select pg_temp.mkbuild(2, 21, null, 'published', 30,
  array['what_they_do', 'customers_and_business_model', 'stage_and_funding']);
select pg_temp.mkbuild(3, 21, null, 'failed', 5);
select pg_temp.mkbuild(5, 21, null, 'nothing_to_build', 4);
select pg_temp.mkbuild(11, 21, 51, 'published', 20, array['must_have', 'location_rule'], true);
select pg_temp.mkbuild(21, 21, 53, 'published', 20, array[]::text[], false);
select pg_temp.mkbuild(31, 21, 54, 'published', 20, array['must_have'], true);
select pg_temp.mkbuild(41, 21, 52, 'published', 20, array['must_have'], true);
select pg_temp.mkbuild(51, 22, null, 'published', 20, array['what_they_do']);

-- Acme's Company request and Role 51's request, answered in part by connection 31.
select (private.queue_context_request(pg_temp.c(21), null, 'company_initial', 'client_connect', null, pg_temp.c(900))
  ->> 'requestId')::uuid as company_request
\gset
select (private.queue_context_request(pg_temp.c(21), pg_temp.c(51), 'role_initial', 'client_connect', null, pg_temp.c(900))
  ->> 'requestId')::uuid as role_request
\gset
select private.record_context_ask_results(pg_temp.c(31), pg_temp.c(21), :'company_request'::uuid,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('askId', pg_temp.ask_id(:'company_request'::uuid, 'company_overview_product'), 'outcome', 'found'),
    pg_catalog.jsonb_build_object('askId', pg_temp.ask_id(:'company_request'::uuid, 'company_customers_market'), 'outcome', 'nothing_found'),
    pg_catalog.jsonb_build_object('askId', pg_temp.ask_id(:'company_request'::uuid, 'company_competitors'), 'outcome', 'source_unavailable'),
    pg_catalog.jsonb_build_object('askId', pg_temp.ask_id(:'company_request'::uuid, 'company_technology'), 'outcome', 'declined')),
  pg_temp.c(900)) as recorded
\gset
reset role;

-- Structure: the revision, the columns, the checks, the keys and the indexes.
set local role provena_migrator;
select ok(exists(select 1 from app.schema_revisions where revision = '20261130133851'
  and minimum_runtime_revision = '20261130074140' and release_sha is null),
  'the follow-up revision is additive and keeps the ledger floor');
select is((select pg_catalog.array_agg(column_name::text || ':' || data_type::text || ':' || is_nullable::text
  order by column_name collate pg_catalog."C")
  from information_schema.columns where table_schema = 'app'
    and ((table_name = 'context_requests' and column_name = 'brain_build_id')
      or (table_name = 'context_request_asks' and column_name in ('question_text', 'question_cleared_at')))),
  array['brain_build_id:uuid:YES', 'question_cleared_at:timestamp with time zone:YES', 'question_text:text:YES'],
  'the new columns are nullable and typed');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in ('app.context_requests'::regclass, 'app.context_request_asks'::regclass)
    and constraint_row.conname in ('context_requests_queued_by_check', 'context_requests_brain_build_fkey',
      'context_requests_follow_up', 'context_request_asks_code_check', 'context_request_asks_question',
      'context_request_asks_question_text_check')),
  array['context_request_asks_code_check', 'context_request_asks_question', 'context_request_asks_question_text_check',
    'context_requests_brain_build_fkey', 'context_requests_follow_up', 'context_requests_queued_by_check'],
  'the new and replaced checks and the build key exist');
select is((select constraint_row.confdeltype::text from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'context_requests_brain_build_fkey'), 'r', 'the build key restricts deletes');
select is((select pg_catalog.array_agg(index_row.indexname::text order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row where index_row.schemaname = 'app'
    and index_row.indexname in ('context_requests_brain_build_key', 'context_requests_open_follow_up_key')),
  array['context_requests_brain_build_key', 'context_requests_open_follow_up_key'], 'both unique indexes exist');
select ok((select pg_catalog.pg_get_indexdef(index_row.indexrelid) like '%UNIQUE%(brain_build_id, company_id)%brain_build_id IS NOT NULL%'
  from pg_catalog.pg_index as index_row where index_row.indexrelid = 'app.context_requests_brain_build_key'::regclass),
  'a build has at most one follow-up');
select ok((select pg_catalog.pg_get_indexdef(index_row.indexrelid) like '%UNIQUE%(company_id, role_id, queued_by)%NULLS NOT DISTINCT%'
    and pg_catalog.pg_get_indexdef(index_row.indexrelid) like '%follow_up%'
  from pg_catalog.pg_index as index_row where index_row.indexrelid = 'app.context_requests_open_follow_up_key'::regclass),
  'one open follow-up per scope and origin, with no Role counting as one scope');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid in ('app.context_requests'::regclass, 'app.context_request_asks'::regclass)
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)), 0,
  'the runtimes still hold no privilege on the request tables');

-- Grants: the helpers have none, the worker doors go to the worker, the web doors to the web runtime.
select is(pg_temp.executors('private.context_follow_up_state(uuid,uuid)'), '', 'the state helper has no grant');
select is(pg_temp.executors('private.queue_context_follow_up(uuid,uuid,text,uuid,uuid,text[],text,uuid)'), '',
  'the follow-up writer has no grant');
select is(pg_temp.executors('private.load_context_follow_up_plan(uuid)'), 'provena_worker', 'only the worker reads a plan');
select is(pg_temp.executors('private.request_context_follow_up(uuid,text[],uuid)'), 'provena_worker',
  'only the worker queues a build''s follow-up');
select is(pg_temp.executors('private.ask_client_assistant(uuid,uuid,uuid,uuid,text,uuid)'), 'provena_web',
  'only the web runtime sends a question');
select is(pg_temp.executors('private.load_context_follow_up_status(uuid,uuid,uuid,uuid)'), 'provena_web',
  'only the web runtime reads the status');
select is(pg_temp.executors('private.load_open_context_asks(uuid,uuid)'), 'provena_worker', 'the open-ask read keeps its grant');
select is(pg_temp.executors('private.delete_expired_context_records(integer,uuid)'), 'provena_worker',
  'the retention sweep keeps its grant');

-- Constraints, by direct insert as the owner.
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at,
    correlation_id) values (%L, 'follow_up', 'sweep', pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(21), pg_temp.c(900))), 'context_requests_follow_up', 'a follow-up is queued only by a build or a Member');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at,
    correlation_id) values (%L, 'follow_up', 'client_connect', pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(21), pg_temp.c(900))), 'context_requests_follow_up', 'and not by a connection');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at,
    correlation_id) values (%L, 'follow_up', 'brain_build', pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(21), pg_temp.c(900))), 'context_requests_follow_up', 'a build''s follow-up names its build');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, brain_build_id,
    requested_by_member_id, expires_at, correlation_id)
    values (%L, 'follow_up', 'member', %L, %L, pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(21), pg_temp.c(2002), pg_temp.c(11), pg_temp.c(900))), 'context_requests_follow_up',
  'a Member''s question names no build');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, brain_build_id,
    expires_at, correlation_id)
    values (%L, 'refresh', 'brain_build', %L, pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(21), pg_temp.c(2002), pg_temp.c(900))), 'context_requests_follow_up', 'a build queues nothing but a follow-up');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, brain_build_id,
    expires_at, correlation_id)
    values (%L, 'follow_up', 'brain_build', %L, pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(24), pg_temp.c(2002), pg_temp.c(900))), 'context_requests_brain_build_fkey',
  'a follow-up cannot name another Company''s build');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, brain_build_id,
    expires_at, correlation_id)
    values (%L, 'follow_up', 'brain_build', %L, pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(21), pg_temp.c(2002), pg_temp.c(900))), 'none', 'a build''s follow-up with its build is accepted');
select is(pg_temp.try_sql(pg_catalog.format($sql$do $block$ begin
  insert into app.context_requests (company_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'brain_build', %2$L, pg_catalog.transaction_timestamp() + interval '14 days', %3$L);
  insert into app.context_requests (company_id, kind, queued_by, brain_build_id, status, expired_at, expires_at, queued_at,
    correlation_id)
  values (%1$L, 'follow_up', 'brain_build', %2$L, 'expired', pg_catalog.now(),
    pg_catalog.transaction_timestamp() + interval '14 days', pg_catalog.transaction_timestamp(), %3$L);
end $block$$sql$, pg_temp.c(21), pg_temp.c(2002), pg_temp.c(900))), 'context_requests_brain_build_key',
  'a build has one follow-up, even a closed one');
select is(pg_temp.try_sql(pg_catalog.format($sql$do $block$ begin
  insert into app.context_requests (company_id, role_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, %4$L, 'follow_up', 'brain_build', %2$L, pg_catalog.transaction_timestamp() + interval '14 days', %3$L);
  insert into app.context_requests (company_id, role_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, %4$L, 'follow_up', 'brain_build', %5$L, pg_catalog.transaction_timestamp() + interval '14 days', %3$L);
end $block$$sql$, pg_temp.c(21), pg_temp.c(2011), pg_temp.c(900), pg_temp.c(51), pg_temp.c(2011))),
  'context_requests_brain_build_key', 'the same build cannot name two follow-ups of one Role');
select is(pg_temp.try_sql(pg_catalog.format($sql$do $block$ begin
  insert into app.context_requests (company_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'brain_build', %2$L, pg_catalog.transaction_timestamp() + interval '14 days', %4$L);
  insert into app.context_requests (company_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'brain_build', %3$L, pg_catalog.transaction_timestamp() + interval '14 days', %4$L);
end $block$$sql$, pg_temp.c(21), pg_temp.c(2001), pg_temp.c(2002), pg_temp.c(900))),
  'context_requests_open_follow_up_key', 'a Company scope has one open gap follow-up');
select is(pg_temp.try_sql(pg_catalog.format($sql$do $block$ begin
  insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'member', %2$L, pg_catalog.transaction_timestamp() + interval '14 days', %3$L);
  insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'member', %2$L, pg_catalog.transaction_timestamp() + interval '14 days', %3$L);
end $block$$sql$, pg_temp.c(21), pg_temp.c(11), pg_temp.c(900))),
  'context_requests_open_follow_up_key', 'and one open Member question');
select is(pg_temp.try_sql(pg_catalog.format($sql$do $block$ begin
  insert into app.context_requests (company_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'brain_build', %2$L, pg_catalog.transaction_timestamp() + interval '14 days', %4$L);
  insert into app.context_requests (company_id, kind, queued_by, requested_by_member_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'member', %3$L, pg_catalog.transaction_timestamp() + interval '14 days', %4$L);
end $block$$sql$, pg_temp.c(21), pg_temp.c(2001), pg_temp.c(11), pg_temp.c(900))),
  'none', 'a gap follow-up and a Member question are open together');
select is(pg_temp.try_sql(pg_catalog.format($sql$do $block$ begin
  insert into app.context_requests (company_id, role_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, %2$L, 'follow_up', 'brain_build', %3$L, pg_catalog.transaction_timestamp() + interval '14 days', %4$L);
  insert into app.context_requests (company_id, kind, queued_by, brain_build_id, expires_at, correlation_id)
  values (%1$L, 'follow_up', 'brain_build', %5$L, pg_catalog.transaction_timestamp() + interval '14 days', %4$L);
end $block$$sql$, pg_temp.c(21), pg_temp.c(51), pg_temp.c(2011), pg_temp.c(900), pg_temp.c(2001))),
  'none', 'a Role and its Company are different scopes');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_requests (company_id, kind, queued_by, expires_at,
    correlation_id) values (%L, 'follow_up', 'robot', pg_catalog.transaction_timestamp() + interval '14 days', %L)$sql$,
  pg_temp.c(21), pg_temp.c(900))), 'context_requests_follow_up', 'an unknown source is refused');

select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position)
  values (%L, %L, 'member_question', 20)$sql$, :'company_request'::uuid, pg_temp.c(21))),
  'context_request_asks_question', 'a member question without text is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'company_golf_handicap', 20, 'A question')$sql$, :'company_request'::uuid, pg_temp.c(21))),
  'context_request_asks_code_check', 'an ask outside the catalogue and the question code is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_request_asks set question_text = 'A catalogue ask has no text'
  where id = %L$sql$, pg_temp.ask_id(:'company_request'::uuid, 'company_overview_product'))),
  'context_request_asks_question', 'a catalogue ask holds no text');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_request_asks set question_cleared_at = pg_catalog.now()
  where id = %L$sql$, pg_temp.ask_id(:'company_request'::uuid, 'company_overview_product'))),
  'context_request_asks_question', 'and was never cleared');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text, question_cleared_at) values (%L, %L, 'member_question', 20, 'Text', pg_catalog.now())$sql$,
  :'company_request'::uuid, pg_temp.c(21))), 'context_request_asks_question', 'text and its clearing time are never both set');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_cleared_at) values (%L, %L, 'member_question', 20, pg_catalog.now())$sql$,
  :'company_request'::uuid, pg_temp.c(21))), 'none', 'a cleared question has a time and no text');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  pg_catalog.repeat('a', 500))), 'none', 'a question of 500 characters is accepted');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  pg_catalog.repeat('a', 501))), 'context_request_asks_question_text_check', 'a question of 501 characters is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, '')$sql$, :'company_request'::uuid, pg_temp.c(21))),
  'context_request_asks_question_text_check', 'an empty question is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, ' padded')$sql$, :'company_request'::uuid, pg_temp.c(21))),
  'context_request_asks_question_text_check', 'a question with leading space is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'bad ' || pg_catalog.chr(7) || ' text')), 'context_request_asks_question_text_check', 'a control character is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'bad ' || pg_catalog.chr(133) || ' text')), 'context_request_asks_question_text_check', 'and so is a C1 control character');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'two' || pg_catalog.chr(10) || 'lines')), 'none', 'a line feed is accepted');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 20, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'of' || pg_catalog.chr(64257) || 'ce')), 'context_request_asks_question_text_check',
  'text that NFKC would change is refused');
reset role;

-- Plan read, Acme's Company Brain.
set local role provena_worker;
select pg_temp.keep('plan-null', private.load_context_follow_up_plan(null));
select pg_temp.keep('plan-unknown', private.load_context_follow_up_plan(pg_temp.c(999)));
select pg_temp.keep('plan-failed', pg_temp.plan(3));
select pg_temp.keep('plan-nothing', pg_temp.plan(5));
select pg_temp.keep('plan-older', pg_temp.plan(1));
select pg_temp.keep('plan-newer', pg_temp.plan(2));
select pg_temp.keep('plan-role-band', pg_temp.plan(11));
select pg_temp.keep('plan-role-noband', pg_temp.plan(21));
select pg_temp.keep('plan-beta', pg_temp.plan(51));
reset role;
set local role provena_migrator;
select is(pg_temp.res('plan-null'), '{"outcome":"invalid_request"}'::jsonb, 'no build is an invalid request');
select is(pg_temp.res('plan-unknown'), '{"outcome":"not_found"}'::jsonb, 'an unknown build is not found');
select is(pg_temp.res('plan-failed'), '{"outcome":"not_eligible"}'::jsonb, 'a build that failed does not plan');
select is(pg_temp.res('plan-nothing'), '{"outcome":"not_eligible"}'::jsonb, 'nor one that had nothing to build');
select is(pg_temp.res('plan-older'), '{"outcome":"superseded"}'::jsonb, 'a build is superseded by a newer settled build of its Brain');
select is(pg_temp.keys_of(pg_temp.res('plan-newer')),
  array['buildId', 'companyId', 'followUpRequestId', 'outcome', 'roleId', 'state'], 'a plan holds ids and the state');
select is(pg_temp.keys_of(pg_temp.res('plan-newer') -> 'state'),
  array['asks', 'connections', 'hasActiveConnection', 'hasSeniorityBand', 'openGapFollowUpId', 'openMemberQuestionId',
    'readAt', 'scope', 'sections', 'versionNumber'], 'the state holds exactly its documented keys');
select is(pg_temp.res('plan-newer') ->> 'outcome', 'loaded', 'the newest build plans');
select is((pg_temp.res('plan-newer') ->> 'companyId')::uuid, pg_temp.c(21), 'the plan names the Company');
select is(pg_temp.res('plan-newer') -> 'roleId', 'null'::jsonb, 'and no Role for a Company build');
select is(pg_temp.res('plan-newer') -> 'followUpRequestId', 'null'::jsonb, 'the build has no follow-up yet');
select is(pg_temp.res('plan-newer') #>> '{state,scope}', 'company', 'the scope is the Company');
select is((pg_temp.res('plan-newer') #>> '{state,versionNumber}')::integer, 2, 'the state reads the current version, not the older one');
select is(pg_temp.res('plan-newer') #> '{state,hasSeniorityBand}', 'null'::jsonb, 'a Company has no band');
select is(pg_temp.res('plan-newer') #> '{state,hasActiveConnection}', 'true'::jsonb, 'the Company has an active connection');
select is((select pg_catalog.array_agg(section ->> 'sectionKey' order by ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-newer') #> '{state,sections}') with ordinality as listed(section, ordinality)),
  private.context_brain_section_keys('company'), 'the sections come in section order');
select is((select pg_catalog.array_agg(section ->> 'sectionKey' order by ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-newer') #> '{state,sections}') with ordinality as listed(section, ordinality)
  where section ->> 'coverage' = 'covered'),
  array['what_they_do', 'customers_and_business_model', 'stage_and_funding'], 'with the coverage of the current version');
select is((select pg_catalog.jsonb_array_length(pg_temp.res('plan-newer') #> '{state,connections}')), 2, 'both active connections are listed');
select is((select pg_catalog.array_agg(connection ->> 'reportedSourceGroups' order by connection ->> 'reportedSourceGroups')
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-newer') #> '{state,connections}') as listed(connection)
  where connection -> 'reportedSourceGroups' <> 'null'::jsonb), array['["gmail", "slack"]'],
  'the connection that reported lists its source groups');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-newer') #> '{state,connections}') as listed(connection)
  where connection -> 'reportedSourceGroups' = 'null'::jsonb and connection -> 'sourcesReportedAt' = 'null'::jsonb), 1,
  'and the one that did not has neither groups nor a time');
select is((select pg_catalog.array_agg(element ->> 'askCode' order by ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-newer') #> '{state,asks}') with ordinality as listed(element, ordinality)),
  private.context_ask_codes('company'), 'the asks are the Company''s nine, in catalogue order');
select is(pg_temp.keys_of(pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_overview_product')),
  array['askCode', 'lastDeclinedAt', 'lastFoundAt', 'lastNothingFoundAt', 'lastSourceUnavailableAt', 'waitingSince'],
  'an ask holds a code and times');
select ok(pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_overview_product') -> 'lastFoundAt' <> 'null'::jsonb
  and pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_overview_product') -> 'waitingSince' = 'null'::jsonb,
  'an ask a connection answered found is not waiting');
select ok(pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_customers_market') -> 'lastNothingFoundAt' <> 'null'::jsonb,
  'a nothing_found answer has its time');
select ok(pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_competitors') -> 'lastSourceUnavailableAt' <> 'null'::jsonb,
  'a source_unavailable answer has its time');
select ok(pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_technology') -> 'lastDeclinedAt' <> 'null'::jsonb,
  'a declined answer has its time');
select ok(pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_stage_funding') -> 'waitingSince' <> 'null'::jsonb
  and pg_temp.askdoc(pg_temp.res('plan-newer') -> 'state', 'company_stage_funding') -> 'lastFoundAt' = 'null'::jsonb,
  'an ask with no result in a request that can still be answered is waiting');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-newer') #> '{state,asks}') as listed(element)
  where element -> 'waitingSince' <> 'null'::jsonb), 5, 'five of the nine asks are waiting');
select is((pg_temp.res('plan-newer') #>> '{state,readAt}')::timestamptz, pg_catalog.transaction_timestamp(),
  'the state carries the database''s clock');
select is(pg_temp.res('plan-role-band') #>> '{state,scope}', 'role', 'a Role build reads the Role''s scope');
select is((pg_temp.res('plan-role-band') ->> 'roleId')::uuid, pg_temp.c(51), 'and names the Role');
select is(pg_temp.res('plan-role-band') #> '{state,hasSeniorityBand}', 'true'::jsonb, 'a Role version with a band says so');
select is(pg_temp.res('plan-role-noband') #> '{state,hasSeniorityBand}', 'false'::jsonb, 'a Role version without one says so');
select is((select pg_catalog.array_agg(element ->> 'askCode' order by ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-role-band') #> '{state,asks}') with ordinality as listed(element, ordinality)),
  private.context_ask_codes('role'), 'a Role''s asks are its nine, in catalogue order');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-role-band') #> '{state,asks}') as listed(element)
  where element -> 'waitingSince' <> 'null'::jsonb), 9, 'all nine asks of Role 51''s open request are waiting');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.res('plan-role-noband') #> '{state,asks}') as listed(element)
  where element -> 'waitingSince' <> 'null'::jsonb), 0, 'and none of Role 53''s, which has no request');
select is(pg_temp.res('plan-beta') #> '{state,hasActiveConnection}', 'false'::jsonb, 'a Company with no connection says so');
select is(pg_temp.res('plan-beta') #> '{state,connections}', '[]'::jsonb, 'and lists none');
reset role;

-- The follow-up door: shape, build checks, scope checks.
set local role provena_worker;
select pg_temp.keep('f-null-codes', private.request_context_follow_up(pg_temp.c(2002), null, pg_temp.c(900)));
select pg_temp.keep('f-null-build', private.request_context_follow_up(null, array['company_competitors'], pg_temp.c(900)));
select pg_temp.keep('f-null-corr', private.request_context_follow_up(pg_temp.c(2002), array['company_competitors'], null));
select pg_temp.keep('f-empty', pg_temp.follow_up(2, array[]::text[]));
select pg_temp.keep('f-ten', pg_temp.follow_up(2, array['company_overview_product', 'company_customers_market',
  'company_competitors', 'company_technology', 'company_stage_funding', 'company_momentum_plans',
  'company_team_structure', 'company_past_hire_sources', 'company_why_join', 'company_why_join']));
select pg_temp.keep('f-dup', pg_temp.follow_up(2, array['company_competitors', 'company_competitors']));
select pg_temp.keep('f-null-element', pg_temp.follow_up(2, array['company_competitors', null]));
select pg_temp.keep('f-unknown-code', pg_temp.follow_up(2, array['company_golf_handicap']));
select pg_temp.keep('f-question-code', pg_temp.follow_up(2, array['member_question']));
select pg_temp.keep('f-role-code', pg_temp.follow_up(2, array['role_job_description']));
select pg_temp.keep('f-unknown-build', private.request_context_follow_up(pg_temp.c(999), array['company_competitors'], pg_temp.c(900)));
select pg_temp.keep('f-failed', pg_temp.follow_up(3, array['company_competitors']));
select pg_temp.keep('f-older', pg_temp.follow_up(1, array['company_competitors']));
select pg_temp.keep('f-beta', pg_temp.follow_up(51, array['company_overview_product']));
select pg_temp.keep('f-archived-role', pg_temp.follow_up(41, array['role_job_description']));
select pg_temp.keep('f-all-waiting', pg_temp.follow_up(11, array['role_job_description', 'role_compensation_level']));
reset role;
set local role provena_migrator;
select is((select pg_catalog.array_agg(name order by name) from r where name like 'f-%'
  and v = '{"outcome":"invalid_request"}'::jsonb),
  array['f-dup', 'f-empty', 'f-null-build', 'f-null-codes', 'f-null-corr', 'f-null-element', 'f-question-code', 'f-role-code',
    'f-ten', 'f-unknown-code'],
  'a missing or malformed code list, a repeated, null, unknown or other-scope code and a missing id are invalid');
select is(pg_temp.res('f-unknown-build'), '{"outcome":"not_found"}'::jsonb, 'an unknown build is not found');
select is(pg_temp.res('f-failed'), '{"outcome":"not_eligible"}'::jsonb, 'a failed build queues nothing');
select is(pg_temp.res('f-older'), '{"outcome":"superseded"}'::jsonb, 'a superseded build queues nothing');
select is(pg_temp.res('f-beta'), '{"outcome":"no_active_connection"}'::jsonb, 'a Company with no active connection queues nothing');
select is(pg_temp.res('f-archived-role'), '{"outcome":"not_found"}'::jsonb, 'an archived Role is not found');
select is(pg_temp.res('f-all-waiting'), '{"outcome":"nothing_to_ask"}'::jsonb,
  'when every code is already waiting there is nothing to ask');
select is((select pg_catalog.count(*)::integer from app.context_requests where kind = 'follow_up'), 0,
  'none of those wrote a request');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.aggregate_type = 'context_request' and event_row.event_type = 'provena/context-request.queued.v1'
    and event_row.aggregate_id in (select id from app.context_requests where kind = 'follow_up')), 0, 'or an event');
reset role;

-- The follow-up door: a follow-up for a Company build. Codes are offered out of order, and one is already waiting.
set local role provena_worker;
select pg_temp.keep('f-queued', pg_temp.follow_up(2, array['company_stage_funding', 'company_technology',
  'company_overview_product']));
select pg_temp.keep('f-again', pg_temp.follow_up(2, array['company_overview_product']));
reset role;
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('f-queued')), array['askCodes', 'outboxEventId', 'outcome', 'requestId'],
  'a queued follow-up answers its request, codes and event');
select is(pg_temp.res('f-queued') ->> 'outcome', 'queued', 'the follow-up is queued');
select is(pg_temp.res('f-queued') -> 'askCodes', '["company_overview_product", "company_technology"]'::jsonb,
  'the waiting code is dropped and the rest are in catalogue order');
select is(pg_temp.res('f-again') -> 'outcome', '"already_queued"'::jsonb, 'the same build again answers already_queued');
select is(pg_temp.res('f-again') -> 'requestId', pg_temp.res('f-queued') -> 'requestId', 'with the request it queued');
select is(pg_temp.keys_of(pg_temp.res('f-again')), array['outcome', 'requestId'], 'and nothing else');
select is((select pg_catalog.count(*)::integer from app.context_requests where kind = 'follow_up'), 1, 'one request exists');
select is((select pg_catalog.array_agg(request_row.kind || ':' || request_row.status || ':' || request_row.queued_by || ':'
    || (request_row.brain_build_id = pg_temp.c(2002))::text || ':' || (request_row.role_id is null)::text || ':'
    || (request_row.requested_by_member_id is null)::text || ':' || (request_row.expires_at = request_row.queued_at + interval '14 days')::text
    || ':' || (request_row.correlation_id = pg_temp.c(900))::text)
  from app.context_requests as request_row where request_row.id = (pg_temp.res('f-queued') ->> 'requestId')::uuid),
  array['follow_up:queued:brain_build:true:true:true:true:true'], 'it is a queued follow-up of the build, for 14 days');
select is((select pg_catalog.array_agg(ask_row.ask_code || ':' || ask_row.position::text || ':' || (ask_row.question_text is null)::text
    order by ask_row.position)
  from app.context_request_asks as ask_row where ask_row.request_id = (pg_temp.res('f-queued') ->> 'requestId')::uuid),
  array['company_overview_product:1:true', 'company_technology:2:true'], 'its asks are numbered from 1 and hold no text');
select is(pg_temp.event_count((pg_temp.res('f-queued') ->> 'requestId')::uuid), 1, 'it wrote one event');
select is((select event_row.id from app.outbox_events as event_row
  where event_row.aggregate_id = (pg_temp.res('f-queued') ->> 'requestId')::uuid), (pg_temp.res('f-queued') ->> 'outboxEventId')::uuid,
  'the event is the one the door named');
select is((select pg_catalog.array_agg(event_row.event_type || ':' || event_row.aggregate_type || ':' || event_row.payload_schema_version::text)
  from app.outbox_events as event_row where event_row.aggregate_id = (pg_temp.res('f-queued') ->> 'requestId')::uuid),
  array['provena/context-request.queued.v1:context_request:1'], 'the event is the registered one');
select is((select pg_temp.keys_of(event_row.payload_json) from app.outbox_events as event_row
  where event_row.aggregate_id = (pg_temp.res('f-queued') ->> 'requestId')::uuid),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'its payload holds the registered keys and nothing more');
select is((select event_row.payload_json ->> 'recordId' from app.outbox_events as event_row
  where event_row.aggregate_id = (pg_temp.res('f-queued') ->> 'requestId')::uuid), pg_temp.res('f-queued') ->> 'requestId',
  'the payload names the request');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'context_request.queued'
  and after_json ->> 'kind' = 'follow_up'), 0, 'a build''s follow-up writes no audit row');
reset role;

-- A second build of the same Brain settles, and its follow-up finds the scope's open one.
set local role provena_migrator;
select pg_temp.mkbuild(6, 21, null, 'published', 1, array['what_they_do', 'competitors']);
reset role;
set local role provena_worker;
select pg_temp.keep('f-second', pg_temp.follow_up(6, array['company_competitors', 'company_team_structure']));
select pg_temp.keep('plan-second', pg_temp.plan(6));
select pg_temp.keep('plan-queued-build', pg_temp.plan(2));
reset role;
set local role provena_migrator;
select is(pg_temp.res('f-second'), pg_catalog.jsonb_build_object('outcome', 'already_open', 'requestId', pg_temp.res('f-queued') -> 'requestId'),
  'another build of the scope answers already_open with the open follow-up');
select is(pg_temp.res('plan-queued-build'), '{"outcome":"superseded"}'::jsonb, 'the first build is now superseded by the second');
select is(pg_temp.res('plan-second') #> '{state,openGapFollowUpId}', pg_temp.res('f-queued') -> 'requestId',
  'the state names the open gap follow-up');
select is(pg_temp.res('plan-second') -> 'followUpRequestId', 'null'::jsonb, 'but the second build has no follow-up of its own');
select is((select pg_catalog.count(*)::integer from app.context_requests where kind = 'follow_up'), 1, 'no second request was written');
reset role;

-- A Role: codes offered in reverse, a follow-up numbered from 1, and an overdue open one expired by the next.
set local role provena_worker;
select pg_temp.keep('f-role', pg_temp.follow_up(21, array['role_compensation_level', 'role_job_description']));
reset role;
set local role provena_migrator;
select is(pg_temp.res('f-role') -> 'askCodes', '["role_job_description", "role_compensation_level"]'::jsonb,
  'a Role''s codes come back in catalogue order');
select is((select pg_catalog.array_agg(ask_row.ask_code || ':' || ask_row.position::text order by ask_row.position)
  from app.context_request_asks as ask_row where ask_row.request_id = (pg_temp.res('f-role') ->> 'requestId')::uuid),
  array['role_job_description:1', 'role_compensation_level:2'], 'and numbered from 1, not by their catalogue place');
select is((select request_row.role_id from app.context_requests as request_row
  where request_row.id = (pg_temp.res('f-role') ->> 'requestId')::uuid), pg_temp.c(53), 'the request names the Role');
select is(pg_temp.requests_of(21, 53, 'brain_build'), 1, 'Role 53 has an open gap follow-up');
select is(pg_temp.requests_of(21, null, 'brain_build'), 1, 'and the Company''s is a separate scope');
update app.context_requests set queued_at = pg_catalog.statement_timestamp() - interval '15 days',
  expires_at = pg_catalog.statement_timestamp() - interval '15 days' + interval '14 days'
where id = (pg_temp.res('f-role') ->> 'requestId')::uuid;
select pg_temp.mkbuild(22, 21, 53, 'published', 1, array['must_have'], false);
reset role;
set local role provena_worker;
select pg_temp.keep('f-role-late', pg_temp.follow_up(22, array['role_job_description', 'role_location_setup']));
reset role;
set local role provena_migrator;
select is(pg_temp.res('f-role-late') ->> 'outcome', 'queued',
  'a build''s follow-up is queued once the open one is past its window');
select is((select request_row.status || ':' || (request_row.expired_at is not null)::text from app.context_requests as request_row
  where request_row.id = (pg_temp.res('f-role') ->> 'requestId')::uuid), 'expired:true', 'the overdue one was recorded as expired');
select is(pg_temp.requests_of(21, 53, 'brain_build'), 2, 'and the new one is a second request');
select is((select pg_catalog.count(*)::integer from app.context_requests as request_row
  where request_row.role_id = pg_temp.c(53) and request_row.kind = 'follow_up'
    and request_row.status in ('queued', 'in_progress')), 1, 'only one is open');
reset role;

-- A follow-up of a Role that is archived afterwards is cancelled by the sweep.
set local role provena_worker;
select pg_temp.keep('f-role-54', pg_temp.follow_up(31, array['role_job_description']));
reset role;
set local role provena_migrator;
select is(pg_temp.res('f-role-54') ->> 'outcome', 'queued', 'Role 54 gets its follow-up while it is active');
update app.roles set status = 'archived', archived_at = pg_catalog.now(), time_zone = 'UTC' where id = pg_temp.c(54);
reset role;
set local role provena_worker;
select pg_temp.keep('sweep-archived', private.sweep_context_requests(500, pg_temp.c(900)));
reset role;
set local role provena_migrator;
select is((select request_row.status || ':' || request_row.cancel_reason from app.context_requests as request_row
  where request_row.id = (pg_temp.res('f-role-54') ->> 'requestId')::uuid), 'cancelled:role_archived',
  'the sweep cancels the follow-up of an archived Role');
select is(pg_temp.requests_of(21, 54, 'brain_build'), 1, 'and the request stays as history');
reset role;

-- The question door.
set local role provena_web;
select pg_temp.keep('q-revoked', pg_temp.question('Who are the main competitors?', 21, null, 12, 2));
select pg_temp.keep('q-wrong-auth', pg_temp.question('Who are the main competitors?', 21, null, 11, 2));
select pg_temp.keep('q-null-company', pg_temp.question('Who are the main competitors?', null));
select pg_temp.keep('q-null-text', pg_temp.question(null));
select pg_temp.keep('q-empty', pg_temp.question(''));
select pg_temp.keep('q-501', pg_temp.question(pg_catalog.repeat('a', 501)));
select pg_temp.keep('q-control', pg_temp.question('bad ' || pg_catalog.chr(7) || ' text'));
select pg_temp.keep('q-padded', pg_temp.question(' padded'));
select pg_temp.keep('q-nfkc', pg_temp.question('of' || pg_catalog.chr(64257) || 'ce'));
select pg_temp.keep('q-null-corr', pg_temp.question('Who are the main competitors?', 21, null, 11, 1, null));
select pg_temp.keep('q-beta', pg_temp.question('Who are the main competitors?', 22));
select pg_temp.keep('q-unknown-company', pg_temp.question('Who are the main competitors?', 999));
select pg_temp.keep('q-other-company-role', pg_temp.question('Who are the main competitors?', 21, 55));
select pg_temp.keep('q-archived-role', pg_temp.question('Who are the main competitors?', 21, 52));
reset role;
set local role provena_migrator;
select is((select pg_catalog.array_agg(name order by name) from r where name like 'q-%'
  and v = '{"outcome":"actor_forbidden"}'::jsonb), array['q-revoked', 'q-wrong-auth'],
  'a revoked Member, or an auth user that is not the Member''s, is forbidden');
select is((select pg_catalog.array_agg(name order by name) from r where name like 'q-%'
  and v = '{"outcome":"invalid_request"}'::jsonb),
  array['q-501', 'q-control', 'q-empty', 'q-nfkc', 'q-null-company', 'q-null-corr', 'q-null-text', 'q-padded'],
  'a missing id or text, or text over 500 characters, empty, padded, with a control character or not NFKC, is invalid');
select is(pg_temp.res('q-beta'), '{"outcome":"no_active_connection"}'::jsonb, 'a Company with no connection answers so the screen can offer the manual path');
select is((select pg_catalog.array_agg(name order by name) from r where name like 'q-%'
  and v = '{"outcome":"not_found"}'::jsonb), array['q-archived-role', 'q-other-company-role', 'q-unknown-company'],
  'an unknown Company, another Company''s Role and an archived Role are not found');
select is((select pg_catalog.count(*)::integer from app.context_request_asks where ask_code = 'member_question'), 0,
  'none of those stored a question');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'context_request.queued'
  and after_json ->> 'kind' = 'follow_up'), 0, 'or wrote an audit row');
reset role;

set local role provena_web;
select pg_temp.keep('q-company', pg_temp.question('Why did the last two senior hires leave' || pg_catalog.chr(10) || 'within a year?'));
select pg_temp.keep('q-company-again', pg_temp.question('Who are the main competitors?'));
select pg_temp.keep('q-role', pg_temp.question(pg_catalog.repeat('r', 500), 21, 51));
select pg_temp.keep('q-role-again', pg_temp.question('A second question for the Role', 21, 51));
reset role;
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('q-company')), array['outboxEventId', 'outcome', 'requestId'],
  'a queued question answers its request and event, never its text');
select is(pg_temp.res('q-company') ->> 'outcome', 'queued', 'a Member''s question is queued');
select is((select pg_catalog.array_agg(request_row.kind || ':' || request_row.status || ':' || request_row.queued_by || ':'
    || (request_row.requested_by_member_id = pg_temp.c(11))::text || ':' || (request_row.brain_build_id is null)::text || ':'
    || (request_row.role_id is null)::text || ':' || (request_row.expires_at = request_row.queued_at + interval '14 days')::text)
  from app.context_requests as request_row where request_row.id = (pg_temp.res('q-company') ->> 'requestId')::uuid),
  array['follow_up:queued:member:true:true:true:true'], 'it is a queued follow-up of the Member, with no build');
select is((select pg_catalog.array_agg(ask_row.ask_code || ':' || ask_row.position::text || ':' || ask_row.question_text)
  from app.context_request_asks as ask_row where ask_row.request_id = (pg_temp.res('q-company') ->> 'requestId')::uuid),
  array['member_question:1:Why did the last two senior hires leave' || pg_catalog.chr(10) || 'within a year?'],
  'it holds one member question with the text as written');
select is(pg_temp.event_count((pg_temp.res('q-company') ->> 'requestId')::uuid), 1, 'it wrote one event');
select is((select event_row.payload_json::text like '%senior hires%' or event_row.idempotency_key like '%senior%'
  from app.outbox_events as event_row where event_row.aggregate_id = (pg_temp.res('q-company') ->> 'requestId')::uuid), false,
  'and the event carries no text');
select is((select audit_row.actor_kind::text || ':' || (audit_row.member_id = pg_temp.c(11))::text || ':'
    || audit_row.resource_type || ':' || (audit_row.resource_id = (pg_temp.res('q-company') ->> 'requestId')::uuid)::text
  from app.audit_events as audit_row where audit_row.action = 'context_request.queued' and audit_row.after_json ->> 'kind' = 'follow_up'
    and audit_row.after_json ->> 'roleId' is null), 'member:true:context_request:true', 'one Member audit row names the request');
select is((select pg_temp.keys_of(audit_row.after_json) from app.audit_events as audit_row
  where audit_row.action = 'context_request.queued' and audit_row.after_json ->> 'kind' = 'follow_up'
    and audit_row.after_json ->> 'roleId' is null), array['companyId', 'kind', 'roleId'], 'it holds the Company, Role and kind');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.after_json::text like '%senior hires%' or audit_row.before_json::text like '%senior hires%'), 0,
  'no audit row holds the text');
select is(pg_temp.res('q-company-again'), pg_catalog.jsonb_build_object('outcome', 'already_open', 'requestId', pg_temp.res('q-company') -> 'requestId'),
  'a second question while one is open answers already_open with it');
select is((select pg_catalog.count(*)::integer from app.context_request_asks where ask_code = 'member_question'
  and request_id = (pg_temp.res('q-company') ->> 'requestId')::uuid), 1, 'and stores nothing');
select is(pg_temp.requests_of(21, null, 'brain_build') || ':' || pg_temp.requests_of(21, null, 'member'), '1:1',
  'the Company has an open gap follow-up and an open question together');
select is(pg_temp.res('q-role') ->> 'outcome', 'queued', 'a Role question of 500 characters is queued');
select is((select ask_row.question_text from app.context_request_asks as ask_row
  where ask_row.request_id = (pg_temp.res('q-role') ->> 'requestId')::uuid), pg_catalog.repeat('r', 500), 'with all its text');
select is((select request_row.role_id from app.context_requests as request_row
  where request_row.id = (pg_temp.res('q-role') ->> 'requestId')::uuid), pg_temp.c(51), 'for the Role');
select is(pg_temp.res('q-role-again') ->> 'outcome', 'already_open', 'a Role has one open question as well');
select is((select pg_catalog.count(*)::integer from app.context_request_asks where ask_code <> 'member_question'
  and question_text is not null), 0, 'no catalogue ask holds text');
reset role;

-- The status read.
set local role provena_web;
select pg_temp.keep('s-revoked', pg_temp.status(21, null, 12, 2));
select pg_temp.keep('s-null', pg_temp.status(null));
select pg_temp.keep('s-unknown', pg_temp.status(999));
select pg_temp.keep('s-other-role', pg_temp.status(21, 55));
select pg_temp.keep('s-company', pg_temp.status(21));
select pg_temp.keep('s-role', pg_temp.status(21, 51));
select pg_temp.keep('s-archived', pg_temp.status(21, 52));
select pg_temp.keep('s-beta', pg_temp.status(22));
reset role;
set local role provena_migrator;
select is(pg_temp.res('s-revoked'), '{"outcome":"actor_forbidden"}'::jsonb, 'a revoked Member cannot read the status');
select is(pg_temp.res('s-null'), '{"outcome":"invalid_request"}'::jsonb, 'a missing Company is invalid');
select is(pg_temp.res('s-unknown'), '{"outcome":"not_found"}'::jsonb, 'an unknown Company is not found');
select is(pg_temp.res('s-other-role'), '{"outcome":"not_found"}'::jsonb, 'another Company''s Role is not found');
select is(pg_temp.keys_of(pg_temp.res('s-company')), array['memberQuestions', 'outcome', 'state'], 'the status holds the state and the questions');
select is(pg_temp.keys_of(pg_temp.res('s-company') -> 'state'), pg_temp.keys_of(pg_temp.res('plan-newer') -> 'state'),
  'the state has the same keys as the plan''s');
select is(pg_temp.res('s-company') #> '{state,openMemberQuestionId}', pg_temp.res('q-company') -> 'requestId', 'the state names the open question');
select is(pg_temp.res('s-company') #> '{state,openGapFollowUpId}', pg_temp.res('f-queued') -> 'requestId', 'and the open gap follow-up');
select is(pg_temp.res('s-company') #>> '{state,versionNumber}', '3', 'the status reads the Brain''s current version');
select is(pg_temp.keys_of(pg_temp.res('s-company') #> '{memberQuestions,0}'),
  array['answeredItemCount', 'askId', 'askedByMemberId', 'lastOutcome', 'lastReportedAt', 'questionText', 'queuedAt', 'requestId', 'status'],
  'a question holds exactly its documented keys');
select is(pg_temp.res('s-company') #> '{memberQuestions,0,questionText}',
  pg_catalog.to_jsonb('Why did the last two senior hires leave' || pg_catalog.chr(10) || 'within a year?'),
  'the Member reads the text');
select is(pg_temp.res('s-company') #>> '{memberQuestions,0,status}', 'queued', 'and its status');
select is(pg_temp.res('s-company') #> '{memberQuestions,0,askedByMemberId}', pg_catalog.to_jsonb(pg_temp.c(11)::text), 'and who asked');
select is(pg_temp.res('s-company') #> '{memberQuestions,0,answeredItemCount}', '0'::jsonb, 'nothing has answered it');
select is(pg_temp.res('s-company') #> '{memberQuestions,0,lastOutcome}', 'null'::jsonb, 'and no connection has reported on it');
select is(pg_catalog.jsonb_array_length(pg_temp.res('s-company') -> 'memberQuestions'), 1, 'the Company''s list holds its one question, not the Role''s');
select is(pg_temp.res('s-role') #>> '{memberQuestions,0,requestId}', pg_temp.res('q-role') ->> 'requestId', 'the Role''s status lists the Role''s question');
select is(pg_temp.res('s-role') #>> '{state,scope}', 'role', 'for the Role''s scope');
select is(pg_temp.res('s-archived') ->> 'outcome', 'loaded', 'an archived Role''s history still reads');
select is(pg_temp.res('s-beta') #> '{state,hasActiveConnection}', 'false'::jsonb, 'a Company with no connection says so in the status');
select is(pg_temp.res('s-beta') -> 'memberQuestions', '[]'::jsonb, 'and has no question');
reset role;

-- The open-ask read for a connection now carries a question and the item that answers it.
set local role provena_worker;
select pg_temp.keep('open-31', private.load_open_context_asks(pg_temp.c(31), pg_temp.c(21)));
select pg_temp.keep('open-32', private.load_open_context_asks(pg_temp.c(32), pg_temp.c(21)));
reset role;
set local role provena_migrator;
select is((select pg_temp.keys_of(element) from pg_catalog.jsonb_array_elements(pg_temp.res('open-31') -> 'asks') as listed(element)
  where element ->> 'askCode' = 'member_question' limit 1),
  array['askCode', 'askId', 'expiresAt', 'fulfilledAt', 'questionText', 'requestId', 'requestKind', 'requestStatus', 'roleId',
    'roleReference', 'roleTitle'], 'an ask holds the documented keys, with the question text');
select is((select element ->> 'questionText' from pg_catalog.jsonb_array_elements(pg_temp.res('open-31') -> 'asks') as listed(element)
  where element ->> 'requestId' = pg_temp.res('q-company') ->> 'requestId'),
  'Why did the last two senior hires leave' || pg_catalog.chr(10) || 'within a year?', 'the connection is shown the question text');
select is((select element ->> 'requestKind' from pg_catalog.jsonb_array_elements(pg_temp.res('open-31') -> 'asks') as listed(element)
  where element ->> 'requestId' = pg_temp.res('q-company') ->> 'requestId'), 'follow_up', 'as a follow-up');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.res('open-31') -> 'asks') as listed(element)
  where element ->> 'askCode' <> 'member_question' and element -> 'questionText' <> 'null'::jsonb), 0,
  'a catalogue ask carries a null text');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.res('open-31') -> 'asks') as listed(element)
  where element ->> 'requestId' = pg_temp.res('f-queued') ->> 'requestId'), 2,
  'the connection also sees the two asks of the build''s follow-up');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.res('open-31') -> 'asks') as listed(element)
  where element ->> 'askCode' = 'member_question'), 2, 'and both questions, the Company''s and the Role''s');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.res('open-32') -> 'asks') as listed(element)
  where element ->> 'askCode' = 'member_question'), 2, 'the other connection of the Company is shown them too');
reset role;

-- A note answers the question: it is linked to the ask, and the status read counts it.
set local role provena_migrator;
select ask_row.id as question_ask
from app.context_request_asks as ask_row where ask_row.request_id = (select (v ->> 'requestId')::uuid from r where name = 'q-company')
\gset
reset role;
set local role provena_worker;
select pg_temp.keep('note', private.accept_context_item_part(pg_temp.c(31), pg_temp.c(21), :'question_ask'::uuid, null,
  'note', 'slack', 'Slack · Hiring', 'Why the two hires left', null, null, null, 1, 1,
  'Both left for larger teams in the first year.', pg_temp.c(7001)::text, pg_temp.c(900)));
select pg_temp.keep('result', private.record_context_ask_results(pg_temp.c(31), pg_temp.c(21),
  (select (v ->> 'requestId')::uuid from r where name = 'q-company'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'question_ask'::uuid, 'outcome', 'found')),
  pg_temp.c(900)));
select pg_temp.keep('open-31-after', private.load_open_context_asks(pg_temp.c(31), pg_temp.c(21)));
select pg_temp.keep('open-32-after', private.load_open_context_asks(pg_temp.c(32), pg_temp.c(21)));
reset role;
set local role provena_web;
select pg_temp.keep('s-company-after', pg_temp.status(21));
reset role;
set local role provena_migrator;
select is(pg_temp.res('note') ->> 'outcome', 'accepted', 'a note sent for the question is accepted');
select is(pg_temp.res('note') ->> 'askStatus', 'linked', 'and linked to its ask');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.ask_id = :'question_ask'::uuid and item_row.ask_linked and item_row.kind = 'note'
    and item_row.status = 'complete'), 1, 'the stored item is a complete note linked to the ask');
select is(pg_temp.res('result') ->> 'outcome', 'recorded', 'the connection reports on the question');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.res('open-31-after') -> 'asks') as listed(element)
  where element ->> 'askCode' = 'member_question'), 1, 'the question is no longer open for the connection that reported');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.res('open-32-after') -> 'asks') as listed(element)
  where element ->> 'askCode' = 'member_question'), 2, 'but still open for the other connection');
select is(pg_temp.res('s-company-after') #>> '{memberQuestions,0,answeredItemCount}', '1', 'the status counts the answering item');
select is(pg_temp.res('s-company-after') #>> '{memberQuestions,0,lastOutcome}', 'found', 'with the connection''s outcome');
select ok(pg_temp.res('s-company-after') #> '{memberQuestions,0,lastReportedAt}' <> 'null'::jsonb, 'and when it was reported');
select is(pg_temp.res('s-company-after') #>> '{memberQuestions,0,status}', 'fulfilled',
  'the only ask of the question has a result, so the question is fulfilled');
select is(pg_temp.res('s-company-after') #> '{state,openMemberQuestionId}', 'null'::jsonb, 'and no longer open');
reset role;

-- A question is expired by time in the status read, and a new one can follow.
set local role provena_migrator;
update app.context_requests set queued_at = pg_catalog.statement_timestamp() - interval '15 days',
  expires_at = pg_catalog.statement_timestamp() - interval '15 days' + interval '14 days'
where id = (select (v ->> 'requestId')::uuid from r where name = 'q-role');
reset role;
set local role provena_web;
select pg_temp.keep('s-role-late', pg_temp.status(21, 51));
select pg_temp.keep('q-role-late', pg_temp.question('A question after the first one lapsed', 21, 51));
reset role;
set local role provena_migrator;
select is(pg_temp.res('s-role-late') #>> '{memberQuestions,0,status}', 'expired', 'an open question past its window reads expired though nothing recorded it');
select is(pg_temp.res('s-role-late') #> '{state,openMemberQuestionId}', 'null'::jsonb, 'and is no longer the open one');
select is(pg_temp.res('q-role-late') ->> 'outcome', 'queued', 'a new question is queued once the old one lapsed');
select is((select request_row.status from app.context_requests as request_row
  where request_row.id = (pg_temp.res('q-role') ->> 'requestId')::uuid), 'expired', 'and the lapsed one was recorded as expired');
reset role;

-- Retention clears question text 90 days after queueing, and only then.
set local role provena_migrator;
select pg_temp.mkquestion(1, 100, 'The oldest question of the fixture.');
select pg_temp.mkquestion(2, 91, 'A question just past ninety days.');
select pg_temp.mkquestion(3, 89, 'A question just inside ninety days.');
reset role;
set local role provena_worker;
select pg_temp.keep('sweep-1', pg_temp.sweep(1));
reset role;
set local role provena_migrator;
select is(pg_temp.res('sweep-1') -> 'questionTextCount', '1'::jsonb, 'a limit of one clears one question');
select is(pg_temp.res('sweep-1') -> 'hasMore', 'true'::jsonb, 'and says more is waiting');
select is((select ask_row.question_text is null and ask_row.question_cleared_at is not null
  from app.context_request_asks as ask_row where ask_row.id = pg_temp.c(3101)), true, 'the oldest text is cleared and the time recorded');
select is((select ask_row.question_text from app.context_request_asks as ask_row where ask_row.id = pg_temp.c(3102)),
  'A question just past ninety days.', 'the next is kept until the next call');
reset role;
set local role provena_worker;
select pg_temp.keep('sweep-2', pg_temp.sweep(100));
select pg_temp.keep('sweep-3', pg_temp.sweep(100));
reset role;
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('sweep-2')),
  array['authorizationRequestCount', 'callCount', 'hasMore', 'idempotencyRecordCount', 'outcome', 'questionTextCount',
    'receivingItemCount', 'refusalCount'], 'the sweep answer holds counts and a flag');
select is(pg_temp.res('sweep-2') -> 'questionTextCount', '1'::jsonb, 'the rest of the old text is cleared on the next call');
select is(pg_temp.res('sweep-3') -> 'questionTextCount', '0'::jsonb, 'and a third call finds nothing');
select is(pg_temp.res('sweep-3') -> 'hasMore', 'false'::jsonb, 'with nothing left');
select is((select ask_row.question_text from app.context_request_asks as ask_row where ask_row.id = pg_temp.c(3103)),
  'A question just inside ninety days.', 'a question inside 90 days keeps its text');
select is((select pg_catalog.count(*)::integer from app.context_request_asks as ask_row
  where ask_row.ask_code = 'member_question' and ask_row.question_text is not null), 4,
  'four questions keep their text: two fresh, the Role''s lapsed one and the one inside 90 days');
select is((select pg_catalog.count(*)::integer from app.context_request_asks as ask_row
  where ask_row.question_cleared_at is not null and ask_row.question_text is null and ask_row.ask_code = 'member_question'), 2,
  'two are cleared');
select is((select pg_catalog.count(*)::integer from app.context_requests as request_row
  where request_row.id in (pg_temp.c(3001), pg_temp.c(3002), pg_temp.c(3003))), 3, 'clearing the text keeps the requests');
select is((select pg_catalog.count(*)::integer from app.context_request_asks as ask_row
  where ask_row.id in (pg_temp.c(3101), pg_temp.c(3102), pg_temp.c(3103))), 3, 'and the asks');
reset role;
set local role provena_web;
select pg_temp.keep('s-cleared', pg_temp.status(21));
reset role;
set local role provena_migrator;
select is((select element -> 'questionText' from pg_catalog.jsonb_array_elements(pg_temp.res('s-cleared') -> 'memberQuestions') as listed(element)
  where element ->> 'requestId' = pg_temp.c(3001)::text), 'null'::jsonb, 'the status read shows a cleared question without text');
select is((select element ->> 'questionText' from pg_catalog.jsonb_array_elements(pg_temp.res('s-cleared') -> 'memberQuestions') as listed(element)
  where element ->> 'requestId' = pg_temp.c(3003)::text), 'A question just inside ninety days.', 'and a kept one with it');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_request_asks set question_text = 'Back again' where id = %L$sql$, pg_temp.c(3101))),
  'context_request_asks_question', 'cleared text cannot come back');
reset role;

-- Which requests end an earlier answer window. Role 56: a refresh and a Member question are both fulfilled, then a
-- second refresh is queued. Role 58: an open gap follow-up. Role 59: an open Member question. Role 60: a fulfilled
-- role_initial and then a gap follow-up.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.c(56), pg_temp.c(21), 'Acme Window Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(58), pg_temp.c(21), 'Acme Gap Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(59), pg_temp.c(21), 'Acme Question Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(60), pg_temp.c(21), 'Acme Initial Role', 'active', 'UTC', pg_temp.c(11));
select pg_temp.mkbuild(62, 21, 58, 'published', 1, array['must_have'], true);
select pg_temp.mkbuild(61, 21, 60, 'published', 1, array['must_have'], true);
select (private.queue_context_request(pg_temp.c(21), pg_temp.c(56), 'refresh', 'member', pg_temp.c(11), pg_temp.c(900))
  ->> 'requestId')::uuid as refresh_one
\gset
select private.record_context_ask_results(pg_temp.c(31), pg_temp.c(21), :'refresh_one'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('askId', ask_row.id, 'outcome', 'nothing_found'))
   from app.context_request_asks as ask_row where ask_row.request_id = :'refresh_one'::uuid), pg_temp.c(900)) as done_one
\gset
select (private.queue_context_request(pg_temp.c(21), pg_temp.c(60), 'role_initial', 'client_connect', null, pg_temp.c(900))
  ->> 'requestId')::uuid as initial_sixty
\gset
select private.record_context_ask_results(pg_temp.c(31), pg_temp.c(21), :'initial_sixty'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('askId', ask_row.id, 'outcome', 'nothing_found'))
   from app.context_request_asks as ask_row where ask_row.request_id = :'initial_sixty'::uuid), pg_temp.c(900)) as done_sixty
\gset
reset role;
set local role provena_web;
select pg_temp.keep('w-question-56', pg_temp.question('Why did the last two hires leave?', 21, 56));
select pg_temp.keep('w-question-59', pg_temp.question('Who are the main competitors?', 21, 59));
reset role;
set local role provena_migrator;
select ask_row.id as window_question_ask from app.context_request_asks as ask_row
where ask_row.request_id = (select (v ->> 'requestId')::uuid from r where name = 'w-question-56')
\gset
select private.record_context_ask_results(pg_temp.c(31), pg_temp.c(21),
  (select (v ->> 'requestId')::uuid from r where name = 'w-question-56'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('askId', :'window_question_ask'::uuid, 'outcome', 'found')),
  pg_temp.c(900)) as done_question
\gset
select is((select request_row.status from app.context_requests as request_row
  where request_row.id = (select (v ->> 'requestId')::uuid from r where name = 'w-question-56')), 'fulfilled',
  'the Member question is fulfilled by one connection');
select is((select request_row.status from app.context_requests as request_row where request_row.id = :'refresh_one'::uuid),
  'fulfilled', 'and so is the first refresh');
select pg_temp.keep('refresh-two', private.queue_context_request(pg_temp.c(21), pg_temp.c(56), 'refresh', 'member',
  pg_temp.c(11), pg_temp.c(900)));
select is(pg_temp.res('refresh-two') ->> 'outcome', 'queued', 'a second refresh is queued once nothing is open');
select isnt((select request_row.superseded_at from app.context_requests as request_row where request_row.id = :'refresh_one'::uuid),
  null, 'it ends the answer window of the first refresh');
select is((select request_row.superseded_at from app.context_requests as request_row
  where request_row.id = (select (v ->> 'requestId')::uuid from r where name = 'w-question-56')), null,
  'but not the window of a fulfilled Member question');
select is((select pg_catalog.count(*)::integer from private.open_context_asks_for_connection(pg_temp.c(32), pg_temp.c(21)) as open_ask
  where open_ask.request_id = (select (v ->> 'requestId')::uuid from r where name = 'w-question-56')), 1,
  'another connection can still answer the question');
select is((select pg_catalog.count(*)::integer from private.open_context_asks_for_connection(pg_temp.c(32), pg_temp.c(21)) as open_ask
  where open_ask.request_id = :'refresh_one'::uuid), 0, 'and no longer sees the first refresh''s asks');
select is((select pg_catalog.count(*)::integer from private.open_context_asks_for_connection(pg_temp.c(32), pg_temp.c(21)) as open_ask
  where open_ask.request_id = (pg_temp.res('refresh-two') ->> 'requestId')::uuid), 9, 'only the second refresh''s asks');
-- A role_initial ends the window of a fulfilled request too, and the question of a Role stays.
select pg_temp.keep('initial-fifty-six', private.queue_context_request(pg_temp.c(21), pg_temp.c(56), 'role_initial',
  'client_connect', null, pg_temp.c(900)));
select is(pg_temp.res('initial-fifty-six') ->> 'outcome', 'queued', 'a role_initial is queued for the Role');
select is((select request_row.superseded_at from app.context_requests as request_row
  where request_row.id = (select (v ->> 'requestId')::uuid from r where name = 'w-question-56')), null,
  'and the Member question is still not superseded');
reset role;

-- A gap follow-up ends no earlier window, so codes that no section raises are still asked of a connection that never synced.
set local role provena_worker;
select pg_temp.keep('f-sixty', pg_temp.follow_up(61, array['role_job_description']));
select pg_temp.keep('f-fifty-eight', pg_temp.follow_up(62, array['role_job_description', 'role_location_setup']));
reset role;
set local role provena_migrator;
select is(pg_temp.res('f-sixty') ->> 'outcome', 'queued', 'a gap follow-up is queued for a Role with a fulfilled role_initial');
select is((select request_row.status || ':' || coalesce(request_row.superseded_at::text, 'open')
  from app.context_requests as request_row where request_row.id = :'initial_sixty'::uuid), 'fulfilled:open',
  'it leaves that request answerable');
select is((select pg_catalog.count(*)::integer from private.open_context_asks_for_connection(pg_temp.c(32), pg_temp.c(21)) as open_ask
  where open_ask.role_id = pg_temp.c(60)), 10,
  'so another connection is shown the request''s nine asks and the follow-up''s one');
select is((select pg_catalog.count(*)::integer from app.context_requests as request_row
  where request_row.superseded_at is not null and request_row.kind = 'follow_up'), 0, 'no follow-up has a superseded request');

-- A refresh waits for an open gap follow-up, but not for an open Member question.
select pg_temp.keep('refresh-blocked', private.queue_context_request(pg_temp.c(21), pg_temp.c(58), 'refresh', 'member',
  pg_temp.c(11), pg_temp.c(900)));
select pg_temp.keep('refresh-free', private.queue_context_request(pg_temp.c(21), pg_temp.c(59), 'refresh', 'member',
  pg_temp.c(11), pg_temp.c(900)));
select is(pg_temp.res('refresh-blocked') ->> 'outcome', 'already_open', 'a refresh answers already_open while a gap follow-up is open');
select is(pg_temp.res('refresh-blocked') ->> 'requestId', pg_temp.res('f-fifty-eight') ->> 'requestId', 'with that follow-up');
select is(pg_temp.res('refresh-blocked') ->> 'kind', 'follow_up', 'whose kind it names');
select is(pg_temp.res('refresh-free') ->> 'outcome', 'queued', 'an open Member question does not stop a refresh');
select is((select pg_catalog.count(*)::integer from app.context_requests as request_row
  where request_row.role_id = pg_temp.c(58) and request_row.kind = 'refresh'), 0, 'the blocked refresh wrote nothing');

-- Hidden characters, contact details and links never reach the ask table or the door.
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'con' || pg_catalog.chr(8203) || 'nector')), 'context_request_asks_question_text_check', 'a zero-width space is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'ask' || pg_catalog.chr(65279))), 'context_request_asks_question_text_check', 'a byte-order mark is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'ask' || pg_catalog.chr(8238) || 'text')), 'context_request_asks_question_text_check', 'a bidi override is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'con' || pg_catalog.chr(847) || 'nector')), 'context_request_asks_question_text_check', 'a combining grapheme joiner is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'con' || pg_catalog.chr(65039) || 'nector')), 'context_request_asks_question_text_check', 'a variation selector is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'con' || pg_catalog.chr(917760) || 'nector')), 'context_request_asks_question_text_check', 'a supplementary variation selector is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'ask about hires ' || pg_catalog.chr(917569))), 'context_request_asks_question_text_check', 'a tag character is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, %L)$sql$, :'company_request'::uuid, pg_temp.c(21),
  'Did they hire ' || pg_catalog.chr(128512) || ' 12 people in 2024?')), 'none', 'ordinary text with a short number is accepted');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, 'Does ada@example.com still work there?')$sql$,
  :'company_request'::uuid, pg_temp.c(21))), 'context_request_asks_question_text_check', 'an email address is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, 'Call them on +44 20 7946 0958 please')$sql$,
  :'company_request'::uuid, pg_temp.c(21))), 'context_request_asks_question_text_check', 'a phone-like run of digits is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, 'See https://example.com/offer for details')$sql$,
  :'company_request'::uuid, pg_temp.c(21))), 'context_request_asks_question_text_check', 'a link is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_request_asks (request_id, company_id, ask_code, position,
    question_text) values (%L, %L, 'member_question', 21, 'Read www.example.com first')$sql$,
  :'company_request'::uuid, pg_temp.c(21))), 'context_request_asks_question_text_check', 'and so is a www address');
reset role;
set local role provena_web;
select pg_temp.keep('x-zero', pg_temp.question('con' || pg_catalog.chr(8203) || 'nector', 21, 60));
select pg_temp.keep('x-tag', pg_temp.question('hires ' || pg_catalog.chr(917569), 21, 60));
select pg_temp.keep('x-joiner', pg_temp.question('con' || pg_catalog.chr(847) || 'nector', 21, 60));
select pg_temp.keep('x-selector', pg_temp.question('con' || pg_catalog.chr(65039) || 'nector', 21, 60));
select pg_temp.keep('x-supplementary', pg_temp.question('con' || pg_catalog.chr(917760) || 'nector', 21, 60));
select pg_temp.keep('x-email', pg_temp.question('Does ada@example.com still work there?', 21, 60));
select pg_temp.keep('x-phone', pg_temp.question('Is 5551234567 their direct line?', 21, 60));
select pg_temp.keep('x-link', pg_temp.question('See https://example.com for details', 21, 60));
reset role;
set local role provena_migrator;
select is((select pg_catalog.array_agg(name order by name) from r where name like 'x-%' and v = '{"outcome":"invalid_request"}'::jsonb),
  array['x-email', 'x-joiner', 'x-link', 'x-phone', 'x-selector', 'x-supplementary', 'x-tag', 'x-zero'],
  'the door refuses all eight as invalid requests');
select is((select pg_catalog.count(*)::integer from app.context_request_asks as ask_row
  join app.context_requests as request_row on request_row.id = ask_row.request_id
  where request_row.role_id = pg_temp.c(60) and ask_row.ask_code = 'member_question'), 0, 'and stores nothing');
reset role;

select * from finish();
rollback;
