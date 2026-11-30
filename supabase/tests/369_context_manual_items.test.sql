-- Manual context items: the table that records the import, the redaction shape, the Member doors that
-- add and remove an item, the shared writer, and the worker door that mirrors job descriptions and
-- intake transcripts.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36900000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.sha(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(value, 'UTF8')), 'hex');
$fn$;

-- One statement run and rolled back. The result is the violated constraint, the SQLSTATE when none is
-- named, or 'none' when it was accepted.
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
create function pg_temp.id_of(p_name text) returns uuid language sql stable as $fn$
  select (v->>'itemId')::uuid from r where name = p_name;
$fn$;
create function pg_temp.keys_of(p_value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate pg_catalog."C") from pg_catalog.jsonb_object_keys(p_value) k;
$fn$;

-- The Member add door as a Member, with defaults for everything a case does not vary. Each case has
-- its own idempotency key, c(1000 + n).
create function pg_temp.add(p_content text, p_n integer, p_company uuid default pg_temp.c(21),
  p_role uuid default null, p_kind text default 'note', p_group text default 'member_paste',
  p_title text default 'Manual note', p_actor uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1))
returns jsonb language sql as $fn$
  select private.add_member_context_item(p_actor, p_auth, p_company, p_role, p_kind, p_group, p_title,
    p_content, pg_temp.c(1000 + p_n), pg_temp.c(900));
$fn$;
create function pg_temp.rem(p_item uuid, p_actor uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1))
returns jsonb language sql as $fn$
  select private.remove_member_context_item(p_actor, p_auth, p_item, pg_temp.c(901));
$fn$;
create function pg_temp.import(p_limit integer) returns jsonb language sql as $fn$
  select private.import_role_inputs_as_context(p_limit, pg_temp.c(902));
$fn$;
-- The accept door as the worker, to prove a Member item and a connector item share one dedupe.
create function pg_temp.sub(p_content text, p_idem text, p_company uuid default pg_temp.c(21),
  p_key text default null, p_idx integer default 1, p_count integer default 1) returns jsonb language sql as $fn$
  select private.accept_context_item_part(pg_temp.c(301), p_company, null, null, 'note', 'slack', 'Slack · Hiring',
    'Connector note', null, null, p_key, p_idx, p_count, p_content, p_idem, pg_temp.c(903));
$fn$;

-- What the doors write, as counts, so a refusal can be shown to have written nothing.
create function pg_temp.counts() returns text language sql stable security definer as $fn$
  select (select pg_catalog.count(*) from app.context_items) || ':'
    || (select pg_catalog.count(*) from app.context_item_segments) || ':'
    || (select pg_catalog.count(*) from app.outbox_events where event_type like 'provena/context-item.%') || ':'
    || (select pg_catalog.count(*) from app.audit_events where action like 'context_item.%') || ':'
    || (select pg_catalog.count(*) from app.idempotency_records where scope = 'context_item.member_add') || ':'
    || (select pg_catalog.count(*) from app.context_item_imports);
$fn$;
-- A digest of every row of the three source tables, to prove the import never writes them.
create function pg_temp.source_digest() returns text language sql stable security definer as $fn$
  select pg_catalog.md5(
    coalesce((select pg_catalog.string_agg(row_text.t, '|' order by row_text.id)
      from (select version_row::text as t, version_row.id from app.job_description_versions as version_row) row_text), '')
    || '#' || coalesce((select pg_catalog.string_agg(row_text.t, '|' order by row_text.id)
      from (select transcript_row::text as t, transcript_row.id from app.intake_transcripts as transcript_row) row_text), '')
    || '#' || coalesce((select pg_catalog.string_agg(row_text.t, '|' order by row_text.id)
      from (select line_row::text as t, line_row.id from app.transcript_lines as line_row) row_text), ''));
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129171833'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the manual items revision is additive and keeps the runtime floor');

select has_function('private', 'store_member_context_item',
  array['uuid','uuid','uuid','text','text','text','text','date','text','uuid'], 'the shared writer exists');
select has_function('private', 'add_member_context_item',
  array['uuid','uuid','uuid','uuid','text','text','text','text','uuid','uuid'], 'the Member add door exists');
select has_function('private', 'remove_member_context_item', array['uuid','uuid','uuid','uuid'],
  'the Member removal door exists');
select has_function('private', 'role_inputs_to_import', array['integer'], 'the import read exists');
select has_function('private', 'import_role_inputs_as_context', array['integer','uuid'],
  'the import door exists');

select ok(pg_catalog.has_function_privilege('provena_web',
    'private.add_member_context_item(uuid,uuid,uuid,uuid,text,text,text,text,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.remove_member_context_item(uuid,uuid,uuid,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.add_member_context_item(uuid,uuid,uuid,uuid,text,text,text,text,uuid,uuid)'),
      ('private.remove_member_context_item(uuid,uuid,uuid,uuid)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the web runtime can call the two Member doors');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.import_role_inputs_as_context(integer,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, 'private.import_role_inputs_as_context(integer,uuid)', 'EXECUTE')),
  'only the worker runtime can call the import door');
select ok(not exists(
  select 1 from (values
    ('private.store_member_context_item(uuid,uuid,uuid,text,text,text,text,date,text,uuid)'),
    ('private.role_inputs_to_import(integer)')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role can call the shared writer or the import read');
select is((select pg_catalog.array_agg(proc.proname::text || ':' || proc.provolatile::text || ':' || proc.prosecdef::text
    || ':' || (proc.proconfig = array['search_path=""'])::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.store_member_context_item(uuid,uuid,uuid,text,text,text,text,date,text,uuid)'::regprocedure,
    'private.add_member_context_item(uuid,uuid,uuid,uuid,text,text,text,text,uuid,uuid)'::regprocedure,
    'private.remove_member_context_item(uuid,uuid,uuid,uuid)'::regprocedure,
    'private.role_inputs_to_import(integer)'::regprocedure,
    'private.import_role_inputs_as_context(integer,uuid)'::regprocedure])),
  array['add_member_context_item:v:true:true', 'import_role_inputs_as_context:v:true:true',
    'remove_member_context_item:v:true:true', 'role_inputs_to_import:s:true:true',
    'store_member_context_item:v:true:true'],
  'every function is security definer with an empty search path, the read stable and the writers volatile');

select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.context_item_imports'::regclass), 'row-level security is on for the import table');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = 'app.context_item_imports'::regclass
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no privilege on the import table');
select is((select pg_catalog.array_agg(polname::text) from pg_catalog.pg_policy
  where polrelid = 'app.context_item_imports'::regclass),
  array['backup_select'], 'only the backup read policy exists on the import table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.context_item_imports', 'select'),
  'the backup role can read the import table');
select is((select pg_catalog.array_agg(attribute.attname::text || ':' || pg_catalog.format_type(attribute.atttypid, attribute.atttypmod)
    || ':' || attribute.attnotnull::text order by attribute.attname collate pg_catalog."C")
  from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'app.context_item_imports'::regclass and attribute.attnum > 0 and not attribute.attisdropped),
  array['company_id:uuid:true', 'correlation_id:uuid:true', 'imported_at:timestamp with time zone:true',
    'item_id:uuid:false', 'outcome:text:true', 'role_id:uuid:true', 'source_id:uuid:true', 'source_table:text:true'],
  'an import row holds only ids, the outcome and times, with no column that could hold text');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row where constraint_row.conrelid = 'app.context_item_imports'::regclass),
  array['context_item_imports_item_check', 'context_item_imports_item_fkey', 'context_item_imports_outcome_check',
    'context_item_imports_pkey', 'context_item_imports_role_fkey', 'context_item_imports_source_table_check'],
  'the import table has its named key, foreign keys and checks, and none to the source tables');
select is((select pg_catalog.array_agg(attribute.attname::text order by key_position.ordinality)
  from pg_catalog.pg_constraint as constraint_row
  cross join lateral pg_catalog.unnest(constraint_row.conkey) with ordinality as key_position(attnum, ordinality)
  join pg_catalog.pg_attribute as attribute
    on attribute.attrelid = constraint_row.conrelid and attribute.attnum = key_position.attnum
  where constraint_row.conname = 'context_item_imports_pkey'),
  array['source_table', 'source_id'], 'a source is keyed by its table and id');
