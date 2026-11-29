-- The connector endpoint's call log, per-connection rate counters and worker doors.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.h(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.chal(value text) returns text language sql immutable as $fn$
  select pg_catalog.rtrim(pg_catalog.translate(
    pg_catalog.encode(extensions.digest(value, 'sha256'), 'base64'), '+/', '-_'), '=');
$fn$;

-- One row built from valid defaults and the given overrides, rolled back. The result is the
-- violated constraint, the SQLSTATE when no constraint is named, or 'none' when it was accepted.
create function pg_temp.try_call(p_override jsonb) returns text language plpgsql as $fn$
declare violated_name text; msg text;
begin
  insert into app.client_connection_calls
  select * from pg_catalog.jsonb_populate_record(null::app.client_connection_calls,
    pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(),
      'connection_id', pg_temp.c(31), 'company_id', pg_temp.c(21),
      'tool', 'provena_connection_status', 'outcome', 'ok', 'duration_ms', 12,
      'correlation_id', pg_catalog.gen_random_uuid(),
      'occurred_at', pg_catalog.transaction_timestamp()) || p_override);
  raise exception 'row accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'row accepted' then 'none' else coalesce(nullif(violated_name, ''), sqlstate) end;
end
$fn$;
create function pg_temp.try_counter(p_override jsonb) returns text language plpgsql as $fn$
declare violated_name text; msg text;
begin
  insert into app.client_connection_call_counters
  select * from pg_catalog.jsonb_populate_record(null::app.client_connection_call_counters,
    pg_catalog.jsonb_build_object('connection_id', pg_temp.c(35),
      'minute_started_at', pg_catalog.transaction_timestamp(), 'minute_count', 0,
      'day_started_on', pg_catalog.transaction_timestamp()::date, 'day_count', 0,
      'updated_at', pg_catalog.transaction_timestamp()) || p_override);
  raise exception 'row accepted';
exception when others then
  get stacked diagnostics violated_name = constraint_name, msg = message_text;
  return case when msg = 'row accepted' then 'none' else coalesce(nullif(violated_name, ''), sqlstate) end;
end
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

create temp table r (grp text not null, name text not null default '', n integer not null default 0, v jsonb not null);
grant all on r to provena_worker, provena_migrator;
create temp view admit_run as select n, v from r where grp = 'admit';
create temp view day_run as select v from r where grp = 'day';
create temp view record_run as select v from r where grp = 'record';
create temp view status_run as select name, v from r where grp = 'status';
create temp view auth_run as select name, v from r where grp = 'auth';
create temp view auth_after as select name, v from r where grp = 'auth-after';
grant select on admit_run, day_run, record_run, status_run, auth_run, auth_after to provena_migrator;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129094335'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the call log revision is additive and keeps the runtime floor');

select has_function('private', 'admit_client_connection_call', array['uuid','uuid'], 'the admission door exists');
select has_function('private', 'record_client_connection_call',
  array['uuid','uuid','text','text','integer','uuid'], 'the record door exists');
select has_function('private', 'load_client_connection_status', array['uuid','uuid'], 'the status door exists');
select has_function('private', 'authenticate_mcp_token', array['text','text'], 'the token door still exists');

