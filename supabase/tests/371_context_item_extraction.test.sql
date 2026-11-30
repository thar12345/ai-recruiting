-- Context item extraction: the five tables and their guards, the internal helpers, the six worker doors
-- and the Member retry door, the prompt row, the window plan, the fact check that runs again at the
-- door, and the sweep that catches extractions that never ran.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('37100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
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
create function pg_temp.keys_of(p_value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate pg_catalog."C") from pg_catalog.jsonb_object_keys(p_value) k;
$fn$;

-- The four segments every ordinary fixture item has: the first holds a fact and a quotable phrase, the
-- second curly quotes, the third an email address, the fourth a doubled space. N makes the text unique,
-- because one Company and Role may hold one complete item of a text.
create function pg_temp.texts(n integer) returns text[] language sql immutable as $fn$
  select array['Item ' || n::text || ': We sell freight software to mid-size logistics firms.',
    E'The CTO said: “we don’t ship on Fridays” and it stuck.',
    'Contact the team at hello@example.test for details.',
    'Customers include regional carriers  and brokers.'];
$fn$;
-- Twelve segments of about 9900 characters each: the plan is the windows 1..8 and 7..12.
create function pg_temp.long_texts(n integer) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg('Item ' || n::text || ' window fact number ' || s::text || ' is quotable. '
    || pg_catalog.repeat('lorem ', 1650) order by s) from pg_catalog.generate_series(1, 12) as s;
$fn$;

create function pg_temp.mkitem(p_n integer, p_company uuid, p_role uuid, p_texts text[],
  p_status text default 'complete', p_completed timestamptz default pg_catalog.now() - interval '1 day',
  p_bytes integer default null)
returns void language plpgsql as $fn$
declare
  body text := pg_catalog.array_to_string(p_texts, E'\n');
  at_time constant timestamptz := timestamptz '2026-11-29 09:00:00+00';
begin
  insert into app.context_items (id, company_id, role_id, added_by_member_id, provenance, kind, source_group,
    origin_label, title, part_count, content, content_sha256, byte_length, segment_count, status, refusal_reason,
    received_at, receiving_expires_at, completed_at, refused_at, redacted_at, redaction_reason, correlation_id)
  values (pg_temp.c(100 + p_n), p_company, p_role, pg_temp.c(11), 'member', 'note', 'member_paste',
    'Member paste', 'Extraction fixture ' || p_n::text, 1,
    case when p_status = 'complete' then body end,
    case when p_status in ('complete', 'redacted') then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex') end,
    case when p_status in ('complete', 'redacted') then coalesce(p_bytes, least(pg_catalog.octet_length(body), 900000)) end,
    case when p_status in ('complete', 'redacted') then pg_catalog.cardinality(p_texts) end,
    p_status, case when p_status = 'refused' then 'too_large' end,
    at_time, at_time + interval '24 hours',
    case when p_status in ('complete', 'redacted') then p_completed end,
    case when p_status = 'refused' then at_time end,
    case when p_status = 'redacted' then at_time end,
    case when p_status = 'redacted' then 'member_removal' end, pg_temp.c(900));
  if p_status in ('complete', 'redacted') then
    insert into app.context_item_segments (item_id, position, text)
    select pg_temp.c(100 + p_n), segment.ordinality, case when p_status = 'redacted' then null else segment.body end
    from pg_catalog.unnest(p_texts) with ordinality as segment(body, ordinality);
  end if;
end
$fn$;
-- The event the item's producer wrote, which is what the first delivery carries.
create function pg_temp.mkevent(p_n integer) returns void language sql as $fn$
  insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  select pg_temp.c(300 + p_n), 'context_item', item_row.id, 'provena/context-item.extraction.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion', 1, 'correlationId', pg_temp.c(900), 'causationId', null,
      'outboxEventId', pg_temp.c(300 + p_n), 'companyId', item_row.company_id, 'roleId', item_row.role_id,
      'candidacyId', null, 'recordId', item_row.id),
    1, 'context-item.extraction.requested.v1:' || item_row.id::text, pg_temp.c(900)
  from app.context_items as item_row where item_row.id = pg_temp.c(100 + p_n);
$fn$;

-- The doors, with defaults for everything a case does not vary. A run is 'run-' and a letter.
create function pg_temp.start(p_n integer, p_run text default 'run-a') returns jsonb language sql as $fn$
  select private.start_context_item_extraction(pg_temp.c(100 + p_n), pg_temp.c(300 + p_n), p_run, pg_temp.c(900));
$fn$;
create function pg_temp.begin_w(p_extraction uuid, p_run text default 'run-a', p_window integer default 1)
returns jsonb language sql as $fn$
  select private.begin_context_extraction_window(p_extraction, p_run, p_window);
$fn$;
create function pg_temp.rec(p_extraction uuid, p_run text, p_window integer, p_ai_run uuid, p_facts jsonb,
  p_counts jsonb, p_cost bigint default 1234) returns jsonb language sql as $fn$
  select private.record_context_extraction_window(p_extraction, p_run, p_window, p_ai_run, 'succeeded', null, null,
    p_facts, p_counts, 100, 50, 'reported', 'resp_fixture', p_cost, 'calculated');
$fn$;
create function pg_temp.rec_fail(p_extraction uuid, p_run text, p_window integer, p_ai_run uuid, p_code text,
  p_retryable boolean) returns jsonb language sql as $fn$
  select private.record_context_extraction_window(p_extraction, p_run, p_window, p_ai_run, 'failed', p_code,
    p_retryable, null, null, 0, 0, 'unknown', null, null, 'unknown');
$fn$;
create function pg_temp.cmp(p_extraction uuid, p_run text default 'run-a') returns jsonb language sql as $fn$
  select private.complete_context_item_extraction(p_extraction, p_run, pg_temp.c(900));
$fn$;
create function pg_temp.dead(p_n integer, p_run text default 'run-a') returns jsonb language sql as $fn$
  select private.dead_letter_context_item_extraction(pg_temp.c(100 + p_n), p_run);
$fn$;
create function pg_temp.retry(p_n integer, p_actor uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1))
returns jsonb language sql as $fn$
  select private.retry_context_item_extraction(p_actor, p_auth, pg_temp.c(100 + p_n), pg_temp.c(900));
$fn$;
create function pg_temp.sweep(p_limit integer default 100) returns jsonb language sql as $fn$
  select private.requeue_context_item_extractions(p_limit, pg_temp.c(900));
$fn$;