select is((select pg_catalog.array_agg(index_row.indexname::text order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row where index_row.schemaname = 'app'
    and index_row.tablename = 'context_item_imports'),
  array['context_item_imports_item_idx', 'context_item_imports_pkey', 'context_item_imports_role_idx'],
  'the import table has its two indexes');
select is((select attribute.attnotnull from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'app.context_item_segments'::regclass and attribute.attname = 'text'),
  false, 'segment text can be null once an item is redacted');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.context_item_segments'::regclass
    and constraint_row.conname = 'context_item_segments_text_check'),
  'CHECK (((text IS NULL) OR ((char_length(text) >= 1) AND (char_length(text) <= 10000))))',
  'segment text is still one to 10000 characters when it is set');

-- Fixtures: three Members (one revoked), four Companies (one archived, one with no connection), Roles in
-- every state and the assistant client.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2)), (pg_temp.c(3));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'manual-owner@example.test', 'Manual Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'manual-revoked@example.test', 'Manual Revoked'),
  (pg_temp.c(13), pg_temp.c(3), 'manual-second@example.test', 'Manual Second');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Manual', 'acme-manual', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Manual', 'beta-manual', 'UTC', pg_temp.c(11)),
  (pg_temp.c(24), 'Delta Manual', 'delta-manual', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived Manual', 'gamma-archived-manual', 'UTC', 'archived', pg_catalog.now(),
  pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Active Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(52), pg_temp.c(21), 'Acme Paused Role', 'paused', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(21), 'Acme Archived Role', 'archived', 'UTC', pg_catalog.now(), pg_temp.c(11)),
  (pg_temp.c(54), pg_temp.c(22), 'Beta Draft Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(55), pg_temp.c(23), 'Gamma Role', 'active', 'UTC', null, pg_temp.c(11));
-- connector:begin
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://manual.example.test/meta', 'cimd', 'Manual Client',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.hash('client-101'), pg_catalog.now());
insert into app.client_connect_invitations (id, company_id, contact_email, token_hash, status,
  opened_at, accepted_at, created_by_member_id, correlation_id)
values (pg_temp.c(301), pg_temp.c(21), 'connector-contact@example.test', pg_temp.hash('invite-301'), 'accepted',
  pg_catalog.now(), pg_catalog.now(), pg_temp.c(11), pg_catalog.gen_random_uuid());
insert into app.client_connections (id, company_id, invitation_id, oauth_client_id, contact_email,
  contact_name, contact_title, assistant, company_domain_mismatch, correlation_id)
values (pg_temp.c(301), pg_temp.c(21), pg_temp.c(301), pg_temp.c(101), 'connector-contact@example.test',
  'Connector Contact', 'Fixture Title', 'claude', false, pg_catalog.gen_random_uuid());
insert into app.client_connection_source_grants (connection_id, source_group, granted, changed_by_kind)
select pg_temp.c(301), every_group.source_group, every_group.source_group = 'slack', 'client'
from (values ('slack'), ('google_drive'), ('gmail'), ('notion'), ('meeting_notes'), ('other_documents'))
  every_group(source_group);
-- connector:end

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

-- Constraints of the import table, by direct insert as the owner.
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('intake_transcripts', %L, %L, %L, null, 'imported', %L)$sql$,
  pg_temp.c(700), pg_temp.c(21), pg_temp.c(51), pg_temp.c(900))), 'context_item_imports_item_check',
  'an imported source must name its item');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('intake_transcripts', %L, %L, %L, %L, 'too_large', %L)$sql$,
  pg_temp.c(700), pg_temp.c(21), pg_temp.c(51), pg_temp.c(701), pg_temp.c(900))), 'context_item_imports_item_check',
  'a refused source cannot name an item');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('intake_transcripts', %L, %L, %L, null, 'unusable', %L)$sql$,
  pg_temp.c(700), pg_temp.c(21), pg_temp.c(51), pg_temp.c(900))), 'none',
  'an unusable source with no item is accepted');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('intake_transcripts', %L, %L, %L, null, 'skipped', %L)$sql$,
  pg_temp.c(700), pg_temp.c(21), pg_temp.c(51), pg_temp.c(900))), 'context_item_imports_outcome_check',
  'an unknown outcome is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('file_artifacts', %L, %L, %L, null, 'unusable', %L)$sql$,
  pg_temp.c(700), pg_temp.c(21), pg_temp.c(51), pg_temp.c(900))), 'context_item_imports_source_table_check',
  'an unknown source table is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('intake_transcripts', %L, %L, %L, null, 'unusable', %L)$sql$,
  pg_temp.c(700), pg_temp.c(22), pg_temp.c(51), pg_temp.c(900))), 'context_item_imports_role_fkey',
  'an import row cannot pair a Company with another Company''s Role');

-- Refusals of the add door. Each one writes nothing and records nothing.
set local role provena_web;
select pg_temp.keep('counts-before-refusals', pg_catalog.jsonb_build_object('c', pg_temp.counts()));
select is(pg_temp.add('Kickoff note.', 1, p_actor => pg_temp.c(12), p_auth => pg_temp.c(2)),
  '{"outcome":"actor_forbidden"}'::jsonb, 'a revoked Member is forbidden');
select is(pg_temp.add('Kickoff note.', 2, p_auth => pg_temp.c(2)), '{"outcome":"actor_forbidden"}'::jsonb,
  'an auth user that is not the Member''s is forbidden');
select is(pg_temp.add('Kickoff note.', 3, p_actor => pg_catalog.gen_random_uuid()), '{"outcome":"actor_forbidden"}'::jsonb,
  'an unknown Member is forbidden');
select is(pg_temp.add('Kickoff note.', 4, p_kind => 'chat_thread', p_actor => pg_temp.c(12), p_auth => pg_temp.c(2)),
  '{"outcome":"actor_forbidden"}'::jsonb, 'the actor is checked before the shape');
select is(pg_temp.add('Kickoff note.', 5, p_kind => 'chat_thread'), '{"outcome":"invalid_request"}'::jsonb,
  'a connector-only kind is refused');
select is(pg_temp.add('Kickoff note.', 6, p_kind => 'org_chart'), '{"outcome":"invalid_request"}'::jsonb,
  'another connector-only kind is refused');
select is(pg_temp.add('Kickoff note.', 7, p_group => 'slack'), '{"outcome":"invalid_request"}'::jsonb,
  'a client source group is refused');
select is(pg_temp.add('Kickoff note.', 8, p_group => 'role_intake'), '{"outcome":"invalid_request"}'::jsonb,
  'the import''s source group is refused');
select is(pg_temp.add('Kickoff note.', 9, p_title => ' Padded title'), '{"outcome":"invalid_request"}'::jsonb,
  'a title with leading space is refused');
select is(pg_temp.add('Kickoff note.', 10, p_title => 'Two  spaces'), '{"outcome":"invalid_request"}'::jsonb,
  'a title with a double space is refused');
select is(pg_temp.add('Kickoff note.', 11, p_title => E'Tab\there'), '{"outcome":"invalid_request"}'::jsonb,
  'a title with a control character is refused');
select is(pg_temp.add('Kickoff note.', 12, p_title => pg_catalog.repeat('t', 301)), '{"outcome":"invalid_request"}'::jsonb,
  'a title of 301 characters is refused');
select is(pg_temp.add('Kickoff note.', 13, p_title => ''), '{"outcome":"invalid_request"}'::jsonb,
  'an empty title is refused');
select is(pg_temp.add('Kickoff note.', 14, p_title => U&'\FB01rst note'), '{"outcome":"invalid_request"}'::jsonb,
  'a title that is not in NFKC form is refused');
select is(pg_temp.add('Kickoff note.', 15, p_company => null), '{"outcome":"invalid_request"}'::jsonb,
  'a missing Company is refused');
select is(pg_temp.add(null, 16), '{"outcome":"invalid_request"}'::jsonb, 'missing text is refused');
select is(private.add_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, 'note', 'member_paste',
    'Manual note', 'Kickoff note.', null, pg_temp.c(900)),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing idempotency key is refused');
select is(private.add_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, 'note', 'member_paste',
    'Manual note', 'Kickoff note.', pg_temp.c(1017), null),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing correlation id is refused');
select is(pg_temp.add('Kickoff note.', 18, p_company => pg_temp.c(99)), '{"outcome":"not_found"}'::jsonb,
  'an unknown Company is not found');
select is(pg_temp.add('Kickoff note.', 19, p_company => pg_temp.c(22), p_role => pg_temp.c(51)),
  '{"outcome":"not_found"}'::jsonb, 'a Role of another Company is not found');
select is(pg_temp.add('Kickoff note.', 20, p_role => pg_temp.c(99)), '{"outcome":"not_found"}'::jsonb,
  'an unknown Role is not found');
select is(pg_temp.add('Kickoff note.', 21, p_company => pg_temp.c(23)), '{"outcome":"company_archived"}'::jsonb,
  'an archived Company is refused');