select ok(not exists(
  select 1 from (values
    ('private.admit_client_connection_call(uuid,uuid)'),
    ('private.record_client_connection_call(uuid,uuid,text,text,integer,uuid)'),
    ('private.load_client_connection_status(uuid,uuid)'),
    ('private.authenticate_mcp_token(text,text)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the worker runtime can call a call-log door or the token door');
select ok(
  pg_catalog.has_function_privilege('provena_worker', 'private.admit_client_connection_call(uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.record_client_connection_call(uuid,uuid,text,text,integer,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.load_client_connection_status(uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.authenticate_mcp_token(text,text)', 'EXECUTE'),
  'the worker runtime can call all four doors');
select is((select pg_catalog.array_agg(proc.provolatile::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc proc where proc.oid = any(array[
    'private.admit_client_connection_call(uuid,uuid)'::regprocedure,
    'private.record_client_connection_call(uuid,uuid,text,text,integer,uuid)'::regprocedure,
    'private.load_client_connection_status(uuid,uuid)'::regprocedure])),
  array['v', 's', 'v'], 'admit and record are volatile and the status read is stable');
select ok(not exists(select 1 from pg_catalog.pg_proc proc
  where proc.oid = any(array[
    'private.admit_client_connection_call(uuid,uuid)'::regprocedure,
    'private.record_client_connection_call(uuid,uuid,text,text,integer,uuid)'::regprocedure,
    'private.load_client_connection_status(uuid,uuid)'::regprocedure,
    'private.authenticate_mcp_token(text,text)'::regprocedure])
    and (not proc.prosecdef or proc.proconfig is distinct from array['search_path=""'])),
  'every door is security definer with an empty search path');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class
  where oid = any(array['app.client_connection_calls'::regclass, 'app.client_connection_call_counters'::regclass])
    and relrowsecurity), 2, 'row-level security is on for both call tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.client_connection_calls'::regclass, 'app.client_connection_call_counters'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no table privilege on the call tables');
select is((select pg_catalog.array_agg(distinct polname::text) from pg_catalog.pg_policy
  where polrelid = any(array['app.client_connection_calls'::regclass, 'app.client_connection_call_counters'::regclass])),
  array['backup_select'], 'only the backup read policy exists on the call tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.client_connection_calls', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.client_connection_call_counters', 'select'),
  'the backup role can read both call tables');
select is((select pg_catalog.array_agg(column_name::text order by column_name collate pg_catalog."C")
  from information_schema.columns where table_schema = 'app' and table_name = 'client_connection_calls'),
  array['company_id', 'connection_id', 'correlation_id', 'duration_ms', 'id', 'occurred_at', 'outcome', 'tool'],
  'the call log has no column that could hold an argument or a result');

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'call-log-owner@example.test', 'Call Log Owner');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Calls', 'acme-calls', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Calls', 'beta-calls', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived Calls', 'gamma-archived-calls', 'UTC', 'archived', pg_catalog.now(), pg_temp.c(11));
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://calls.example.test/meta', 'cimd', 'Calls Client',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('client-101'), pg_catalog.now());

-- A connection needs an accepted invitation. Every connection here belongs to the client of this file.
create function pg_temp.mkconn(p_connection uuid, p_company uuid, p_name text) returns void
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
    p_name, 'Fixture Title', 'other', false, pg_catalog.gen_random_uuid());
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

select pg_temp.mkconn(pg_temp.c(31), pg_temp.c(21), 'Ada Acme');
select pg_temp.mkconn(pg_temp.c(32), pg_temp.c(22), 'Bo Beta');
select pg_temp.mkconn(pg_temp.c(33), pg_temp.c(23), 'Gus Gamma');
select pg_temp.mkconn(pg_temp.c(34), pg_temp.c(21), 'Ivy Inactive');
select pg_temp.mkconn(pg_temp.c(35), pg_temp.c(21), 'Eli Ending');
select pg_temp.mkconn(pg_temp.c(36), pg_temp.c(21), 'Max Counter');

insert into app.client_connection_source_grants (connection_id, source_group, granted, changed_by_kind)
select pg_temp.c(31), group_name, group_name in ('slack', 'gmail'), 'client'
from (values ('slack'), ('google_drive'), ('gmail'), ('notion'), ('meeting_notes'), ('other_documents')) g(group_name);
insert into app.client_connection_source_grants (connection_id, source_group, granted, changed_by_kind)
select pg_temp.c(32), group_name, group_name in ('notion', 'meeting_notes', 'google_drive', 'other_documents'), 'client'
from (values ('slack'), ('google_drive'), ('gmail'), ('notion'), ('meeting_notes'), ('other_documents')) g(group_name);
insert into app.client_connection_source_grants (connection_id, source_group, granted, changed_by_kind)
select pg_temp.c(35), group_name, false, 'client'
from (values ('slack'), ('google_drive'), ('gmail'), ('notion'), ('meeting_notes'), ('other_documents')) g(group_name);

update app.client_connections
set status = 'inactive', ended_at = pg_catalog.now(), end_reason = 'client_revocation'
where id = pg_temp.c(34);

-- Table constraints, by direct insert as the owner.
select is(pg_temp.try_call('{}'::jsonb), 'none', 'a well-formed call row is accepted');
select is(pg_temp.try_call('{"tool":"a"}'::jsonb), 'none', 'a one-letter tool name is accepted');
select is(pg_temp.try_call(pg_catalog.jsonb_build_object('tool', 'a' || pg_catalog.repeat('b', 63))), 'none',
  'a 64-character tool name is accepted');
select is(pg_temp.try_call('{"tool":"Provena_status"}'::jsonb), 'client_connection_calls_tool_check',
  'an upper-case tool name is refused');
select is(pg_temp.try_call('{"tool":"1status"}'::jsonb), 'client_connection_calls_tool_check',
  'a tool name that starts with a digit is refused');
select is(pg_temp.try_call('{"tool":"status-tool"}'::jsonb), 'client_connection_calls_tool_check',
  'a tool name with a hyphen is refused');
select is(pg_temp.try_call('{"tool":""}'::jsonb), 'client_connection_calls_tool_check', 'an empty tool name is refused');
select is(pg_temp.try_call(pg_catalog.jsonb_build_object('tool', 'a' || pg_catalog.repeat('b', 64))),
  'client_connection_calls_tool_check', 'a 65-character tool name is refused');
select is(pg_temp.try_call('{"outcome":"success"}'::jsonb), 'client_connection_calls_outcome_check',
  'an outcome outside the closed six is refused');
select is((select pg_catalog.count(*)::integer from (values ('ok'), ('invalid_input'), ('rate_limited'),
    ('not_found'), ('output_invalid'), ('tool_failed')) o(name)
  where pg_temp.try_call(pg_catalog.jsonb_build_object('outcome', o.name)) = 'none'), 6,
  'each of the six outcomes is accepted');
select is(pg_temp.try_call('{"duration_ms":-1}'::jsonb), 'client_connection_calls_duration_check', 'a negative duration is refused');
select is(pg_temp.try_call('{"duration_ms":300001}'::jsonb), 'client_connection_calls_duration_check',
  'a duration over 300000 is refused');
select is(pg_temp.try_call('{"duration_ms":300000}'::jsonb), 'none', 'a duration of 300000 is accepted');
select is(pg_temp.try_call('{"duration_ms":0}'::jsonb), 'none', 'a duration of zero is accepted');
select is(pg_temp.try_call(pg_catalog.jsonb_build_object('connection_id', pg_temp.c(31), 'company_id', pg_temp.c(22))),
  'client_connection_calls_connection_fkey', 'a call row cannot pair one Company''s connection with another Company');
select is(pg_temp.try_call(pg_catalog.jsonb_build_object('connection_id', pg_catalog.gen_random_uuid())),
  'client_connection_calls_connection_fkey', 'a call row needs a stored connection');
select is(pg_temp.try_call('{"correlation_id":null}'::jsonb), '23502', 'a call row needs a correlation id');
select is(pg_temp.try_counter('{}'::jsonb), 'none', 'a well-formed counter row is accepted');
select is(pg_temp.try_counter('{"minute_count":-1}'::jsonb), 'client_connection_call_counters_minute_check',
  'a negative minute count is refused');
select is(pg_temp.try_counter('{"day_count":-1}'::jsonb), 'client_connection_call_counters_day_check',
  'a negative day count is refused');
select is(pg_temp.try_counter(pg_catalog.jsonb_build_object('connection_id', pg_catalog.gen_random_uuid())),
  'client_connection_call_counters_connection_fkey', 'a counter row needs a stored connection');
select is(pg_temp.try_counter(pg_catalog.jsonb_build_object('connection_id', pg_temp.c(35))), 'none',
  'the rolled back counter inserts left nothing behind');
select is((select pg_catalog.count(*)::integer from app.client_connection_calls), 0,
  'the rejected and rolled back call inserts left no rows');

-- Admission.
set local role provena_worker;
insert into r (grp, n, v)
select 'admit', n, private.admit_client_connection_call(pg_temp.c(31), pg_temp.c(21))
from pg_catalog.generate_series(1, 31) n;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from admit_run where v->>'outcome' = 'admitted' and n <= 30), 30,
  'the first thirty calls in a minute are admitted');
