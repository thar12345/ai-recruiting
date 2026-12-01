-- Submitted context items: where they live, the single worker door that accepts their parts, and what
-- that door refuses.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36600000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.h(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.sha(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(value, 'UTF8')), 'hex');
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

-- A valid connector item row with the given overrides.
create function pg_temp.item_json(p_override jsonb) returns jsonb language sql as $fn$
  select pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(), 'company_id', pg_temp.c(21),
    'connection_id', pg_temp.c(31), 'provenance', 'assistant_reported', 'kind', 'note',
    'source_group', 'slack', 'origin_label', 'Slack · Hiring', 'title', 'Fixture note', 'part_count', 1,
    'status', 'receiving', 'received_at', pg_catalog.transaction_timestamp(),
    'receiving_expires_at', pg_catalog.transaction_timestamp() + interval '24 hours',
    'correlation_id', pg_catalog.gen_random_uuid()) || p_override;
$fn$;
create function pg_temp.done(p_extra jsonb default '{}') returns jsonb language sql as $fn$
  select pg_catalog.jsonb_build_object('status', 'complete', 'content', 'x', 'content_sha256', pg_temp.h('x'),
    'byte_length', 1, 'segment_count', 1, 'completed_at', pg_catalog.transaction_timestamp()) || p_extra;
$fn$;
create function pg_temp.try_item(p_override jsonb) returns text language plpgsql as $fn$
declare violated_name text; msg text;
begin
  insert into app.context_items
  select * from pg_catalog.jsonb_populate_record(null::app.context_items, pg_temp.item_json(p_override));
  raise exception 'row accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'row accepted' then 'none' else coalesce(nullif(violated_name, ''), sqlstate) end;
end
$fn$;

-- The door as the calling role, with defaults for everything a case does not vary.
create function pg_temp.sub(p_content text, p_idem text,
  p_conn uuid default pg_temp.c(31), p_company uuid default pg_temp.c(21), p_role uuid default null,
  p_kind text default 'note', p_group text default 'slack', p_origin text default 'Slack · Hiring',
  p_title text default 'Hiring note', p_url text default null, p_date date default null,
  p_key text default null, p_idx integer default 1, p_count integer default 1,
  p_corr uuid default pg_temp.c(900), p_ask uuid default null) returns jsonb language sql as $fn$
  select private.accept_context_item_part(p_conn, p_company, p_ask, p_role, p_kind, p_group, p_origin, p_title,
    p_url, p_date, p_key, p_idx, p_count, p_content, p_idem, p_corr);
$fn$;

-- The opaque reference of a fixture Role, as the assistant is shown it.
create function pg_temp.ref(n integer) returns uuid language sql stable security definer as $fn$
  select role_row.public_id from app.roles as role_row where role_row.id = pg_temp.c(n);
$fn$;

create temp table r (name text not null, v jsonb not null);
grant all on r to provena_worker, provena_migrator;
create function pg_temp.res(p_name text) returns jsonb language sql stable as $fn$
  select v from r where name = p_name;
$fn$;
create function pg_temp.sub_into(p_name text, p_result jsonb) returns void language sql as $fn$
  insert into r (name, v) values (p_name, p_result);
$fn$;
grant execute on function pg_temp.c(integer), pg_temp.h(text), pg_temp.sha(text), pg_temp.try_sql(text),
  pg_temp.item_json(jsonb), pg_temp.done(jsonb), pg_temp.try_item(jsonb), pg_temp.res(text),
  pg_temp.sub_into(text, jsonb), pg_temp.ref(integer),
  pg_temp.sub(text, text, uuid, uuid, uuid, text, text, text, text, text, date, text, integer, integer, uuid, uuid)
  to provena_worker, provena_migrator;

select ok(exists(select 1 from app.schema_revisions where revision = '20261130133842'
  and minimum_runtime_revision = '20261130074140' and release_sha is null),
  'the context item revision is additive and keeps the runtime floor');

select has_function('private', 'accept_context_item_part',
  array['uuid','uuid','uuid','uuid','text','text','text','text','text','date','text','integer','integer','text','text','uuid'],
  'the accept door exists');
select has_function('private', 'segment_context_item_text', array['text','text'], 'the segmenter exists');

select ok(not exists(
  select 1 from (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,
    'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)',
    'EXECUTE')),
  'no role but the worker runtime can call the accept door');
select ok(pg_catalog.has_function_privilege('provena_worker',
  'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)',
  'EXECUTE'), 'the worker runtime can call the accept door');
select ok(not exists(
  select 1 from (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, 'private.segment_context_item_text(text,text)', 'EXECUTE')),
  'no runtime role can call the segmenter');
select is((select pg_catalog.array_agg(proc.provolatile::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc proc where proc.oid = any(array[
    'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)'::regprocedure,
    'private.segment_context_item_text(text,text)'::regprocedure])),
  array['v', 'i'], 'the door is volatile and the segmenter immutable');
select ok(not exists(select 1 from pg_catalog.pg_proc proc
  where proc.oid = any(array[
    'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)'::regprocedure,
    'private.segment_context_item_text(text,text)'::regprocedure])
    and proc.proconfig is distinct from array['search_path=""']),
  'both functions have an empty search path');
select ok((select proc.prosecdef from pg_catalog.pg_proc proc where proc.oid =
  'private.accept_context_item_part(uuid,uuid,uuid,uuid,text,text,text,text,text,date,text,integer,integer,text,text,uuid)'::regprocedure),
  'the accept door is security definer');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class
  where oid = any(array['app.context_items'::regclass, 'app.context_item_parts'::regclass,
    'app.context_item_segments'::regclass, 'app.context_item_refusals'::regclass,
    'app.context_item_daily_counters'::regclass]) and relrowsecurity), 5,
  'row-level security is on for all five context tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.context_items'::regclass, 'app.context_item_parts'::regclass,
    'app.context_item_segments'::regclass, 'app.context_item_refusals'::regclass,
    'app.context_item_daily_counters'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no table privilege on the context tables');
select is((select pg_catalog.array_agg(distinct polname::text) from pg_catalog.pg_policy
  where polrelid = any(array['app.context_items'::regclass, 'app.context_item_parts'::regclass,
    'app.context_item_segments'::regclass, 'app.context_item_refusals'::regclass,
    'app.context_item_daily_counters'::regclass])),
  array['backup_select'], 'only the backup read policy exists on the context tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.context_items', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_item_parts', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_item_segments', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_item_refusals', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_item_daily_counters', 'select'),
  'the backup role can read all five context tables');
select is((select pg_catalog.array_agg(column_name::text order by column_name collate pg_catalog."C")
  from information_schema.columns where table_schema = 'app' and table_name = 'context_item_refusals'),
  array['company_id', 'connection_id', 'correlation_id', 'id', 'occurred_at', 'reason', 'source_group'],
  'a refusal row has no column that could hold a title, a key or text');
select is((select pg_catalog.array_agg(column_name::text order by column_name collate pg_catalog."C")
  from information_schema.columns where table_schema = 'app' and table_name = 'context_item_daily_counters'),
  array['byte_count', 'connection_id', 'day_started_on', 'item_count', 'updated_at'],
  'a counter row holds only counts');

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'context-owner@example.test', 'Context Owner');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Context', 'acme-context', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Context', 'beta-context', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived Context', 'gamma-archived-context', 'UTC', 'archived', pg_catalog.now(),
  pg_temp.c(11));
insert into app.roles(id, company_id, title, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Platform Engineer', pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(22), 'Beta Designer', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id)
values (pg_temp.c(52), pg_temp.c(21), 'Acme Archived Role', 'archived', 'UTC', pg_catalog.now(), pg_temp.c(11));
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://context.example.test/meta', 'cimd', 'Context Client',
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
select pg_temp.mkconn(pg_temp.c(31), pg_temp.c(21), 'Ada Context',
  array['slack', 'google_drive', 'notion', 'meeting_notes']);
select pg_temp.mkconn(pg_temp.c(32), pg_temp.c(21), 'Bo Context', array['slack', 'google_drive']);
select pg_temp.mkconn(pg_temp.c(33), pg_temp.c(22), 'Cy Context');
select pg_temp.mkconn(pg_temp.c(34), pg_temp.c(21), 'Dee Inactive', array['slack']);
select pg_temp.mkconn(pg_temp.c(35), pg_temp.c(23), 'Eli Archived', array['slack']);
select pg_temp.mkconn(pg_temp.c(36), pg_temp.c(21), 'Fay Caps', array['slack']);
select pg_temp.mkconn(pg_temp.c(37), pg_temp.c(21), 'Gus Expiry', array['slack']);
select pg_temp.mkconn(pg_temp.c(38), pg_temp.c(21), 'Hal Size', array['slack', 'google_drive', 'other_documents']);
select pg_temp.mkconn(pg_temp.c(39), pg_temp.c(21), 'Ira Replay', array['slack']);
update app.client_connections
set status = 'inactive', ended_at = pg_catalog.now(), end_reason = 'client_revocation'
where id = pg_temp.c(34);

-- Constraints, by direct insert as the owner.
select is(pg_temp.try_item('{}'), 'none', 'a well-formed connector item is accepted');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('provenance', 'member', 'connection_id', null,
  'added_by_member_id', pg_temp.c(11), 'source_group', 'member_paste')), 'none',
  'a well-formed Member item is accepted');