select is(pg_temp.add('Kickoff note.', 22, p_company => pg_temp.c(23), p_role => pg_temp.c(55)),
  '{"outcome":"company_archived"}'::jsonb, 'a Role of an archived Company is refused for its Company');
select is(pg_temp.add('Kickoff note.', 23, p_role => pg_temp.c(53)), '{"outcome":"role_archived"}'::jsonb,
  'an archived Role is refused');
select is(pg_temp.add(E' \n\t ', 24), '{"outcome":"empty_content"}'::jsonb, 'whitespace-only text is refused');
select is(pg_temp.add(U&'\FEFF', 25), '{"outcome":"empty_content"}'::jsonb, 'text of only a byte-order mark is refused');
select is(pg_temp.add('', 26), '{"outcome":"empty_content"}'::jsonb, 'empty text is refused');
select is(pg_temp.add('Bell ' || pg_catalog.chr(7) || ' text', 27), '{"outcome":"invalid_text"}'::jsonb,
  'a control character in the text is refused');
select is(pg_temp.add('Escape ' || pg_catalog.chr(27) || ' text', 28), '{"outcome":"invalid_text"}'::jsonb,
  'an escape character in the text is refused');
select is(pg_temp.add('Next line ' || pg_catalog.chr(133) || ' text', 29), '{"outcome":"invalid_text"}'::jsonb,
  'a C1 control character in the text is refused');
select is(pg_temp.add(pg_catalog.repeat('a', 900001), 30), '{"outcome":"too_large"}'::jsonb,
  'text of 900001 bytes is refused');
select is(pg_temp.add(pg_catalog.repeat(E'x\n', 20001), 31, p_kind => 'meeting_transcript'),
  '{"outcome":"too_large"}'::jsonb, 'a transcript of 20001 lines is refused');
select is(pg_temp.add(pg_catalog.repeat('é', 450001), 32), '{"outcome":"too_large"}'::jsonb,
  'the limit counts bytes, so 450001 two-byte characters are refused');
select is(pg_temp.counts(), (select v->>'c' from r where name = 'counts-before-refusals'),
  'no refusal wrote an item, a segment, an event, an audit row, an idempotency record or an import');
-- A refused call leaves its key free for the corrected request.
select pg_temp.keep('key-free', pg_temp.add('Kickoff note.', 24));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'key-free'), 'added',
  'the key of a refused call is still free');

-- Adds that succeed.
set local role provena_web;
select pg_temp.keep('paste-d', pg_temp.add('A pasted kickoff summary for Delta.', 40, p_company => pg_temp.c(24)));
select pg_temp.keep('upload-a2', pg_temp.add(E'Host: Welcome everyone.\nClient: We need a platform lead.\nHost: Understood.',
  41, p_role => pg_temp.c(52), p_kind => 'meeting_transcript', p_group => 'member_upload',
  p_title => 'Kickoff call'));
select pg_temp.keep('doc-a1', pg_temp.add(E'First paragraph.\n\nSecond paragraph.\n \nThird paragraph.', 42,
  p_role => pg_temp.c(51), p_kind => 'document', p_title => 'Hiring brief'));
select pg_temp.keep('crlf', pg_temp.add(U&'\FEFF' || E'Line one\r\nLine two\rLine three', 43, p_company => pg_temp.c(22),
  p_kind => 'meeting_transcript', p_title => 'Windows export'));
select pg_temp.keep('big-bytes', pg_temp.add(pg_catalog.repeat('b', 900000), 44, p_company => pg_temp.c(22),
  p_role => pg_temp.c(54), p_kind => 'document', p_title => 'Largest allowed'));
select pg_temp.keep('big-lines', pg_temp.add(pg_catalog.repeat(E'line\n', 20000), 45, p_company => pg_temp.c(22),
  p_kind => 'meeting_transcript', p_title => 'Most lines allowed'));
select pg_temp.keep('jd-paused', pg_temp.add('The Platform Lead owns payments.', 46, p_role => pg_temp.c(52),
  p_kind => 'job_description', p_title => 'Job description'));
set local role provena_migrator;

select is((select v->>'outcome' from r where name = 'paste-d'), 'added', 'a Company with no connection and no items accepts a pasted note');
select is((select pg_temp.keys_of(v) from r where name = 'paste-d'), array['itemId', 'outboxEventId', 'outcome'],
  'an added answer holds the outcome and two ids, never text');
select is((select v->>'outcome' from r where name = 'upload-a2'), 'added', 'a paused Role accepts an uploaded transcript');
select is((select pg_catalog.array_agg(item_row.provenance || ':' || item_row.added_by_member_id::text || ':'
    || item_row.source_group || ':' || item_row.origin_label || ':' || item_row.part_count || ':' || item_row.status
    || ':' || coalesce(item_row.connection_id::text, 'none') || ':' || coalesce(item_row.role_id::text, 'none')
    || ':' || coalesce(item_row.ask_id::text, 'none') || ':' || coalesce(item_row.source_dated_on::text, 'none')
    || ':' || coalesce(item_row.item_key_hash, 'none'))
  from app.context_items as item_row where item_row.id = pg_temp.id_of('paste-d')),
  array['member:' || pg_temp.c(11)::text || ':member_paste:Member paste:1:complete:none:none:none:none:none'],
  'a pasted item is a complete Member item of one part with no connection, Role, ask, date or item key');
select is((select item_row.kind || ':' || item_row.title || ':' || item_row.company_id::text
  from app.context_items as item_row where item_row.id = pg_temp.id_of('paste-d')),
  'note:Manual note:' || pg_temp.c(24)::text, 'it keeps its kind, title and Company');
select is((select item_row.content || '|' || item_row.content_sha256 || '|' || item_row.byte_length || '|' || item_row.segment_count
  from app.context_items as item_row where item_row.id = pg_temp.id_of('paste-d')),
  'A pasted kickoff summary for Delta.|' || pg_temp.sha('A pasted kickoff summary for Delta.') || '|35|1',
  'it keeps the text, its digest, its byte length and its segment count');
select ok((select item_row.received_at = item_row.completed_at
    and item_row.receiving_expires_at = item_row.received_at + interval '24 hours'
    and item_row.refused_at is null and item_row.redacted_at is null and item_row.correlation_id = pg_temp.c(900)
  from app.context_items as item_row where item_row.id = pg_temp.id_of('paste-d')),
  'it is received and completed at once, with the usual receiving expiry and the request''s correlation id');
select is((select item_row.source_group || ':' || item_row.origin_label || ':' || item_row.kind
  from app.context_items as item_row where item_row.id = pg_temp.id_of('upload-a2')),
  'member_upload:Member upload:meeting_transcript', 'an upload carries the upload group and label');
select is((select pg_catalog.array_agg(segment_row.position || '=' || segment_row.text order by segment_row.position)
  from app.context_item_segments as segment_row where segment_row.item_id = pg_temp.id_of('upload-a2')),
  array['1=Host: Welcome everyone.', '2=Client: We need a platform lead.', '3=Host: Understood.'],
  'a transcript is split by line');
select is((select pg_catalog.array_agg(segment_row.position || '=' || segment_row.text order by segment_row.position)
  from app.context_item_segments as segment_row where segment_row.item_id = pg_temp.id_of('doc-a1')),
  array['1=First paragraph.', '2=Second paragraph.', '3=Third paragraph.'],
  'a document is split by paragraph, a line of spaces counting as blank');
select is((select item_row.content || '|' || item_row.byte_length || '|' || item_row.content_sha256
  from app.context_items as item_row where item_row.id = pg_temp.id_of('crlf')),
  E'Line one\nLine two\nLine three|' || pg_catalog.octet_length(E'Line one\nLine two\nLine three') || '|'
    || pg_temp.sha(E'Line one\nLine two\nLine three'),
  'a byte-order mark is removed and line endings become LF before the digest is taken');
select is((select item_row.byte_length || ':' || item_row.segment_count
  from app.context_items as item_row where item_row.id = pg_temp.id_of('big-bytes')), '900000:90',
  'text of exactly 900000 bytes is accepted and cut into 90 pieces');
select is((select item_row.segment_count from app.context_items as item_row where item_row.id = pg_temp.id_of('big-lines')),
  20000, 'a transcript of exactly 20000 lines is accepted');
select is((select pg_catalog.count(*)::integer from app.context_item_segments as segment_row
  where segment_row.item_id = pg_temp.id_of('big-bytes') and segment_row.text is not null), 90,
  'every piece of the largest item has its text');
select is((select item_row.kind || ':' || item_row.source_group
  from app.context_items as item_row where item_row.id = pg_temp.id_of('jd-paused')),
  'job_description:member_paste', 'a job description kind is accepted');