select is((select v->>'outcome' from admit_run where n = 31), 'rate_limited', 'the thirty-first call in a minute is refused');
select is((select v->>'window' from admit_run where n = 31), 'minute', 'the refusal names the minute window');
select ok((select (v->>'retryAfterSeconds')::integer between 1 and 60 from admit_run where n = 31),
  'the minute refusal tells the caller to wait between one and sixty seconds');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from admit_run, pg_catalog.jsonb_object_keys(v) k where n = 31),
  array['outcome', 'retryAfterSeconds', 'window'], 'the refusal has exactly its three keys');
select is((select minute_count from app.client_connection_call_counters where connection_id = pg_temp.c(31)), 30,
  'a refused call is not counted');
select is((select day_count from app.client_connection_call_counters where connection_id = pg_temp.c(31)), 30,
  'the day count equals the admitted calls');
select is((select pg_catalog.count(*)::integer from app.client_connection_call_counters), 1,
  'one counter row exists per connection');

set local role provena_worker;
select is(private.admit_client_connection_call(pg_temp.c(31), pg_temp.c(21))->>'outcome', 'rate_limited',
  'a later call in the same minute is still refused');
set local role provena_migrator;
select is((select minute_count from app.client_connection_call_counters where connection_id = pg_temp.c(31)), 30,
  'a second refusal does not count either');