-- Fact payload builders.
create function pg_temp.q(p_segment integer, p_quote text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('quote', p_quote, 'segmentPosition', p_segment);
$fn$;
create function pg_temp.f(p_scope text, p_role uuid, p_section text, p_subject text, p_statement text, p_quotes jsonb)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('scope', p_scope, 'roleId', p_role, 'sectionKey', p_section,
    'subject', p_subject, 'statement', p_statement, 'quotes', p_quotes);
$fn$;
-- A Company fact with one good quote, the default of the invalid-fact cases, which each break one thing.
create function pg_temp.good(p_statement text default 'They sell freight software to mid-size logistics firms.')
returns jsonb language sql immutable as $fn$
  select pg_temp.f('company', null, 'what_they_do', 'organisation', p_statement,
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms')));
$fn$;
create function pg_temp.k(p_returned integer, p_unquoted integer default 0, p_scope integer default 0,
  p_refused integer default 0, p_private integer default 0, p_duplicate integer default 0)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('returned', p_returned, 'unquoted', p_unquoted, 'scope', p_scope,
    'refused', p_refused, 'privateIndividual', p_private, 'duplicate', p_duplicate);
$fn$;

-- What the doors keep, as counts. The helpers are made and owned by the owner role, so a role without table
-- privileges can read what they read and change what they change.
set local role provena_migrator;
create function pg_temp.xid(p_n integer) returns uuid language sql stable security definer as $fn$
  select extraction_row.id from app.context_item_extractions as extraction_row
  where extraction_row.item_id = pg_temp.c(100 + p_n) order by extraction_row.attempt_number desc limit 1;
$fn$;
create function pg_temp.state(p_n integer) returns text language sql stable security definer as $fn$
  select extraction_row.attempt_number::text || ':' || extraction_row.status || ':' || coalesce(extraction_row.error_code, '-')
  from app.context_item_extractions as extraction_row
  where extraction_row.item_id = pg_temp.c(100 + p_n) order by extraction_row.attempt_number desc limit 1;
$fn$;
create function pg_temp.job_state(p_n integer) returns text language sql stable security definer as $fn$
  select job_row.status::text || ':' || coalesce(job_row.error_code, '-') || ':' || (job_row.claim_token is not null)::text
    || ':' || coalesce(job_row.inngest_run_id, '-')
  from app.job_runs as job_row join app.context_item_extractions as extraction_row on extraction_row.job_run_id = job_row.id
  where extraction_row.item_id = pg_temp.c(100 + p_n) order by extraction_row.attempt_number desc limit 1;
$fn$;
create function pg_temp.fact_count(p_n integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_facts as fact_row where fact_row.item_id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.quote_count(p_n integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_fact_quotes as quote_row where quote_row.item_id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.attempt_count(p_n integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_item_extractions as extraction_row
  where extraction_row.item_id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.event_count(p_type text) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.outbox_events as event_row where event_row.event_type = p_type;
$fn$;
create function pg_temp.run_state(p_ai_run uuid) returns text language sql stable security definer as $fn$
  select run_row.status::text || ':' || coalesce(run_row.error_code, '-') || ':' || coalesce(run_row.cost_calculation_status, '-')
    || ':' || coalesce(run_row.cost_micro_usd::text, '-') || ':' || run_row.input_token_count::text
  from app.ai_runs as run_row where run_row.id = p_ai_run;
$fn$;
create function pg_temp.window_state(p_n integer, p_window integer) returns text language sql stable security definer as $fn$
  select window_row.status || ':' || window_row.attempt_count::text || ':' || window_row.facts_returned::text
    || ':' || window_row.facts_kept::text
  from app.context_item_extraction_windows as window_row
  where window_row.extraction_id = pg_temp.xid(p_n) and window_row.window_number = p_window;
$fn$;
create function pg_temp.set_job(p_n integer, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.job_runs set %s where id = (select job_run_id from app.context_item_extractions where id = %L)',
    p_set, pg_temp.xid(p_n));
end
$fn$;
create function pg_temp.set_extraction(p_n integer, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.context_item_extractions set %s where id = %L', p_set, pg_temp.xid(p_n));
end
$fn$;

create function pg_temp.prompt_schema() returns jsonb language sql stable security definer as $fn$
  select prompt_row.output_schema_json from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction';
$fn$;
create function pg_temp.prompt_template() returns text language sql stable security definer as $fn$
  select prompt_row.prompt_template from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction';
$fn$;
create function pg_temp.redact(p_n integer) returns void language plpgsql security definer as $fn$
begin
  update app.context_items set status = 'redacted', content = null, redacted_at = pg_catalog.statement_timestamp(), redaction_reason = 'member_removal'
  where id = pg_temp.c(100 + p_n);
  update app.context_item_segments set text = null where item_id = pg_temp.c(100 + p_n);
end
$fn$;
create function pg_temp.set_window(p_n integer, p_window integer, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.context_item_extraction_windows set %s where extraction_id = %L and window_number = %s',
    p_set, pg_temp.xid(p_n), p_window);
end
$fn$;
create function pg_temp.set_counter(p_company uuid, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.context_extraction_daily_counters set %s where company_id = %L', p_set, p_company);
end
$fn$;
create function pg_temp.calls(p_company uuid) returns text language sql stable security definer as $fn$
  select counter_row.call_count::text || ':' || (counter_row.day_started_on = pg_catalog.timezone('UTC', pg_catalog.now())::date)::text
  from app.context_extraction_daily_counters as counter_row where counter_row.company_id = p_company;
$fn$;
create function pg_temp.manifest_keys(p_ai_run uuid) returns text[] language sql stable security definer as $fn$
  select pg_temp.keys_of(run_row.input_manifest_json) from app.ai_runs as run_row where run_row.id = p_ai_run;
$fn$;
create function pg_temp.run_output(p_ai_run uuid) returns jsonb language sql stable security definer as $fn$
  select run_row.output_json from app.ai_runs as run_row where run_row.id = p_ai_run;
$fn$;
create function pg_temp.quotes(p_n integer) returns text[] language sql stable security definer as $fn$
  select pg_catalog.array_agg(quote_row.segment_position::text || '=' || quote_row.quote
    order by quote_row.segment_position, quote_row.quote collate pg_catalog."C")
  from app.context_fact_quotes as quote_row where quote_row.item_id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.extraction_counts(p_n integer) returns text language sql stable security definer as $fn$
  select extraction_row.facts_returned::text || '/' || extraction_row.facts_kept::text || '/'
    || extraction_row.dropped_unquoted_count::text || '/' || extraction_row.dropped_scope_count::text || '/'
    || extraction_row.dropped_refused_count::text || '/' || extraction_row.dropped_private_individual_count::text || '/'
    || extraction_row.merged_duplicate_count::text
  from app.context_item_extractions as extraction_row where extraction_row.id = pg_temp.xid(p_n);
$fn$;
create function pg_temp.build_events() returns text[] language sql stable security definer as $fn$
  select pg_catalog.array_agg(coalesce(event_row.payload_json ->> 'roleId', 'company') || '@'
    || (event_row.payload_json ->> 'recordId')
    order by (event_row.payload_json ->> 'roleId') collate pg_catalog."C" nulls last, event_row.aggregate_id)
  from app.outbox_events as event_row where event_row.event_type = 'provena/context-brain.build.requested.v1';
$fn$;
create function pg_temp.build_keys() returns text[] language sql stable security definer as $fn$
  select pg_temp.keys_of(event_row.payload_json)
  from app.outbox_events as event_row where event_row.event_type = 'provena/context-brain.build.requested.v1' limit 1;
$fn$;
create function pg_temp.event_leaks() returns boolean language sql stable security definer as $fn$
  select pg_catalog.count(*) > 0 from app.outbox_events as event_row
  where event_row.payload_json::text ~* 'freight|fridays|software|hello@|lorem|quotable';
$fn$;
create function pg_temp.go(p_n integer) returns jsonb language plpgsql as $fn$
declare started jsonb; begun jsonb;
begin
  started := pg_temp.start(p_n);
  begun := pg_temp.begin_w((started ->> 'extractionId')::uuid);
  perform pg_temp.keep('s' || p_n::text, started);
  perform pg_temp.keep('b' || p_n::text, begun);
  return begun;
end
$fn$;
create function pg_temp.try_rec(p_n integer, p_facts jsonb, p_counts jsonb default pg_temp.k(1)) returns jsonb language sql as $fn$
  select pg_temp.rec((pg_temp.res('s' || p_n::text) ->> 'extractionId')::uuid, 'run-a', 1,
    (pg_temp.res('b' || p_n::text) ->> 'aiRunId')::uuid, p_facts, p_counts);
$fn$;
-- A case that breaks one rule of one fact: the door refuses it as facts invalid and keeps nothing.
create function pg_temp.broken(p_n integer, p_fact jsonb) returns text language plpgsql as $fn$
declare answer jsonb;
begin
  perform pg_temp.go(p_n);
  answer := pg_temp.try_rec(p_n, pg_catalog.jsonb_build_array(p_fact));
  return (answer ->> 'outcome') || '|' || pg_temp.state(p_n) || '|' || pg_temp.fact_count(p_n)::text || '|'
    || pg_temp.run_state((pg_temp.res('b' || p_n::text) ->> 'aiRunId')::uuid);
end
$fn$;

reset role;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129193058'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the extraction revision is additive and keeps the ledger floor');

select has_function('private', 'guard_context_fact_row', array[]::text[], 'the fact guard exists');
select has_function('private', 'plan_context_extraction_windows', array['uuid'], 'the window planner exists');
select has_function('private', 'context_extraction_fact_is_valid',
  array['jsonb','uuid','uuid','uuid','integer','integer'], 'the fact check exists');
select has_function('private', 'end_context_item_extraction', array['uuid','text','text'], 'the end helper exists');
select has_function('private', 'queue_context_item_extraction',
  array['uuid','uuid','uuid','integer','uuid','uuid','text','uuid'], 'the queue helper exists');
select has_function('private', 'start_context_item_extraction', array['uuid','uuid','text','uuid'], 'the start door exists');
select has_function('private', 'begin_context_extraction_window', array['uuid','text','integer'], 'the begin door exists');
select has_function('private', 'record_context_extraction_window',
  array['uuid','text','integer','uuid','text','text','boolean','jsonb','jsonb','integer','integer','text','text','bigint','text'],
  'the record door exists');
select has_function('private', 'complete_context_item_extraction', array['uuid','text','uuid'], 'the complete door exists');
select has_function('private', 'dead_letter_context_item_extraction', array['uuid','text'], 'the dead-letter door exists');
select has_function('private', 'requeue_context_item_extractions', array['integer','uuid'], 'the requeue door exists');
select has_function('private', 'retry_context_item_extraction', array['uuid','uuid','uuid','uuid'], 'the Member retry door exists');

select ok(pg_catalog.has_function_privilege('provena_worker', 'private.start_context_item_extraction(uuid,uuid,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.begin_context_extraction_window(uuid,text,integer)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.record_context_extraction_window(uuid,text,integer,uuid,text,text,boolean,jsonb,jsonb,integer,integer,text,text,bigint,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.complete_context_item_extraction(uuid,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.dead_letter_context_item_extraction(uuid,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.requeue_context_item_extractions(integer,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.start_context_item_extraction(uuid,uuid,text,uuid)'),
      ('private.begin_context_extraction_window(uuid,text,integer)'),
      ('private.record_context_extraction_window(uuid,text,integer,uuid,text,text,boolean,jsonb,jsonb,integer,integer,text,text,bigint,text)'),
      ('private.complete_context_item_extraction(uuid,text,uuid)'),
      ('private.dead_letter_context_item_extraction(uuid,text)'),
      ('private.requeue_context_item_extractions(integer,uuid)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the worker runtime can call the six extraction doors');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.retry_context_item_extraction(uuid,uuid,uuid,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, 'private.retry_context_item_extraction(uuid,uuid,uuid,uuid)', 'EXECUTE')),
  'only the web runtime can call the Member retry door');
select ok(not exists(
  select 1 from (values
    ('private.guard_context_fact_row()'),
    ('private.plan_context_extraction_windows(uuid)'),
    ('private.context_extraction_fact_is_valid(jsonb,uuid,uuid,uuid,integer,integer)'),
    ('private.end_context_item_extraction(uuid,text,text)'),
    ('private.queue_context_item_extraction(uuid,uuid,uuid,integer,uuid,uuid,text,uuid)')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role can call a helper');
select is((select pg_catalog.array_agg(proc.proname::text || ':' || proc.provolatile::text || ':' || proc.prosecdef::text
    || ':' || (proc.proconfig = array['search_path=""'])::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.guard_context_fact_row()'::regprocedure,
    'private.plan_context_extraction_windows(uuid)'::regprocedure,
    'private.context_extraction_fact_is_valid(jsonb,uuid,uuid,uuid,integer,integer)'::regprocedure,
    'private.end_context_item_extraction(uuid,text,text)'::regprocedure,
    'private.queue_context_item_extraction(uuid,uuid,uuid,integer,uuid,uuid,text,uuid)'::regprocedure,
    'private.start_context_item_extraction(uuid,uuid,text,uuid)'::regprocedure,
    'private.begin_context_extraction_window(uuid,text,integer)'::regprocedure,
    'private.record_context_extraction_window(uuid,text,integer,uuid,text,text,boolean,jsonb,jsonb,integer,integer,text,text,bigint,text)'::regprocedure,
    'private.complete_context_item_extraction(uuid,text,uuid)'::regprocedure,
    'private.dead_letter_context_item_extraction(uuid,text)'::regprocedure,
    'private.requeue_context_item_extractions(integer,uuid)'::regprocedure,
    'private.retry_context_item_extraction(uuid,uuid,uuid,uuid)'::regprocedure])),
  array['begin_context_extraction_window:v:true:true', 'complete_context_item_extraction:v:true:true',
    'context_extraction_fact_is_valid:s:true:true', 'dead_letter_context_item_extraction:v:true:true',
    'end_context_item_extraction:v:true:true', 'guard_context_fact_row:v:true:true', 'plan_context_extraction_windows:s:true:true',
    'queue_context_item_extraction:v:true:true', 'record_context_extraction_window:v:true:true',
    'requeue_context_item_extractions:v:true:true', 'retry_context_item_extraction:v:true:true',
    'start_context_item_extraction:v:true:true'],
  'every function is security definer with an empty search path, the fact check and the planner stable and the rest volatile');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  where relation.oid = any(array['app.context_item_extractions'::regclass, 'app.context_item_extraction_windows'::regclass,
    'app.context_facts'::regclass, 'app.context_fact_quotes'::regclass, 'app.context_extraction_daily_counters'::regclass])
    and relation.relrowsecurity),
  5, 'row-level security is on for all five extraction tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.context_item_extractions'::regclass, 'app.context_item_extraction_windows'::regclass,
    'app.context_facts'::regclass, 'app.context_fact_quotes'::regclass, 'app.context_extraction_daily_counters'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no privilege on the extraction tables');
select is((select pg_catalog.array_agg(relation.relname::text || ':' || policy.polname::text order by relation.relname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy join pg_catalog.pg_class as relation on relation.oid = policy.polrelid
  where relation.relname in ('context_item_extractions', 'context_item_extraction_windows', 'context_facts',
    'context_fact_quotes', 'context_extraction_daily_counters')),
  array['context_extraction_daily_counters:backup_select', 'context_fact_quotes:backup_select',
    'context_facts:backup_select', 'context_item_extraction_windows:backup_select',
    'context_item_extractions:backup_select'],
  'only the backup read policy exists on the extraction tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.context_item_extractions', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_item_extraction_windows', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_facts', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_fact_quotes', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_extraction_daily_counters', 'select'),
  'the backup role can read all five extraction tables');
select is((select pg_catalog.array_agg(trigger_row.tgname::text order by trigger_row.tgname collate pg_catalog."C")
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = any(array['app.context_facts'::regclass, 'app.context_fact_quotes'::regclass])
    and not trigger_row.tgisinternal),
  array['context_fact_quotes_immutable', 'context_facts_immutable'],
  'facts and quotes each have an update guard');
select is((select pg_catalog.array_agg(index_row.indexname::text order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row where index_row.schemaname = 'app'
    and index_row.indexname in ('context_item_extractions_live_key', 'context_item_extractions_extracted_key')),
  array['context_item_extractions_extracted_key', 'context_item_extractions_live_key'],
  'one live and one extracted attempt per item are partial unique indexes');

-- The prompt row shipped by the migration.
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions
  where capability = 'context_item_extraction'), 1, 'the capability has exactly one prompt version');
select is((select prompt_row.id::text || ':' || prompt_row.version_number::text || ':' || prompt_row.provider || ':'
    || prompt_row.model_default || ':' || prompt_row.reasoning_effort || ':' || (prompt_row.activated_at is not null)::text
    || ':' || (prompt_row.retired_at is null)::text
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction'),
  'ac000000-0000-4000-8000-000000000001:1:openai:gpt-5.6-luna:low:true:true',
  'version 1 ships active on the reviewed model at low effort');
select is((select prompt_row.schema_hash from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction'),
  (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction'),
  'the schema hash is the SHA-256 of the stored schema text');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction'),
  '75c0e22fb08d450aa69e30b406766905ab99f016c2f96b0c1dd2456a3024cea8', 'the template is the reviewed one');
select is((select prompt_row.output_schema_json #>> '{properties,facts,items,required}'
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction'),
  '["scope", "roleRef", "section", "subject", "statement", "quotes"]', 'the stored schema asks for the six fact keys');
set local role provena_migrator;
select is(pg_temp.try_sql($sql$insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
    prompt_template, output_schema_json, schema_hash, reasoning_effort, activated_at)
  select pg_catalog.gen_random_uuid(), capability, version_number, provider, model_default, prompt_template,
    output_schema_json, schema_hash, reasoning_effort, null from app.ai_prompt_versions
  where capability = 'context_item_extraction'$sql$), 'ai_prompt_versions_capability_version_key',
  'a second version 1 of the capability is refused');
reset role;

-- Fixtures: two Members (one revoked), three Companies (one archived), Roles in each state.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'extraction-owner@example.test', 'Extraction Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'extraction-revoked@example.test', 'Extraction Revoked');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Extraction', 'acme-extraction', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Extraction', 'beta-extraction', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived Extraction', 'gamma-archived-extraction', 'UTC', 'archived', pg_catalog.now(),
  pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id, created_at) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Active Role', 'active', 'UTC', null, pg_temp.c(11), timestamptz '2026-11-01 00:00:00+00'),
  (pg_temp.c(52), pg_temp.c(21), 'Acme Second Role', 'active', 'UTC', null, pg_temp.c(11), timestamptz '2026-11-02 00:00:00+00'),
  (pg_temp.c(53), pg_temp.c(21), 'Acme Archived Role', 'archived', 'UTC', pg_catalog.now(), pg_temp.c(11), timestamptz '2026-11-03 00:00:00+00'),
  (pg_temp.c(54), pg_temp.c(22), 'Beta Draft Role', 'draft', null, null, pg_temp.c(11), timestamptz '2026-11-04 00:00:00+00'),
  (pg_temp.c(55), pg_temp.c(22), 'Beta Archived Role', 'archived', 'UTC', pg_catalog.now(), pg_temp.c(11), timestamptz '2026-11-05 00:00:00+00');
-- Context items. Every ordinary one has the four segments of pg_temp.texts. 1 is a Company-wide item of
-- Acme, 2 and 25 belong to Acme's first Role, 3, 12 and 13 are long (two windows), 4 is still receiving,
-- 5 was redacted, 9 was refused, 6 and 43 belong to Beta, 7 to the archived Company, and 8 needs more
-- than thirty windows. 49 and 50 only have their windows planned. The rest are Acme items, one for each
-- case that ends an attempt, and 44 to 48 are left for the sweep.
select pg_temp.mkitem(1, pg_temp.c(21), null, pg_temp.texts(1));
select pg_temp.mkitem(2, pg_temp.c(21), pg_temp.c(51), pg_temp.texts(2));
select pg_temp.mkitem(3, pg_temp.c(21), null, pg_temp.long_texts(3));
select pg_temp.mkitem(4, pg_temp.c(21), null, pg_temp.texts(4), 'receiving');
select pg_temp.mkitem(5, pg_temp.c(21), null, pg_temp.texts(5), 'redacted');
select pg_temp.mkitem(6, pg_temp.c(22), null, pg_temp.texts(6));
select pg_temp.mkitem(7, pg_temp.c(23), null, pg_temp.texts(7));
select pg_temp.mkitem(8, pg_temp.c(21), null,
  (select pg_catalog.array_agg('Item 8 segment ' || s::text || ' ' || pg_catalog.repeat('lorem ', 1660) order by s)
    from pg_catalog.generate_series(1, 190) as s), 'complete', pg_catalog.now() - interval '1 day', 900000);
select pg_temp.mkitem(9, pg_temp.c(21), null, pg_temp.texts(9), 'refused');
select pg_temp.mkitem(n, pg_temp.c(21), null, pg_temp.texts(n))
  from pg_catalog.generate_series(11, 48) as n where n not in (12, 13, 25, 42, 43);
select pg_temp.mkitem(42, pg_temp.c(22), null, pg_temp.texts(42));
select pg_temp.mkitem(12, pg_temp.c(21), null, pg_temp.long_texts(12));
select pg_temp.mkitem(13, pg_temp.c(21), null, pg_temp.long_texts(13));
select pg_temp.mkitem(25, pg_temp.c(21), pg_temp.c(51), pg_temp.texts(25));
select pg_temp.mkitem(43, pg_temp.c(22), null, pg_temp.texts(43));
select pg_temp.mkitem(49, pg_temp.c(21), null,
  (select pg_catalog.array_agg('S' || s::text || ' ' || pg_catalog.repeat('a', 10000 - pg_catalog.length('S' || s::text || ' ')) order by s)
    from pg_catalog.generate_series(1, 9) as s));
select pg_temp.mkitem(50, pg_temp.c(21), null, array['Item 50: a single short segment of text.']);
-- 51 sees a Role archived mid-call, 52 and 53 are extracted, 54 is mid-call and 55 queued when 52, 54 and 55
-- are removed. 56 is a Role item and 57 a Company item that meet an archived Role of the wrong kind.
select pg_temp.mkitem(n, pg_temp.c(21), null, pg_temp.texts(n)) from pg_catalog.generate_series(51, 55) as n;
select pg_temp.mkevent(n) from pg_catalog.generate_series(51, 55) as n;
select pg_temp.mkitem(56, pg_temp.c(21), pg_temp.c(51), pg_temp.texts(56));
select pg_temp.mkitem(57, pg_temp.c(21), null, pg_temp.texts(57));
select pg_temp.mkevent(n) from pg_catalog.generate_series(56, 57) as n;
select pg_temp.mkevent(n) from pg_catalog.generate_series(1, 45) as n
  where n in (1, 2, 3, 4, 5, 6, 7, 8, 9, 42, 43, 45) or n between 11 and 41;
reset role;

-- Temp-schema functions are not executable by other roles, so the helpers the runtimes call are
-- opened to them before the first role switch. A role can grant only the functions it owns, so the
-- block runs once as the session user and once as the owner role.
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
reset role;

-- The window plan. The helper has no grant, so it and the statements the tables refuse run as the owner role.
set local role provena_migrator;
select is((select pg_catalog.array_agg(planned.window_number::text || ':' || planned.first_position::text || '-'
    || planned.last_position::text order by planned.window_number)
  from private.plan_context_extraction_windows(pg_temp.c(101)) as planned),
  array['1:1-4'], 'a short item is one window of all its segments');
select is((select pg_catalog.array_agg(planned.window_number::text || ':' || planned.first_position::text || '-'
    || planned.last_position::text order by planned.window_number)
  from private.plan_context_extraction_windows(pg_temp.c(103)) as planned),
  array['1:1-8', '2:7-12'], 'twelve long segments are two windows that share segments 7 and 8');
select is((select pg_catalog.array_agg(planned.window_number::text || ':' || planned.first_position::text || '-'
    || planned.last_position::text order by planned.window_number)
  from private.plan_context_extraction_windows(pg_temp.c(149)) as planned),
  array['1:1-8', '2:7-9'], 'eight segments of exactly 80000 characters fill a window and the ninth starts the next');
select is((select pg_catalog.array_agg(planned.window_number::text || ':' || planned.first_position::text || '-'
    || planned.last_position::text order by planned.window_number)
  from private.plan_context_extraction_windows(pg_temp.c(150)) as planned),
  array['1:1-1'], 'a single segment is one window');
select is((select pg_catalog.count(*)::integer from private.plan_context_extraction_windows(pg_temp.c(108))),
  31, 'an item that needs more than thirty windows is planned as thirty-one, so the claim can refuse it');
select is((select pg_catalog.count(*)::integer from private.plan_context_extraction_windows(pg_temp.c(999))),
  0, 'an unknown item has no windows');

-- The tables refuse what the doors never write.
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_item_extractions (item_id, company_id, role_id,
    attempt_number, job_run_id, correlation_id) values (%L, %L, null, 1, %L, %L)$sql$,
  pg_temp.c(101), pg_temp.c(21), pg_catalog.gen_random_uuid(), pg_temp.c(900))), 'context_item_extractions_job_run_fkey',
  'an attempt needs a real job run');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.job_runs (job_type, workload_lane, subject_type,
    subject_id, status, attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
  values ('extract-context-item-v1', 'interactive', 'context_item_extraction', %L, 'pending', 1, 'wrong-lane', '{}', %L, %L)$sql$,
  pg_catalog.gen_random_uuid(), pg_temp.c(900), pg_temp.c(301))), 'job_runs_context_item_extraction_shape_check',
  'an extraction job run must be bulk');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.job_runs (job_type, workload_lane, subject_type,
    subject_id, status, attempt_number, idempotency_key, input_json, correlation_id)
  values ('extract-context-item-v1', 'bulk', 'context_item_extraction', %L, 'pending', 1, 'no-event', '{}', %L)$sql$,
  pg_catalog.gen_random_uuid(), pg_temp.c(900))), 'job_runs_context_item_extraction_shape_check',
  'an extraction job run must name its request event');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.job_runs (job_type, workload_lane, subject_type,
    subject_id, status, attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
  values ('extract-context-item-v1', 'bulk', 'context_item_extraction', %L, 'processing', 1, 'no-token', '{}', %L, %L)$sql$,
  pg_catalog.gen_random_uuid(), pg_temp.c(900), pg_temp.c(301))), 'job_runs_context_item_extraction_shape_check',
  'a processing extraction job run must hold a claim token');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_items set content = content where id = %L$sql$, pg_temp.c(101))),
  'none', 'the fixture items can be changed by the owner, so the redaction cases below can run');