select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.aggregate_id = pg_temp.id_of('paste-d')), 1, 'an added item writes one event');
select is((select event_row.id from app.outbox_events as event_row where event_row.aggregate_id = pg_temp.id_of('paste-d')),
  (select (v->>'outboxEventId')::uuid from r where name = 'paste-d'), 'and the answer names it');
select is((select event_row.event_type || ':' || event_row.aggregate_type || ':' || event_row.payload_schema_version
    || ':' || event_row.idempotency_key || ':' || event_row.status::text
  from app.outbox_events as event_row where event_row.aggregate_id = pg_temp.id_of('paste-d')),
  'provena/context-item.extraction.requested.v1:context_item:1:context-item.extraction.requested.v1:'
    || pg_temp.id_of('paste-d')::text || ':pending',
  'it is the extraction event, keyed by the item');
select is((select pg_temp.keys_of(event_row.payload_json) from app.outbox_events as event_row
  where event_row.aggregate_id = pg_temp.id_of('paste-d')),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'the event holds exactly the eight envelope keys');
select is((select (event_row.payload_json->>'recordId') || ':' || (event_row.payload_json->>'companyId')
    || ':' || (event_row.payload_json->'roleId')::text || ':' || (event_row.payload_json->'candidacyId')::text
  from app.outbox_events as event_row where event_row.aggregate_id = pg_temp.id_of('paste-d')),
  pg_temp.id_of('paste-d')::text || ':' || pg_temp.c(24)::text || ':null:null', 'its ids are the item and the Company, with no Role');
select is((select event_row.payload_json->>'roleId' from app.outbox_events as event_row
  where event_row.aggregate_id = pg_temp.id_of('upload-a2')), pg_temp.c(52)::text, 'a Role item''s event names the Role');
select ok(not exists(select 1 from app.outbox_events as event_row
  where event_row.event_type like 'provena/context-item.%'
    and (event_row.payload_json::text like '%kickoff%' or event_row.payload_json::text like '%Manual note%'
      or event_row.payload_json::text like '%Kickoff call%' or event_row.payload_json::text like '%Delta%')),
  'no event holds a title or any text');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.resource_id = pg_temp.id_of('paste-d')), 1, 'an added item writes one audit row');
select is((select audit_row.action || ':' || audit_row.resource_type || ':' || audit_row.actor_kind::text || ':'
    || audit_row.member_id::text || ':' || audit_row.correlation_id::text
  from app.audit_events as audit_row where audit_row.resource_id = pg_temp.id_of('paste-d')),
  'context_item.added:context_item:member:' || pg_temp.c(11)::text || ':' || pg_temp.c(900)::text,
  'it is a Member audit row for the item');
select is((select pg_temp.keys_of(audit_row.after_json) from app.audit_events as audit_row
  where audit_row.resource_id = pg_temp.id_of('paste-d')),
  array['companyId', 'kind', 'roleId', 'sourceGroup'], 'the audit row holds only ids, the kind and the group');
select is((select audit_row.after_json::text from app.audit_events as audit_row
  where audit_row.resource_id = pg_temp.id_of('upload-a2')),
  pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'roleId', pg_temp.c(52), 'kind', 'meeting_transcript',
    'sourceGroup', 'member_upload')::text, 'an upload''s audit row names its Role, kind and group');
select ok(not exists(select 1 from app.audit_events as audit_row
  where audit_row.action like 'context_item.%'
    and (audit_row.after_json::text like '%kickoff%' or audit_row.after_json::text like '%Manual note%'
      or audit_row.after_json::text like '%Kickoff call%' or audit_row.after_json::text like '%Delta%')),
  'no audit row holds a title or any text');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row where item_row.provenance = 'member'
  and item_row.status = 'complete'), 8, 'eight Member items exist so far, the refused call''s retry among them');

-- Dedupe: one complete item per Company, Role scope and text, whoever sent it.
set local role provena_web;
select pg_temp.keep('dup-d', pg_temp.add('A pasted kickoff summary for Delta.', 50, p_company => pg_temp.c(24)));
select pg_temp.keep('dup-d-other-kind', pg_temp.add('A pasted kickoff summary for Delta.', 51, p_company => pg_temp.c(24),
  p_kind => 'document', p_group => 'member_upload', p_title => 'Same text, other labels'));
select pg_temp.keep('dup-d-other-member', pg_temp.add('A pasted kickoff summary for Delta.', 52, p_company => pg_temp.c(24),
  p_actor => pg_temp.c(13), p_auth => pg_temp.c(3)));
select pg_temp.keep('dup-crlf', pg_temp.add(E'Line one\r\nLine two\r\nLine three', 53, p_company => pg_temp.c(22),
  p_kind => 'meeting_transcript'));
select pg_temp.keep('shared-a1', pg_temp.add('Shared dedupe text.', 54, p_role => pg_temp.c(51), p_title => 'Shared in A1'));
select pg_temp.keep('shared-company-a', pg_temp.add('Shared dedupe text.', 55, p_title => 'Shared in Company A'));
select pg_temp.keep('shared-company-b', pg_temp.add('Shared dedupe text.', 56, p_company => pg_temp.c(22)));
select pg_temp.keep('shared-a1-again', pg_temp.add('Shared dedupe text.', 57, p_role => pg_temp.c(51)));
set local role provena_migrator;
select is(pg_temp.res('dup-d'), pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', pg_temp.id_of('paste-d')),
  'the same text in the same scope answers duplicate with the first item');
select is((select v->>'itemId' from r where name = 'dup-d-other-kind'), pg_temp.id_of('paste-d')::text,
  'another kind, group and title does not make the text new');
select is((select v->>'itemId' from r where name = 'dup-d-other-member'), pg_temp.id_of('paste-d')::text,
  'another Member adding the same text does not make it new');
select is((select v->>'outcome' from r where name = 'dup-crlf'), 'duplicate',
  'text that differs only in line endings and a byte-order mark is a duplicate');
select is((select pg_temp.keys_of(v) from r where name = 'dup-d'), array['itemId', 'outcome'],
  'a duplicate answer holds the outcome and the item id');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.company_id = pg_temp.c(24) and item_row.status = 'complete'), 1,
  'the duplicates wrote no second item');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.aggregate_id = pg_temp.id_of('paste-d')), 1, 'and no second event');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action = 'context_item.added' and audit_row.resource_id = pg_temp.id_of('paste-d')), 1,
  'and no second audit row');
select is((select v->>'outcome' from r where name = 'shared-a1'), 'added', 'text new to a Role is added');
select is((select v->>'outcome' from r where name = 'shared-company-a'), 'added',
  'the same text for the whole Company is another scope and is added');
select is((select v->>'outcome' from r where name = 'shared-company-b'), 'added', 'the same text in another Company is added');
select is((select v->>'itemId' from r where name = 'shared-a1-again'), pg_temp.id_of('shared-a1')::text,
  'the Role scope still answers duplicate');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.content_sha256 = pg_temp.sha('Shared dedupe text.') and item_row.status = 'complete'), 3,
  'three scopes hold the text once each');

-- connector:begin
-- A connector item and a Member item share one dedupe, in either order.
set local role provena_worker;
select pg_temp.keep('connector-first', pg_temp.sub('Connector text sent first.', 'connector-first-1'));
select pg_temp.keep('connector-key-part', pg_temp.sub('Half of a connector item.', 'connector-half-1', p_key => 'half-key', p_idx => 1, p_count => 2));
set local role provena_web;
select pg_temp.keep('member-after-connector', pg_temp.add('Connector text sent first.', 60));
select pg_temp.keep('member-first', pg_temp.add('Member text sent first.', 61, p_title => 'Member first'));
set local role provena_worker;
select pg_temp.keep('connector-after-member', pg_temp.sub('Member text sent first.', 'connector-second-1'));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'connector-first'), 'accepted', 'the connector accepted its text');
select is(pg_temp.res('member-after-connector'),
  pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', pg_temp.id_of('connector-first')),
  'a Member adding text a connector item already holds gets a duplicate of that item');
select is(pg_temp.res('connector-after-member')->>'outcome', 'duplicate',
  'a connector sending text a Member item already holds gets a duplicate');
select is(pg_temp.res('connector-after-member')->>'itemId', pg_temp.id_of('member-first')::text,
  'and it names the Member item');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.content_sha256 = pg_temp.sha('Member text sent first.') and item_row.status = 'complete'), 1,
  'one complete item holds each text across connector and Member sources');
-- connector:end