select is(pg_temp.try_item('{"source_group":"member_paste"}'), 'context_items_provenance_pairing',
  'a connector item cannot claim a Provena-side source group');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('provenance', 'member', 'added_by_member_id', pg_temp.c(11),
  'source_group', 'member_paste')), 'context_items_provenance_pairing', 'a Member item cannot name a connection');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('provenance', 'member', 'connection_id', null,
  'source_group', 'member_paste')), 'context_items_provenance_pairing', 'a Member item must name its Member');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('provenance', 'member', 'connection_id', null,
  'added_by_member_id', pg_temp.c(11))), 'context_items_provenance_pairing',
  'a Member item cannot claim one of the six client groups');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('added_by_member_id', pg_temp.c(11))),
  'context_items_provenance_pairing', 'a connector item cannot name a Member');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('connection_id', null)),
  'context_items_provenance_pairing', 'a connector item must name its connection');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('item_key_hash', pg_temp.h('k'))),
  'context_items_item_key', 'an item key without parts is refused');
select is(pg_temp.try_item('{"part_count":2}'), 'context_items_item_key', 'parts without an item key are refused');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('part_count', 2, 'item_key_hash', pg_temp.h('k'))), 'none',
  'a two-part item with its key is accepted');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('part_count', 51, 'item_key_hash', pg_temp.h('k'))),
  'context_items_part_count_check', 'fifty-one parts are refused');
select is(pg_temp.try_item('{"content":"text"}'), 'context_items_content', 'text on a receiving item is refused');
select is(pg_temp.try_item(pg_temp.done('{"content":null}')), 'context_items_content',
  'a complete item without text is refused');
select is(pg_temp.try_item(pg_temp.done()), 'none', 'a complete item with text and digest is accepted');
select is(pg_temp.try_item(pg_temp.done('{"segment_count":null}')), 'context_items_digest',
  'a complete item needs its segment count');
select is(pg_temp.try_item(pg_temp.done('{"completed_at":null}')), 'context_items_completed',
  'a complete item needs its completion time');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('status', 'refused', 'refusal_reason', 'duplicate',
  'refused_at', pg_catalog.transaction_timestamp())), 'context_items_duplicate',
  'a duplicate refusal must point at the item it repeated');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('status', 'refused', 'refusal_reason', 'too_large',
  'refused_at', pg_catalog.transaction_timestamp(), 'duplicate_of_item_id', pg_catalog.gen_random_uuid())),
  'context_items_duplicate', 'a duplicate reference needs the duplicate reason');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('status', 'refused',
  'refused_at', pg_catalog.transaction_timestamp())), 'context_items_refused_reason',
  'a refused item needs a reason');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('status', 'refused', 'refusal_reason', 'too_large')),
  'context_items_refused_at', 'a refused item needs its refusal time');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('status', 'refused', 'refusal_reason', 'too_large',
  'refused_at', pg_catalog.transaction_timestamp())), 'none', 'a too_large refusal without text is accepted');
select is(pg_temp.try_item('{"status":"redacted"}'), 'context_items_completed',
  'a redacted item needs a completion time and digests');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('role_id', pg_temp.c(53))), 'context_items_role_fkey',
  'a Company A item cannot name a Company B Role');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('role_id', pg_temp.c(51))), 'none',
  'a Company A item can name a Company A Role');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('connection_id', pg_temp.c(33))),
  'context_items_connection_fkey', 'a Company A item cannot name a Company B connection');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('receiving_expires_at',
  pg_catalog.transaction_timestamp() + interval '25 hours')), 'context_items_receiving_expiry',
  'an item expires exactly 24 hours after it arrived');
select is(pg_temp.try_item('{"kind":"memo"}'), 'context_items_kind_check', 'an unknown kind is refused');
select is(pg_temp.try_item('{"title":"Two  spaces"}'), 'context_items_title_check', 'a title with a double space is refused');
select is(pg_temp.try_item('{"origin_label":""}'), 'context_items_origin_label_check', 'an empty origin label is refused');
select is(pg_temp.try_item('{"source_url":"http://files.example.test/a"}'), 'context_items_source_url_check',
  'a link that is not https is refused');
select is(pg_temp.try_item('{"source_dated_on":"1980-01-01"}'), 'context_items_source_dated_on_check',
  'a source date before 1990 is refused');
select is(pg_temp.try_item('{"duplicate_of_item_id":null,"correlation_id":null}'), '23502',
  'an item needs a correlation id');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_items
  select (pg_catalog.jsonb_populate_record(null::app.context_items, pg_temp.item_json(%L::jsonb || pg_catalog.jsonb_build_object(
    'id', pg_catalog.gen_random_uuid(), 'correlation_id', pg_catalog.gen_random_uuid())))).*
  from pg_catalog.generate_series(1, 2)$sql$, pg_temp.done()::text)),
  'context_items_content_key', 'two complete items with one digest and no Role are refused (nulls not distinct)');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_items
  select (pg_catalog.jsonb_populate_record(null::app.context_items, pg_temp.item_json(%L::jsonb || pg_catalog.jsonb_build_object(
    'id', pg_catalog.gen_random_uuid(), 'correlation_id', pg_catalog.gen_random_uuid(),
    'role_id', case when n = 1 then null else pg_temp.c(51) end)))).*
  from pg_catalog.generate_series(1, 2) n$sql$, pg_temp.done()::text)),
  'none', 'one digest is allowed once Company-wide and once for a Role');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_items
  select (pg_catalog.jsonb_populate_record(null::app.context_items, pg_temp.item_json(%L::jsonb || pg_catalog.jsonb_build_object(
    'id', pg_catalog.gen_random_uuid(), 'correlation_id', pg_catalog.gen_random_uuid(),
    'status', case when n = 1 then 'complete' else 'refused' end,
    'content', case when n = 1 then 'x' else null end,
    'refusal_reason', case when n = 1 then null else 'too_large' end,
    'refused_at', case when n = 1 then null else pg_catalog.transaction_timestamp() end,
    'completed_at', case when n = 1 then pg_catalog.transaction_timestamp() else null end)))).*
  from pg_catalog.generate_series(1, 2) n$sql$, pg_temp.done()::text)),
  'none', 'a refused item may share the digest of a complete one');
select is(pg_temp.try_sql($sql$insert into app.context_item_parts
  values (pg_catalog.gen_random_uuid(), 1, 'x', 'bad', 1, pg_catalog.now())$sql$), 'context_item_parts_sha256_check',
  'a part digest must be hex');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_segments
  values (%L, 1, pg_catalog.repeat('a', 10001))$sql$, pg_temp.c(1))), 'context_item_segments_text_check',
  'a segment over 10000 characters is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_segments
  values (%L, 0, 'a')$sql$, pg_temp.c(1))), 'context_item_segments_position_check', 'a segment position starts at 1');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_refusals
  (connection_id, company_id, reason, source_group, correlation_id)
  values (%L, %L, 'source_not_allowed', 'member_paste', pg_catalog.gen_random_uuid())$sql$,
  pg_temp.c(31), pg_temp.c(21))), 'context_item_refusals_source_group_check',
  'a refusal names one of the six client groups');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_refusals
  (connection_id, company_id, reason, source_group, correlation_id)
  values (%L, %L, 'source_not_allowed', 'slack', pg_catalog.gen_random_uuid())$sql$,
  pg_temp.c(31), pg_temp.c(22))), 'context_item_refusals_connection_fkey',
  'a refusal cannot pair a connection with another Company');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_daily_counters
  values (%L, current_date, -1, 0, pg_catalog.now())$sql$, pg_temp.c(31))), 'context_item_daily_counters_item_check',
  'a negative item count is refused');
select is((select pg_catalog.count(*)::integer from app.context_items), 0,
  'the rolled back inserts left no item behind');

-- The segmenter, called directly as the owner.
select is((select pg_catalog.array_agg(seg_text order by seg_position)
  from private.segment_context_item_text(E'  first\n\n\t\nsecond  \nthird\n', 'lines')),
  array['  first', 'second  ', 'third'], 'lines mode drops blank lines and keeps the text exactly');
select is((select pg_catalog.array_agg(seg_text order by seg_position)
  from private.segment_context_item_text(E'alpha\nbeta\n \t \ngamma\n\n\n\ndelta', 'paragraphs')),
  array[E'alpha\nbeta', 'gamma', 'delta'],
  'paragraph mode splits on blank lines, including ones with spaces or tabs, and keeps the inner newline');
select is((select pg_catalog.array_agg(seg_text order by seg_position)
  from private.segment_context_item_text(E'\n\nlead\n\n', 'paragraphs')),
  array['lead'], 'leading and trailing blank lines make no empty paragraph');