reset role;
-- The start door.
set local role provena_worker;
select is(private.start_context_item_extraction(null, pg_temp.c(301), 'run-a', pg_temp.c(900)),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing item id is an invalid request');
select is(private.start_context_item_extraction(pg_temp.c(101), null, 'run-a', pg_temp.c(900)),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing event id is an invalid request');
select is(private.start_context_item_extraction(pg_temp.c(101), pg_temp.c(301), null, pg_temp.c(900)),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing run id is an invalid request');
select is(private.start_context_item_extraction(pg_temp.c(101), pg_temp.c(301), 'run-a', null),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing correlation id is an invalid request');
select is(private.start_context_item_extraction(pg_temp.c(101), pg_temp.c(301), ' run-a', pg_temp.c(900))->>'outcome',
  'invalid_request', 'a run id with a leading space is an invalid request');
select is(private.start_context_item_extraction(pg_temp.c(101), pg_temp.c(301), pg_catalog.repeat('r', 256), pg_temp.c(900))->>'outcome',
  'invalid_request', 'a run id of 256 characters is an invalid request');
select is(pg_temp.start(99)->>'outcome', 'not_found', 'an unknown item is not found');
select is(private.start_context_item_extraction(pg_temp.c(101), pg_temp.c(302), 'run-a', pg_temp.c(900))->>'outcome',
  'not_found', 'the request event of another item is not this item''s request');
select is(private.start_context_item_extraction(pg_temp.c(101), pg_temp.c(900), 'run-a', pg_temp.c(900))->>'outcome',
  'not_found', 'an event id that names no event is not found');
select is(pg_temp.attempt_count(1), 0, 'those refusals queued nothing');

select pg_temp.keep('s1', pg_temp.start(1, 'run-a'));
select is(pg_temp.keys_of(pg_temp.res('s1')), array['attemptNumber', 'extractionId', 'outcome', 'windowCount'],
  'a claim answers with exactly its four keys');
select is(pg_temp.res('s1') - 'extractionId', '{"outcome":"claimed","attemptNumber":1,"windowCount":1}'::jsonb,
  'the first delivery claims attempt 1 with one window');
select is(pg_temp.state(1), '1:extracting:-', 'the attempt is extracting');
select is(pg_temp.job_state(1), 'processing:-:true:run-a', 'its job run is processing under the run, with a token that stays inside');
select is(pg_temp.attempt_count(1), 1, 'one attempt row exists');

select pg_temp.keep('s1r', pg_temp.start(1, 'run-a'));
select is(pg_temp.res('s1r'), pg_temp.res('s1'), 'the same run claiming again resumes the same attempt');
select is(pg_temp.attempt_count(1), 1, 'a replayed delivery made no second attempt');
select pg_temp.keep('s1b', pg_temp.start(1, 'run-b'));
select is(pg_temp.keys_of(pg_temp.res('s1b')), array['outcome', 'retryAt'], 'a busy answer carries its retry time and nothing else');
select is(pg_temp.res('s1b')->>'outcome', 'busy', 'another run finds the lease live and waits');
select ok(pg_temp.res('s1b')->>'retryAt' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$', 'the retry time is an ISO timestamp');
select is(pg_temp.job_state(1), 'processing:-:true:run-a', 'a busy answer changed nothing');
select pg_temp.set_job(1, $set$lease_expires_at = pg_catalog.now() - interval '1 minute'$set$);
select pg_temp.keep('s1c', pg_temp.start(1, 'run-b'));
select is(pg_temp.res('s1c'), pg_temp.res('s1'), 'a lapsed lease is taken over for the same attempt');
select is(pg_temp.job_state(1), 'processing:-:true:run-b', 'the job run now belongs to the second run');
select is(pg_temp.begin_w((pg_temp.res('s1')->>'extractionId')::uuid, 'run-a')->>'outcome', 'stale',
  'the first run is fenced out after the takeover');

select is(pg_temp.start(4)->>'outcome', 'not_extractable', 'an item still receiving is not extractable');
select is(pg_temp.start(5)->>'outcome', 'not_extractable', 'a redacted item is not extractable');
select is(pg_temp.start(9)->>'outcome', 'not_extractable', 'a refused item is not extractable');
select is(pg_temp.start(7)->>'outcome', 'not_extractable', 'an item of an archived Company is not extractable');
select is(pg_temp.attempt_count(4) + pg_temp.attempt_count(5) + pg_temp.attempt_count(9) + pg_temp.attempt_count(7), 0,
  'none of them got an attempt');

select pg_temp.keep('s15', pg_temp.start(15));
reset role;
select pg_temp.redact(15);
set local role provena_worker;
select is(pg_temp.start(15)->>'outcome', 'not_extractable', 'an item redacted after its claim is not extractable');
select is(pg_temp.state(15), '1:cancelled:item_unavailable', 'its live attempt was cancelled');
select is(pg_temp.job_state(15), 'cancelled:item_unavailable:false:run-a', 'and its job run with it, the token cleared');
select is(pg_temp.start(15, 'run-c')->>'outcome', 'not_extractable', 'asking again changes nothing');

select is(pg_temp.start(8)->>'outcome', 'item_too_large', 'an item that needs more than thirty windows ends the attempt');
select is(pg_temp.state(8), '1:extraction_failed:item_too_large', 'its attempt failed as item_too_large');
select is(pg_temp.job_state(8), 'failed:item_too_large:false:-', 'its job run failed without a claim');
select is(pg_temp.start(8)->>'outcome', 'already_ended', 'a failed attempt is not started again by the same event');

-- The begin door.
select is(private.begin_context_extraction_window(null, 'run-b', 1), '{"outcome":"invalid_request"}'::jsonb,
  'a missing attempt is an invalid request');
select is(private.begin_context_extraction_window(pg_temp.xid(1), 'run-b', 0)->>'outcome', 'invalid_request',
  'window 0 is an invalid request');
select is(private.begin_context_extraction_window(pg_temp.xid(1), 'run-b', 31)->>'outcome', 'invalid_request',
  'window 31 is an invalid request');
select is(private.begin_context_extraction_window(pg_temp.xid(1), '', 1)->>'outcome', 'invalid_request',
  'an empty run id is an invalid request');
select is(private.begin_context_extraction_window(pg_temp.c(999), 'run-b', 1)->>'outcome', 'not_found',
  'an unknown attempt is not found');
select is(pg_temp.begin_w(pg_temp.xid(1), 'run-b', 2)->>'outcome', 'not_found', 'a window the plan does not have is not found');
select is(pg_temp.calls(pg_temp.c(21)) is null, true, 'those refusals made no call');

select pg_temp.keep('b1', pg_temp.begin_w(pg_temp.xid(1), 'run-b', 1));
select is(pg_temp.keys_of(pg_temp.res('b1')),
  array['aiRunId', 'item', 'model', 'outcome', 'outputSchema', 'promptTemplate', 'reasoningEffort', 'roles', 'segments'],
  'a begun window answers with exactly its nine keys');
select is(pg_temp.res('b1')->>'outcome', 'begun', 'the first call of the window begins');
select is(pg_temp.res('b1')->'item', '{"kind":"note","title":"Extraction fixture 1","scope":"company"}'::jsonb,
  'the model is told the kind, the title and that the item is about the Company');
select is(pg_temp.res('b1')->>'model' || ':' || (pg_temp.res('b1')->>'reasoningEffort'), 'gpt-5.6-luna:low',
  'the model and effort come from the prompt row');
select is(pg_temp.res('b1')->'outputSchema', pg_temp.prompt_schema(), 'the schema is the stored one');
select is(pg_temp.res('b1')->>'promptTemplate', pg_temp.prompt_template(), 'the template is the stored one');
select is((select pg_catalog.array_agg((segment->>'position') order by (segment->>'position')::integer)
    from pg_catalog.jsonb_array_elements(pg_temp.res('b1')->'segments') as segment),
  array['1', '2', '3', '4'], 'the window carries its four segments by position');
select is(pg_temp.res('b1')#>>'{segments,0,text}', (pg_temp.texts(1))[1], 'the segment text is the stored text, not a normalized copy');
select is(pg_temp.res('b1')->'roles',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', pg_temp.c(51), 'title', 'Acme Active Role'),
    pg_catalog.jsonb_build_object('id', pg_temp.c(52), 'title', 'Acme Second Role')),
  'a Company item may name the Company''s Roles that are not archived, oldest first');
select is(pg_temp.window_state(1, 1), 'running:1:0:0', 'the window is running its first call');
select is(pg_temp.calls(pg_temp.c(21)), '1:true', 'the call was counted against the Company''s day');
select is(pg_temp.run_state((pg_temp.res('b1')->>'aiRunId')::uuid), 'processing:-:-:-:0', 'its AI run is open with no cost yet');
select is(pg_temp.manifest_keys((pg_temp.res('b1')->>'aiRunId')::uuid),
  array['extractionId', 'firstPosition', 'itemId', 'lastPosition', 'promptVersionId', 'schemaVersion', 'windowNumber'],
  'the AI run manifest holds ids and positions only');

select pg_temp.keep('b1b', pg_temp.begin_w(pg_temp.xid(1), 'run-b', 1));
select isnt(pg_temp.res('b1b')->>'aiRunId', pg_temp.res('b1')->>'aiRunId', 'a second call of the window is a new AI run');
select is(pg_temp.run_state((pg_temp.res('b1')->>'aiRunId')::uuid), 'cancelled:superseded:unknown:-:0',
  'the call that never settled is cancelled, at an unknown cost');
select is(pg_temp.window_state(1, 1), 'running:2:0:0', 'the window counts both calls');
select is(pg_temp.calls(pg_temp.c(21)), '2:true', 'and so does the Company''s day');

select pg_temp.keep('s2', pg_temp.start(2));
select pg_temp.keep('b2', pg_temp.begin_w(pg_temp.xid(2), 'run-a', 1));
select is(pg_temp.res('b2')->'roles', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', pg_temp.c(51), 'title', 'Acme Active Role')),
  'a Role item may name its own Role only');
select is(pg_temp.res('b2')->'item'->>'scope', 'role', 'and is told it is about a Role');

select pg_temp.go(41);
select pg_temp.set_window(41, 1, 'attempt_count = 6');
select is(pg_temp.begin_w(pg_temp.xid(41), 'run-a', 1), '{"outcome":"failed"}'::jsonb, 'a window already called six times ends the attempt');
select is(pg_temp.state(41), '1:extraction_failed:window_attempts_exhausted', 'as window_attempts_exhausted');
select is(pg_temp.job_state(41), 'failed:window_attempts_exhausted:false:run-a', 'with its job run failed and the token cleared');

select pg_temp.keep('acme_calls', pg_catalog.to_jsonb(pg_temp.calls(pg_temp.c(21))));
select pg_temp.go(43);
select is(pg_temp.calls(pg_temp.c(22)), '1:true', 'Beta''s first call is counted on its own row');
select pg_temp.set_counter(pg_temp.c(22), 'call_count = 250');
select pg_temp.keep('s42', pg_temp.start(42));
select is(pg_temp.begin_w(pg_temp.xid(42), 'run-a', 1), '{"outcome":"spend_ceiling_reached"}'::jsonb,
  'the 251st call of a Company in a day is refused');
select is(pg_temp.state(42), '1:extraction_failed:spend_ceiling_reached', 'and ends the attempt as spend_ceiling_reached');
select is(pg_temp.calls(pg_temp.c(21)), pg_temp.res('acme_calls') #>> '{}', 'Acme''s day is not touched by Beta''s ceiling');
select pg_temp.set_counter(pg_temp.c(22), $set$day_started_on = pg_catalog.timezone('UTC', pg_catalog.now())::date - 1$set$);
set local role provena_web;
select pg_temp.keep('rt42', pg_temp.retry(42));
set local role provena_worker;
select is(pg_temp.res('rt42')->>'outcome', 'queued', 'a Member retries the attempt that hit the ceiling');
select pg_temp.keep('s42b', private.start_context_item_extraction(pg_temp.c(142), (pg_temp.res('rt42')->>'outboxEventId')::uuid, 'run-a', pg_temp.c(900)));
select is(pg_temp.res('s42b')->>'attemptNumber', '2', 'the retry''s event claims attempt 2');
select is(pg_temp.begin_w(pg_temp.xid(42), 'run-a', 1)->>'outcome', 'begun', 'a new UTC day starts the count again');
select is(pg_temp.calls(pg_temp.c(22)), '1:true', 'Beta''s count is 1 on the new day');
-- The record door: what it refuses before it writes anything.
select pg_temp.go(37);
select is(pg_temp.try_rec(37, pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(5)), '{"outcome":"invalid_request"}'::jsonb,
  'counts that do not add up to the facts returned are an invalid request');
select is(pg_temp.try_rec(37, pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(1) - 'refused'),
  '{"outcome":"invalid_request"}'::jsonb, 'a counts object with a key missing is an invalid request');
select is(pg_temp.try_rec(37, pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(1) || '{"extra":0}'::jsonb),
  '{"outcome":"invalid_request"}'::jsonb, 'a counts object with an extra key is an invalid request');
select is(pg_temp.try_rec(37, pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(1) || '{"scope":-1}'::jsonb),
  '{"outcome":"invalid_request"}'::jsonb, 'a negative count is an invalid request');
select is(pg_temp.try_rec(37, pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(1) || '{"scope":"0"}'::jsonb),
  '{"outcome":"invalid_request"}'::jsonb, 'a count that is not a number is an invalid request');
select is(pg_temp.try_rec(37, '{"facts":[]}'::jsonb), '{"outcome":"invalid_request"}'::jsonb, 'facts that are not an array are an invalid request');
select is(pg_temp.try_rec(37, (select pg_catalog.jsonb_agg(pg_temp.good()) from pg_catalog.generate_series(1, 61)), pg_temp.k(61)),
  '{"outcome":"invalid_request"}'::jsonb, 'sixty-one facts are an invalid request');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'maybe', null, null, '[]'::jsonb, pg_temp.k(0), 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'invalid_request', 'an outcome that is neither succeeded nor failed is an invalid request');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'failed', 'provena_exploded', false, null, null, 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'invalid_request', 'a failure code outside the closed list is an invalid request');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'failed', 'context_extraction_facts_invalid', false, null, null, 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'invalid_request', 'the door''s own fact code cannot be reported as a call failure');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'failed', 'provider_timeout', null, null, null, 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'invalid_request', 'a failure must say whether it can be retried');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'succeeded', null, null, '[]'::jsonb, pg_temp.k(0), 5, 5, 'unknown', null, null, 'unknown')->>'outcome',
  'invalid_request', 'tokens with unknown usage are an invalid request');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'succeeded', null, null, '[]'::jsonb, pg_temp.k(0), 0, 0, 'unknown', null, 5, 'unknown')->>'outcome',
  'invalid_request', 'an amount with an unknown cost status is an invalid request');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'succeeded', 'provider_timeout', null, '[]'::jsonb, pg_temp.k(0), 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'invalid_request', 'a succeeded call carries no error code');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 0, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'succeeded', null, null, '[]'::jsonb, pg_temp.k(0), 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'invalid_request', 'window 0 is an invalid request');