-- Idempotency.
set local role provena_web;
select pg_temp.keep('idem-first', pg_temp.add('Idempotent text.', 70, p_company => pg_temp.c(24), p_title => 'Idempotent'));
select pg_temp.keep('idem-replay', pg_temp.add('Idempotent text.', 70, p_company => pg_temp.c(24), p_title => 'Idempotent'));
select pg_temp.keep('idem-title', pg_temp.add('Idempotent text.', 70, p_company => pg_temp.c(24), p_title => 'Another title'));
select pg_temp.keep('idem-text', pg_temp.add('Idempotent text, changed.', 70, p_company => pg_temp.c(24), p_title => 'Idempotent'));
select pg_temp.keep('idem-company', pg_temp.add('Idempotent text.', 70, p_company => pg_temp.c(22), p_title => 'Idempotent'));
select pg_temp.keep('idem-kind', pg_temp.add('Idempotent text.', 70, p_company => pg_temp.c(24), p_title => 'Idempotent',
  p_role => null, p_kind => 'document'));
select pg_temp.keep('idem-other-member', pg_temp.add('Idempotent text.', 70, p_company => pg_temp.c(24), p_title => 'Idempotent',
  p_actor => pg_temp.c(13), p_auth => pg_temp.c(3)));
select pg_temp.keep('idem-dup-first', pg_temp.add('Idempotent text.', 71, p_company => pg_temp.c(24), p_title => 'Idempotent'));
select pg_temp.keep('idem-dup-replay', pg_temp.add('Idempotent text.', 71, p_company => pg_temp.c(24), p_title => 'Idempotent'));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'idem-first'), 'added', 'the first call with a key adds the item');
select is(pg_temp.res('idem-replay'), pg_temp.res('idem-first'), 'the same key and request replays the first answer');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.content_sha256 = pg_temp.sha('Idempotent text.') and item_row.company_id = pg_temp.c(24)), 1,
  'the replay wrote nothing');
select is(pg_temp.res('idem-title'), '{"outcome":"idempotency_conflict"}'::jsonb, 'the same key with another title conflicts');
select is(pg_temp.res('idem-text'), '{"outcome":"idempotency_conflict"}'::jsonb, 'the same key with other text conflicts');
select is(pg_temp.res('idem-company'), '{"outcome":"idempotency_conflict"}'::jsonb, 'the same key for another Company conflicts');
select is(pg_temp.res('idem-kind'), '{"outcome":"idempotency_conflict"}'::jsonb, 'the same key with another kind conflicts');
select is(pg_temp.res('idem-other-member')->>'outcome', 'duplicate',
  'a key belongs to its Member: another Member with it is a new request, here a duplicate');
select is(pg_temp.res('idem-dup-first'), pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', pg_temp.id_of('idem-first')),
  'a duplicate is answered');
select is(pg_temp.res('idem-dup-replay'), pg_temp.res('idem-dup-first'), 'and replayed under its key');
select is((select record_row.status || ':' || record_row.resource_type || ':' || record_row.resource_id::text
    || ':' || (record_row.response_json = pg_temp.res('idem-first'))::text
    || ':' || (record_row.expires_at - record_row.started_at)::text
  from app.idempotency_records as record_row
  where record_row.scope = 'context_item.member_add'
    and record_row.idempotency_key = pg_temp.c(11)::text || ':' || pg_temp.c(1070)::text),
  'completed:context_item:' || pg_temp.id_of('idem-first')::text || ':true:30 days',
  'the record is completed for the item, holds the answer and lasts 30 days');
select is((select pg_catalog.count(*)::integer from app.idempotency_records as record_row
  where record_row.scope = 'context_item.member_add' and (record_row.response_json::text like '%Idempotent%'
    or record_row.request_hash !~ '^[a-f0-9]{64}$')), 0,
  'no record holds a title or text, and every request hash is a digest');

-- Removal.
set local role provena_web;
select pg_temp.keep('rm-own', pg_temp.add('Own item to remove, with detail.', 80, p_role => pg_temp.c(51), p_kind => 'document',
  p_title => 'Own item'));
select pg_temp.keep('rm-other', pg_temp.add(E'Second Member item.\nWith two lines.', 81, p_role => pg_temp.c(51),
  p_kind => 'meeting_transcript', p_title => 'Second Member item', p_actor => pg_temp.c(13), p_auth => pg_temp.c(3)));
set local role provena_migrator;
insert into r select 'before-own', pg_catalog.to_jsonb(item_row) - 'content' - 'status' - 'redacted_at' - 'redaction_reason'
from app.context_items as item_row where item_row.id = pg_temp.id_of('rm-own');
insert into r select 'segments-own', pg_catalog.jsonb_build_object('n', pg_catalog.count(*), 'positions',
  pg_catalog.jsonb_agg(segment_row.position order by segment_row.position))
from app.context_item_segments as segment_row where segment_row.item_id = pg_temp.id_of('rm-other');
select is(pg_temp.id_of('rm-own') is not null and pg_temp.id_of('rm-other') is not null, true, 'two items were added to remove');
-- A Member item in an archived Company and one in an archived Role, made as the owner.
insert into app.context_items (id, company_id, role_id, added_by_member_id, provenance, kind, source_group, origin_label,
  title, part_count, content, content_sha256, byte_length, segment_count, status, received_at, receiving_expires_at,
  completed_at, correlation_id) values
  (pg_temp.c(801), pg_temp.c(23), null, pg_temp.c(11), 'member', 'note', 'member_paste', 'Member paste', 'Archived Company item',
    1, 'Text kept in an archived Company.', pg_temp.sha('Text kept in an archived Company.'), 33, 1, 'complete',
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp() + interval '24 hours',
    pg_catalog.transaction_timestamp(), pg_temp.c(900)),
  (pg_temp.c(802), pg_temp.c(21), pg_temp.c(53), pg_temp.c(11), 'member', 'note', 'member_paste', 'Member paste', 'Archived Role item',
    1, 'Text kept for an archived Role.', pg_temp.sha('Text kept for an archived Role.'), 31, 1, 'complete',
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp() + interval '24 hours',
    pg_catalog.transaction_timestamp(), pg_temp.c(900));
insert into app.context_item_segments (item_id, position, text) values
  (pg_temp.c(801), 1, 'Text kept in an archived Company.'), (pg_temp.c(802), 1, 'Text kept for an archived Role.');
-- connector:begin
-- A connector item, complete and receiving.
set local role provena_worker;
select pg_temp.keep('rm-connector', pg_temp.sub('Connector item that a Member cannot remove.', 'rm-connector-1'));
set local role provena_migrator;
-- connector:end
select pg_temp.keep('counts-before-removal', pg_catalog.jsonb_build_object('c', pg_temp.counts()));

set local role provena_web;
select pg_temp.keep('removed-own', pg_temp.rem(pg_temp.id_of('rm-own')));
select pg_temp.keep('removed-other', pg_temp.rem(pg_temp.id_of('rm-other'), p_actor => pg_temp.c(11), p_auth => pg_temp.c(1)));
select pg_temp.keep('removed-company', pg_temp.rem(pg_temp.c(801)));
select pg_temp.keep('removed-role', pg_temp.rem(pg_temp.c(802)));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'removed-own'), 'removed', 'a Member removes an item they added');
select is((select v->>'outcome' from r where name = 'removed-other'), 'removed', 'a Member removes an item another Member added');
select is((select v->>'outcome' from r where name = 'removed-company'), 'removed', 'an item of an archived Company can be removed');
select is((select v->>'outcome' from r where name = 'removed-role'), 'removed', 'an item of an archived Role can be removed');
select is((select pg_temp.keys_of(v) from r where name = 'removed-own'), array['itemId', 'outboxEventId', 'outcome'],
  'a removal answer holds the outcome and two ids, never text');
select is((select item_row.status || ':' || (item_row.content is null)::text || ':' || (item_row.redacted_at is not null)::text
    || ':' || (item_row.completed_at is not null)::text
  from app.context_items as item_row where item_row.id = pg_temp.id_of('rm-own')),
  'redacted:true:true:true', 'a removed item is redacted with no content and keeps its completion time');
select is((select pg_catalog.to_jsonb(item_row) - 'content' - 'status' - 'redacted_at' - 'redaction_reason'
  from app.context_items as item_row where item_row.id = pg_temp.id_of('rm-own')),
  (select v from r where name = 'before-own'),
  'its title, origin, kind, group, dates, digest, byte length and segment count are unchanged');
select is((select item_row.content_sha256 || ':' || item_row.byte_length || ':' || item_row.segment_count || ':' || item_row.title
  from app.context_items as item_row where item_row.id = pg_temp.id_of('rm-own')),
  pg_temp.sha('Own item to remove, with detail.') || ':32:1:Own item', 'the digest and title still identify it');