select is((select pg_catalog.array_agg(pg_catalog.char_length(seg_text) order by seg_position)
  from private.segment_context_item_text(pg_catalog.repeat('x', 25000), 'lines')),
  array[10000, 10000, 5000], 'a 25000 character unit becomes three segments');
select is((select pg_catalog.array_agg(seg_position order by seg_position)
  from private.segment_context_item_text(E'a\n' || pg_catalog.repeat('b', 25000) || E'\n\n\nc', 'lines')),
  array[1, 2, 3, 4, 5], 'positions run from 1 with no gaps');
select is((select pg_catalog.array_agg(pg_catalog.char_length(seg_text) order by seg_position)
  from private.segment_context_item_text(pg_catalog.repeat('é', 10001), 'paragraphs')),
  array[10000, 1], 'a unit is cut by characters, not bytes');
select is((select pg_catalog.count(*)::integer from private.segment_context_item_text(E' \n\t\n ', 'lines')), 0,
  'text of only whitespace has no segments');
select is((select pg_catalog.count(*)::integer from private.segment_context_item_text('text', 'sentences')), 0,
  'an unknown mode has no segments');

-- Allowed sources, scope and shapes, before anything is stored.
set local role provena_worker;
select pg_temp.sub_into('gmail', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer, gmail copy.', 'gmail-1',
  p_group => 'gmail', p_title => 'Zebra Title Fixture', p_origin => 'Gmail · Zebra Origin'));
select pg_temp.sub_into('gmail-replay', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer, gmail copy.', 'gmail-1',
  p_group => 'gmail', p_title => 'Zebra Title Fixture', p_origin => 'Gmail · Zebra Origin'));
select pg_temp.sub_into('provena-group', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'provena-group-1',
  p_group => 'member_paste'));
select pg_temp.sub_into('other-company', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'other-company-1',
  p_company => pg_temp.c(22)));
select pg_temp.sub_into('role-b', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'role-b-1',
  p_role => pg_temp.ref(53)));
select pg_temp.sub_into('role-b-replay', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'role-b-1',
  p_role => pg_temp.ref(53)));
select pg_temp.sub_into('role-archived', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'role-archived-1',
  p_role => pg_temp.ref(52)));
select pg_temp.sub_into('role-unknown', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'role-unknown-1',
  p_role => pg_catalog.gen_random_uuid()));
select pg_temp.sub_into('inactive', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'inactive-1',
  p_conn => pg_temp.c(34)));
select pg_temp.sub_into('archived-company', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'archived-company-1',
  p_conn => pg_temp.c(35), p_company => pg_temp.c(23)));
select pg_temp.sub_into('unknown-connection', pg_temp.sub('Northwind Capital wants a Staff Platform Engineer.', 'unknown-connection-1',
  p_conn => pg_catalog.gen_random_uuid()));
set local role provena_migrator;

select is(pg_temp.res('gmail'), '{"outcome":"source_not_allowed"}'::jsonb,
  'a source group the client did not allow is refused');
select is(pg_temp.res('gmail-replay'), pg_temp.res('gmail'), 'the refusal replays byte for byte under the same key');
select is((select pg_catalog.count(*)::integer from app.context_items), 0, 'a refused source stores no item');
select is((select pg_catalog.count(*)::integer from app.context_item_parts), 0, 'a refused source stores no part');
select is((select pg_catalog.count(*)::integer from app.context_item_refusals), 1,
  'one refusal row exists for the refused source, and the replay added none');
select is((select pg_catalog.jsonb_build_array(connection_id, company_id, reason, source_group)
  from app.context_item_refusals), pg_catalog.jsonb_build_array(pg_temp.c(31), pg_temp.c(21), 'source_not_allowed', 'gmail'),
  'the refusal row names the connection, Company, reason and source group');
select is(pg_temp.res('provena-group'), '{"outcome":"invalid_request"}'::jsonb,
  'a connector cannot claim a Provena-side source group');
select is(pg_temp.res('other-company'), '{"outcome":"not_found"}'::jsonb,
  'a connection with another Company is not found');
select is(pg_temp.res('role-b'), '{"outcome":"not_found"}'::jsonb, 'another Company''s Role is not found');
select is(pg_temp.res('role-b-replay'), pg_temp.res('role-b'), 'the Role refusal replays under the same key');
select is(pg_temp.res('role-archived'), '{"outcome":"not_found"}'::jsonb, 'an archived Role is not found');
select is(pg_temp.res('role-unknown'), '{"outcome":"not_found"}'::jsonb, 'an unknown Role is not found');
select is(pg_temp.res('inactive'), '{"outcome":"not_found"}'::jsonb, 'an inactive connection is not found');
select is(pg_temp.res('archived-company'), '{"outcome":"not_found"}'::jsonb, 'an archived Company is not found');
select is(pg_temp.res('unknown-connection'), '{"outcome":"not_found"}'::jsonb, 'an unknown connection is not found');
select is((select pg_catalog.count(*)::integer from app.context_items where company_id = pg_temp.c(22)), 0,
  'nothing was written for Company B through Company A''s connection');
select is((select pg_catalog.count(*)::integer from app.context_item_daily_counters
  where connection_id in (pg_temp.c(34), pg_temp.c(35))), 0,
  'a connection that is not found gets no counter row');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'context_item.submit'), 4,
  'the source refusal and the three Role refusals were recorded, and no shape or connection refusal was');

-- Shapes: each invalid field is refused before any write.
insert into r (name, v) select 'before-shapes', pg_catalog.jsonb_build_array(
  (select pg_catalog.count(*) from app.context_items), (select pg_catalog.count(*) from app.context_item_parts),
  (select pg_catalog.count(*) from app.context_item_refusals), (select pg_catalog.count(*) from app.idempotency_records),
  (select pg_catalog.count(*) from app.context_item_daily_counters));
set local role provena_worker;
insert into r (name, v)
select 'shape-' || shape.name, private.accept_context_item_part(pg_temp.c(31), pg_temp.c(21), null, null,
  shape.kind, shape.grp, shape.origin, shape.title, shape.url, shape.dated, shape.item_key, shape.idx,
  shape.cnt, shape.content, shape.idem, pg_temp.c(900))
from (values
  ('kind', 'memo', 'slack', 'Slack', 'Title', null::text, null::date, null::text, 1, 1, 'text', 'k1'),
  ('group', 'note', 'sharepoint', 'Slack', 'Title', null, null, null, 1, 1, 'text', 'k2'),
  ('title-double-space', 'note', 'slack', 'Slack', 'Two  spaces', null, null, null, 1, 1, 'text', 'k3'),
  ('title-trailing-space', 'note', 'slack', 'Slack', 'Title ', null, null, null, 1, 1, 'text', 'k4'),
  ('title-long', 'note', 'slack', 'Slack', pg_catalog.repeat('t', 301), null, null, null, 1, 1, 'text', 'k5'),
  ('origin-empty', 'note', 'slack', '', 'Title', null, null, null, 1, 1, 'text', 'k6'),
  ('origin-control', 'note', 'slack', E'Sl\tack', 'Title', null, null, null, 1, 1, 'text', 'k7'),
  ('origin-compat', 'note', 'slack', 'Ｓlack', 'Title', null, null, null, 1, 1, 'text', 'k8'),
  ('url-http', 'note', 'slack', 'Slack', 'Title', 'http://files.example.test/a', null, null, 1, 1, 'text', 'k9'),
  ('url-space', 'note', 'slack', 'Slack', 'Title', 'https://files.example.test/a b', null, null, 1, 1, 'text', 'k10'),
  ('date-future', 'note', 'slack', 'Slack', 'Title', null, current_date + 30, null, 1, 1, 'text', 'k11'),
  ('date-old', 'note', 'slack', 'Slack', 'Title', null, date '1980-01-01', null, 1, 1, 'text', 'k12'),
  ('index-zero', 'note', 'slack', 'Slack', 'Title', 'https://files.example.test/a', null, 'key', 0, 2, 'text', 'k13'),
  ('index-over-count', 'note', 'slack', 'Slack', 'Title', null, null, 'key', 3, 2, 'text', 'k14'),
  ('count-over-max', 'note', 'slack', 'Slack', 'Title', null, null, 'key', 1, 51, 'text', 'k15'),
  ('count-zero', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 0, 'text', 'k16'),
  ('key-on-single', 'note', 'slack', 'Slack', 'Title', null, null, 'key', 1, 1, 'text', 'k17'),
  ('no-key-on-multi', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 2, 'text', 'k18'),
  ('key-space', 'note', 'slack', 'Slack', 'Title', null, null, 'a key', 1, 2, 'text', 'k19'),
  ('key-long', 'note', 'slack', 'Slack', 'Title', null, null, pg_catalog.repeat('k', 201), 1, 2, 'text', 'k20'),
  ('idempotency-space', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, 'text', 'a key'),
  ('idempotency-null', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, 'text', null),
  ('content-empty', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, '', 'k21'),
  ('content-blank', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, E'  \n\t ', 'k22'),
  ('content-bom-only', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, E'﻿', 'k23'),
  ('content-control', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, E'abc\x07def', 'k24'),
  ('content-c1-control', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, E'abc\u0085def', 'k25'),
  ('content-null', 'note', 'slack', 'Slack', 'Title', null, null, null, 1, 1, null, 'k26'),
  ('kind-null', null, 'slack', 'Slack', 'Title', null, null, null, 1, 1, 'text', 'k27'),
  ('title-null', 'note', 'slack', 'Slack', null, null, null, null, 1, 1, 'text', 'k28')
) as shape(name, kind, grp, origin, title, url, dated, item_key, idx, cnt, content, idem);
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from r where name like 'shape-%'), 30, 'thirty invalid shapes were tried');
select is((select pg_catalog.count(*)::integer from r where name like 'shape-%' and v = '{"outcome":"invalid_request"}'::jsonb),
  30, 'every invalid shape is invalid_request');