select is(private.record_context_extraction_window(pg_temp.c(999), 'run-a', 1, (pg_temp.res('b37')->>'aiRunId')::uuid,
    'succeeded', null, null, '[]'::jsonb, pg_temp.k(0), 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'not_found', 'an unknown attempt is not found');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, pg_temp.c(999),
    'succeeded', null, null, '[]'::jsonb, pg_temp.k(0), 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'not_found', 'an AI run that does not exist is not found');
select is(private.record_context_extraction_window(pg_temp.xid(37), 'run-a', 1, (pg_temp.res('b1')->>'aiRunId')::uuid,
    'succeeded', null, null, '[]'::jsonb, pg_temp.k(0), 0, 0, 'unknown', null, null, 'unknown')->>'outcome',
  'not_found', 'an AI run of another attempt is not found');
select is(pg_temp.state(37), '1:extracting:-', 'none of those refusals touched the attempt');
select is(pg_temp.run_state((pg_temp.res('b37')->>'aiRunId')::uuid), 'processing:-:-:-:0', 'or settled its call');
select is(pg_temp.fact_count(37), 0, 'or wrote a fact');

-- Facts that break one rule each: the door ends the attempt as context_extraction_facts_invalid, keeps
-- nothing and still settles and prices the call, which the provider charged.
select is(pg_temp.broken(20, pg_temp.f('company', null, 'what_they_do', 'organisation', 'They sell banking software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'banking software for large banks')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a quote that is not in the segment fails the attempt and keeps nothing');
select is(pg_temp.broken(21, pg_temp.f('company', null, 'what_they_do', 'organisation', 'The CTO is firm on Fridays.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, '"we don''t ship on Fridays"')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a quote that is in another segment than the one it names fails the attempt');
select is(pg_temp.broken(22, pg_temp.f('company', null, 'must_have', 'organisation', 'They sell freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a Role section on a Company fact fails the attempt');
select is(pg_temp.broken(23, pg_temp.f('role', pg_temp.c(54), 'must_have', 'organisation', 'Wants freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a Role of another Company fails the attempt');
select is(pg_temp.broken(57, pg_temp.f('role', pg_temp.c(55), 'must_have', 'organisation', 'Wants freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'an archived Role of another Company fails the attempt');
select is(pg_temp.broken(56, pg_temp.f('role', pg_temp.c(53), 'must_have', 'organisation', 'Wants freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'an archived Role other than a Role item''s own fails the attempt');
select pg_temp.go(24);
select pg_temp.keep('r24', pg_temp.try_rec(24, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(53), 'must_have', 'organisation', 'Wants freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms'))))));
select is((pg_temp.res('r24') ->> 'outcome') || '|' || pg_temp.state(24) || '|' || pg_temp.fact_count(24)::text,
  'recorded|1:extracting:-|0', 'a Role archived while the call ran drops its fact and the attempt goes on');
select is(pg_temp.extraction_counts(24) || '|' || pg_temp.window_state(24, 1), '1/0/0/1/0/0/0|recorded:1:1:0',
  'the dropped fact is counted as a scope drop, in the attempt and in the window');
select is(pg_temp.run_output((pg_temp.res('b24') ->> 'aiRunId')::uuid) ->> 'scope', '1',
  'and in the output of the call');
select is(pg_temp.run_state((pg_temp.res('b24') ->> 'aiRunId')::uuid), 'succeeded:-:calculated:1234:100',
  'the call itself succeeded and was priced');
select is(pg_temp.broken(25, pg_temp.f('role', pg_temp.c(52), 'must_have', 'organisation', 'Wants freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a Role item naming a different Role fails the attempt');
select is(pg_temp.broken(26, pg_temp.good('Write to hello@example.test about freight.')),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'an email address in a statement fails the attempt');
select is(pg_temp.broken(27, pg_temp.f('company', null, 'what_they_do', 'organisation', 'They can be contacted.',
    pg_catalog.jsonb_build_array(pg_temp.q(3, 'Contact the team at hello@example.test for details.')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'an email address in a quote fails the attempt');
select is(pg_temp.broken(28, pg_temp.f('company', null, 'what_they_do', 'organisation', 'They sell and ship.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software'), pg_temp.q(1, 'mid-size logistics'), pg_temp.q(1, 'to mid-size logistics firms'),
      pg_temp.q(2, 'The CTO said:'), pg_temp.q(2, 'and it stuck.'), pg_temp.q(4, 'regional carriers and brokers.')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'six quotes fail the attempt');
select is(pg_temp.broken(29, pg_temp.f('company', null, 'what_they_do', 'organisation', 'They sell freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size'), pg_temp.q(1, 'freight software to mid-size')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'the same quote twice fails the attempt');
select is(pg_temp.broken(30, pg_temp.good() || '{"confidence":0.9}'::jsonb),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a fact with a key it does not have fails the attempt');
select is(pg_temp.broken(31, pg_temp.f('company', pg_temp.c(51), 'what_they_do', 'organisation', 'They sell freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a Company fact that names a Role fails the attempt');
select is(pg_temp.broken(32, pg_temp.f('role', null, 'must_have', 'organisation', 'They sell freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a Role fact that names no Role fails the attempt');
select is(pg_temp.broken(33, pg_temp.good('They  sell freight software.')),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a statement with a doubled space fails the attempt');
select is(pg_temp.broken(34, pg_temp.f('company', null, 'what_they_do', 'leadership', 'The CTO is firm on Fridays.',
    pg_catalog.jsonb_build_array(pg_temp.q(2, E'“we don’t ship on Fridays”')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a quote that is not stored in its normalized form fails the attempt');
select is(pg_temp.broken(35, pg_temp.f('company', null, 'what_they_do', 'organisation', 'They sell freight.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a quote under twelve characters fails the attempt');
select is(pg_temp.broken(36, pg_temp.f('team', null, 'what_they_do', 'organisation', 'They sell freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a scope that is neither company nor role fails the attempt');
select is(pg_temp.broken(38, pg_temp.f('company', null, 'what_they_do', 'private_individual', 'A named person was late.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a fact about a private individual is never stored, so the application must drop it before the door');
select is(pg_temp.broken(39, pg_temp.f('company', null, 'what_they_do', 'organisation', 'They sell freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(5, 'freight software to mid-size')))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a quote that names a segment the item does not have fails the attempt');
select is(pg_temp.broken(40, pg_temp.good(pg_catalog.repeat('x', 401))),
  'failed|1:extraction_failed:context_extraction_facts_invalid|0|failed:context_extraction_facts_invalid:calculated:1234:100',
  'a statement over 400 characters fails the attempt');
select is(pg_temp.job_state(20), 'failed:context_extraction_facts_invalid:false:run-a', 'a failed attempt leaves its job run failed with no token');
select is((select pg_catalog.count(*)::integer from (values (20),(21),(22),(23),(24),(25),(26),(27),(28),(29),(30),(31),(32),(33),(34),(35),(36),(38),(39),(40)) as n(n)
    where pg_temp.quote_count(n.n) > 0), 0, 'no refused case left a quote behind');

-- A quote outside the window of the call is refused even when the text is real: window 1 of the long item is 1..8.
select pg_temp.keep('s13', pg_temp.start(13));
select pg_temp.keep('b13', pg_temp.begin_w(pg_temp.xid(13), 'run-a', 1));
select is(pg_temp.rec(pg_temp.xid(13), 'run-a', 1, (pg_temp.res('b13')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.f('company', null, 'what_they_do', 'organisation', 'Segment ten is quotable.',
      pg_catalog.jsonb_build_array(pg_temp.q(10, 'window fact number 10 is quotable.')))), pg_temp.k(1))->>'outcome',
  'failed', 'a real quote from a segment outside the window fails the attempt');
select is(pg_temp.state(13), '1:extraction_failed:context_extraction_facts_invalid', 'as facts invalid');
-- The record door, the facts it keeps and the call it settles. Item 1 is a Company item with three good
-- facts, one of them a Role fact, and one more the application dropped as unquoted.
select is(pg_temp.cmp(pg_temp.xid(1), 'run-b'), '{"outcome":"windows_pending"}'::jsonb,
  'an attempt whose window was not recorded cannot be completed');
select is(pg_temp.state(1), '1:extracting:-', 'and stays extracting');
select pg_temp.keep('rec1', pg_temp.rec(pg_temp.xid(1), 'run-b', 1, (pg_temp.res('b1b')->>'aiRunId')::uuid,
  pg_catalog.jsonb_build_array(
    pg_temp.good(),
    pg_temp.f('company', null, 'selling_points', 'leadership', 'The CTO does not ship on Fridays.',
      pg_catalog.jsonb_build_array(pg_temp.q(2, '"we don''t ship on Fridays"'))),
    pg_temp.f('role', pg_temp.c(51), 'must_have', 'organisation', 'Customers are regional carriers and brokers.',
      pg_catalog.jsonb_build_array(pg_temp.q(4, 'Customers include regional carriers and brokers.')))),
  pg_temp.k(4, 1)));
select is(pg_temp.keys_of(pg_temp.res('rec1')), array['factsKept', 'factsReturned', 'outcome'],
  'a recorded window answers with exactly its three keys');
select is(pg_temp.res('rec1'), '{"outcome":"recorded","factsReturned":4,"factsKept":3}'::jsonb,
  'four facts came back and three held up');
select is(pg_temp.fact_count(1), 3, 'three facts are stored');
select is(pg_temp.quotes(1),
  array['1=freight software to mid-size logistics firms', '2="we don''t ship on Fridays"',
    '4=Customers include regional carriers and brokers.'],
  'each quote is stored normalized: straight quotes, one space');
select is(pg_temp.run_state((pg_temp.res('b1b')->>'aiRunId')::uuid), 'succeeded:-:calculated:1234:100',
  'the call is settled with its tokens and its priced cost');
select is(pg_temp.run_output((pg_temp.res('b1b')->>'aiRunId')::uuid), pg_temp.k(4, 1),
  'the run keeps the counts of the answer and no text');
select is(pg_temp.window_state(1, 1), 'recorded:2:4:3', 'the window is recorded with its counts');
select is(pg_temp.extraction_counts(1), '4/0/1/0/0/0/0', 'the attempt adds the window''s counts');
select is(pg_temp.rec(pg_temp.xid(1), 'run-b', 1, (pg_temp.res('b1b')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(1)),
  '{"outcome":"already_recorded","factsReturned":4,"factsKept":3}'::jsonb, 'a replayed record answers with the first counts');
select is(pg_temp.fact_count(1), 3, 'and stores nothing more');
select pg_temp.keep('calls_before', pg_catalog.to_jsonb(pg_temp.calls(pg_temp.c(21))));
select is(pg_temp.begin_w(pg_temp.xid(1), 'run-b', 1), '{"outcome":"already_recorded","factsReturned":4,"factsKept":3}'::jsonb,
  'a recorded window is not begun again');
select is(pg_temp.calls(pg_temp.c(21)), pg_temp.res('calls_before') #>> '{}', 'and costs no call');
select is(pg_temp.cmp(pg_temp.xid(1), 'run-a'), '{"outcome":"stale"}'::jsonb, 'a run that does not hold the attempt cannot complete it');
select pg_temp.keep('cmp1', pg_temp.cmp(pg_temp.xid(1), 'run-b'));
select is(pg_temp.keys_of(pg_temp.res('cmp1')), array['buildRequestCount', 'factsKept', 'factsReturned', 'outcome'],
  'a completion answers with exactly its four keys');
select is(pg_temp.res('cmp1'), '{"outcome":"extracted","factsReturned":4,"factsKept":3,"buildRequestCount":2}'::jsonb,
  'the attempt is extracted and two Brains are asked for');
select is(pg_temp.state(1), '1:extracted:-', 'the attempt is extracted');
select is(pg_temp.job_state(1), 'succeeded:-:false:run-b', 'its job run succeeded and the token is gone');
select is(pg_temp.extraction_counts(1), '4/3/1/0/0/0/0', 'the kept facts are counted');
select is(pg_temp.build_events(),
  array[pg_temp.c(51)::text || '@' || pg_temp.xid(1)::text, 'company@' || pg_temp.xid(1)::text],
  'one build request names the Role and one the Company Brain, each carrying the attempt');
select is(pg_temp.build_keys(),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'a build request has the eight envelope keys');
select is(pg_temp.event_leaks(), false, 'no event carries a word of an item, a fact or a quote');
select is(pg_temp.cmp(pg_temp.xid(1), 'run-b'), '{"outcome":"replayed","factsReturned":4,"factsKept":3,"buildRequestCount":2}'::jsonb,
  'a second completion is replayed and writes no second request');
select is(pg_temp.event_count('provena/context-brain.build.requested.v1'), 2, 'two build requests exist');
select is(pg_temp.start(1, 'run-z')->>'outcome', 'already_extracted', 'an extracted item is not started again');
select is(pg_temp.begin_w(pg_temp.xid(1), 'run-b', 1)->>'outcome', 'stale', 'and an extracted attempt opens no more windows');

-- A Role item: its Role fact asks for one Role Brain and no Company Brain.
select is(pg_temp.rec(pg_temp.xid(2), 'run-a', 1, (pg_temp.res('b2')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.f('role', pg_temp.c(51), 'must_have', 'organisation', 'Knows freight software.',
      pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms')))), pg_temp.k(1)),
  '{"outcome":"recorded","factsReturned":1,"factsKept":1}'::jsonb, 'a Role item''s Role fact is kept');
select is(pg_temp.cmp(pg_temp.xid(2)), '{"outcome":"extracted","factsReturned":1,"factsKept":1,"buildRequestCount":1}'::jsonb,
  'it asks for the Role Brain only');
select is(pg_temp.event_count('provena/context-brain.build.requested.v1'), 3, 'three build requests exist');

-- A long item: two windows, one fact seen in both, its quotes merged and capped at five.
select pg_temp.keep('s3', pg_temp.start(3));
select is(pg_temp.res('s3')->>'windowCount', '2', 'the long item is planned as two windows');
select is(pg_temp.cmp(pg_temp.xid(3)), '{"outcome":"windows_pending"}'::jsonb, 'nothing is pending-free before a window is recorded');
select pg_temp.keep('b3a', pg_temp.begin_w(pg_temp.xid(3), 'run-a', 1));
select is(pg_temp.rec(pg_temp.xid(3), 'run-a', 1, (pg_temp.res('b3a')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.f('company', null, 'what_they_do', 'organisation', 'Window facts are quotable.',
      pg_catalog.jsonb_build_array(pg_temp.q(3, 'window fact number 3 is quotable.'), pg_temp.q(4, 'window fact number 4 is quotable.'),
        pg_temp.q(5, 'window fact number 5 is quotable.'), pg_temp.q(6, 'window fact number 6 is quotable.')))), pg_temp.k(1)),
  '{"outcome":"recorded","factsReturned":1,"factsKept":1}'::jsonb, 'window 1 records its fact');
select is(pg_temp.cmp(pg_temp.xid(3)), '{"outcome":"windows_pending"}'::jsonb, 'a second window still to read keeps the attempt open');
select pg_temp.keep('b3b', pg_temp.begin_w(pg_temp.xid(3), 'run-a', 2));
select is((select pg_catalog.array_agg((segment->>'position')::integer order by (segment->>'position')::integer)
    from pg_catalog.jsonb_array_elements(pg_temp.res('b3b')->'segments') as segment),
  array[7, 8, 9, 10, 11, 12], 'window 2 carries segments 7 to 12, the first two of which window 1 also had');
select is(pg_temp.rec(pg_temp.xid(3), 'run-a', 2, (pg_temp.res('b3b')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.f('company', null, 'what_they_do', 'organisation', 'WINDOW FACTS ARE QUOTABLE.',
      pg_catalog.jsonb_build_array(pg_temp.q(7, 'window fact number 7 is quotable.'), pg_temp.q(8, 'window fact number 8 is quotable.'),
        pg_temp.q(9, 'window fact number 9 is quotable.')))), pg_temp.k(1)),
  '{"outcome":"recorded","factsReturned":1,"factsKept":0}'::jsonb, 'window 2 sees the same fact and merges it');
select is(pg_temp.fact_count(3), 1, 'one fact exists for the two windows');
select is(pg_temp.quotes(3), array['3=window fact number 3 is quotable.', '4=window fact number 4 is quotable.',
    '5=window fact number 5 is quotable.', '6=window fact number 6 is quotable.', '7=window fact number 7 is quotable.'],
  'its quotes are the union, capped at five');
select is(pg_temp.extraction_counts(3), '2/0/0/0/0/0/1', 'the merge is counted');
select is(pg_temp.window_state(3, 2), 'recorded:1:1:0', 'window 2 kept no new fact');
select is(pg_temp.cmp(pg_temp.xid(3)), '{"outcome":"extracted","factsReturned":2,"factsKept":1,"buildRequestCount":1}'::jsonb,
  'the long item is extracted with one fact');
select is(pg_temp.event_count('provena/context-brain.build.requested.v1'), 4, 'four build requests exist');

-- An item redacted between the windows: the attempt is cancelled and holds no fact.
select pg_temp.keep('s12', pg_temp.start(12));
select pg_temp.keep('b12', pg_temp.begin_w(pg_temp.xid(12), 'run-a', 1));
select is(pg_temp.rec(pg_temp.xid(12), 'run-a', 1, (pg_temp.res('b12')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.f('company', null, 'what_they_do', 'organisation', 'Window two is quotable.',
      pg_catalog.jsonb_build_array(pg_temp.q(2, 'window fact number 2 is quotable.')))), pg_temp.k(1))->>'outcome',
  'recorded', 'window 1 of the redacted-later item is recorded');
select is(pg_temp.fact_count(12), 1, 'its fact exists for now');
reset role;
select pg_temp.redact(12);
set local role provena_worker;
select is(pg_temp.begin_w(pg_temp.xid(12), 'run-a', 2), '{"outcome":"item_unavailable"}'::jsonb, 'window 2 is not begun on a redacted item');
select is(pg_temp.state(12), '1:cancelled:item_unavailable', 'the attempt is cancelled');
select is(pg_temp.fact_count(12) + pg_temp.quote_count(12), 0, 'and its facts and quotes are gone');
select is(pg_temp.job_state(12), 'cancelled:item_unavailable:false:run-a', 'its job run is cancelled with the token cleared');
select is(pg_temp.calls(pg_temp.c(21)) is not null, true, 'the calls already made stay counted');

-- Redacted after the last window, before the completion.
select pg_temp.go(14);
select is(pg_temp.try_rec(14, pg_catalog.jsonb_build_array(pg_temp.good()))->>'outcome', 'recorded', 'item 14''s window is recorded');
reset role;
select pg_temp.redact(14);
set local role provena_worker;
select is(pg_temp.cmp(pg_temp.xid(14)), '{"outcome":"item_unavailable"}'::jsonb, 'a redacted item cannot be completed');
select is(pg_temp.state(14) || '|' || pg_temp.fact_count(14)::text, '1:cancelled:item_unavailable|0', 'the attempt is cancelled and keeps no fact');

-- Redacted while the model was answering: the call is still settled and priced, and nothing is kept.
select pg_temp.go(16);
reset role;
select pg_temp.redact(16);
set local role provena_worker;
select is(pg_temp.try_rec(16, pg_catalog.jsonb_build_array(pg_temp.good())), '{"outcome":"item_unavailable"}'::jsonb,
  'a record for a redacted item is refused');
select is(pg_temp.run_state((pg_temp.res('b16')->>'aiRunId')::uuid), 'succeeded:-:calculated:1234:100',
  'but the call the provider charged is settled and priced');
select is(pg_temp.state(16) || '|' || pg_temp.fact_count(16)::text, '1:cancelled:item_unavailable|0', 'and the attempt is cancelled');

-- A call that fails and can be retried, then one that cannot.
select pg_temp.go(17);
select pg_temp.keep('f17', pg_temp.rec_fail(pg_temp.xid(17), 'run-a', 1, (pg_temp.res('b17')->>'aiRunId')::uuid, 'provider_unavailable', true));
select is(pg_temp.res('f17'), '{"outcome":"retry"}'::jsonb, 'a retryable failure asks for another call');
select is(pg_temp.window_state(17, 1), 'pending:1:0:0', 'the window goes back to pending with its call counted');
select is(pg_temp.run_state((pg_temp.res('b17')->>'aiRunId')::uuid), 'failed:provider_unavailable:unknown:-:0', 'the failed call is settled at an unknown cost');
select is(pg_temp.state(17), '1:extracting:-', 'the attempt goes on');
select pg_temp.keep('b17b', pg_temp.begin_w(pg_temp.xid(17), 'run-a', 1));
select is(pg_temp.res('b17b')->>'outcome', 'begun', 'the window is begun again');
select is(pg_temp.window_state(17, 1), 'running:2:0:0', 'as its second call');
select is(pg_temp.rec_fail(pg_temp.xid(17), 'run-a', 1, (pg_temp.res('b17b')->>'aiRunId')::uuid, 'provider_refused', false),
  '{"outcome":"failed"}'::jsonb, 'a failure that cannot be retried ends the attempt');
select is(pg_temp.state(17) || '|' || pg_temp.job_state(17), '1:extraction_failed:provider_refused|failed:provider_refused:false:run-a',
  'with the provider''s code on the attempt and its job run');

-- A run that lost the attempt still has its call settled and priced, and keeps nothing.
select pg_temp.go(18);
select pg_temp.set_job(18, $set$lease_expires_at = pg_catalog.now() - interval '1 minute'$set$);
select pg_temp.keep('s18b', pg_temp.start(18, 'run-b'));
select is(pg_temp.res('s18b')->>'outcome', 'claimed', 'a second run takes the lapsed lease');
select is(pg_temp.try_rec(18, pg_catalog.jsonb_build_array(pg_temp.good())), '{"outcome":"stale"}'::jsonb,
  'the first run''s record is refused as stale');
select is(pg_temp.run_state((pg_temp.res('b18')->>'aiRunId')::uuid), 'succeeded:-:calculated:1234:100',
  'but the call it paid for is settled and priced');
select is(pg_temp.fact_count(18), 0, 'and no fact was kept');
select pg_temp.keep('b18b', pg_temp.begin_w(pg_temp.xid(18), 'run-b', 1));
select is(pg_temp.res('b18b')->>'outcome', 'begun', 'the second run begins the window');
select is(pg_temp.rec(pg_temp.xid(18), 'run-b', 1, (pg_temp.res('b18b')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(1)), '{"outcome":"recorded","factsReturned":1,"factsKept":1}'::jsonb,
  'and records its own call');
select is(pg_temp.cmp(pg_temp.xid(18), 'run-b')->>'outcome', 'extracted', 'and completes');
-- The dead-letter door.
select is(private.dead_letter_context_item_extraction(null, 'run-a'), '{"outcome":"invalid_request"}'::jsonb, 'a missing item is an invalid request');
select is(private.dead_letter_context_item_extraction(pg_temp.c(101), ''), '{"outcome":"invalid_request"}'::jsonb, 'an empty run id is an invalid request');
select is(pg_temp.dead(99)->>'outcome', 'not_found', 'an unknown item is not found');
select is(pg_temp.dead(44)->>'outcome', 'not_eligible', 'an item with no attempt has nothing to dead-letter');
select is(pg_temp.dead(37, 'run-b')->>'outcome', 'not_eligible', 'an attempt another run holds is left alone');
select is(pg_temp.state(37) || '|' || pg_temp.run_state((pg_temp.res('b37')->>'aiRunId')::uuid), '1:extracting:-|processing:-:-:-:0',
  'including its open call');
select pg_temp.keep('d37', pg_temp.dead(37, 'run-a'));
select is(pg_temp.keys_of(pg_temp.res('d37')), array['extractionId', 'outcome'], 'a dead-letter answers with two keys');
select is(pg_temp.res('d37')->>'outcome', 'dead_lettered', 'the run that holds the attempt dead-letters it');
select is(pg_temp.state(37) || '|' || pg_temp.job_state(37), '1:extraction_failed:automatic_retries_exhausted|dead_lettered:automatic_retries_exhausted:false:run-a',
  'the attempt failed and the job run is dead-lettered with the token cleared');
select is(pg_temp.run_state((pg_temp.res('b37')->>'aiRunId')::uuid), 'cancelled:extraction_ended:unknown:-:0', 'its open call is cancelled at an unknown cost');
select is(pg_temp.dead(37, 'run-a')->>'outcome', 'replayed', 'a second dead-letter is replayed');
select is(pg_temp.dead(1)->>'outcome', 'replayed', 'an extracted attempt is left as it is');
select is(pg_temp.state(1), '1:extracted:-', 'and stays extracted');
set local role provena_web;
select pg_temp.keep('rt11', pg_temp.retry(11));
set local role provena_worker;
select is(pg_temp.state(11), '1:queued:-', 'a queued attempt exists for item 11');
select is(pg_temp.dead(11)->>'outcome', 'dead_lettered', 'a queued attempt is dead-lettered without a claim');
select is(pg_temp.state(11) || '|' || pg_temp.job_state(11), '1:extraction_failed:automatic_retries_exhausted|dead_lettered:automatic_retries_exhausted:false:-',
  'with its job run dead-lettered');

-- The Member retry door.
set local role provena_web;
select is(private.retry_context_item_extraction(pg_temp.c(12), pg_temp.c(2), pg_temp.c(120), pg_temp.c(900)),
  '{"outcome":"actor_forbidden"}'::jsonb, 'a revoked Member cannot retry');
select is(private.retry_context_item_extraction(pg_temp.c(11), pg_temp.c(2), pg_temp.c(120), pg_temp.c(900)),
  '{"outcome":"actor_forbidden"}'::jsonb, 'a Member id with another Member''s sign-in is refused');
select is(private.retry_context_item_extraction(null, null, pg_temp.c(120), pg_temp.c(900)),
  '{"outcome":"actor_forbidden"}'::jsonb, 'a missing Member is refused');
select is(private.retry_context_item_extraction(pg_temp.c(11), pg_temp.c(1), null, pg_temp.c(900)),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing item is an invalid request');
select is(private.retry_context_item_extraction(pg_temp.c(11), pg_temp.c(1), pg_temp.c(120), null),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing correlation id is an invalid request');
select is(pg_temp.retry(99)->>'outcome', 'not_found', 'an unknown item is not found');
select is(pg_temp.retry(4)->>'outcome', 'not_found', 'an item still receiving is not found');
select is(pg_temp.retry(9)->>'outcome', 'not_found', 'a refused item is not found');
select is(pg_temp.retry(5)->>'outcome', 'not_extractable', 'a redacted item is not extractable');
select is(pg_temp.retry(7)->>'outcome', 'not_extractable', 'an item of an archived Company is not extractable');
select is(pg_temp.retry(11)->>'outcome', 'queued', 'a dead-lettered item is queued again');
select is(pg_temp.retry(11)->>'outcome', 'already_queued', 'a live attempt blocks a second one');
select is(pg_temp.retry(1)->>'outcome', 'already_extracted', 'an extracted item is not queued again');
select is(pg_temp.attempt_count(4) + pg_temp.attempt_count(9) + pg_temp.attempt_count(5) + pg_temp.attempt_count(7), 0,
  'the refusals wrote no attempt');

select pg_temp.keep('rt20', pg_temp.retry(20));
select is(pg_temp.keys_of(pg_temp.res('rt20')), array['attemptNumber', 'extractionId', 'itemId', 'outboxEventId', 'outcome'],
  'a retry answers with exactly its five keys');
select is(pg_temp.res('rt20') - 'extractionId' - 'outboxEventId', pg_catalog.jsonb_build_object('outcome', 'queued',
  'itemId', pg_temp.c(120), 'attemptNumber', 2), 'a failed item gets attempt 2');
set local role provena_worker;
select is(pg_temp.state(20) || '|' || pg_temp.job_state(20), '2:queued:-|pending:-:false:-', 'attempt 2 is queued with a pending job run');
reset role;
select is((select pg_catalog.array_agg(audit_row.action || ':' || audit_row.resource_type || ':' || audit_row.actor_kind::text
    || ':' || audit_row.member_id::text || ':' || audit_row.correlation_id::text)
  from app.audit_events as audit_row where audit_row.action = 'context_item.extraction_retried' and audit_row.resource_id = pg_temp.c(120)),
  array['context_item.extraction_retried:context_item:member:' || pg_temp.c(11)::text || ':' || pg_temp.c(900)::text],
  'the retry is audited under the Member who asked');
select is((select pg_temp.keys_of(audit_row.after_json) from app.audit_events as audit_row
  where audit_row.action = 'context_item.extraction_retried' and audit_row.resource_id = pg_temp.c(120)),
  array['attemptNumber', 'companyId', 'kind', 'roleId', 'sourceGroup'], 'the audit row holds ids, kind, group and the attempt number');
select is((select extraction_row.requested_by_member_id from app.context_item_extractions as extraction_row where extraction_row.id = pg_temp.xid(20)),
  pg_temp.c(11), 'the attempt records who asked for it');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.idempotency_key = 'context-item.extraction.requested.v1:' || pg_temp.c(120)::text || ':attempt:2'
    and event_row.payload_json ->> 'recordId' = pg_temp.c(120)::text
    and event_row.id = (pg_temp.res('rt20') ->> 'outboxEventId')::uuid
    and pg_temp.keys_of(event_row.payload_json) = array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion']),
  1, 'one ids-only extraction event carries the retry');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row where audit_row.action = 'context_item.extraction_retried'
    and audit_row.resource_id in (pg_temp.c(104), pg_temp.c(105), pg_temp.c(107), pg_temp.c(109), pg_temp.c(101))), 0,
  'a refusal wrote no audit row');

-- The retry's event claims attempt 2, and the item ends with one fact set.
set local role provena_worker;
select pg_temp.keep('s20b', private.start_context_item_extraction(pg_temp.c(120), (pg_temp.res('rt20')->>'outboxEventId')::uuid, 'run-a', pg_temp.c(900)));
select is(pg_temp.res('s20b')->>'attemptNumber', '2', 'the retry''s event claims attempt 2');
select pg_temp.keep('b20b', pg_temp.begin_w(pg_temp.xid(20), 'run-a', 1));
select is(pg_temp.rec(pg_temp.xid(20), 'run-a', 1, (pg_temp.res('b20b')->>'aiRunId')::uuid,
    pg_catalog.jsonb_build_array(pg_temp.good()), pg_temp.k(1))->>'outcome', 'recorded', 'attempt 2 records its fact');
select is(pg_temp.cmp(pg_temp.xid(20))->>'outcome', 'extracted', 'attempt 2 is extracted');
select is(pg_temp.fact_count(20), 1, 'the item has one fact set, from the attempt that worked');
select is(pg_temp.attempt_count(20), 2, 'and two attempts');
set local role provena_web;
select is(pg_temp.retry(20)->>'outcome', 'already_extracted', 'a later retry finds it extracted');
reset role;

-- The sweep. Every other complete item is made recent, so only the cases built here are eligible.
set local role provena_migrator;
create function pg_temp.freshen() returns void language plpgsql security definer as $fn$
begin
  update app.context_items set completed_at = pg_catalog.now() where status = 'complete' and id <> pg_temp.c(106);
end
$fn$;
grant execute on function pg_temp.freshen() to public;
reset role;
select pg_temp.freshen();
set local role provena_web;
select pg_temp.keep('rt44', pg_temp.retry(44));
select pg_temp.keep('rt46', pg_temp.retry(46));
select pg_temp.keep('rt48', pg_temp.retry(48));
set local role provena_worker;
select pg_temp.keep('s45', pg_temp.start(45));
reset role;
select pg_temp.set_extraction(44, $set$updated_at = pg_catalog.now() - interval '20 minutes'$set$);
select pg_temp.set_extraction(48, $set$updated_at = pg_catalog.now() - interval '20 minutes'$set$);
select pg_temp.set_extraction(45, $set$updated_at = pg_catalog.now() - interval '40 minutes'$set$);
select pg_temp.set_job(45, $set$lease_expires_at = pg_catalog.now() - interval '30 minutes'$set$);
select pg_temp.set_extraction(46, $set$updated_at = pg_catalog.now() - interval '5 minutes'$set$);
select pg_temp.redact(48);
select pg_temp.set_extraction(29, $set$error_code = 'spend_ceiling_reached', completed_at = pg_catalog.now() - interval '2 days'$set$);
select pg_temp.set_extraction(30, $set$error_code = 'spend_ceiling_reached'$set$);
set local role provena_worker;
select is(private.requeue_context_item_extractions(0, pg_temp.c(900)), '{"outcome":"invalid_request"}'::jsonb, 'a limit of 0 is an invalid request');
select is(private.requeue_context_item_extractions(101, pg_temp.c(900)), '{"outcome":"invalid_request"}'::jsonb, 'a limit of 101 is an invalid request');
select is(private.requeue_context_item_extractions(null, pg_temp.c(900)), '{"outcome":"invalid_request"}'::jsonb, 'a missing limit is an invalid request');
select is(private.requeue_context_item_extractions(10, null), '{"outcome":"invalid_request"}'::jsonb, 'a missing correlation id is an invalid request');
select is(pg_temp.attempt_count(6), 0, 'refusals queued nothing');
select pg_temp.keep('w1', pg_temp.sweep(1));
select is(pg_temp.res('w1'), '{"outcome":"requeued","queuedCount":1,"redispatchedCount":0,"hasMore":true}'::jsonb,
  'a limit of one takes the oldest item with no attempt and reports more');
select is(pg_temp.state(6) || '|' || pg_temp.job_state(6), '1:queued:-|pending:-:false:-', 'the item that never ran has a queued attempt');
select pg_temp.keep('w2', pg_temp.sweep(100));
select is(pg_temp.keys_of(pg_temp.res('w2')), array['hasMore', 'outcome', 'queuedCount', 'redispatchedCount'], 'a sweep answers with counts and a flag');
select is(pg_temp.res('w2'), '{"outcome":"requeued","queuedCount":1,"redispatchedCount":2,"hasMore":false}'::jsonb,
  'the sweep redispatches the stuck attempts, requeues the item that hit the ceiling and has nothing more');
select is(pg_temp.state(29), '2:queued:-', 'an attempt that hit the ceiling on an earlier day gets the next attempt');
select is(pg_temp.state(30), '1:extraction_failed:spend_ceiling_reached', 'one that hit it today waits for tomorrow');
select is(pg_temp.state(46), '1:queued:-', 'an attempt queued five minutes ago is left alone');
select is(pg_temp.state(48), '1:cancelled:item_unavailable', 'a stuck attempt of a redacted item is cancelled');
select is(pg_temp.state(44) || '|' || pg_temp.state(45), '1:queued:-|1:extracting:-', 'the stuck attempts keep their state');
reset role;
select is((select pg_catalog.array_agg(event_row.aggregate_id::text order by event_row.aggregate_id)
  from app.outbox_events as event_row where event_row.idempotency_key like '%:redispatch:%'),
  array[pg_temp.c(144)::text, pg_temp.c(145)::text], 'each redispatch is one extraction request event of the item');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.idempotency_key = 'context-item.extraction.requested.v1:' || pg_temp.c(106)::text || ':sweep'
    and event_row.payload_json ->> 'recordId' = pg_temp.c(106)::text), 1, 'the item that never ran got one request event');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.idempotency_key = 'context-item.extraction.requested.v1:' || pg_temp.c(129)::text || ':attempt:2'), 1,
  'the ceiling retry got one request event');
set local role provena_worker;
select is(pg_temp.sweep(100), '{"outcome":"requeued","queuedCount":0,"redispatchedCount":0,"hasMore":false}'::jsonb,
  'a second sweep finds nothing: the grace starts over and no item is left without an attempt');
reset role;

-- Structure that holds whatever the doors do.
set local role provena_migrator;
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_facts set statement = statement where id = %L$sql$,
  (select fact_row.id from app.context_facts as fact_row where fact_row.item_id = pg_temp.c(101) limit 1))), '55000',
  'a stored fact cannot be updated');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_fact_quotes set quote = quote where id = %L$sql$,
  (select quote_row.id from app.context_fact_quotes as quote_row where quote_row.item_id = pg_temp.c(101) limit 1))), '55000',
  'a stored quote cannot be updated');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_facts (extraction_id, item_id, company_id, role_id, scope,
    section_key, subject, statement, statement_key, ai_run_id, window_number)
  select extraction_id, item_id, company_id, role_id, scope, section_key, subject, statement, statement_key, ai_run_id, window_number
  from app.context_facts where id = %L$sql$,
  (select fact_row.id from app.context_facts as fact_row where fact_row.item_id = pg_temp.c(101) limit 1))),
  'context_facts_merge_key', 'the same fact twice in one attempt is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_fact_quotes (fact_id, item_id, company_id, segment_position, quote)
  select fact_id, item_id, company_id, segment_position, quote from app.context_fact_quotes where id = %L$sql$,
  (select quote_row.id from app.context_fact_quotes as quote_row where quote_row.item_id = pg_temp.c(101) limit 1))),
  'context_fact_quotes_quote_key', 'the same quote twice on one fact is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_facts set statement = 'x' where id = %L$sql$, pg_catalog.gen_random_uuid())),
  'none', 'an update that matches no fact does nothing');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_fact_quotes (fact_id, item_id, company_id, segment_position, quote)
  select fact_id, item_id, company_id, 99, 'a quote of a segment the item lacks' from app.context_fact_quotes where id = %L$sql$,
  (select quote_row.id from app.context_fact_quotes as quote_row where quote_row.item_id = pg_temp.c(101) limit 1))),
  'context_fact_quotes_segment_fkey', 'a quote must point at a real segment of its item');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_fact_quotes (fact_id, item_id, company_id, segment_position, quote)
  select fact_id, item_id, company_id, 1, 'Not  normalized quote' from app.context_fact_quotes where id = %L$sql$,
  (select quote_row.id from app.context_fact_quotes as quote_row where quote_row.item_id = pg_temp.c(101) limit 1))),
  'context_fact_quotes_quote_check', 'a quote that is not in normalized form is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_facts (extraction_id, item_id, company_id, role_id, scope,
    section_key, subject, statement, statement_key, ai_run_id, window_number)
  select extraction_id, item_id, company_id, role_id, 'company', 'must_have', subject, 'Another statement', statement_key, ai_run_id, window_number
  from app.context_facts where id = %L$sql$,
  (select fact_row.id from app.context_facts as fact_row where fact_row.item_id = pg_temp.c(101) limit 1))),
  'context_facts_section_check', 'a section of the other scope is refused');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_facts (extraction_id, item_id, company_id, role_id, scope,
    section_key, subject, statement, statement_key, ai_run_id, window_number)
  select extraction_id, item_id, company_id, role_id, scope, section_key, 'private_individual', 'Another statement', statement_key, ai_run_id, window_number
  from app.context_facts where id = %L$sql$,
  (select fact_row.id from app.context_facts as fact_row where fact_row.item_id = pg_temp.c(101) limit 1))),
  'context_facts_subject_check', 'a fact about a private individual cannot be stored');
select is(pg_temp.try_sql(pg_catalog.format($sql$with new_job as (
    insert into app.job_runs (job_type, workload_lane, subject_type, subject_id, status, attempt_number, idempotency_key,
      input_json, correlation_id, workflow_outbox_event_id)
    values ('extract-context-item-v1', 'bulk', 'context_item_extraction', pg_catalog.gen_random_uuid(), 'pending', 1,
      'second-live', '{}', %L, %L) returning id)
  insert into app.context_item_extractions (item_id, company_id, role_id, attempt_number, job_run_id, correlation_id)
  select extraction_row.item_id, extraction_row.company_id, extraction_row.role_id, 99, new_job.id, extraction_row.correlation_id
  from app.context_item_extractions as extraction_row, new_job where extraction_row.id = %L$sql$,
  pg_temp.c(900), pg_temp.c(301), pg_temp.xid(44))), 'context_item_extractions_live_key',
  'an item cannot have a second live attempt');
select is(pg_temp.try_sql(pg_catalog.format($sql$with new_job as (
    insert into app.job_runs (job_type, workload_lane, subject_type, subject_id, status, attempt_number, idempotency_key,
      input_json, correlation_id, workflow_outbox_event_id, completed_at)
    values ('extract-context-item-v1', 'bulk', 'context_item_extraction', pg_catalog.gen_random_uuid(), 'succeeded', 1,
      'second-extracted', '{}', %L, %L, pg_catalog.now()) returning id)
  insert into app.context_item_extractions (item_id, company_id, role_id, attempt_number, job_run_id, correlation_id,
    status, window_count, prompt_version_id, completed_at)
  select extraction_row.item_id, extraction_row.company_id, extraction_row.role_id, 99, new_job.id, extraction_row.correlation_id,
    'extracted', 1, extraction_row.prompt_version_id, pg_catalog.now()
  from app.context_item_extractions as extraction_row, new_job where extraction_row.id = %L$sql$,
  pg_temp.c(900), pg_temp.c(301), pg_temp.xid(1))), 'context_item_extractions_extracted_key',
  'an item cannot have a second extracted attempt');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_item_extractions set status = 'extraction_failed', completed_at = pg_catalog.now() where id = %L$sql$,
  pg_temp.xid(46))), 'context_item_extractions_error_pairing_check', 'a failed attempt must say why');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_item_extractions set status = 'extracted', completed_at = pg_catalog.now(),
    prompt_version_id = (select prompt_row.id from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'context_item_extraction')
  where id = %L$sql$,
  pg_temp.xid(46))), 'context_item_extractions_window_count_check', 'an extracted attempt needs its window count');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_item_extractions set facts_kept = 5 where id = %L$sql$,
  pg_temp.xid(46))), 'context_item_extractions_counts_check', 'an attempt cannot keep more facts than came back');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_item_extractions set error_code = 'oops', status = 'cancelled', completed_at = pg_catalog.now() where id = %L$sql$,
  pg_temp.xid(46))), 'context_item_extractions_error_code_check', 'an error code outside the closed list is refused');
select is((select pg_catalog.count(*)::integer from (select item_id from app.context_item_extractions where status = 'extracted'
  group by item_id having pg_catalog.count(*) > 1) as doubled), 0, 'no item has two extracted attempts');
select is((select pg_catalog.count(*)::integer from app.context_item_extractions as extraction_row
  where extraction_row.status in ('extraction_failed', 'cancelled') and exists (
    select 1 from app.context_facts as fact_row where fact_row.extraction_id = extraction_row.id)), 0,
  'no failed or cancelled attempt holds a fact');
select is((select pg_catalog.count(*)::integer from app.context_fact_quotes as quote_row
  join app.context_facts as fact_row on fact_row.id = quote_row.fact_id
  join app.context_item_segments as segment_row on segment_row.item_id = quote_row.item_id and segment_row.position = quote_row.segment_position
  where pg_catalog.strpos(private.normalize_context_quote_text(segment_row.text), quote_row.quote) = 0
    and segment_row.text is not null), 0, 'every stored quote is in the normalized text of its segment');
select is((select pg_catalog.count(*)::integer from app.ai_runs as run_row
  where run_row.capability = 'context_item_extraction' and run_row.status = 'succeeded' and run_row.cost_calculation_status is distinct from 'calculated'), 0,
  'every succeeded extraction call was priced');
select is((select pg_catalog.count(*)::integer from app.job_runs as job_row
  where job_row.job_type = 'extract-context-item-v1' and job_row.status = 'processing' and job_row.claim_token is null), 0,
  'no processing extraction job is without its token');

reset role;

-- A Role archived while the call ran costs only its own fact.
set local role provena_worker;
select pg_temp.go(51);
select pg_temp.keep('r51', pg_temp.try_rec(51, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(53), 'must_have', 'organisation', 'Wants freight software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'freight software to mid-size logistics firms'))),
  pg_temp.good()), pg_temp.k(2)));