select is((select pg_catalog.count(*)::integer from app.client_connection_calls), 0,
  'admitting or refusing calls writes no call-log row');
select is((select last_seen_at from app.client_connections where id = pg_temp.c(31)), null,
  'admitting or refusing calls does not move the last seen time');

-- An older minute starts from zero.
update app.client_connection_call_counters set minute_started_at = minute_started_at - interval '2 minutes'
where connection_id = pg_temp.c(31);
set local role provena_worker;
select is(private.admit_client_connection_call(pg_temp.c(31), pg_temp.c(21)), '{"outcome":"admitted"}'::jsonb,
  'a call in a later minute is admitted');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_array(minute_count, day_count) from app.client_connection_call_counters
  where connection_id = pg_temp.c(31)), '[1, 31]'::jsonb,
  'the minute count restarted while the day count kept going');
select ok((select minute_started_at = pg_catalog.date_trunc('minute', minute_started_at)
  and minute_started_at > pg_catalog.statement_timestamp() - interval '2 minutes'
  from app.client_connection_call_counters where connection_id = pg_temp.c(31)),
  'the counter moved to the current whole UTC minute');

-- The day limit, with the minute count clear so only the day can refuse.
update app.client_connection_call_counters set minute_count = 0, day_count = 1000 where connection_id = pg_temp.c(31);
set local role provena_worker;
insert into r (grp, v) select 'day', private.admit_client_connection_call(pg_temp.c(31), pg_temp.c(21));
set local role provena_migrator;
select is((select v->>'outcome' from day_run), 'rate_limited', 'the 1001st call in a day is refused');
select is((select v->>'window' from day_run), 'day', 'the refusal names the day window');
select ok((select (v->>'retryAfterSeconds')::integer between 1 and 86400 from day_run),
  'the day refusal tells the caller to wait no more than a day');