select is((select pg_catalog.jsonb_build_object('n', pg_catalog.count(*), 'positions',
    pg_catalog.jsonb_agg(segment_row.position order by segment_row.position))
  from app.context_item_segments as segment_row where segment_row.item_id = pg_temp.id_of('rm-other')),
  (select v from r where name = 'segments-own'), 'every segment position stays after removal');
select is((select pg_catalog.count(*)::integer from app.context_item_segments as segment_row
  where segment_row.item_id = any(array[pg_temp.id_of('rm-own'), pg_temp.id_of('rm-other'), pg_temp.c(801), pg_temp.c(802)])
    and segment_row.text is not null), 0, 'no segment of a removed item keeps its text');
select is((select pg_catalog.count(*)::integer from app.context_item_segments as segment_row
  where segment_row.item_id = pg_temp.id_of('rm-other') and segment_row.text is null), 2,
  'both segments of the removed transcript are cleared');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.status = 'redacted' and item_row.content is not null), 0, 'no redacted item holds content');
select is((select event_row.event_type || ':' || event_row.aggregate_type || ':' || event_row.payload_schema_version
    || ':' || event_row.idempotency_key
  from app.outbox_events as event_row where event_row.event_type = 'provena/context-item.removed.v1'
    and event_row.aggregate_id = pg_temp.id_of('rm-own')),
  'provena/context-item.removed.v1:context_item:1:context-item.removed.v1:' || pg_temp.id_of('rm-own')::text,
  'removal writes the removal event, keyed by the item');
select is((select event_row.id from app.outbox_events as event_row where event_row.event_type = 'provena/context-item.removed.v1'
    and event_row.aggregate_id = pg_temp.id_of('rm-own')),
  (select (v->>'outboxEventId')::uuid from r where name = 'removed-own'), 'and the answer names it');
select is((select pg_temp.keys_of(event_row.payload_json) from app.outbox_events as event_row
  where event_row.event_type = 'provena/context-item.removed.v1' and event_row.aggregate_id = pg_temp.id_of('rm-own')),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'the removal event holds exactly the eight envelope keys');
select is((select (event_row.payload_json->>'companyId') || ':' || (event_row.payload_json->>'roleId') || ':'
    || (event_row.payload_json->>'recordId') || ':' || (event_row.payload_json->>'correlationId')
  from app.outbox_events as event_row where event_row.event_type = 'provena/context-item.removed.v1'
    and event_row.aggregate_id = pg_temp.id_of('rm-own')),
  pg_temp.c(21)::text || ':' || pg_temp.c(51)::text || ':' || pg_temp.id_of('rm-own')::text || ':' || pg_temp.c(901)::text,
  'it names the Company, the Role, the item and the request');
select ok(not exists(select 1 from app.outbox_events as event_row where event_row.event_type like 'provena/context-item.%'
  and (event_row.payload_json::text like '%Own item%' or event_row.payload_json::text like '%detail%'
    or event_row.payload_json::text like '%Second Member%')), 'no removal event holds a title or any text');
select is((select audit_row.action || ':' || audit_row.actor_kind::text || ':' || audit_row.member_id::text
  from app.audit_events as audit_row where audit_row.action = 'context_item.removed'
    and audit_row.resource_id = pg_temp.id_of('rm-other')),
  'context_item.removed:member:' || pg_temp.c(11)::text, 'removal writes a Member audit row naming the one who removed it');
select is((select audit_row.after_json::text from app.audit_events as audit_row
  where audit_row.action = 'context_item.removed' and audit_row.resource_id = pg_temp.id_of('rm-other')),
  pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'roleId', pg_temp.c(51), 'kind', 'meeting_transcript',
    'sourceGroup', 'member_paste')::text, 'the audit row holds only the Company, Role, kind and group');
select is((select pg_temp.keys_of(audit_row.after_json) from app.audit_events as audit_row
  where audit_row.action = 'context_item.removed' and audit_row.resource_id = pg_temp.c(801)),
  array['companyId', 'kind', 'roleId', 'sourceGroup'], 'an archived Company''s removal audit row has the same keys');
select is((select audit_row.after_json->'roleId' from app.audit_events as audit_row
  where audit_row.action = 'context_item.removed' and audit_row.resource_id = pg_temp.c(801)), 'null'::jsonb,
  'and a null Role');

select pg_temp.keep('counts-after-removal', pg_catalog.jsonb_build_object('c', pg_temp.counts()));
set local role provena_web;
select pg_temp.keep('removed-again', pg_temp.rem(pg_temp.id_of('rm-own')));
-- connector:begin
select pg_temp.keep('removed-connector', pg_temp.rem(pg_temp.id_of('rm-connector')));
select pg_temp.keep('removed-receiving', pg_temp.rem(pg_temp.id_of('connector-key-part')));
-- connector:end
select pg_temp.keep('removed-unknown', pg_temp.rem(pg_temp.c(999)));
select pg_temp.keep('removed-revoked', pg_temp.rem(pg_temp.id_of('rm-other'), p_actor => pg_temp.c(12), p_auth => pg_temp.c(2)));
select pg_temp.keep('removed-wrong-auth', pg_temp.rem(pg_temp.id_of('rm-other'), p_auth => pg_temp.c(2)));
select pg_temp.keep('removed-null-item', pg_temp.rem(null));
select pg_temp.keep('removed-null-correlation', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1),
  pg_temp.id_of('rm-other'), null));
set local role provena_migrator;
select is(pg_temp.res('removed-again'), pg_catalog.jsonb_build_object('outcome', 'already_removed', 'itemId', pg_temp.id_of('rm-own')),
  'removing a removed item answers already_removed with its id');
-- connector:begin
select is(pg_temp.res('removed-connector'), '{"outcome":"connector_item"}'::jsonb,
  'a connector item is not removed here');
select is((select item_row.status || ':' || (item_row.content is not null)::text
  from app.context_items as item_row where item_row.id = pg_temp.id_of('rm-connector')), 'complete:true',
  'and it keeps its text');
select is(pg_temp.res('removed-receiving'), '{"outcome":"not_found"}'::jsonb,
  'an item still receiving is not found');
-- connector:end
select is(pg_temp.res('removed-unknown'), '{"outcome":"not_found"}'::jsonb, 'an unknown item is not found');
select is(pg_temp.res('removed-revoked'), '{"outcome":"actor_forbidden"}'::jsonb, 'a revoked Member cannot remove');
select is(pg_temp.res('removed-wrong-auth'), '{"outcome":"actor_forbidden"}'::jsonb, 'a wrong auth user cannot remove');
select is(pg_temp.res('removed-null-item'), '{"outcome":"invalid_request"}'::jsonb, 'a missing item id is refused');
select is(pg_temp.res('removed-null-correlation'), '{"outcome":"invalid_request"}'::jsonb, 'a missing correlation id is refused');
select is(pg_temp.counts(), (select v->>'c' from r where name = 'counts-after-removal'),
  'every removal refusal wrote nothing');
-- After removal the same text is new again.
set local role provena_web;
select pg_temp.keep('re-add', pg_temp.add('Own item to remove, with detail.', 82, p_role => pg_temp.c(51), p_kind => 'document',
  p_title => 'Own item again'));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 're-add'), 'added', 'text of a removed item can be added again');
select isnt(pg_temp.id_of('re-add'), pg_temp.id_of('rm-own'), 'as a new item');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.content_sha256 = pg_temp.sha('Own item to remove, with detail.')), 2,
  'the redacted item and the new one both exist');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.content_sha256 = pg_temp.sha('Own item to remove, with detail.') and item_row.status = 'complete'), 1,
  'only one of them is complete');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_item_segments set text = '' where item_id = %L$sql$,
  pg_temp.id_of('re-add'))), 'context_item_segments_text_check', 'a set segment text is still at least one character');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_item_segments set text = null where item_id = %L$sql$,
  pg_temp.id_of('re-add'))), 'none', 'a segment text can be cleared');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_items set content = 'kept' where id = %L$sql$,
  pg_temp.id_of('rm-own'))), 'context_items_content', 'a redacted item cannot hold content again');