select is((pg_temp.res('r51') ->> 'outcome') || '|' || pg_temp.state(51) || '|' || pg_temp.fact_count(51)::text,
  'recorded|1:extracting:-|1', 'the other fact of the window is kept and the attempt goes on');
select is(pg_temp.extraction_counts(51) || '|' || pg_temp.window_state(51, 1), '2/0/0/1/0/0/0|recorded:1:2:1',
  'with the archived Role''s fact counted as a scope drop');

-- Removing an item takes its facts and quotes, and ends the work still open for it.
select pg_temp.go(52);
select pg_temp.try_rec(52, pg_catalog.jsonb_build_array(pg_temp.good()));
select is(pg_temp.cmp(pg_temp.xid(52)) ->> 'outcome', 'extracted', 'an item is extracted before its removal');
select pg_temp.go(53);
select pg_temp.try_rec(53, pg_catalog.jsonb_build_array(pg_temp.good()));
select is(pg_temp.cmp(pg_temp.xid(53)) ->> 'outcome', 'extracted', 'another item is extracted');
select pg_temp.go(54);
reset role;
set local role provena_migrator;
select private.queue_context_item_extraction(pg_temp.c(155), pg_temp.c(21), null, 1, null, pg_temp.c(355),
  'context-item.extraction.requested.v1:' || pg_temp.c(155)::text, pg_temp.c(900));