select is(pg_temp.res('before-shapes'),
  (select pg_catalog.jsonb_build_array(
    (select pg_catalog.count(*) from app.context_items), (select pg_catalog.count(*) from app.context_item_parts),
    (select pg_catalog.count(*) from app.context_item_refusals), (select pg_catalog.count(*) from app.idempotency_records),
    (select pg_catalog.count(*) from app.context_item_daily_counters))),
  'no invalid shape wrote an item, a part, a refusal, an idempotency record or a counter');

-- Single part, the happy path.
set local role provena_worker;
select pg_temp.sub_into('happy', pg_temp.sub(
  E'Northwind Capital wants a Staff Platform Engineer.\r\nThe team is small.\r\n\r\nRemote in Europe.',
  'happy-1', p_role => pg_temp.ref(51), p_kind => 'chat_thread', p_title => 'Hiring thread',
  p_origin => 'Slack · Hiring', p_url => 'https://acme.slack.example.test/archives/C1/p1',
  p_date => date '2026-11-20', p_corr => pg_temp.c(901)));
select pg_temp.sub_into('happy-replay', pg_temp.sub(
  E'Northwind Capital wants a Staff Platform Engineer.\r\nThe team is small.\r\n\r\nRemote in Europe.',
  'happy-1', p_role => pg_temp.ref(51), p_kind => 'chat_thread', p_title => 'Hiring thread',
  p_origin => 'Slack · Hiring', p_url => 'https://acme.slack.example.test/archives/C1/p1',
  p_date => date '2026-11-20', p_corr => pg_temp.c(902)));
select pg_temp.sub_into('happy-conflict', pg_temp.sub(
  E'Northwind Capital wants a Staff Platform Engineer.\r\nThe team is small.\r\n\r\nRemote in Europe.',
  'happy-1', p_role => pg_temp.ref(51), p_kind => 'chat_thread', p_title => 'A different title',
  p_origin => 'Slack · Hiring', p_url => 'https://acme.slack.example.test/archives/C1/p1',
  p_date => date '2026-11-20'));
set local role provena_migrator;

select is(pg_temp.res('happy')->>'outcome', 'accepted', 'a single-part item is accepted');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.res('happy')) k), array['askStatus', 'itemId', 'outboxEventId', 'outcome'],
  'an accepted result has exactly its four keys');
select is(pg_temp.res('happy-replay'), pg_temp.res('happy'), 'the same key and request return the first result byte for byte');
select is(pg_temp.res('happy-conflict'), '{"outcome":"idempotency_conflict"}'::jsonb,
  'the same key with another title is idempotency_conflict');
select is((select pg_catalog.count(*)::integer from app.context_items), 1, 'the replay and the conflict wrote no item');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'context_item.submit'), 5,
  'the accepted call is recorded once and the conflict is not recorded');
select is((select pg_catalog.jsonb_build_array(company_id, role_id, connection_id, added_by_member_id, provenance,
    kind, source_group, origin_label, title, source_url, source_dated_on, status, part_count, correlation_id)
  from app.context_items where id = (pg_temp.res('happy')->>'itemId')::uuid),
  pg_catalog.jsonb_build_array(pg_temp.c(21), pg_temp.c(51), pg_temp.c(31), null, 'assistant_reported',
    'chat_thread', 'slack', 'Slack · Hiring', 'Hiring thread', 'https://acme.slack.example.test/archives/C1/p1',
    '2026-11-20', 'complete', 1, pg_temp.c(901)),
  'the item records its Company, Role, connection, provenance, kind, source, title, link, date and correlation id');
select is((select content from app.context_items where id = (pg_temp.res('happy')->>'itemId')::uuid),
  E'Northwind Capital wants a Staff Platform Engineer.\nThe team is small.\n\nRemote in Europe.',
  'the stored text has LF line endings');
select is((select content_sha256 from app.context_items where id = (pg_temp.res('happy')->>'itemId')::uuid),
  pg_temp.sha(E'Northwind Capital wants a Staff Platform Engineer.\nThe team is small.\n\nRemote in Europe.'),
  'the digest is the SHA-256 of the normalized text');
select is((select byte_length from app.context_items where id = (pg_temp.res('happy')->>'itemId')::uuid),
  pg_catalog.octet_length(E'Northwind Capital wants a Staff Platform Engineer.\nThe team is small.\n\nRemote in Europe.'),
  'the byte length is the UTF-8 length of the normalized text');
select is((select segment_count from app.context_items where id = (pg_temp.res('happy')->>'itemId')::uuid),
  (select pg_catalog.count(*)::integer from app.context_item_segments
    where item_id = (pg_temp.res('happy')->>'itemId')::uuid),
  'the segment count equals the stored segment rows');
select is((select pg_catalog.array_agg(text order by position) from app.context_item_segments
  where item_id = (pg_temp.res('happy')->>'itemId')::uuid),
  array['Northwind Capital wants a Staff Platform Engineer.', 'The team is small.', 'Remote in Europe.'],
  'a chat thread is split by line, with the blank line dropped');
select ok((select received_at is not null and completed_at >= received_at and receiving_expires_at = received_at + interval '24 hours'
    and refusal_reason is null and duplicate_of_item_id is null and content is not null
  from app.context_items where id = (pg_temp.res('happy')->>'itemId')::uuid),
  'the item records when it arrived and when it completed');
select is((select pg_catalog.count(*)::integer from app.context_item_parts), 0, 'no part remains for a complete item');
select is((select pg_catalog.count(*)::integer from app.outbox_events), 1, 'one outbox event was written');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from app.outbox_events, pg_catalog.jsonb_object_keys(payload_json) k),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'the event payload has exactly the eight envelope keys');
select is((select pg_catalog.jsonb_build_array(aggregate_type, aggregate_id, event_type, payload_schema_version,
    payload_json->>'recordId', payload_json->>'companyId', payload_json->>'roleId', payload_json->>'outboxEventId',
    payload_json->>'correlationId', idempotency_key, correlation_id)
  from app.outbox_events),
  pg_catalog.jsonb_build_array('context_item', pg_temp.res('happy')->>'itemId', 'provena/context-item.extraction.requested.v1',
    1, pg_temp.res('happy')->>'itemId', pg_temp.c(21), pg_temp.c(51), pg_temp.res('happy')->>'outboxEventId', pg_temp.c(901),
    'context-item.extraction.requested.v1:' || (pg_temp.res('happy')->>'itemId'), pg_temp.c(901)),
  'the event names the item, Company, Role, event and correlation id and nothing else');
select is((select pg_catalog.count(*)::integer from app.outbox_events where payload_json::text ~ 'Northwind'), 0,
  'the event payload holds no submitted text');
select is((select pg_catalog.jsonb_build_array(item_count, byte_count) from app.context_item_daily_counters
  where connection_id = pg_temp.c(31)),
  pg_catalog.jsonb_build_array(1, pg_catalog.octet_length(
    E'Northwind Capital wants a Staff Platform Engineer.\r\nThe team is small.\r\n\r\nRemote in Europe.')),
  'the counter holds one item and the bytes of the part as sent');

-- A byte-order mark and CRLF give the text of the LF version, so the later LF copy is a duplicate.
set local role provena_worker;
select pg_temp.sub_into('bom', pg_temp.sub(E'﻿alpha\r\nbeta', 'bom-1', p_kind => 'document'));
select pg_temp.sub_into('bom-lf', pg_temp.sub(E'alpha\nbeta', 'bom-2', p_kind => 'document'));
select pg_temp.sub_into('bom-lone-cr', pg_temp.sub(E'alpha\rbeta', 'bom-3', p_kind => 'document'));
set local role provena_migrator;
select is(pg_temp.res('bom')->>'outcome', 'accepted', 'a text with a byte-order mark and CRLF is accepted');
select is((select content from app.context_items where id = (pg_temp.res('bom')->>'itemId')::uuid), E'alpha\nbeta',
  'the byte-order mark is removed and CRLF becomes LF');
select is((select content_sha256 from app.context_items where id = (pg_temp.res('bom')->>'itemId')::uuid),
  pg_temp.sha(E'alpha\nbeta'), 'CRLF and BOM input has the digest of the LF input');