-- The import. The three source tables are digested before and after.
insert into app.job_description_versions (id, role_id, version_number, source_kind, pasted_text, effective_text, fetch_status,
  content_checksum, fetched_at, created_by_member_id, created_at) values
  (pg_temp.c(601), pg_temp.c(51), 1, 'pasted_text', 'Old job description.', 'Old job description.', 'succeeded',
    pg_temp.hash('old'), '2026-10-01 09:00:00+00', pg_temp.c(13), '2026-10-01 09:00:00+00'),
  (pg_temp.c(602), pg_temp.c(51), 2, 'pasted_text', E'Current job description.\n\nWe need a platform engineer.', E'Current job description.\n\nWe need a platform engineer.',
    'succeeded', pg_temp.hash('current'), '2026-10-15 09:00:00+00', pg_temp.c(13), '2026-10-15 09:00:00+00');
insert into app.job_description_versions (id, role_id, version_number, source_kind, source_url, fetch_status, fetch_error_code,
  created_by_member_id, created_at) values
  (pg_temp.c(603), pg_temp.c(52), 1, 'url', 'https://jobs.example.test/platform-lead', 'failed', 'fetch_failed', pg_temp.c(11),
    '2026-10-02 09:00:00+00');
insert into app.job_description_versions (id, role_id, version_number, source_kind, pasted_text, effective_text, fetch_status,
  content_checksum, fetched_at, created_by_member_id, created_at) values
  (pg_temp.c(604), pg_temp.c(54), 1, 'pasted_text', 'Short.', pg_catalog.repeat('j', 900001), 'succeeded',
    pg_temp.hash('big'), '2026-10-03 09:00:00+00', pg_temp.c(11), '2026-10-03 09:00:00+00');
update app.roles set current_job_description_id = pg_temp.c(602) where id = pg_temp.c(51);
update app.roles set current_job_description_id = pg_temp.c(603) where id = pg_temp.c(52);
update app.roles set current_job_description_id = pg_temp.c(604) where id = pg_temp.c(54);
insert into app.intake_transcripts (id, role_id, version_number, source_kind, raw_text, file_artifact_id, call_occurred_at,
  captured_at, content_checksum, created_by_member_id, created_at) values
  (pg_temp.c(611), pg_temp.c(51), 1, 'granola_paste', U&'\FEFF' || E'Manager: Need Go experience.\r\nCandidate: Ten years.',
    null, '2026-11-20 15:00:00+00', '2026-11-21 10:00:00+00', pg_temp.hash('t1'), pg_temp.c(11), '2026-11-21 10:00:00+00'),
  (pg_temp.c(613), pg_temp.c(51), 3, 'granola_paste', E'Manager: Need Go experience.\nCandidate: Ten years.',
    null, null, '2026-11-25 10:00:00+00', pg_temp.hash('t3'), pg_temp.c(13), '2026-11-25 10:00:00+00'),
  (pg_temp.c(614), pg_temp.c(51), 4, 'granola_paste', 'Shared dedupe text.',
    null, null, '2026-11-26 10:00:00+00', pg_temp.hash('t4'), pg_temp.c(11), '2026-11-26 10:00:00+00'),
  (pg_temp.c(615), pg_temp.c(53), 1, 'granola_paste', 'A transcript of an archived Role.',
    null, null, '2026-11-02 10:00:00+00', pg_temp.hash('t5'), pg_temp.c(11), '2026-11-02 10:00:00+00'),
  (pg_temp.c(616), pg_temp.c(55), 1, 'granola_paste', 'A transcript of an archived Company.',
    null, null, '2026-11-03 10:00:00+00', pg_temp.hash('t6'), pg_temp.c(11), '2026-11-03 10:00:00+00'),
  (pg_temp.c(617), pg_temp.c(54), 1, 'granola_paste', 'Bad ' || pg_catalog.chr(7) || ' text',
    null, null, '2026-11-04 10:00:00+00', pg_temp.hash('t7'), pg_temp.c(11), '2026-11-04 10:00:00+00');
insert into app.file_artifacts (id, bucket, object_path, purpose, company_id, role_id, original_filename, media_type,
  size_bytes, sha256, retention_class, uploaded_by_member_id, scan_status) values
  (pg_temp.c(621), 'intake-transcripts', 'manual-fixture/transcript.vtt', 'role_intake_transcript', pg_temp.c(21),
    pg_temp.c(51), 'intake.vtt', 'text/vtt', 100, pg_catalog.repeat('c', 64), 'engagement', pg_temp.c(11), 'succeeded');
insert into app.intake_transcripts (id, role_id, version_number, source_kind, raw_text, file_artifact_id, call_occurred_at,
  captured_at, content_checksum, created_by_member_id, created_at) values
  (pg_temp.c(612), pg_temp.c(51), 2, 'granola_upload', null, pg_temp.c(621), null, '2026-11-22 10:00:00+00',
    pg_temp.hash('t2'), pg_temp.c(13), '2026-11-22 10:00:00+00');
insert into app.transcript_lines (id, transcript_id, line_number, speaker_label, text, content_checksum) values
  (pg_temp.c(631), pg_temp.c(612), 2, 'Candidate', 'Ten years of Go.', pg_catalog.repeat('d', 64)),
  (pg_temp.c(632), pg_temp.c(612), 1, 'Manager', 'We need a Go engineer.', pg_catalog.repeat('d', 64)),
  (pg_temp.c(633), pg_temp.c(612), 3, null, 'A line with no speaker.', pg_catalog.repeat('d', 64));
select pg_temp.keep('sources-before', pg_catalog.jsonb_build_object('d', pg_temp.source_digest(), 'c', pg_temp.counts()));

set local role provena_worker;
select pg_temp.keep('import-1', pg_temp.import(100));
set local role provena_migrator;
select is((select v - 'hasMore' from r where name = 'import-1'),
  '{"outcome":"imported","importedCount":3,"duplicateCount":2,"refusedCount":2}'::jsonb,
  'the first run mirrors the current job description and two transcripts, and records two duplicates and two refusals');
select is((select v->'hasMore' from r where name = 'import-1'), 'false'::jsonb, 'and nothing waits');
select is((select pg_temp.keys_of(v) from r where name = 'import-1'),
  array['duplicateCount', 'hasMore', 'importedCount', 'outcome', 'refusedCount'], 'the import answer holds counts and a flag only');
select is((select pg_catalog.count(*)::integer from app.context_item_imports), 7, 'seven sources were handled');
select is((select pg_temp.source_digest()), (select v->>'d' from r where name = 'sources-before'),
  'the job description, transcript and transcript line rows are byte-for-byte unchanged');
select is((select pg_catalog.array_agg(import_row.source_table || ':' || import_row.outcome order by import_row.source_id)
  from app.context_item_imports as import_row where import_row.source_id between pg_temp.c(601) and pg_temp.c(699)),
  array['job_description_versions:imported', 'job_description_versions:too_large', 'intake_transcripts:imported',
    'intake_transcripts:imported', 'intake_transcripts:duplicate', 'intake_transcripts:duplicate',
    'intake_transcripts:unusable'],
  'each source has its import row and outcome');
select is((select pg_catalog.count(*)::integer from app.context_item_imports as import_row
  where import_row.source_id = any(array[pg_temp.c(601), pg_temp.c(603), pg_temp.c(615), pg_temp.c(616)])), 0,
  'a non-current version, a failed fetch, an archived Role''s source and an archived Company''s source are not imported');
select is((select pg_catalog.array_agg(item_row.title || '|' || item_row.kind || '|' || item_row.provenance || '|'
    || item_row.source_group || '|' || item_row.origin_label || '|' || item_row.added_by_member_id::text || '|'
    || item_row.status || '|' || item_row.role_id::text || '|' || coalesce(item_row.source_dated_on::text, 'none')
    order by item_row.title)
  from app.context_items as item_row where item_row.source_group = 'role_intake'),
  array['Intake transcript v1|meeting_transcript|member|role_intake|Role intake|' || pg_temp.c(11)::text
      || '|complete|' || pg_temp.c(51)::text || '|2026-11-20',
    'Intake transcript v2|meeting_transcript|member|role_intake|Role intake|' || pg_temp.c(13)::text
      || '|complete|' || pg_temp.c(51)::text || '|2026-11-22',
    'Job description v2|job_description|member|role_intake|Role intake|' || pg_temp.c(13)::text
      || '|complete|' || pg_temp.c(51)::text || '|2026-10-15'],
  'three role_intake items carry the source author, kind, title, Role and date');
select is((select item_row.content from app.context_items as item_row
  where item_row.source_group = 'role_intake' and item_row.title = 'Intake transcript v1'),
  E'Manager: Need Go experience.\nCandidate: Ten years.', 'a pasted transcript is its raw text, normalized');
select is((select item_row.content from app.context_items as item_row
  where item_row.source_group = 'role_intake' and item_row.title = 'Intake transcript v2'),
  E'Manager: We need a Go engineer.\nCandidate: Ten years of Go.\nA line with no speaker.',
  'an uploaded transcript is its lines joined as speaker: text in line order');