select is((select pg_catalog.jsonb_build_array(minute_count, day_count) from app.client_connection_call_counters
  where connection_id = pg_temp.c(31)), '[0, 1000]'::jsonb, 'a day refusal counts nothing');

-- An older day starts from zero.
update app.client_connection_call_counters set day_started_on = day_started_on - 1 where connection_id = pg_temp.c(31);
set local role provena_worker;
select is(private.admit_client_connection_call(pg_temp.c(31), pg_temp.c(21))->>'outcome', 'admitted',
  'a call on a later day is admitted');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_array(minute_count, day_count) from app.client_connection_call_counters
  where connection_id = pg_temp.c(31)), '[1, 1]'::jsonb, 'both counts restarted on a new day');
select ok((select day_started_on = pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date
  from app.client_connection_call_counters where connection_id = pg_temp.c(31)),
  'the counter moved to the current UTC day');

-- A connection's first call creates its counter row; another connection is untouched.
set local role provena_worker;
select is(private.admit_client_connection_call(pg_temp.c(32), pg_temp.c(22))->>'outcome', 'admitted',
  'another Company''s first call is admitted');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_array(minute_count, day_count) from app.client_connection_call_counters
  where connection_id = pg_temp.c(32)), '[1, 1]'::jsonb, 'the first call created that connection''s own counter row');
select is((select pg_catalog.jsonb_build_array(minute_count, day_count) from app.client_connection_call_counters
  where connection_id = pg_temp.c(31)), '[1, 1]'::jsonb, 'the other connection''s counts did not move');

-- A call that cannot be admitted leaves no counter row.
set local role provena_worker;
select is(private.admit_client_connection_call(pg_temp.c(34), pg_temp.c(21))->>'outcome', 'not_found',
  'an inactive connection is not admitted');
select is(private.admit_client_connection_call(pg_temp.c(33), pg_temp.c(23))->>'outcome', 'not_found',
  'a connection of an archived Company is not admitted');
select is(private.admit_client_connection_call(pg_temp.c(31), pg_temp.c(22))->>'outcome', 'not_found',
  'one Company''s connection is not admitted for another Company');
select is(private.admit_client_connection_call(pg_catalog.gen_random_uuid(), pg_temp.c(21))->>'outcome', 'not_found',
  'an unknown connection is not admitted');
select is(private.admit_client_connection_call(null, pg_temp.c(21))->>'outcome', 'invalid_request',
  'a null connection is an invalid request');
select is(private.admit_client_connection_call(pg_temp.c(31), null)->>'outcome', 'invalid_request',
  'a null Company is an invalid request');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.client_connection_call_counters
  where connection_id = any(array[pg_temp.c(33), pg_temp.c(34)])), 0,
  'refused admissions created no counter rows');
select is((select pg_catalog.count(*)::integer from app.client_connection_calls
  where connection_id = any(array[pg_temp.c(33), pg_temp.c(34)])), 0,
  'refused admissions wrote no call-log rows');

-- Recording.
set local role provena_worker;
insert into r (grp, v)
select 'record', private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', 12,
  pg_temp.c(901));
set local role provena_migrator;
select is((select v from record_run), '{"outcome":"recorded"}'::jsonb, 'a call is recorded');
select is((select pg_catalog.jsonb_build_object('connection', connection_id, 'company', company_id, 'tool', tool,
    'outcome', outcome, 'duration', duration_ms, 'correlation', correlation_id)
  from app.client_connection_calls where correlation_id = pg_temp.c(901)),
  pg_catalog.jsonb_build_object('connection', pg_temp.c(31), 'company', pg_temp.c(21),
    'tool', 'provena_connection_status', 'outcome', 'ok', 'duration', 12, 'correlation', pg_temp.c(901)),
  'the row holds the connection, Company, tool, outcome, duration and correlation id');
select ok((select occurred_at between pg_catalog.statement_timestamp() - interval '1 minute'
    and pg_catalog.statement_timestamp() from app.client_connection_calls where correlation_id = pg_temp.c(901)),
  'the row is stamped with the time of the call');