select is(pg_temp.res('bom-lf'), pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', pg_temp.res('bom')->>'itemId',
    'askStatus', 'none'),
  'the LF copy of the same text is a duplicate of the first');
select is(pg_temp.res('bom-lone-cr'), pg_temp.res('bom-lf'), 'a lone CR also becomes LF');
select is((select pg_catalog.array_agg(text order by position) from app.context_item_segments
  where item_id = (pg_temp.res('bom')->>'itemId')::uuid), array[E'alpha\nbeta'],
  'a document is split by paragraph, keeping the inner newline');

-- Dedupe.
set local role provena_worker;
select pg_temp.sub_into('dup-first', pg_temp.sub('Northwind dedupe document, line one. Line two.', 'dup-1'));
select pg_temp.sub_into('dup-second', pg_temp.sub('Northwind dedupe document, line one. Line two.', 'dup-2',
  p_conn => pg_temp.c(32), p_title => 'Another title', p_origin => 'Slack · Other'));
select pg_temp.sub_into('dup-role', pg_temp.sub('Northwind dedupe document, line one. Line two.', 'dup-3',
  p_role => pg_temp.ref(51)));
select pg_temp.sub_into('dup-company-b', pg_temp.sub('Northwind dedupe document, line one. Line two.', 'dup-4',
  p_conn => pg_temp.c(33), p_company => pg_temp.c(22)));
select pg_temp.sub_into('dup-second-replay', pg_temp.sub('Northwind dedupe document, line one. Line two.', 'dup-2',
  p_conn => pg_temp.c(32), p_title => 'Another title', p_origin => 'Slack · Other'));
set local role provena_migrator;
select is(pg_temp.res('dup-first')->>'outcome', 'accepted', 'the first copy is accepted');
select is(pg_temp.res('dup-second'), pg_catalog.jsonb_build_object('outcome', 'duplicate',
  'itemId', pg_temp.res('dup-first')->>'itemId', 'askStatus', 'none'),
  'the same text from another connection of the Company is a duplicate carrying the first item''s id');
select is(pg_temp.res('dup-second-replay'), pg_temp.res('dup-second'), 'the duplicate replays under its key');
select is((select pg_catalog.jsonb_build_array(status, refusal_reason, duplicate_of_item_id, content, content_sha256 is not null,
    segment_count, completed_at is null, refused_at is not null)
  from app.context_items where connection_id = pg_temp.c(32)),
  pg_catalog.jsonb_build_array('refused', 'duplicate', pg_temp.res('dup-first')->>'itemId', null, true, null, true, true),
  'the duplicate keeps a refused row pointing at the first item, with no text');
select is((select pg_catalog.count(*)::integer from app.context_items
  where company_id = pg_temp.c(21) and role_id is null and status = 'complete'
    and content = 'Northwind dedupe document, line one. Line two.'), 1, 'exactly one complete copy exists for the Company');
select is((select pg_catalog.count(*)::integer from app.outbox_events where aggregate_id =
  (select id from app.context_items where connection_id = pg_temp.c(32))), 0, 'a duplicate has no event');
select is((select pg_catalog.count(*)::integer from app.outbox_events), 5,
  'only complete items have events: the thread, the BOM text, the first copy, its Role copy and Company B''s copy');
select is(pg_temp.res('dup-role')->>'outcome', 'accepted', 'the same text scoped to a Role is a different scope');
select is(pg_temp.res('dup-company-b')->>'outcome', 'accepted', 'the same text in another Company is accepted');
select is((select pg_catalog.jsonb_build_array(item_count) from app.context_item_daily_counters
  where connection_id = pg_temp.c(32)), pg_catalog.jsonb_build_array(1),
  'the duplicate counted as a new item for its connection');

-- Multipart.
set local role provena_worker;
select pg_temp.sub_into('mp-3', pg_temp.sub('Delta line', 'mp-3', p_kind => 'chat_thread', p_key => 'thread-key', p_idx => 3, p_count => 3,
  p_title => 'Long thread'));
select pg_temp.sub_into('mp-1', pg_temp.sub(E'Alpha Northwind line\r\nBeta line\r', 'mp-1', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 1, p_count => 3, p_title => 'Long thread'));
set local role provena_migrator;
insert into r (name, v) select 'mp-counter', pg_catalog.to_jsonb(byte_count)
from app.context_item_daily_counters where connection_id = pg_temp.c(31);
set local role provena_worker;
select pg_temp.sub_into('mp-1-retry', pg_temp.sub(E'Alpha Northwind line\r\nBeta line\r', 'mp-1-retry', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 1, p_count => 3, p_title => 'Long thread'));
set local role provena_migrator;
select is(pg_temp.res('mp-3')->>'outcome', 'received', 'the third part first is received');
select is((pg_temp.res('mp-3')->>'receivedPartCount')::integer || '/' || (pg_temp.res('mp-3')->>'partCount'), '1/3',
  'one of three parts has arrived');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.res('mp-3')) k), array['askStatus', 'itemId', 'outcome', 'partCount', 'receivedPartCount'],
  'a received result has exactly its five keys');
select is(pg_temp.res('mp-1')->>'receivedPartCount', '2', 'the first part makes two of three');
select is(pg_temp.res('mp-1')->>'itemId', pg_temp.res('mp-3')->>'itemId', 'every part of the item names the same item');
select is(pg_temp.res('mp-1-retry')->>'outcome', 'received', 'a retried part is received');
select is(pg_temp.res('mp-1-retry')->>'receivedPartCount', '2', 'a retried part adds nothing');
select is((select pg_catalog.to_jsonb(byte_count) from app.context_item_daily_counters where connection_id = pg_temp.c(31)),
  pg_temp.res('mp-counter'), 'a retried part does not move the byte counter');

set local role provena_worker;
select pg_temp.sub_into('mp-1-conflict', pg_temp.sub('Different first part', 'mp-1-conflict', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 1, p_count => 3, p_title => 'Long thread'));
select pg_temp.sub_into('mp-title', pg_temp.sub(E'\nGamma line\r\n', 'mp-title', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 2, p_count => 3, p_title => 'Another title'));
select pg_temp.sub_into('mp-kind', pg_temp.sub(E'\nGamma line\r\n', 'mp-kind', p_kind => 'document',
  p_key => 'thread-key', p_idx => 2, p_count => 3, p_title => 'Long thread'));
select pg_temp.sub_into('mp-count', pg_temp.sub(E'\nGamma line\r\n', 'mp-count', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 2, p_count => 4, p_title => 'Long thread'));
select pg_temp.sub_into('mp-role', pg_temp.sub(E'\nGamma line\r\n', 'mp-role', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 2, p_count => 3, p_title => 'Long thread', p_role => pg_temp.ref(51)));
select pg_temp.sub_into('mp-group', pg_temp.sub(E'\nGamma line\r\n', 'mp-group', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 2, p_count => 3, p_title => 'Long thread', p_group => 'google_drive'));
set local role provena_migrator;
select is(pg_temp.res('mp-1-conflict'), '{"outcome":"part_conflict"}'::jsonb, 'the same index with other text is part_conflict');
select is(pg_temp.res('mp-title'), '{"outcome":"part_conflict"}'::jsonb, 'a changed title is part_conflict');
select is(pg_temp.res('mp-kind'), '{"outcome":"part_conflict"}'::jsonb, 'a changed kind is part_conflict');
select is(pg_temp.res('mp-count'), '{"outcome":"part_conflict"}'::jsonb, 'a changed part count is part_conflict');
select is(pg_temp.res('mp-role'), '{"outcome":"part_conflict"}'::jsonb, 'a changed Role is part_conflict');
select is(pg_temp.res('mp-group'), '{"outcome":"part_conflict"}'::jsonb, 'a changed source group is part_conflict');
select is((select pg_catalog.count(*)::integer from app.context_item_parts
  where item_id = (pg_temp.res('mp-3')->>'itemId')::uuid), 2, 'the refused parts stored nothing');

set local role provena_worker;
select pg_temp.sub_into('mp-2', pg_temp.sub(E'\nGamma line\r\n', 'mp-2', p_kind => 'chat_thread',
  p_key => 'thread-key', p_idx => 2, p_count => 3, p_title => 'Long thread'));
select pg_temp.sub_into('mp-late', pg_temp.sub('Delta line', 'mp-late', p_kind => 'chat_thread', p_key => 'thread-key',
  p_idx => 3, p_count => 3, p_title => 'Long thread'));
set local role provena_migrator;
select is(pg_temp.res('mp-2')->>'outcome', 'accepted', 'the last part completes the item');
select is(pg_temp.res('mp-2')->>'itemId', pg_temp.res('mp-3')->>'itemId', 'the completed item is the one the parts built');
select is((select content from app.context_items where id = (pg_temp.res('mp-2')->>'itemId')::uuid),
  E'Alpha Northwind line\nBeta line\nGamma line\nDelta line',
  'the content is the parts in index order, with the CRLF split across two parts as one LF');