select is((select item_row.segment_count from app.context_items as item_row
  where item_row.source_group = 'role_intake' and item_row.title = 'Job description v2'), 2,
  'a job description is split by paragraph');
select is((select item_row.segment_count from app.context_items as item_row
  where item_row.source_group = 'role_intake' and item_row.title = 'Intake transcript v2'), 3,
  'a transcript is split by line');
select is((select item_row.content from app.context_items as item_row
  where item_row.source_group = 'role_intake' and item_row.title = 'Job description v2'),
  (select version_row.effective_text from app.job_description_versions as version_row where version_row.id = pg_temp.c(602)),
  'a job description is its effective text');
select is((select import_row.item_id from app.context_item_imports as import_row where import_row.source_id = pg_temp.c(613)),
  (select item_row.id from app.context_items as item_row
    where item_row.source_group = 'role_intake' and item_row.title = 'Intake transcript v1'),
  'a transcript repeating an earlier one is recorded as a duplicate of its item');
select is((select import_row.item_id from app.context_item_imports as import_row where import_row.source_id = pg_temp.c(614)),
  pg_temp.id_of('shared-a1'), 'a transcript repeating a Member item is recorded as a duplicate of that item');
select is((select pg_catalog.count(*)::integer from app.context_item_imports as import_row
  where import_row.outcome in ('too_large', 'unusable') and import_row.item_id is null), 2,
  'the oversized job description and the unusable transcript have no item');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.company_id = pg_temp.c(22) and item_row.role_id = pg_temp.c(54)
    and item_row.source_group = 'role_intake'), 0, 'and no item was written for them');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  join app.context_items as item_row on item_row.id = event_row.aggregate_id
  where event_row.event_type = 'provena/context-item.extraction.requested.v1' and item_row.source_group = 'role_intake'), 3,
  'each imported item has its extraction event and a duplicate has none');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.resource_type = 'context_item' and audit_row.correlation_id = pg_temp.c(902)), 0,
  'the import writes no audit row');
select is((select pg_catalog.count(*)::integer from app.context_item_imports as import_row
  where import_row.correlation_id = pg_temp.c(902)), 7, 'every import row carries the run''s correlation id');
select ok(not exists(select 1 from app.context_item_imports as import_row
  where import_row::text like '%Manager%' or import_row::text like '%platform engineer%'),
  'no import row holds any text');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('intake_transcripts', %L, %L, %L, null, 'unusable', %L)$sql$,
  pg_temp.c(611), pg_temp.c(21), pg_temp.c(51), pg_temp.c(900))), 'context_item_imports_pkey',
  'a source is recorded at most once');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_imports
  (source_table, source_id, company_id, role_id, item_id, outcome, correlation_id)
  values ('intake_transcripts', %L, %L, %L, %L, 'imported', %L)$sql$,
  pg_temp.c(701), pg_temp.c(22), pg_temp.c(54), pg_temp.id_of('paste-d'), pg_temp.c(900))), 'context_item_imports_item_fkey',
  'an import row cannot name an item of another Company');

-- Idempotent and incremental.
select pg_temp.keep('counts-after-import', pg_catalog.jsonb_build_object('c', pg_temp.counts()));
set local role provena_worker;
select pg_temp.keep('import-2', pg_temp.import(100));
set local role provena_migrator;
select is((select v from r where name = 'import-2'),
  '{"outcome":"imported","importedCount":0,"duplicateCount":0,"refusedCount":0,"hasMore":false}'::jsonb,
  'a second run imports nothing');
select is(pg_temp.counts(), (select v->>'c' from r where name = 'counts-after-import'), 'and writes nothing');
insert into app.intake_transcripts (id, role_id, version_number, source_kind, raw_text, captured_at, content_checksum,
  created_by_member_id, created_at) values
  (pg_temp.c(618), pg_temp.c(51), 5, 'granola_paste', 'A fresh follow-up call.', '2026-11-27 10:00:00+00',
    pg_temp.hash('t8'), pg_temp.c(11), '2026-11-27 10:00:00+00'),
  (pg_temp.c(619), pg_temp.c(51), 6, 'granola_paste', 'Another follow-up call.', '2026-11-28 10:00:00+00',
    pg_temp.hash('t9'), pg_temp.c(11), '2026-11-28 10:00:00+00'),
  (pg_temp.c(620), pg_temp.c(51), 7, 'granola_paste', 'A last follow-up call.', '2026-11-29 10:00:00+00',
    pg_temp.hash('t10'), pg_temp.c(11), '2026-11-29 10:00:00+00');
select pg_temp.keep('sources-before-incremental', pg_catalog.jsonb_build_object('d', pg_temp.source_digest()));
set local role provena_worker;
select pg_temp.keep('import-3', pg_temp.import(1));
select pg_temp.keep('import-4', pg_temp.import(100));
set local role provena_migrator;
select is((select v from r where name = 'import-3'),
  '{"outcome":"imported","importedCount":1,"duplicateCount":0,"refusedCount":0,"hasMore":true}'::jsonb,
  'a run of limit 1 imports the oldest new source and says more wait');
select is((select v from r where name = 'import-4'),
  '{"outcome":"imported","importedCount":2,"duplicateCount":0,"refusedCount":0,"hasMore":false}'::jsonb,
  'the next run imports the rest');
select is((select item_row.title from app.context_items as item_row
  join app.context_item_imports as import_row on import_row.item_id = item_row.id
  where import_row.source_id = pg_temp.c(618)), 'Intake transcript v5', 'the new transcript became an item');

-- A removed imported item is not imported again.
insert into r select 'imported-618', pg_catalog.jsonb_build_object('itemId', import_row.item_id)
from app.context_item_imports as import_row where import_row.source_id = pg_temp.c(618);
set local role provena_web;
select pg_temp.keep('rm-imported', pg_temp.rem(pg_temp.id_of('imported-618')));
set local role provena_migrator;
select pg_temp.keep('counts-after-imported-removal', pg_catalog.jsonb_build_object('c', pg_temp.counts()));
set local role provena_worker;
select pg_temp.keep('import-5', pg_temp.import(100));
set local role provena_migrator;
select is((select v->>'outcome' from r where name = 'rm-imported'), 'removed', 'a Member removes an imported item');
select is((select v from r where name = 'import-5'),
  '{"outcome":"imported","importedCount":0,"duplicateCount":0,"refusedCount":0,"hasMore":false}'::jsonb,
  'the import does not bring a removed item back');
select is(pg_temp.counts(), (select v->>'c' from r where name = 'counts-after-imported-removal'), 'and writes nothing');
select is((select item_row.status from app.context_items as item_row
  join app.context_item_imports as import_row on import_row.item_id = item_row.id
  where import_row.source_id = pg_temp.c(618)), 'redacted', 'the removed item stays redacted');
select is((select pg_temp.source_digest()), (select v->>'d' from r where name = 'sources-before-incremental'),
  'the incremental runs left the source rows unchanged too');

-- The door refuses a bad batch, and the sources of an archived Role or Company stayed unimported throughout.
select pg_temp.keep('sources-before-refusals', pg_catalog.jsonb_build_object('d', pg_temp.source_digest(), 'c', pg_temp.counts()));
set local role provena_worker;
select pg_temp.keep('import-zero', pg_temp.import(0));
select pg_temp.keep('import-101', pg_temp.import(101));
select pg_temp.keep('import-null', pg_temp.import(null));
select pg_temp.keep('import-null-correlation', private.import_role_inputs_as_context(10, null));
set local role provena_migrator;
select is((select pg_catalog.array_agg(v order by name) from r
  where name in ('import-zero', 'import-101', 'import-null', 'import-null-correlation')),
  array['{"outcome":"invalid_request"}'::jsonb, '{"outcome":"invalid_request"}'::jsonb, '{"outcome":"invalid_request"}'::jsonb,
    '{"outcome":"invalid_request"}'::jsonb], 'a batch of 0 or 101, no batch or no correlation id is refused');
select is(pg_temp.counts(), (select v->>'c' from r where name = 'sources-before-refusals'), 'a refused batch wrote nothing');
select is((select pg_catalog.count(*)::integer from app.context_item_imports as import_row
  where import_row.source_id = any(array[pg_temp.c(615), pg_temp.c(616)])), 0,
  'the sources of an archived Role and of an archived Company were never imported');
select is((select pg_temp.source_digest()), (select v->>'d' from r where name = 'sources-before-refusals'),
  'the source rows are unchanged after every run');

select * from finish();
rollback;