select ok((select last_seen_at is not null and last_seen_at <= pg_catalog.statement_timestamp()
  from app.client_connections where id = pg_temp.c(31)), 'the connection''s last seen time was set');
select is((select lock_version from app.client_connections where id = pg_temp.c(31)), 0::bigint,
  'recording a call does not change the connection''s lock version');

create temp table seen_first on commit drop as
select last_seen_at from app.client_connections where id = pg_temp.c(31);
set local role provena_worker;
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'rate_limited',
  0, pg_temp.c(902))->>'outcome', 'recorded', 'a refused call is recorded too');
set local role provena_migrator;
select ok((select connection.last_seen_at >= first.last_seen_at from app.client_connections connection, seen_first first
  where connection.id = pg_temp.c(31)), 'the last seen time never moves backwards');
select is((select pg_catalog.count(*)::integer from app.client_connection_calls where connection_id = pg_temp.c(31)), 2,
  'each recorded call is one row');
select is((select lock_version from app.client_connections where id = pg_temp.c(31)), 0::bigint,
  'a second call leaves the lock version alone');

-- The last seen time is never moved backwards by a call stamped earlier than it.
update app.client_connections set last_seen_at = pg_catalog.statement_timestamp() + interval '1 day' where id = pg_temp.c(31);
set local role provena_worker;
select private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', 1, pg_temp.c(903));
set local role provena_migrator;
select ok((select last_seen_at > pg_catalog.statement_timestamp() + interval '23 hours'
  from app.client_connections where id = pg_temp.c(31)), 'a call does not pull a later last seen time back');

-- An ended connection still gets its row, but its last seen time stays.
set local role provena_worker;
select is(private.record_client_connection_call(pg_temp.c(34), pg_temp.c(21), 'provena_connection_status', 'not_found', 3,
  pg_temp.c(904))->>'outcome', 'recorded', 'a call for an inactive connection is recorded');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.client_connection_calls where correlation_id = pg_temp.c(904)), 1,
  'the inactive connection''s call has a row');
select is((select last_seen_at from app.client_connections where id = pg_temp.c(34)), null,
  'an inactive connection''s last seen time does not move');

-- Refusals write nothing.
set local role provena_worker;
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(22), 'provena_connection_status', 'ok', 1,
  pg_temp.c(905))->>'outcome', 'not_found', 'a Company that does not own the connection is not found');
select is(private.record_client_connection_call(pg_catalog.gen_random_uuid(), pg_temp.c(21), 'provena_connection_status',
  'ok', 1, pg_temp.c(905))->>'outcome', 'not_found', 'an unknown connection is not found');
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'success', 1,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'an outcome outside the closed six is invalid');
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'Provena Status', 'ok', 1,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'a malformed tool name is invalid');
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), null, 'ok', 1,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'a null tool name is invalid');
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', -1,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'a negative duration is invalid');
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', 300001,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'a duration over 300000 is invalid');
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', null,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'a null duration is invalid');
select is(private.record_client_connection_call(pg_temp.c(31), pg_temp.c(21), 'provena_connection_status', 'ok', 1,
  null)->>'outcome', 'invalid_request', 'a null correlation id is invalid');
select is(private.record_client_connection_call(null, pg_temp.c(21), 'provena_connection_status', 'ok', 1,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'a null connection is invalid');
select is(private.record_client_connection_call(pg_temp.c(31), null, 'provena_connection_status', 'ok', 1,
  pg_temp.c(905))->>'outcome', 'invalid_request', 'a null Company is invalid');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.client_connection_calls where correlation_id = pg_temp.c(905)), 0,
  'a refused record wrote no row');