select is((select content_sha256 from app.context_items where id = (pg_temp.res('mp-2')->>'itemId')::uuid),
  pg_temp.sha(E'Alpha Northwind line\nBeta line\nGamma line\nDelta line'), 'the digest covers the assembled text');
select is((select pg_catalog.array_agg(text order by position) from app.context_item_segments
  where item_id = (pg_temp.res('mp-2')->>'itemId')::uuid),
  array['Alpha Northwind line', 'Beta line', 'Gamma line', 'Delta line'], 'the segments are the four lines');
select is((select pg_catalog.count(*)::integer from app.context_item_parts), 0, 'no part remains after the item completed');
select is((select pg_catalog.count(*)::integer from app.outbox_events where aggregate_id = (pg_temp.res('mp-2')->>'itemId')::uuid), 1,
  'the item has one event');
select is(pg_temp.res('mp-late'), pg_catalog.jsonb_build_object('outcome', 'accepted',
  'itemId', pg_temp.res('mp-2')->>'itemId', 'outboxEventId', null, 'askStatus', 'none'),
  'a late part of a complete item is accepted with no event');
select is((select pg_catalog.count(*)::integer from app.outbox_events where aggregate_id = (pg_temp.res('mp-2')->>'itemId')::uuid), 1,
  'a late part wrote no second event');
select is((select pg_catalog.count(*)::integer from app.context_items where item_key_hash is not null), 1,
  'one item holds the key, and only its hash is stored');
select ok(not exists(select 1 from app.context_items where item_key_hash = 'thread-key'), 'the raw item key is not stored');

-- An item key reused for something else is checked against the item it names.
set local role provena_worker;
select pg_temp.sub_into('reuse-title', pg_temp.sub('Delta line', 'reuse-title', p_kind => 'chat_thread', p_key => 'thread-key',
  p_idx => 3, p_count => 3, p_title => 'A different document'));
select pg_temp.sub_into('reuse-role', pg_temp.sub('Delta line', 'reuse-role', p_kind => 'chat_thread', p_key => 'thread-key',
  p_idx => 3, p_count => 3, p_title => 'Long thread', p_role => pg_temp.ref(51)));
select pg_temp.sub_into('reuse-text', pg_temp.sub('A different delta', 'reuse-text', p_kind => 'chat_thread', p_key => 'thread-key',
  p_idx => 3, p_count => 3, p_title => 'Long thread'));
select pg_temp.sub_into('reuse-count', pg_temp.sub('Delta line', 'reuse-count', p_kind => 'chat_thread', p_key => 'thread-key',
  p_idx => 3, p_count => 4, p_title => 'Long thread'));
select pg_temp.sub_into('reuse-exact', pg_temp.sub('Delta line', 'reuse-exact', p_kind => 'chat_thread', p_key => 'thread-key',
  p_idx => 3, p_count => 3, p_title => 'Long thread'));
set local role provena_migrator;
select is(pg_temp.res('reuse-title'), '{"outcome":"part_conflict"}'::jsonb,
  'a complete item''s key reused for another document is part_conflict');
select is(pg_temp.res('reuse-role'), '{"outcome":"part_conflict"}'::jsonb,
  'a complete item''s key reused for another Role is part_conflict');
select is(pg_temp.res('reuse-text'), '{"outcome":"part_conflict"}'::jsonb,
  'a complete item''s key reused with other text for a part is part_conflict');
select is(pg_temp.res('reuse-count'), '{"outcome":"part_conflict"}'::jsonb,
  'a complete item''s key reused with another part count is part_conflict');
select is(pg_temp.res('reuse-exact')->>'outcome', 'accepted', 'an exact retry of a complete item''s part is still accepted');
select is((select pg_catalog.array_length(part_digests, 1) from app.context_items where id = (pg_temp.res('mp-2')->>'itemId')::uuid), 3,
  'a complete item keeps one digest per part');
select is((select part_digests[3] from app.context_items where id = (pg_temp.res('mp-2')->>'itemId')::uuid), pg_temp.sha('Delta line'),
  'the digest of a part is the SHA-256 of the part as sent');

-- A multipart duplicate, parts in the other order.
set local role provena_worker;
select pg_temp.sub_into('mpd-2', pg_temp.sub(' Line two.', 'mpd-2', p_conn => pg_temp.c(32), p_key => 'dup-key', p_idx => 2, p_count => 2));
select pg_temp.sub_into('mpd-1', pg_temp.sub('Northwind dedupe document, line one.', 'mpd-1', p_conn => pg_temp.c(32), p_key => 'dup-key',
  p_idx => 1, p_count => 2));
select pg_temp.sub_into('mpd-retry', pg_temp.sub('Northwind dedupe document, line one.', 'mpd-retry', p_conn => pg_temp.c(32),
  p_key => 'dup-key', p_idx => 1, p_count => 2));
set local role provena_migrator;
select is(pg_temp.res('mpd-2')->>'outcome', 'received', 'the first part of a multipart duplicate is received');
select is(pg_temp.res('mpd-1'), pg_catalog.jsonb_build_object('outcome', 'duplicate', 'itemId', pg_temp.res('dup-first')->>'itemId',
    'askStatus', 'none'),
  'a multipart duplicate gives the same result');
select is(pg_temp.res('mpd-retry'), pg_temp.res('mpd-1'), 'a later part under the item key repeats the duplicate');
select is((select pg_catalog.count(*)::integer from app.context_item_parts where item_id in
  (select id from app.context_items where connection_id = pg_temp.c(32))), 0, 'the duplicate item holds no part');
select is((select pg_catalog.count(*)::integer from app.context_items
  where company_id = pg_temp.c(21) and role_id is null and status = 'complete'
    and content = 'Northwind dedupe document, line one. Line two.'), 1, 'still exactly one complete copy exists');

-- Size.
set local role provena_worker;
select pg_temp.sub_into('size-max', pg_temp.sub(pg_catalog.repeat('a', 100000), 'size-1', p_conn => pg_temp.c(38), p_kind => 'document'));
select pg_temp.sub_into('size-over', pg_temp.sub(pg_catalog.repeat('a', 100001), 'size-2', p_conn => pg_temp.c(38), p_kind => 'document'));
select pg_temp.sub_into('size-multibyte', pg_temp.sub(pg_catalog.repeat('é', 100000), 'size-3', p_conn => pg_temp.c(38), p_kind => 'document'));
select pg_temp.sub_into('size-over-replay', pg_temp.sub(pg_catalog.repeat('a', 100001), 'size-2', p_conn => pg_temp.c(38), p_kind => 'document'));
set local role provena_migrator;
select is(pg_temp.res('size-max')->>'outcome', 'accepted', 'a part of 100000 characters is accepted');
select is((select segment_count from app.context_items where id = (pg_temp.res('size-max')->>'itemId')::uuid), 10,
  'a 100000 character paragraph is cut into ten segments');
select is(pg_temp.res('size-over'), '{"outcome":"too_large"}'::jsonb, 'a part of 100001 characters is too_large');
select is(pg_temp.res('size-over-replay'), pg_temp.res('size-over'), 'the size refusal replays under its key');
select is((select pg_catalog.jsonb_build_array(reason, source_group) from app.context_item_refusals
  where connection_id = pg_temp.c(38)), pg_catalog.jsonb_build_array('too_large', 'slack'),
  'one refusal row records the oversized part, with no text');
select is(pg_temp.res('size-multibyte')->>'outcome', 'accepted', '100000 multibyte characters are accepted');
select is((select byte_length from app.context_items where id = (pg_temp.res('size-multibyte')->>'itemId')::uuid), 200000,
  'the byte length counts bytes, not characters');
select is((select pg_catalog.count(*)::integer from app.context_items where connection_id = pg_temp.c(38)), 2,
  'the oversized part stored no item');

set local role provena_worker;
select pg_temp.sub_into('big-9', pg_temp.sub(pg_catalog.repeat('b', 100000), 'big-9', p_conn => pg_temp.c(38), p_kind => 'document',
  p_key => 'big-key', p_idx => 9, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '1', 'big-1', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 1, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '2', 'big-2', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 2, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '3', 'big-3', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 3, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '4', 'big-4', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 4, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '5', 'big-5', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 5, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '6', 'big-6', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 6, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '7', 'big-7', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 7, p_count => 10));
select pg_temp.sub_into('big-others', pg_temp.sub(pg_catalog.repeat('b', 99999) || '8', 'big-8', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 8, p_count => 10));
select pg_temp.sub_into('big-10', pg_temp.sub(pg_catalog.repeat('b', 100000), 'big-10', p_conn => pg_temp.c(38), p_kind => 'document',
  p_key => 'big-key', p_idx => 10, p_count => 10));
select pg_temp.sub_into('big-retry', pg_temp.sub(pg_catalog.repeat('b', 99999) || '1', 'big-retry', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 1, p_count => 10));
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from r where name = 'big-others' and v->>'outcome' = 'received'), 8,
  'eight parts of 100000 bytes are received');