reset role;
select is(pg_temp.fact_count(52)::text || '/' || pg_temp.quote_count(52)::text || '|'
    || pg_temp.fact_count(53)::text || '/' || pg_temp.quote_count(53)::text, '1/1|1/1',
  'each extracted item holds a fact and its quote');
select is(pg_temp.state(54) || '|' || pg_temp.state(55), '1:extracting:-|1:queued:-', 'one attempt is running and one queued');

set local role provena_web;
select pg_temp.keep('rm52', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(152), pg_temp.c(900)));
select pg_temp.keep('rm54', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(154), pg_temp.c(900)));
select pg_temp.keep('rm55', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(155), pg_temp.c(900)));
select pg_temp.keep('rm52b', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(152), pg_temp.c(900)));
reset role;
select is((pg_temp.res('rm52') ->> 'outcome') || '|' || (pg_temp.res('rm54') ->> 'outcome') || '|'
    || (pg_temp.res('rm55') ->> 'outcome') || '|' || (pg_temp.res('rm52b') ->> 'outcome'),
  'removed|removed|removed|already_removed',
  'the Member removes the three items and a second removal changes nothing');
select is(pg_temp.fact_count(52)::text || '/' || pg_temp.quote_count(52)::text, '0/0',
  'the removed item keeps no fact and no quote');