-- Status.
set local role provena_worker;
insert into r (grp, name, v)
select 'status', name, v from (
  select 'acme' as name, private.load_client_connection_status(pg_temp.c(31), pg_temp.c(21)) as v
  union all select 'beta', private.load_client_connection_status(pg_temp.c(32), pg_temp.c(22))
  union all select 'ending', private.load_client_connection_status(pg_temp.c(35), pg_temp.c(21))
  union all select 'crossed', private.load_client_connection_status(pg_temp.c(31), pg_temp.c(22))
  union all select 'inactive', private.load_client_connection_status(pg_temp.c(34), pg_temp.c(21))
  union all select 'archived', private.load_client_connection_status(pg_temp.c(33), pg_temp.c(23))
  union all select 'unknown', private.load_client_connection_status(pg_catalog.gen_random_uuid(), pg_temp.c(21))
  union all select 'null connection', private.load_client_connection_status(null, pg_temp.c(21))
  union all select 'null company', private.load_client_connection_status(pg_temp.c(31), null)) status_rows;
set local role provena_migrator;
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from status_run, pg_catalog.jsonb_object_keys(v) k where name = 'acme'),
  array['companyName', 'contactName', 'openRequest', 'outcome', 'sourceGroups'], 'the status has exactly its documented keys');
select is((select v from status_run where name = 'acme'),
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyName', 'Acme Calls', 'contactName', 'Ada Acme',
    'sourceGroups', '["gmail", "slack"]'::jsonb, 'openRequest', false),
  'the status names the Company, the person and the allowed groups');
select is((select v->'sourceGroups' from status_run where name = 'beta'),
  '["google_drive", "meeting_notes", "notion", "other_documents"]'::jsonb,
  'the allowed groups are listed by name, only those granted');
select is((select v->>'companyName' from status_run where name = 'beta'), 'Beta Calls',
  'another connection sees its own Company');
select is((select v->'sourceGroups' from status_run where name = 'ending'), '[]'::jsonb,
  'a connection that allowed nothing lists no groups');
select is((select v->'openRequest' from status_run where name = 'acme'), 'false'::jsonb, 'no request is open for a connection when no context request was queued for its Company');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C")
  from status_run where v->>'outcome' = 'not_found'),
  array['archived', 'crossed', 'inactive', 'unknown'],
  'a crossed pair, an inactive connection, an archived Company and an unknown connection are not found');
select is((select pg_catalog.array_agg(name order by name collate pg_catalog."C")
  from status_run where v->>'outcome' = 'invalid_request'),
  array['null company', 'null connection'], 'null arguments are invalid requests');
select is((select v from status_run where name = 'crossed'), '{"outcome":"not_found"}'::jsonb,
  'a not-found status carries nothing else');

-- The token door: real sign-in flow for each connection, then the replacement's active-connection rule.
create function pg_temp.mktoken(p_name text, p_connection uuid, p_company uuid) returns void
language plpgsql as $fn$
declare began jsonb; issued jsonb; exchanged jsonb;
begin
  began := private.begin_mcp_authorization('https://calls.example.test/meta',
    'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('v-' || p_name),
    'https://mcp.example.test/mcp', array['context:write', 'offline_access'], 'state-' || p_name,
    pg_temp.h('handle-' || p_name));
  if began->>'outcome' <> 'accepted' then raise exception 'begin failed: %', began; end if;
  issued := private.issue_mcp_authorization_code(pg_temp.h('handle-' || p_name), p_company, p_connection,
    pg_temp.h('code-' || p_name));
  if issued->>'outcome' <> 'issued' then raise exception 'issue failed: %', issued; end if;
  exchanged := private.exchange_mcp_authorization_code(pg_temp.h('code-' || p_name),
    'https://calls.example.test/meta', 'https://claude.ai/api/mcp/auth_callback', pg_temp.chal('v-' || p_name),
    'https://mcp.example.test/mcp', pg_temp.h('a-' || p_name), pg_temp.h('r-' || p_name), pg_temp.c(90));
  if exchanged->>'outcome' <> 'issued' then raise exception 'exchange failed: %', exchanged; end if;
end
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