select is((select pg_catalog.max((v->>'receivedPartCount')::integer) from r where name = 'big-others'), 9,
  'nine parts of 100000 bytes total 900000 bytes, which is allowed');
select is(pg_temp.res('big-10'), '{"outcome":"too_large"}'::jsonb, 'the tenth part takes the item over 900000 bytes');
select is((select pg_catalog.jsonb_build_array(status, refusal_reason, content, refused_at is not null)
  from app.context_items where item_key_hash = pg_temp.h('big-key')),
  pg_catalog.jsonb_build_array('refused', 'too_large', null, true), 'the item is refused as too_large and holds no text');
select is((select pg_catalog.count(*)::integer from app.context_item_parts), 0, 'the refused item''s parts were deleted');
select is(pg_temp.res('big-retry'), '{"outcome":"too_large"}'::jsonb, 'a later part under the item key repeats the refusal');

set local role provena_worker;
select pg_temp.sub_into('big-changed', pg_temp.sub(pg_catalog.repeat('b', 99999) || 'X', 'big-changed', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 1, p_count => 10));
select pg_temp.sub_into('big-title', pg_temp.sub(pg_catalog.repeat('b', 99999) || '1', 'big-title', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 1, p_count => 10, p_title => 'A different document'));
select pg_temp.sub_into('big-smaller', pg_temp.sub('A much smaller part', 'big-smaller', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'big-key', p_idx => 10, p_count => 10));
set local role provena_migrator;
select is(pg_temp.res('big-changed'), '{"outcome":"part_conflict"}'::jsonb,
  'a changed retry of a refused item''s part is part_conflict, not the old refusal');
select is(pg_temp.res('big-title'), '{"outcome":"part_conflict"}'::jsonb,
  'a refused item''s key reused for another document is part_conflict');
select is(pg_temp.res('big-smaller'), '{"outcome":"part_conflict"}'::jsonb,
  'a smaller retry of the part that was refused is part_conflict');
select is((select part_digests[1] from app.context_items where item_key_hash = pg_temp.h('big-key')),
  pg_temp.sha(pg_catalog.repeat('b', 99999) || '1'), 'a refused item keeps the digest of each part it received');

set local role provena_worker;
select pg_temp.sub_into('segments-over', pg_temp.sub(pg_catalog.repeat(E'l\n', 20000) || 'l', 'segments-1', p_conn => pg_temp.c(38),
  p_kind => 'chat_thread'));
select pg_temp.sub_into('segments-max', pg_temp.sub(pg_catalog.repeat(E'm\n', 19999) || 'm', 'segments-2', p_conn => pg_temp.c(38),
  p_kind => 'chat_thread'));
set local role provena_migrator;
select is(pg_temp.res('segments-over'), '{"outcome":"too_large"}'::jsonb, '20001 segments are too_large');
select is((select pg_catalog.jsonb_build_array(status, refusal_reason, content, segment_count)
  from app.context_items where connection_id = pg_temp.c(38) and refusal_reason = 'too_large' and part_count = 1),
  pg_catalog.jsonb_build_array('refused', 'too_large', null, null), 'the item with too many segments is refused and holds no text');
select is(pg_temp.res('segments-max')->>'outcome', 'accepted', '20000 segments are accepted');
select is((select segment_count from app.context_items where id = (pg_temp.res('segments-max')->>'itemId')::uuid), 20000,
  'all 20000 segments are stored');
select is((select pg_catalog.count(*)::integer from app.context_item_segments
  where item_id = (pg_temp.res('segments-max')->>'itemId')::uuid), 20000, 'the segment rows match');

-- Ten parts of 99999 bytes total 999990 bytes as sent and 666660 once CRLF becomes LF, which is allowed.
set local role provena_worker;
select pg_temp.sub_into('norm-1', pg_temp.sub(pg_catalog.repeat('a' || E'\r\n', 33333), 'norm-1', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 1, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-2', pg_temp.sub(pg_catalog.repeat('b' || E'\r\n', 33333), 'norm-2', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 2, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-3', pg_temp.sub(pg_catalog.repeat('c' || E'\r\n', 33333), 'norm-3', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 3, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-4', pg_temp.sub(pg_catalog.repeat('d' || E'\r\n', 33333), 'norm-4', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 4, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-5', pg_temp.sub(pg_catalog.repeat('e' || E'\r\n', 33333), 'norm-5', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 5, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-6', pg_temp.sub(pg_catalog.repeat('f' || E'\r\n', 33333), 'norm-6', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 6, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-7', pg_temp.sub(pg_catalog.repeat('g' || E'\r\n', 33333), 'norm-7', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 7, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-8', pg_temp.sub(pg_catalog.repeat('h' || E'\r\n', 33333), 'norm-8', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 8, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-9', pg_temp.sub(pg_catalog.repeat('i' || E'\r\n', 33333), 'norm-9', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 9, p_count => 10, p_title => 'Normalized size'));
select pg_temp.sub_into('norm-10', pg_temp.sub(pg_catalog.repeat('j' || E'\r\n', 33333), 'norm-10', p_conn => pg_temp.c(38),
  p_kind => 'document', p_key => 'norm-key', p_idx => 10, p_count => 10, p_title => 'Normalized size'));
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from r where name like 'norm-%' and v->>'outcome' = 'received'), 9,
  'nine of the ten parts are received');
select is(pg_temp.res('norm-10')->>'outcome', 'accepted', 'an item over 900000 bytes as sent but under it after normalization is accepted');
select is((select byte_length from app.context_items where id = (pg_temp.res('norm-10')->>'itemId')::uuid), 666660,
  'the stored byte length counts the normalized text');

-- Daily caps.
insert into app.context_item_daily_counters (connection_id, day_started_on, item_count, byte_count, updated_at)
values (pg_temp.c(36), pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date, 200, 0, pg_catalog.now());
set local role provena_worker;
select pg_temp.sub_into('cap-items', pg_temp.sub('Northwind cap item', 'cap-1', p_conn => pg_temp.c(36)));
set local role provena_migrator;
select is(pg_temp.res('cap-items'), '{"outcome":"limit_reached"}'::jsonb, 'the 201st item of a day is limit_reached');
select is((select pg_catalog.jsonb_build_array(reason, source_group) from app.context_item_refusals where connection_id = pg_temp.c(36)),
  pg_catalog.jsonb_build_array('limit_reached', 'slack'), 'the cap refusal is recorded as a refusal row');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope = 'context_item.submit' and idempotency_key = pg_temp.c(36)::text || ':' || pg_temp.h('cap-1')), 0,
  'limit_reached is not recorded, so the same key can succeed later');
select is((select pg_catalog.count(*)::integer from app.context_items where connection_id = pg_temp.c(36)), 0,
  'the refused item stored nothing');
update app.context_item_daily_counters set item_count = 0 where connection_id = pg_temp.c(36);
set local role provena_worker;
select pg_temp.sub_into('cap-items-retry', pg_temp.sub('Northwind cap item', 'cap-1', p_conn => pg_temp.c(36)));
set local role provena_migrator;
select is(pg_temp.res('cap-items-retry')->>'outcome', 'accepted', 'the same key succeeds once the counter has room');

update app.context_item_daily_counters set byte_count = 25000000 - 5 where connection_id = pg_temp.c(36);
set local role provena_worker;
select pg_temp.sub_into('cap-bytes', pg_temp.sub('abcdefghij', 'cap-2', p_conn => pg_temp.c(36)));
set local role provena_migrator;
select is(pg_temp.res('cap-bytes'), '{"outcome":"limit_reached"}'::jsonb, 'a part that would pass 25000000 bytes is limit_reached');
update app.context_item_daily_counters set byte_count = 25000000 - 10 where connection_id = pg_temp.c(36);
set local role provena_worker;
select pg_temp.sub_into('cap-bytes-exact', pg_temp.sub('abcdefghij', 'cap-2', p_conn => pg_temp.c(36)));
set local role provena_migrator;
select is(pg_temp.res('cap-bytes-exact')->>'outcome', 'accepted', 'a part that reaches exactly 25000000 bytes is accepted');
select is((select byte_count from app.context_item_daily_counters where connection_id = pg_temp.c(36)), 25000000::bigint,
  'the counter reached the cap');

update app.context_item_daily_counters set day_started_on = day_started_on - 1, item_count = 200, byte_count = 25000000
where connection_id = pg_temp.c(36);
set local role provena_worker;
select pg_temp.sub_into('cap-new-day', pg_temp.sub('Northwind a new day', 'cap-3', p_conn => pg_temp.c(36)));
set local role provena_migrator;
select is(pg_temp.res('cap-new-day')->>'outcome', 'accepted', 'a later UTC day starts from zero');
select is((select pg_catalog.jsonb_build_array(day_started_on = pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date,
    item_count, byte_count) from app.context_item_daily_counters where connection_id = pg_temp.c(36)),
  pg_catalog.jsonb_build_array(true, 1, pg_catalog.octet_length('Northwind a new day')),
  'the counter moved to today with the new item''s counts');