select is(pg_temp.state(52), '1:extracted:-', 'its finished attempt stays as the record of what ran');
select is(pg_temp.fact_count(53)::text || '/' || pg_temp.quote_count(53)::text, '1/1',
  'the facts of another item are untouched');
select is(pg_temp.state(54) || '|' || pg_temp.job_state(54), '1:cancelled:item_unavailable|cancelled:item_unavailable:false:run-a',
  'a running attempt is cancelled with its job run');
select is(pg_catalog.split_part(pg_temp.run_state((pg_temp.res('b54') ->> 'aiRunId')::uuid), ':', 1) || ':'
    || pg_catalog.split_part(pg_temp.run_state((pg_temp.res('b54') ->> 'aiRunId')::uuid), ':', 2), 'cancelled:extraction_ended',
  'and so is its open model call');
select is(pg_temp.state(55) || '|' || pg_temp.job_state(55), '1:cancelled:item_unavailable|cancelled:item_unavailable:false:-',
  'a queued attempt is cancelled with its job run');
set local role provena_worker;
select is(pg_temp.try_rec(54, pg_catalog.jsonb_build_array(pg_temp.good())) ->> 'outcome', 'stale',
  'a window recorded after the removal is stale and keeps nothing');
reset role;
select is(pg_temp.fact_count(54), 0, 'so the removed running item holds no fact');

-- With no active prompt the claim fails closed and says so.
set local role provena_migrator;
update app.ai_prompt_versions set retired_at = pg_catalog.now() where capability = 'context_item_extraction';
select pg_temp.mkevent(50);
reset role;
set local role provena_worker;
select is(pg_temp.start(50)->>'outcome', 'prompt_unavailable', 'a claim with no active prompt is refused');
select is(pg_temp.state(50) || '|' || pg_temp.job_state(50), '1:extraction_failed:prompt_unavailable|failed:prompt_unavailable:false:-',
  'the attempt fails as prompt_unavailable');
reset role;

select * from finish();
rollback;