select pg_temp.mktoken('acme', pg_temp.c(31), pg_temp.c(21));
select pg_temp.mktoken('beta', pg_temp.c(32), pg_temp.c(22));
select pg_temp.mktoken('ending', pg_temp.c(35), pg_temp.c(21));

create function pg_temp.authn(p_name text, p_resource text default 'https://mcp.example.test/mcp')
returns jsonb language sql as $fn$
  select private.authenticate_mcp_token(pg_temp.h('a-' || p_name), p_resource);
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

set local role provena_worker;
insert into r (grp, name, v)
select 'auth', name, v from (
  select 'acme' as name, pg_temp.authn('acme') as v
  union all select 'beta', pg_temp.authn('beta')
  union all select 'ending-before', pg_temp.authn('ending')) auth_rows;
set local role provena_migrator;
select is((select v->>'outcome' from auth_run where name = 'acme'), 'authenticated', 'a token for an active connection authenticates');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from auth_run, pg_catalog.jsonb_object_keys(v) k where name = 'acme'),
  array['accessExpiresAt', 'companyId', 'connectionId', 'grantId', 'outcome', 'scopes'],
  'the authenticated answer has the documented keys');
select is((select v->>'outcome' from auth_run where name = 'ending-before'), 'authenticated',
  'a connection that is still active authenticates before it ends');
select is((select pg_catalog.jsonb_build_array(v->>'connectionId', v->>'companyId') from auth_run where name = 'acme'),
  pg_catalog.jsonb_build_array(pg_temp.c(31)::text, pg_temp.c(21)::text), 'the first token resolves to its own pair');
select is((select pg_catalog.jsonb_build_array(v->>'connectionId', v->>'companyId') from auth_run where name = 'beta'),
  pg_catalog.jsonb_build_array(pg_temp.c(32)::text, pg_temp.c(22)::text),
  'the second token resolves only to its own pair, never the first');
select is((select v->'scopes' from auth_run where name = 'acme'), '["context:write", "offline_access"]'::jsonb,
  'the scopes are an array');

-- An ended connection stops authenticating although its grant is not revoked.
update app.client_connections
set status = 'inactive', ended_at = pg_catalog.now(), end_reason = 'client_revocation' where id = pg_temp.c(35);
set local role provena_worker;
insert into r (grp, name, v)
select 'auth-after', name, v from (
  select 'ending' as name, pg_temp.authn('ending') as v
  union all select 'acme', pg_temp.authn('acme')
  union all select 'wrong resource', pg_temp.authn('acme', 'https://other.example.test/mcp')
  union all select 'unknown token', pg_temp.authn('nobody')) after_rows;
set local role provena_migrator;
select is((select v from auth_after where name = 'ending'), '{"outcome":"unauthenticated"}'::jsonb,
  'a token of a connection that has ended is unauthenticated');
select is((select v->>'outcome' from auth_after where name = 'acme'), 'authenticated',
  'another connection''s token still authenticates');
select is((select v from auth_after where name = 'wrong resource'), '{"outcome":"unauthenticated"}'::jsonb,
  'a token for another resource is still unauthenticated');
select is((select v from auth_after where name = 'unknown token'), '{"outcome":"unauthenticated"}'::jsonb,
  'an unknown token is still unauthenticated');
select is((select (select v from auth_after where name = 'ending') = (select v from auth_after where name = 'unknown token')),
  true, 'an ended connection answers exactly as an unknown token');

-- A token never reaches a connection of another Company, whatever is asked.
select is((select pg_catalog.count(*)::integer from app.client_connection_calls where company_id <> pg_temp.c(21)), 0,
  'no call row belongs to a Company whose connection was not called');
select is((select pg_catalog.count(*)::integer from app.client_connection_calls call_row
  join app.client_connections connection on connection.id = call_row.connection_id
  where connection.company_id <> call_row.company_id), 0, 'every call row pairs a connection with its own Company');

select * from finish();
rollback;