set local role provena_worker;
select pg_temp.sub_into('cap-part-1', pg_temp.sub('Northwind first half', 'cap-4', p_conn => pg_temp.c(36), p_key => 'cap-key', p_idx => 1, p_count => 2));
set local role provena_migrator;
update app.context_item_daily_counters set item_count = 200 where connection_id = pg_temp.c(36);
set local role provena_worker;
select pg_temp.sub_into('cap-part-2', pg_temp.sub(' and second half', 'cap-5', p_conn => pg_temp.c(36), p_key => 'cap-key', p_idx => 2, p_count => 2));
set local role provena_migrator;
select is(pg_temp.res('cap-part-2')->>'outcome', 'accepted', 'a part of an existing item does not count as a new item');
select is((select item_count from app.context_item_daily_counters where connection_id = pg_temp.c(36)), 200,
  'the item count did not move for a later part');
select is((select pg_catalog.count(*)::integer from app.context_item_daily_counters), 5,
  'one counter row exists for each of the five connections that reached the counter so far');

-- Expiry.
set local role provena_worker;
select pg_temp.sub_into('exp-1', pg_temp.sub('Northwind expiry first part', 'exp-1', p_conn => pg_temp.c(37), p_key => 'exp-key', p_idx => 1, p_count => 2));
set local role provena_migrator;
update app.context_items set received_at = received_at - interval '25 hours',
  receiving_expires_at = receiving_expires_at - interval '25 hours' where connection_id = pg_temp.c(37);
set local role provena_worker;
select pg_temp.sub_into('exp-2', pg_temp.sub(' expiry second part', 'exp-2', p_conn => pg_temp.c(37), p_key => 'exp-key', p_idx => 2, p_count => 2));
set local role provena_migrator;
select is(pg_temp.res('exp-1')->>'outcome', 'received', 'the first part of an item that later expires was received');
select is(pg_temp.res('exp-2')->>'outcome', 'received', 'the next part of an expired item starts a new item');
select is(pg_temp.res('exp-2')->>'receivedPartCount', '1', 'the new item has only the new part');
select isnt(pg_temp.res('exp-2')->>'itemId', pg_temp.res('exp-1')->>'itemId', 'the expired item is not the new item');
select is((select pg_catalog.count(*)::integer from app.context_items where connection_id = pg_temp.c(37)), 1,
  'the expired item was deleted');
select is((select pg_catalog.count(*)::integer from app.context_item_parts where item_id = (pg_temp.res('exp-1')->>'itemId')::uuid), 0,
  'the expired item''s part was deleted');
select is((select pg_catalog.count(*)::integer from app.outbox_events where aggregate_id = (pg_temp.res('exp-1')->>'itemId')::uuid), 0,
  'an item that expired never had an event');
set local role provena_worker;
select pg_temp.sub_into('exp-3', pg_temp.sub('Northwind expiry first part', 'exp-3', p_conn => pg_temp.c(37), p_key => 'exp-key', p_idx => 1, p_count => 2));
set local role provena_migrator;
select is(pg_temp.res('exp-3')->>'outcome', 'accepted', 'the item completes once its missing part arrives again');

-- Parts 1 to 3 of 4 arrive, part 4 is lost, and a day later all four are sent again under the same keys.
set local role provena_worker;
select pg_temp.sub_into('stale-1', pg_temp.sub('Northwind stale part 1', 'stale-key-1', p_conn => pg_temp.c(39), p_key => 'stale-item',
  p_idx => 1, p_count => 4));
select pg_temp.sub_into('stale-2', pg_temp.sub('Northwind stale part 2', 'stale-key-2', p_conn => pg_temp.c(39), p_key => 'stale-item',
  p_idx => 2, p_count => 4));
select pg_temp.sub_into('stale-3', pg_temp.sub('Northwind stale part 3', 'stale-key-3', p_conn => pg_temp.c(39), p_key => 'stale-item',
  p_idx => 3, p_count => 4));
set local role provena_migrator;
update app.context_items set received_at = received_at - interval '25 hours',
  receiving_expires_at = receiving_expires_at - interval '25 hours' where connection_id = pg_temp.c(39);
set local role provena_worker;
select pg_temp.sub_into('again-1', pg_temp.sub('Northwind stale part 1', 'stale-key-1', p_conn => pg_temp.c(39), p_key => 'stale-item',
  p_idx => 1, p_count => 4));
select pg_temp.sub_into('again-2', pg_temp.sub('Northwind stale part 2', 'stale-key-2', p_conn => pg_temp.c(39), p_key => 'stale-item',
  p_idx => 2, p_count => 4));
select pg_temp.sub_into('again-3', pg_temp.sub('Northwind stale part 3', 'stale-key-3', p_conn => pg_temp.c(39), p_key => 'stale-item',
  p_idx => 3, p_count => 4));
select pg_temp.sub_into('again-4', pg_temp.sub('Northwind stale part 4', 'stale-key-4', p_conn => pg_temp.c(39), p_key => 'stale-item',
  p_idx => 4, p_count => 4));
set local role provena_migrator;
select is(pg_temp.res('stale-3')->>'receivedPartCount', '3', 'three of four parts arrived the first day');
select is((select pg_catalog.array_agg((v->>'receivedPartCount')::integer order by name) from r where name like 'again-%' and name <> 'again-4'),
  array[1, 2, 3], 'the same keys a day later store each part in the restarted item instead of replaying');
select isnt(pg_temp.res('again-1')->>'itemId', pg_temp.res('stale-1')->>'itemId', 'the restarted item is not the expired one');
select is(pg_temp.res('again-3')->>'itemId', pg_temp.res('again-1')->>'itemId', 'every resent part names the restarted item');
select is(pg_temp.res('again-4')->>'outcome', 'accepted', 'the last part completes the restarted item');
select is((select content from app.context_items where id = (pg_temp.res('again-4')->>'itemId')::uuid),
  E'Northwind stale part 1Northwind stale part 2Northwind stale part 3Northwind stale part 4',
  'the restarted item holds all four parts');
select is((select pg_catalog.count(*)::integer from app.context_items where connection_id = pg_temp.c(39)), 1,
  'the expired item was deleted and no item stays receiving');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope = 'context_item.submit' and idempotency_key like pg_temp.c(39)::text || ':%'
    and resource_id <> (pg_temp.res('again-4')->>'itemId')::uuid), 0,
  'every record for the keys now names the restarted item');

-- The latest allowed source date is tomorrow in UTC, whatever the session time zone.
set local time zone 'Pacific/Kiritimati';
set local role provena_worker;
select pg_temp.sub_into('tz-tomorrow', pg_temp.sub('Northwind a dated note', 'tz-1', p_conn => pg_temp.c(37),
  p_date => (pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date + 1)));
select pg_temp.sub_into('tz-after', pg_temp.sub('Northwind another dated note', 'tz-2', p_conn => pg_temp.c(37),
  p_date => (pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date + 2)));
set local role provena_migrator;
reset time zone;
select is(pg_temp.res('tz-tomorrow')->>'outcome', 'accepted', 'tomorrow in UTC is accepted from a session far ahead of UTC');
select is(pg_temp.res('tz-after')->>'outcome', 'invalid_request', 'the day after tomorrow in UTC is refused from the same session');

-- Scope after the fact, and no text in anything but the three text columns.
select is((select pg_catalog.count(*)::integer from app.context_items item
  where item.company_id <> (select connection_row.company_id from app.client_connections connection_row
    where connection_row.id = item.connection_id)), 0, 'no item pairs a Company with another Company''s connection');
select is((select pg_catalog.count(*)::integer from app.context_items where company_id = pg_temp.c(22)), 1,
  'Company B holds only the item its own connection sent');
select is((select pg_catalog.count(*)::integer from app.context_items where role_id = pg_temp.c(53) or role_id = pg_temp.c(52)), 0,
  'no item names a Role that was refused');
select is((select pg_catalog.count(*)::integer from app.context_item_refusals refusal
  where refusal::text ~ 'Northwind|Zebra'), 0, 'no refusal row holds submitted text, a title or an origin');
select is((select pg_catalog.count(*)::integer from app.context_item_daily_counters counter
  where counter::text ~ 'Northwind|Zebra'), 0, 'no counter row holds submitted text');
select is((select pg_catalog.count(*)::integer from app.idempotency_records rec
  where rec.scope = 'context_item.submit'
    and (rec.idempotency_key || rec.request_hash || coalesce(rec.response_json::text, '')) ~ 'Northwind|Zebra'), 0,
  'no idempotency record holds submitted text, a title or an origin');
select is((select pg_catalog.count(*)::integer from app.outbox_events where payload_json::text ~ 'Northwind|Zebra'
  or idempotency_key ~ 'Northwind|Zebra'), 0, 'no event holds submitted text');
select is((select pg_catalog.count(*)::integer from app.context_items where status <> 'complete' and content is not null), 0,
  'only a complete item holds text');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'context_item.submit'
  and response_json ? 'content'), 0, 'no recorded result has a content key');

select * from finish();
rollback;
