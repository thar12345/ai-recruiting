-- Context Brain builds: the three tables and their checks, the internal helpers, the research read, the
-- six worker doors and the Member door, the prompt row, the claim and its wait, the supersession guard,
-- the publish in the settling transaction, and the sweep that queues what is due.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('37200000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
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

-- An item. N makes the text unique, because one Company and Role may hold one complete item of a text.
create function pg_temp.mkitem(p_n integer, p_company uuid, p_role uuid, p_texts text[],
  p_status text default 'complete', p_dated date default null)
returns void language plpgsql as $fn$
declare
  body text := pg_catalog.array_to_string(p_texts, E'\n');
  at_time constant timestamptz := timestamptz '2026-11-29 09:00:00+00';
begin
  insert into app.context_items (id, company_id, role_id, added_by_member_id, provenance, kind, source_group,
    origin_label, title, source_dated_on, part_count, content, content_sha256, byte_length, segment_count, status,
    received_at, receiving_expires_at, completed_at, redacted_at, redaction_reason, correlation_id)
  values (pg_temp.c(100 + p_n), p_company, p_role, pg_temp.c(11), 'member', 'note', 'member_paste',
    'Member paste', 'Build fixture ' || p_n::text, p_dated, 1,
    case when p_status = 'complete' then body end,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex'),
    pg_catalog.octet_length(body), pg_catalog.cardinality(p_texts), p_status,
    at_time, at_time + interval '24 hours', at_time + interval '1 minute',
    case when p_status = 'redacted' then at_time end,
    case when p_status = 'redacted' then 'member_removal' end, pg_temp.c(900));
  insert into app.context_item_segments (item_id, position, text)
  select pg_temp.c(100 + p_n), segment.ordinality, case when p_status = 'redacted' then null else segment.body end
  from pg_catalog.unnest(p_texts) with ordinality as segment(body, ordinality);
end
$fn$;
-- The event the item's producer wrote, which is what the first delivery of its extraction carries.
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
-- The event a Member removing the item writes.
create function pg_temp.mkremoved(p_n integer, p_event integer) returns void language sql as $fn$
  insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  select pg_temp.c(p_event), 'context_item', item_row.id, 'provena/context-item.removed.v1',
    pg_catalog.jsonb_build_object('schemaVersion', 1, 'correlationId', pg_temp.c(900), 'causationId', null,
      'outboxEventId', pg_temp.c(p_event), 'companyId', item_row.company_id, 'roleId', item_row.role_id,
      'candidacyId', null, 'recordId', item_row.id),
    1, 'context-item.removed.v1:' || item_row.id::text || ':' || p_event::text, pg_temp.c(900)
  from app.context_items as item_row where item_row.id = pg_temp.c(100 + p_n);
$fn$;

-- The extraction doors, as the extraction function calls them.
create function pg_temp.start(p_n integer, p_run text default 'x-run') returns jsonb language sql as $fn$
  select private.start_context_item_extraction(pg_temp.c(100 + p_n), pg_temp.c(300 + p_n), p_run, pg_temp.c(900));
$fn$;
create function pg_temp.q(p_segment integer, p_quote text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('quote', p_quote, 'segmentPosition', p_segment);
$fn$;
create function pg_temp.f(p_scope text, p_role uuid, p_section text, p_statement text, p_quotes jsonb)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('scope', p_scope, 'roleId', p_role, 'sectionKey', p_section,
    'subject', 'organisation', 'statement', p_statement, 'quotes', p_quotes);
$fn$;
-- Reads the item's first window with the given facts and, unless p_finish is false, completes the attempt.
create function pg_temp.extract(p_n integer, p_facts jsonb, p_finish boolean default true) returns jsonb
language plpgsql as $fn$
declare started jsonb; begun jsonb; recorded jsonb;
begin
  started := pg_temp.start(p_n);
  begun := private.begin_context_extraction_window((started ->> 'extractionId')::uuid, 'x-run', 1);
  recorded := private.record_context_extraction_window((started ->> 'extractionId')::uuid, 'x-run', 1,
    (begun ->> 'aiRunId')::uuid, 'succeeded', null, null, p_facts,
    pg_catalog.jsonb_build_object('returned', pg_catalog.jsonb_array_length(p_facts), 'unquoted', 0, 'scope', 0,
      'refused', 0, 'privateIndividual', 0, 'duplicate', 0),
    100, 50, 'reported', 'resp_fixture', 1000, 'calculated');
  if p_finish then
    return private.complete_context_item_extraction((started ->> 'extractionId')::uuid, 'x-run', pg_temp.c(900));
  end if;
  return recorded;
end
$fn$;

-- The helpers that read or change what a role without table privileges cannot are made and owned by the
-- owner role, so every caller can use them.
set local role provena_migrator;
-- The build doors, with defaults for everything a case does not vary.
create function pg_temp.bevent(p_n integer) returns uuid language sql stable security definer as $fn$
  select event_row.id from app.outbox_events as event_row
  where event_row.event_type = 'provena/context-brain.build.requested.v1'
    and event_row.payload_json ->> 'recordId' = (
      select extraction_row.id::text from app.context_item_extractions as extraction_row
      where extraction_row.item_id = pg_temp.c(100 + p_n))
    and event_row.payload_json -> 'roleId' = 'null'::jsonb;
$fn$;
create function pg_temp.xrecord(p_n integer) returns uuid language sql stable security definer as $fn$
  select extraction_row.id from app.context_item_extractions as extraction_row
  where extraction_row.item_id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.trig(p_company integer, p_trigger text, p_record uuid, p_event uuid, p_role uuid default null)
returns jsonb language sql as $fn$
  select private.queue_context_brain_build_for_trigger(pg_temp.c(p_company), p_role, p_trigger, p_record, p_event,
    pg_temp.c(900));
$fn$;
create function pg_temp.claim(p_build uuid, p_run text default 'b-run') returns jsonb language sql as $fn$
  select private.claim_context_brain_build(p_build, p_run);
$fn$;
create function pg_temp.begin_b(p_build uuid, p_run text default 'b-run') returns jsonb language sql as $fn$
  select private.begin_context_brain_composition(p_build, p_run);
$fn$;
create function pg_temp.sweep(p_limit integer default 25) returns jsonb language sql as $fn$
  select private.queue_due_context_brain_builds(p_limit, pg_temp.c(900));
$fn$;

-- Builders for what the settle door takes.
create function pg_temp.run_ok(p_run uuid, p_cost bigint default 1234) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('aiRunId', p_run, 'outcome', 'succeeded', 'errorCode', null,
    'inputTokenCount', 100, 'outputTokenCount', 50, 'usageMeasurementStatus', 'reported',
    'providerResponseId', 'resp_fixture', 'costMicroUsd', p_cost, 'costCalculationStatus', 'calculated');
$fn$;
create function pg_temp.run_failed(p_run uuid, p_code text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('aiRunId', p_run, 'outcome', 'failed', 'errorCode', p_code,
    'inputTokenCount', 0, 'outputTokenCount', 0, 'usageMeasurementStatus', 'unknown',
    'providerResponseId', null, 'costMicroUsd', null, 'costCalculationStatus', 'unknown');
$fn$;
create function pg_temp.counts(p_proposed integer, p_kept integer, p_dropped integer default 0,
  p_refused integer default 0, p_conflicts integer default 0) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('proposed', p_proposed, 'kept', p_kept, 'dropped', p_dropped,
    'refused', p_refused, 'conflicts', p_conflicts);
$fn$;
create function pg_temp.sections(p_covered text[]) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('sectionKey', section_key,
    'coverage', case when section_key = any (p_covered) then 'covered' else 'not_covered' end)
    order by pg_catalog.array_position(array['what_they_do', 'customers_and_business_model', 'competitors',
      'technology_and_engineering', 'stage_and_funding', 'growth_and_momentum', 'founders_and_team',
      'selling_points'], section_key))
  from pg_catalog.unnest(array['what_they_do', 'customers_and_business_model', 'competitors',
    'technology_and_engineering', 'stage_and_funding', 'growth_and_momentum', 'founders_and_team',
    'selling_points']) as section_key;
$fn$;
create function pg_temp.seg_ev(p_position integer, p_item integer, p_segment integer, p_quote text)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('position', p_position, 'kind', 'context_segment',
    'contextItemId', pg_temp.c(100 + p_item), 'segmentPosition', p_segment, 'quote', p_quote, 'webUrl', null,
    'webTitle', null, 'webPublisher', null, 'memberId', null);
$fn$;
create function pg_temp.web_ev(p_position integer, p_url text, p_title text, p_publisher text)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('position', p_position, 'kind', 'web_source', 'contextItemId', null,
    'segmentPosition', null, 'quote', null, 'webUrl', p_url, 'webTitle', p_title, 'webPublisher', p_publisher,
    'memberId', null);
$fn$;
create function pg_temp.item(p_section text, p_position integer, p_text text, p_key integer, p_evidence jsonb)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('sectionKey', p_section, 'position', p_position, 'text', p_text,
    'origin', 'composed', 'stableKey', pg_catalog.lpad(pg_catalog.to_hex(p_key), 32, '0'), 'pinned', false,
    'evidence', p_evidence);
$fn$;
create function pg_temp.pinned(p_item jsonb) returns jsonb language sql immutable as $fn$
  select p_item || '{"pinned": true}'::jsonb;
$fn$;
create function pg_temp.member_item(p_section text, p_position integer, p_text text, p_key integer)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('sectionKey', p_section, 'position', p_position, 'text', p_text,
    'origin', 'member', 'stableKey', pg_catalog.lpad(pg_catalog.to_hex(p_key), 32, '0'), 'pinned', false,
    'evidence', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('position', 1, 'kind', 'member_statement',
      'contextItemId', null, 'segmentPosition', null, 'quote', null, 'webUrl', null, 'webTitle', null,
      'webPublisher', null, 'memberId', pg_temp.c(11))));
$fn$;
create function pg_temp.settle(p_build uuid, p_run text, p_runs jsonb, p_counts jsonb, p_sections jsonb, p_items jsonb)
returns jsonb language sql as $fn$
  select private.settle_context_brain_build(p_build, p_run, p_runs, 'composed', null, null, p_counts, p_sections,
    p_items, pg_temp.c(900));
$fn$;
create function pg_temp.settle_failed(p_build uuid, p_run text, p_runs jsonb, p_code text, p_retryable boolean)
returns jsonb language sql as $fn$
  select private.settle_context_brain_build(p_build, p_run, p_runs, 'failed', p_code, p_retryable, null, null, null,
    pg_temp.c(900));
$fn$;
-- The id of the first run of a begun answer, and the runs of it as the settle door takes them.
create function pg_temp.first_run(p_begun jsonb) returns uuid language sql immutable as $fn$
  select (p_begun -> 'runs' -> 0 ->> 'aiRunId')::uuid;
$fn$;
create function pg_temp.ok_runs(p_begun jsonb) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(pg_temp.run_ok((run_entry ->> 'aiRunId')::uuid))
  from pg_catalog.jsonb_array_elements(p_begun -> 'runs') as run_entry;
$fn$;
create function pg_temp.fact_quote(p_begun jsonb, p_statement text) returns text language sql immutable as $fn$
  select fact_entry -> 'quotes' -> 0 ->> 'quote'
  from pg_catalog.jsonb_array_elements(p_begun -> 'facts') as fact_entry where fact_entry ->> 'statement' = p_statement;
$fn$;

-- What the doors keep, as text. Security definer so a role without table privileges can read them.
create function pg_temp.bid(p_company integer, p_ordinal integer default 1) returns uuid language sql stable security definer as $fn$
  select ordered.id from (
    select build_row.id, pg_catalog.row_number() over (order by build_row.created_at, build_row.id) as n
    from app.context_brain_builds as build_row where build_row.company_id = pg_temp.c(p_company)) as ordered
  where ordered.n = p_ordinal;
$fn$;
create function pg_temp.latest_build(p_company integer) returns uuid language sql stable security definer as $fn$
  select build_row.id from app.context_brain_builds as build_row where build_row.company_id = pg_temp.c(p_company)
  order by build_row.created_at desc, build_row.id desc limit 1;
$fn$;
create function pg_temp.bstate(p_build uuid) returns text language sql stable security definer as $fn$
  select build_row.status || ':' || coalesce(build_row.error_code, '-') || ':' || build_row.request_count::text
    || ':' || build_row.reason || ':' || (build_row.workflow_run_id is not null)::text
  from app.context_brain_builds as build_row where build_row.id = p_build;
$fn$;
create function pg_temp.bcounts(p_build uuid) returns text language sql stable security definer as $fn$
  select build_row.call_count::text || '/' || build_row.fact_count::text || '/' || build_row.web_item_count::text
    || '/' || build_row.carried_item_count::text || '/' || build_row.proposed_item_count::text
    || '/' || build_row.kept_item_count::text || '/' || build_row.dropped_item_count::text
    || '/' || build_row.refused_item_count::text || '/' || build_row.conflict_count::text
  from app.context_brain_builds as build_row where build_row.id = p_build;
$fn$;
create function pg_temp.bcount(p_company integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_brain_builds as build_row where build_row.company_id = pg_temp.c(p_company);
$fn$;
create function pg_temp.bstatus_count(p_company integer, p_status text) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.company_id = pg_temp.c(p_company) and build_row.status = p_status;
$fn$;
create function pg_temp.set_build(p_build uuid, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.context_brain_builds set %s where id = %L', p_set, p_build);
end
$fn$;
create function pg_temp.set_extraction(p_n integer, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.context_item_extractions set %s where item_id = %L', p_set, pg_temp.c(100 + p_n));
end
$fn$;
create function pg_temp.set_counter(p_company integer, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.context_brain_composition_daily_counters set %s where company_id = %L',
    p_set, pg_temp.c(p_company));
end
$fn$;
create function pg_temp.calls(p_company integer) returns text language sql stable security definer as $fn$
  select counter_row.call_count::text || ':' || (counter_row.day_started_on = pg_catalog.timezone('UTC', pg_catalog.now())::date)::text
  from app.context_brain_composition_daily_counters as counter_row where counter_row.company_id = pg_temp.c(p_company);
$fn$;
create function pg_temp.redact(p_n integer) returns void language plpgsql security definer as $fn$
begin
  update app.context_items set status = 'redacted', content = null, redacted_at = pg_catalog.statement_timestamp(), redaction_reason = 'member_removal'
  where id = pg_temp.c(100 + p_n);
  update app.context_item_segments set text = null where item_id = pg_temp.c(100 + p_n);
end
$fn$;
create function pg_temp.run_state(p_run uuid) returns text language sql stable security definer as $fn$
  select run_row.status::text || ':' || coalesce(run_row.error_code, '-') || ':' || coalesce(run_row.cost_calculation_status, '-')
    || ':' || coalesce(run_row.cost_micro_usd::text, '-') || ':' || run_row.input_token_count::text
  from app.ai_runs as run_row where run_row.id = p_run;
$fn$;
create function pg_temp.run_count(p_build uuid, p_status text default null) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.ai_runs as run_row
  where run_row.capability = 'company_context_brain_composition' and run_row.input_manifest_json ->> 'buildId' = p_build::text
    and (p_status is null or run_row.status::text = p_status);
$fn$;
create function pg_temp.manifest_keys(p_run uuid) returns text[] language sql stable security definer as $fn$
  select pg_temp.keys_of(run_row.input_manifest_json) from app.ai_runs as run_row where run_row.id = p_run;
$fn$;
create function pg_temp.run_output(p_run uuid) returns jsonb language sql stable security definer as $fn$
  select run_row.output_json from app.ai_runs as run_row where run_row.id = p_run;
$fn$;
create function pg_temp.event_count(p_type text) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.outbox_events as event_row where event_row.event_type = p_type;
$fn$;
create function pg_temp.audit_count(p_action text) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.audit_events as audit_row where audit_row.action = p_action;
$fn$;
-- The live version of a Company Brain: its number, item count and whether it names the build.
create function pg_temp.live(p_company integer) returns text language sql stable security definer as $fn$
  select version_row.version_number::text || ':' || version_row.item_count::text || ':' || version_row.source || ':'
    || coalesce((select build_row.status from app.context_brain_builds as build_row
      where build_row.id = version_row.build_id), 'no-build')
  from app.context_brains as brain_row join app.context_brain_versions as version_row on version_row.id = brain_row.current_version_id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.live_id(p_company integer) returns uuid language sql stable security definer as $fn$
  select brain_row.current_version_id from app.context_brains as brain_row
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.live_lock(p_company integer) returns bigint language sql stable security definer as $fn$
  select brain_row.lock_version from app.context_brains as brain_row
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.live_texts(p_company integer) returns text[] language sql stable security definer as $fn$
  select pg_catalog.array_agg(item_row.section_key || '#' || item_row.position::text || '=' || item_row.text
    order by item_row.section_key collate pg_catalog."C", item_row.position)
  from app.context_brains as brain_row join app.context_brain_items as item_row on item_row.version_id = brain_row.current_version_id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.live_evidence(p_company integer, p_kind text) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer
  from app.context_brains as brain_row join app.context_brain_items as item_row on item_row.version_id = brain_row.current_version_id
  join app.context_brain_item_evidence as evidence_row on evidence_row.item_id = item_row.id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null and evidence_row.kind = p_kind;
$fn$;
create function pg_temp.version_count(p_company integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_brain_versions as version_row where version_row.company_id = pg_temp.c(p_company);
$fn$;
create function pg_temp.input_item_numbers(p_build uuid) returns integer[] language sql stable security definer as $fn$
  select pg_catalog.array_agg((pg_catalog.right(input_row.context_item_id::text, 3))::integer - 100
    order by input_row.context_item_id)
  from app.context_brain_build_inputs as input_row where input_row.build_id = p_build;
$fn$;
-- A checksum of every row of the current app's Company Brain tables for the four Companies the builds read
-- research of, to prove a build never changes them.
create function pg_temp.research_fingerprint() returns text language sql stable security definer as $fn$
  select pg_catalog.md5(
    coalesce((select pg_catalog.string_agg(brain_row::text, '|' order by brain_row.id) from app.company_brains as brain_row
      where brain_row.company_id = any(array[pg_temp.c(21), pg_temp.c(24), pg_temp.c(26), pg_temp.c(27)])), '')
    || coalesce((select pg_catalog.string_agg(version_row::text, '|' order by version_row.id) from app.company_brain_versions as version_row
      where version_row.company_brain_id in (select brain_row.id from app.company_brains as brain_row
        where brain_row.company_id = any(array[pg_temp.c(21), pg_temp.c(24), pg_temp.c(26), pg_temp.c(27)]))), '')
    || coalesce((select pg_catalog.string_agg(item_row::text, '|' order by item_row.id) from app.company_brain_items as item_row
      where item_row.company_brain_version_id in (select version_row.id from app.company_brain_versions as version_row
        where version_row.company_brain_id in (select brain_row.id from app.company_brains as brain_row
          where brain_row.company_id = any(array[pg_temp.c(21), pg_temp.c(24), pg_temp.c(26), pg_temp.c(27)])))), '')
    || coalesce((select pg_catalog.string_agg(source_row::text, '|' order by source_row.id) from app.company_brain_sources as source_row
      where source_row.company_brain_version_id in (select version_row.id from app.company_brain_versions as version_row
        where version_row.company_brain_id in (select brain_row.id from app.company_brains as brain_row
          where brain_row.company_id = any(array[pg_temp.c(21), pg_temp.c(24), pg_temp.c(26), pg_temp.c(27)])))), ''));
$fn$;
create function pg_temp.prompt_schema() returns jsonb language sql stable security definer as $fn$
  select prompt_row.output_schema_json from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'company_context_brain_composition';
$fn$;
create function pg_temp.prompt_template() returns text language sql stable security definer as $fn$
  select prompt_row.prompt_template from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'company_context_brain_composition';
$fn$;
create function pg_temp.set_prompt(p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.ai_prompt_versions set %s where capability = %L', p_set,
    'company_context_brain_composition');
end
$fn$;
create function pg_temp.set_company(p_company integer, p_set text) returns void language plpgsql security definer as $fn$
begin
  execute pg_catalog.format('update app.companies set %s where id = %L', p_set, pg_temp.c(p_company));
end
$fn$;
create function pg_temp.live_flags(p_company integer) returns text[] language sql stable security definer as $fn$
  select pg_catalog.array_agg(item_row.section_key || '#' || item_row.position::text || ':' || item_row.origin || ':' || item_row.pinned::text
    order by item_row.section_key collate pg_catalog."C", item_row.position)
  from app.context_brains as brain_row join app.context_brain_items as item_row on item_row.version_id = brain_row.current_version_id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.live_keys(p_company integer) returns text[] language sql stable security definer as $fn$
  select pg_catalog.array_agg(item_row.stable_key order by item_row.section_key collate pg_catalog."C", item_row.position)
  from app.context_brains as brain_row join app.context_brain_items as item_row on item_row.version_id = brain_row.current_version_id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.live_replaces(p_company integer) returns text language sql stable security definer as $fn$
  select coalesce(replaced.version_number::text, '-') || '>' || version_row.version_number::text
  from app.context_brains as brain_row join app.context_brain_versions as version_row on version_row.id = brain_row.current_version_id
  left join app.context_brain_versions as replaced on replaced.id = version_row.replaces_version_id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
-- What the live version of Acme holds once the Member edit and the third build have run: six items.
create function pg_temp.v3_sections() returns jsonb language sql immutable as $fn$
  select pg_temp.sections(array['what_they_do', 'customers_and_business_model', 'competitors', 'stage_and_funding',
    'founders_and_team', 'growth_and_momentum']);
$fn$;
create function pg_temp.v3_items() returns jsonb language sql immutable as $fn$
  select jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Northwind sells freight software to carriers.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Northwind sells freight software to carriers.'),
      pg_temp.web_ev(2, 'https://news.example.com/northwind', 'Northwind profile', 'news.example.com'))),
    pg_temp.item('customers_and_business_model', 1, 'Customers include regional carriers and brokers.', 2,
      jsonb_build_array(pg_temp.seg_ev(1, 2, 1, 'Customers include regional carriers and brokers.'))),
    pg_temp.pinned(pg_temp.item('competitors', 1, 'Northwind competes with Contoso Freight.', 3,
      jsonb_build_array(pg_temp.web_ev(1, 'https://example.org/contoso', 'Contoso Freight', 'example.org')))),
    pg_temp.item('stage_and_funding', 1, 'Northwind closed a Series C in March 2026.', 4,
      jsonb_build_array(pg_temp.seg_ev(1, 1, 1, 'Northwind closed its Series C in March 2026.'))),
    pg_temp.member_item('founders_and_team', 1, 'The founders previously ran a haulage firm.', 5),
    pg_temp.item('growth_and_momentum', 1, 'Northwind opened a Lisbon office last spring.', 6,
      jsonb_build_array(pg_temp.seg_ev(1, 8, 1, 'Northwind opened a Lisbon office last spring.'))));
$fn$;
create function pg_temp.settle_v3(p_build uuid, p_begun jsonb, p_run text default 'b-run') returns jsonb language sql as $fn$
  select pg_temp.settle(p_build, p_run, pg_temp.ok_runs(p_begun), pg_temp.counts(4, 4), pg_temp.v3_sections(), pg_temp.v3_items());
$fn$;
create function pg_temp.request(p_company integer default 21) returns jsonb language sql as $fn$
  select private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(p_company), null, pg_temp.c(900));
$fn$;
reset role;

select ok(exists(select 1 from app.schema_revisions where revision = '20261129212703'
  and minimum_runtime_revision = '20261127081500' and release_sha is null),
  'the build revision is additive and keeps the ledger floor');

select has_function('private', 'context_brain_research_document', array['uuid'], 'the research read exists');
select has_function('private', 'context_brain_build_input_document', array['uuid'], 'the input read exists');
select has_function('private', 'end_context_brain_build', array['uuid','text','text','uuid'], 'the end helper exists');
select has_function('private', 'queue_context_brain_build', array['uuid','uuid','text','uuid','uuid','boolean','uuid'],
  'the queue helper exists');
select has_function('private', 'context_brain_build_due_reason', array['uuid'], 'the due check exists');
select has_function('private', 'queue_context_brain_build_for_trigger', array['uuid','uuid','text','uuid','uuid','uuid'],
  'the trigger door exists');
select has_function('private', 'claim_context_brain_build', array['uuid','text'], 'the claim door exists');
select has_function('private', 'begin_context_brain_composition', array['uuid','text'], 'the begin door exists');
select has_function('private', 'settle_context_brain_build',
  array['uuid','text','jsonb','text','text','boolean','jsonb','jsonb','jsonb','uuid'], 'the settle door exists');
select has_function('private', 'dead_letter_context_brain_build', array['uuid','text'], 'the dead-letter door exists');
select has_function('private', 'queue_due_context_brain_builds', array['integer','uuid'], 'the sweep door exists');
select has_function('private', 'request_context_brain_build', array['uuid','uuid','uuid','uuid','uuid'],
  'the Member door exists');

select ok(pg_catalog.has_function_privilege('provena_worker', 'private.queue_context_brain_build_for_trigger(uuid,uuid,text,uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.claim_context_brain_build(uuid,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.begin_context_brain_composition(uuid,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.dead_letter_context_brain_build(uuid,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.queue_due_context_brain_builds(integer,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.queue_context_brain_build_for_trigger(uuid,uuid,text,uuid,uuid,uuid)'),
      ('private.claim_context_brain_build(uuid,text)'),
      ('private.begin_context_brain_composition(uuid,text)'),
      ('private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,uuid)'),
      ('private.dead_letter_context_brain_build(uuid,text)'),
      ('private.queue_due_context_brain_builds(integer,uuid)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the worker runtime can call the six build doors');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.request_context_brain_build(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, 'private.request_context_brain_build(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE')),
  'only the web runtime can call the Member door');
select ok(not exists(
  select 1 from (values
    ('private.context_brain_research_document(uuid)'),
    ('private.context_brain_build_input_document(uuid)'),
    ('private.end_context_brain_build(uuid,text,text,uuid)'),
    ('private.queue_context_brain_build(uuid,uuid,text,uuid,uuid,boolean,uuid)'),
    ('private.context_brain_build_due_reason(uuid)')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role can call a helper');
select is((select pg_catalog.array_agg(proc.proname::text || ':' || proc.provolatile::text || ':' || proc.prosecdef::text
    || ':' || (proc.proconfig = array['search_path=""'])::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.context_brain_research_document(uuid)'::regprocedure,
    'private.context_brain_build_input_document(uuid)'::regprocedure,
    'private.end_context_brain_build(uuid,text,text,uuid)'::regprocedure,
    'private.queue_context_brain_build(uuid,uuid,text,uuid,uuid,boolean,uuid)'::regprocedure,
    'private.context_brain_build_due_reason(uuid)'::regprocedure,
    'private.queue_context_brain_build_for_trigger(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure,
    'private.claim_context_brain_build(uuid,text)'::regprocedure,
    'private.begin_context_brain_composition(uuid,text)'::regprocedure,
    'private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,uuid)'::regprocedure,
    'private.dead_letter_context_brain_build(uuid,text)'::regprocedure,
    'private.queue_due_context_brain_builds(integer,uuid)'::regprocedure,
    'private.request_context_brain_build(uuid,uuid,uuid,uuid,uuid)'::regprocedure])),
  array['begin_context_brain_composition:v:true:true', 'claim_context_brain_build:v:true:true',
    'context_brain_build_due_reason:s:true:true', 'context_brain_build_input_document:s:true:true',
    'context_brain_research_document:s:true:true', 'dead_letter_context_brain_build:v:true:true',
    'end_context_brain_build:v:true:true', 'queue_context_brain_build:v:true:true',
    'queue_context_brain_build_for_trigger:v:true:true', 'queue_due_context_brain_builds:v:true:true',
    'request_context_brain_build:v:true:true', 'settle_context_brain_build:v:true:true'],
  'every function is security definer with an empty search path, the three reads stable and the rest volatile');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  where relation.oid = any(array['app.context_brain_builds'::regclass, 'app.context_brain_build_inputs'::regclass,
    'app.context_brain_composition_daily_counters'::regclass])
    and relation.relrowsecurity),
  3, 'row-level security is on for all three build tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.context_brain_builds'::regclass, 'app.context_brain_build_inputs'::regclass,
    'app.context_brain_composition_daily_counters'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no privilege on the build tables');
select is((select pg_catalog.array_agg(relation.relname::text || ':' || policy.polname::text order by relation.relname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy join pg_catalog.pg_class as relation on relation.oid = policy.polrelid
  where relation.relname in ('context_brain_builds', 'context_brain_build_inputs', 'context_brain_composition_daily_counters')),
  array['context_brain_build_inputs:backup_select', 'context_brain_builds:backup_select',
    'context_brain_composition_daily_counters:backup_select'],
  'only the backup read policy exists on the build tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.context_brain_builds', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_brain_build_inputs', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_brain_composition_daily_counters', 'select'),
  'the backup role can read all three build tables');
select is((select pg_catalog.array_agg(index_row.indexname::text order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row where index_row.schemaname = 'app'
    and index_row.indexname in ('context_brain_builds_queued_key', 'context_brain_builds_composing_key')),
  array['context_brain_builds_composing_key', 'context_brain_builds_queued_key'],
  'one queued and one composing build per Brain are partial unique indexes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in ('app.context_brain_builds'::regclass, 'app.context_brain_build_inputs'::regclass,
      'app.context_brain_composition_daily_counters'::regclass)
    and constraint_row.contype = 'f'
    and constraint_row.confrelid in ('app.company_brains'::regclass, 'app.company_brain_versions'::regclass,
      'app.company_brain_items'::regclass, 'app.company_brain_sources'::regclass)), 0,
  'no build table references a table of the current app''s Company Brain');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.context_brain_builds'::regclass and constraint_row.contype = 'f'),
  array['context_brain_builds_ai_run_fkey', 'context_brain_builds_background_version_fkey',
    'context_brain_builds_brain_fkey', 'context_brain_builds_brain_role_fkey',
    'context_brain_builds_member_fkey', 'context_brain_builds_previous_version_fkey',
    'context_brain_builds_prompt_fkey', 'context_brain_builds_version_fkey'],
  'a build points at its Brain, the versions it read and made, the background it read, its call, its prompt and its Member');

-- The prompt row shipped by the migration.
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions
  where capability = 'company_context_brain_composition'), 1, 'the capability has exactly one prompt version');
select is((select prompt_row.id::text || ':' || prompt_row.version_number::text || ':' || prompt_row.provider || ':'
    || prompt_row.model_default || ':' || prompt_row.reasoning_effort || ':' || (prompt_row.activated_at is not null)::text
    || ':' || (prompt_row.retired_at is null)::text
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'company_context_brain_composition'),
  'ac000000-0000-4000-8000-000000000002:1:openai:gpt-5.6-luna:medium:true:true',
  'version 1 ships active on the reviewed model at medium effort');
select is((select prompt_row.schema_hash from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'company_context_brain_composition'),
  (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'company_context_brain_composition'),
  'the schema hash is the SHA-256 of the stored schema text');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'company_context_brain_composition'),
  'b8356b6c419152b243e3e68f7991fdae0609af6dc36374e3994cd968ecd129a7', 'the template is the reviewed one');
select is((select prompt_row.output_schema_json #>> '{required}'
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'company_context_brain_composition'),
  '["sections", "conflicts"]', 'the stored schema asks for sections and conflicts');
set local role provena_migrator;
select is(pg_temp.try_sql($sql$insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
    prompt_template, output_schema_json, schema_hash, reasoning_effort, activated_at)
  select pg_catalog.gen_random_uuid(), capability, version_number, provider, model_default, prompt_template,
    output_schema_json, schema_hash, reasoning_effort, null from app.ai_prompt_versions
  where capability = 'company_context_brain_composition'$sql$), 'ai_prompt_versions_capability_version_key',
  'a second version 1 of the capability is refused');
reset role;

-- Fixtures: two Members (one revoked) and seven Companies. Acme (21) has client items and research, Beta
-- (22) client items only, Gamma (23) is archived, Delta (24) has research only, Epsilon (25) nothing, and
-- Zeta (26) and Eta (27) have research too large for one call.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'build-owner@example.test', 'Build Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'build-revoked@example.test', 'Build Revoked');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
select pg_temp.c(20 + n), name, slug, 'UTC', pg_temp.c(11)
from (values (1, 'Acme Build', 'acme-build'), (2, 'Beta Build', 'beta-build'), (4, 'Delta Build', 'delta-build'),
  (5, 'Epsilon Build', 'epsilon-build'), (6, 'Zeta Build', 'zeta-build'), (7, 'Eta Build', 'eta-build')) as company(n, name, slug);
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived Build', 'gamma-archived-build', 'UTC', 'archived', pg_catalog.now(), pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
values (pg_temp.c(51), pg_temp.c(21), 'Acme Build Role', 'active', 'UTC', pg_temp.c(11));

-- Acme's items: 1 and 2 are Company-wide (1 is dated), 3 and 7 are about the Role, 4 is redacted after its
-- extraction, 5 is still being extracted, and Beta's 6 has one fact.
select pg_temp.mkitem(1, pg_temp.c(21), null,
  array['Northwind closed its Series C in March 2026.', 'Northwind sells freight software to carriers.'], 'complete', date '2026-04-01');
select pg_temp.mkitem(2, pg_temp.c(21), null, array['Customers include regional carriers and brokers.']);
select pg_temp.mkitem(3, pg_temp.c(21), pg_temp.c(51), array['The routing team is led by the role.']);
select pg_temp.mkitem(4, pg_temp.c(21), null, array['Northwind has offices in Rotterdam and Austin.']);
select pg_temp.mkitem(5, pg_temp.c(21), null, array['Northwind plans to hire two engineers this year.']);
select pg_temp.mkitem(6, pg_temp.c(22), null, array['Beta Freight moves cold-chain pallets by road.']);
select pg_temp.mkitem(7, pg_temp.c(21), pg_temp.c(51), array['A second note about the role exists here.']);
select pg_temp.mkitem(8, pg_temp.c(21), null, array['Northwind opened a Lisbon office last spring.']);
select pg_temp.mkevent(n) from pg_catalog.generate_series(1, 8) as n;

-- The current app's research: Acme's has items of five stored sections, one without a source, one
-- legacy_unverified and one talent_source. Delta's has one item.
create function pg_temp.manifest(p_supported text[]) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_object_agg(section, pg_catalog.jsonb_build_object('coverage',
    case when section = any (p_supported) then 'supported' else 'unknown' end, 'provenance', 'cpl_edited',
    'researched_at', null, 'human_edit_reason', 'Checked source details'))
  from pg_catalog.unnest(array['what_they_do','customers_and_business_model','competitor','technology_and_engineering','stage_and_funding','growth_and_momentum','founders_and_team','selling_point','talent_source']) as section;
$fn$;
insert into app.company_brains (id, company_id) values (pg_temp.c(61), pg_temp.c(21)), (pg_temp.c(62), pg_temp.c(24)),
  (pg_temp.c(63), pg_temp.c(26)), (pg_temp.c(64), pg_temp.c(27));
insert into app.company_brain_versions(id, company_brain_id, version_number, source, schema_version, content_checksum, section_coverage_json, created_by_member_id)
values
  (pg_temp.c(71), pg_temp.c(61), 1, 'human_edit', 3, pg_catalog.repeat('a', 64),
    pg_temp.manifest(array['what_they_do', 'stage_and_funding', 'competitor', 'selling_point', 'talent_source']), pg_temp.c(11)),
  (pg_temp.c(72), pg_temp.c(62), 1, 'human_edit', 3, pg_catalog.repeat('a', 64), pg_temp.manifest(array['what_they_do']), pg_temp.c(11)),
  (pg_temp.c(73), pg_temp.c(63), 1, 'human_edit', 3, pg_catalog.repeat('a', 64), pg_temp.manifest(array[]::text[]), pg_temp.c(11)),
  (pg_temp.c(74), pg_temp.c(64), 1, 'human_edit', 3, pg_catalog.repeat('a', 64), pg_temp.manifest(array[]::text[]), pg_temp.c(11));
insert into app.company_brain_items(id, company_brain_version_id, section, display_text, ordinal, stable_key, origin_kind, created_by_member_id) values
  (pg_temp.c(81), pg_temp.c(71), 'what_they_do', 'Northwind sells freight software.', 0, 'what_they_do:1', 'web_researched', null),
  (pg_temp.c(82), pg_temp.c(71), 'stage_and_funding', 'Northwind raised a Series B in 2025.', 0, 'stage_and_funding:1', 'web_researched', null),
  (pg_temp.c(83), pg_temp.c(71), 'competitor', 'Northwind competes with Contoso Freight.', 0, 'competitor:1', 'web_researched', null),
  (pg_temp.c(84), pg_temp.c(71), 'selling_point', 'Northwind tracks carriers in real time.', 0, 'selling_point:1', 'web_researched', null),
  (pg_temp.c(85), pg_temp.c(71), 'talent_source', 'Northwind hires from logistics firms.', 0, 'talent_source:1', 'web_researched', null),
  (pg_temp.c(86), pg_temp.c(71), 'what_they_do', 'A line a Member wrote, with no source.', 1, 'what_they_do:2', 'human_authored', pg_temp.c(11)),
  (pg_temp.c(87), pg_temp.c(71), 'what_they_do', 'A legacy line that was never checked.', 2, 'what_they_do:3', 'legacy_unverified', null),
  (pg_temp.c(88), pg_temp.c(72), 'what_they_do', 'Delta Freight brokers cold-chain capacity.', 0, 'what_they_do:1', 'web_researched', null);
insert into app.company_brain_sources(id, company_brain_version_id, company_brain_item_id, url, title, publisher, published_at, retrieved_at, content_checksum) values
  (pg_temp.c(91), pg_temp.c(71), pg_temp.c(81), 'https://news.example.com/northwind', 'Northwind profile', 'news.example.com', timestamptz '2025-05-01 00:00:00+00', timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)),
  (pg_temp.c(92), pg_temp.c(71), pg_temp.c(82), 'https://news.example.com/northwind-series-b', 'Northwind raises a Series B', null, timestamptz '2025-05-01 00:00:00+00', timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)),
  (pg_temp.c(93), pg_temp.c(71), pg_temp.c(82), 'https://funding.example.org/northwind', 'Funding round', 'funding.example.org', timestamptz '2025-07-01 00:00:00+00', timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)),
  (pg_temp.c(94), pg_temp.c(71), pg_temp.c(83), 'https://example.org/contoso', 'Contoso Freight', 'example.org', null, timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)),
  (pg_temp.c(95), pg_temp.c(71), pg_temp.c(84), 'https://example.org/tracking', 'Tracking', 'example.org', null, timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)),
  (pg_temp.c(96), pg_temp.c(71), pg_temp.c(85), 'https://example.org/talent', 'Talent', 'example.org', null, timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)),
  (pg_temp.c(98), pg_temp.c(72), pg_temp.c(88), 'https://example.com/delta', 'Delta profile', 'example.com', null, timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64));
update app.company_brains set current_version_id = pg_temp.c(10 + id_number), lock_version = 1
from (values (pg_temp.c(61), 61), (pg_temp.c(62), 62), (pg_temp.c(63), 63), (pg_temp.c(64), 64)) as picked(brain_id, id_number)
where company_brains.id = picked.brain_id;
-- Zeta's research is 70 items of 1900 characters in two sections, which is more than one call takes but
-- fits a call for each section; Eta's is 70 in one section, which fits no call.
insert into app.company_brain_items(id, company_brain_version_id, section, display_text, ordinal, stable_key, origin_kind, created_by_member_id)
select pg_temp.c(1000 + n), pg_temp.c(73), case when n <= 35 then 'what_they_do' else 'customers_and_business_model' end,
  pg_catalog.repeat('z', 1900), n, 'zeta:' || n::text, 'web_researched', null
from pg_catalog.generate_series(1, 70) as n;
insert into app.company_brain_items(id, company_brain_version_id, section, display_text, ordinal, stable_key, origin_kind, created_by_member_id)
select pg_temp.c(2000 + n), pg_temp.c(74), 'what_they_do', pg_catalog.repeat('e', 1900), n, 'eta:' || n::text, 'web_researched', null
from pg_catalog.generate_series(1, 70) as n;
insert into app.company_brain_sources(id, company_brain_version_id, company_brain_item_id, url, title, publisher, retrieved_at, content_checksum)
select pg_temp.c(3000 + n), pg_temp.c(73), pg_temp.c(1000 + n), 'https://example.com/zeta/' || n::text, 'Zeta ' || n::text, 'example.com',
  timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)
from pg_catalog.generate_series(1, 70) as n;
insert into app.company_brain_sources(id, company_brain_version_id, company_brain_item_id, url, title, publisher, retrieved_at, content_checksum)
select pg_temp.c(4000 + n), pg_temp.c(74), pg_temp.c(2000 + n), 'https://example.com/eta/' || n::text, 'Eta ' || n::text, 'example.com',
  timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64)
from pg_catalog.generate_series(1, 70) as n;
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

-- The research read, as the migrator.
set local role provena_migrator;
select pg_temp.keep('research21', private.context_brain_research_document(pg_temp.c(21)));
select pg_temp.keep('research24', private.context_brain_research_document(pg_temp.c(24)));
select pg_temp.keep('research22', coalesce(private.context_brain_research_document(pg_temp.c(22)), 'null'::jsonb));
reset role;
select is(pg_temp.keys_of(pg_temp.res('research21')), array['items', 'versionId'], 'the research read answers with the version and its items');
select is(pg_temp.res('research21') ->> 'versionId', pg_temp.c(71)::text, 'the research version is the current app''s current version');
select is((select pg_catalog.array_agg(item_entry ->> 'sectionKey' order by item_ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('research21') -> 'items') with ordinality as item_entry(item_entry, item_ordinality)),
  array['what_they_do', 'competitors', 'stage_and_funding', 'selling_points'],
  'the sections are mapped (competitor, selling_point), in catalogue order, and talent_source is skipped');
select is((select pg_catalog.array_agg(item_entry ->> 'text' order by item_ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('research21') -> 'items') with ordinality as item_entry(item_entry, item_ordinality)),
  array['Northwind sells freight software.', 'Northwind competes with Contoso Freight.',
    'Northwind raised a Series B in 2025.', 'Northwind tracks carriers in real time.'],
  'a Member-written item with no source and a legacy_unverified item are left out');
select is(pg_temp.res('research21') #>> '{items,2,publishedOn}', '2025-07-01', 'an item carries the newest date among its sources');
select is(pg_temp.res('research21') #>> '{items,1,publishedOn}', null, 'an item whose sources have no date has none');
select is(pg_temp.res('research21') #> '{items,2,sources}',
  '[{"url":"https://funding.example.org/northwind","title":"Funding round","publisher":"funding.example.org"},
    {"url":"https://news.example.com/northwind-series-b","title":"Northwind raises a Series B","publisher":null}]'::jsonb,
  'sources are listed by address with their stored publisher, which may be null');
select is(pg_temp.keys_of(pg_temp.res('research21') #> '{items,0}'), array['id', 'publishedOn', 'sectionKey', 'sources', 'text'],
  'an item has exactly its five keys');
select is(pg_temp.res('research22'), 'null'::jsonb, 'a Company with no research has no research document');
select is(jsonb_array_length(pg_temp.res('research24') -> 'items'), 1, 'Delta''s research has its one item');

-- The facts the builds read come from the extraction doors, as the extraction function calls them.
set local role provena_worker;
select pg_temp.keep('x1', pg_temp.extract(1, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'stage_and_funding', 'Northwind closed a Series C in March 2026.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Northwind closed its Series C in March 2026.'))),
  pg_temp.f('company', null, 'what_they_do', 'Northwind sells freight software to carriers.',
    pg_catalog.jsonb_build_array(pg_temp.q(2, 'Northwind sells freight software to carriers.'))))));
select pg_temp.keep('x2', pg_temp.extract(2, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'customers_and_business_model', 'Customers include regional carriers and brokers.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Customers include regional carriers and brokers.'))))));
select pg_temp.keep('x3', pg_temp.extract(3, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'selling_points', 'The routing team is a selling point.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'The routing team is led by the role.'))),
  pg_temp.f('role', pg_temp.c(51), 'must_have', 'The role leads the routing team.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'The routing team is led by the role.'))))));
select pg_temp.keep('x4', pg_temp.extract(4, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'growth_and_momentum', 'Northwind has offices in Rotterdam and Austin.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Northwind has offices in Rotterdam and Austin.'))))));
select pg_temp.keep('x5', pg_temp.extract(5, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'growth_and_momentum', 'Northwind plans to hire two engineers this year.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Northwind plans to hire two engineers this year.')))), false));
select pg_temp.keep('x6', pg_temp.extract(6, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Beta Freight moves cold-chain pallets by road.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Beta Freight moves cold-chain pallets by road.'))))));
select pg_temp.keep('x7', pg_temp.start(7));
reset role;
select is(pg_temp.res('x1') ->> 'outcome', 'extracted', 'item 1 was extracted with its two facts');
select is(pg_temp.res('x3') ->> 'buildRequestCount', '2', 'the Role item asked for a Company build and a Role build');
select is(pg_temp.res('x5') ->> 'outcome', 'recorded', 'item 5 has a recorded window and is still being extracted');
select pg_temp.redact(4);

-- Events the cases below need: the removal of item 4, and a build request of the archived Company.
set local role provena_migrator;
create function pg_temp.brain_state(p_company integer) returns text language sql stable security definer as $fn$
  select brain_row.lock_version::text || ':' || coalesce(brain_row.current_version_id::text, '-')
  from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.brain_count(p_company integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(p_company);
$fn$;
grant execute on function pg_temp.brain_state(integer), pg_temp.brain_count(integer) to public;
select pg_temp.mkremoved(4, 401);
insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json, payload_schema_version,
  idempotency_key, correlation_id)
values (pg_temp.c(402), 'context_item_extraction', pg_temp.c(402), 'provena/context-brain.build.requested.v1',
  pg_catalog.jsonb_build_object('schemaVersion', 1, 'correlationId', pg_temp.c(900), 'causationId', null,
    'outboxEventId', pg_temp.c(402), 'companyId', pg_temp.c(23), 'roleId', null, 'candidacyId', null,
    'recordId', pg_temp.c(402)),
  1, 'build-requested-gamma', pg_temp.c(900));
reset role;

set local role provena_worker;
-- The trigger door: shape, scope and event checks write nothing.
select is(private.queue_context_brain_build_for_trigger(null, null, 'extraction_finished', pg_temp.c(1), pg_temp.c(2), pg_temp.c(900)),
  '{"outcome":"invalid_request"}'::jsonb, 'a missing Company is an invalid request');
select is(pg_temp.trig(21, 'rebuild', pg_temp.xrecord(1), pg_temp.bevent(1))->>'outcome', 'invalid_request',
  'an unknown trigger is an invalid request');
select is(pg_temp.trig(21, null, pg_temp.xrecord(1), pg_temp.bevent(1))->>'outcome', 'invalid_request',
  'a missing trigger is an invalid request');
select is(private.queue_context_brain_build_for_trigger(pg_temp.c(21), null, 'extraction_finished', null, pg_temp.bevent(1), pg_temp.c(900))->>'outcome',
  'invalid_request', 'a missing record is an invalid request');
select is(private.queue_context_brain_build_for_trigger(pg_temp.c(21), null, 'extraction_finished', pg_temp.xrecord(1), null, pg_temp.c(900))->>'outcome',
  'invalid_request', 'a missing event is an invalid request');
select is(private.queue_context_brain_build_for_trigger(pg_temp.c(21), null, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1), null)->>'outcome',
  'invalid_request', 'a missing correlation id is an invalid request');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1), pg_temp.c(51)),
  '{"outcome":"not_found"}'::jsonb, 'an event that names no Role is not the request of a Role build');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.c(999))->>'outcome', 'not_found',
  'an event id that names no event is not found');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.c(301))->>'outcome', 'not_found',
  'an event of another type is not a build request');
select is(pg_temp.trig(21, 'item_removed', pg_temp.xrecord(1), pg_temp.bevent(1))->>'outcome', 'not_found',
  'a build request is not a removal event');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(2), pg_temp.bevent(1))->>'outcome', 'not_found',
  'an event whose record is another extraction is not found');
select is(pg_temp.trig(22, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1))->>'outcome', 'not_found',
  'an event of another Company is not found');
select is(pg_temp.trig(21, 'compose_requested', pg_temp.c(999), pg_temp.bevent(1))->>'outcome', 'not_found',
  'a compose request must be a compose event');
select is(pg_temp.bcount(21) + pg_temp.brain_count(21), 0, 'those refusals created no build and no Brain');
select is(pg_temp.trig(23, 'extraction_finished', pg_temp.c(402), pg_temp.c(402))->>'outcome', 'company_archived',
  'a build request of an archived Company is refused');
select is(pg_temp.bcount(23) + pg_temp.brain_count(23), 0, 'and creates nothing');

-- The first trigger queues a build and creates the Brain with no version.
select pg_temp.keep('t1', pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1)));
select is(pg_temp.keys_of(pg_temp.res('t1')), array['buildId', 'outcome'], 'a queued answer carries the build id and nothing else');
select is(pg_temp.res('t1')->>'outcome', 'queued', 'the first trigger queues a build');
select is(pg_temp.res('t1')->>'buildId', pg_temp.bid(21)::text, 'and it names the one build of the Company');
select is(pg_temp.bstate(pg_temp.bid(21)), 'queued:-:1:extraction_finished:false', 'the build is queued with its first reason and no run');
select is(pg_temp.brain_state(21), '0:-', 'the Brain exists with lock version 0 and no version');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1)), pg_temp.res('t1'),
  'the same event again is still the queued build');
select is(pg_temp.bcount(21) || ':' || pg_temp.bstate(pg_temp.bid(21)), '1:queued:-:1:extraction_finished:false',
  'a replay made no second build and did not count as a trigger');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(2), pg_temp.bevent(2)),
  jsonb_build_object('outcome', 'coalesced', 'buildId', pg_temp.bid(21)), 'a trigger while a build is queued joins it');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(3), pg_temp.bevent(3))->>'outcome', 'coalesced',
  'the Company event of the Role item joins it too');
select is(pg_temp.trig(21, 'item_removed', pg_temp.c(104), pg_temp.c(401))->>'outcome', 'coalesced',
  'so does the removal of an item');
select is(pg_temp.bstate(pg_temp.bid(21)) || ':' || pg_temp.bcount(21), 'queued:-:4:extraction_finished:false:1',
  'four triggers share one build and its first reason');
select is(pg_temp.event_count('provena/context-brain.compose.requested.v1'), 0, 'none of them wrote a compose event');
select is(pg_temp.trig(21, 'compose_requested', pg_temp.bid(21), pg_temp.c(999))->>'outcome', 'not_found',
  'a compose request needs its event');
reset role;
select is((select build_row.driver_outbox_event_id::text from app.context_brain_builds as build_row where build_row.id = pg_temp.bid(21)),
  pg_temp.bevent(1)::text, 'the event of the first trigger drives the build');

-- Claim: shape, then the wait for an extraction under ten minutes, and the lease.
set local role provena_worker;
select is(private.claim_context_brain_build(null, 'b-run'), '{"outcome":"invalid_request"}'::jsonb, 'a missing build is an invalid request');
select is(private.claim_context_brain_build(pg_temp.bid(21), null)->>'outcome', 'invalid_request', 'a missing run id is an invalid request');
select is(private.claim_context_brain_build(pg_temp.bid(21), ' b-run')->>'outcome', 'invalid_request', 'a run id with a leading space is an invalid request');
select is(private.claim_context_brain_build(pg_temp.bid(21), pg_catalog.repeat('r', 256))->>'outcome', 'invalid_request',
  'a run id of 256 characters is an invalid request');
select is(pg_temp.claim(pg_temp.c(999))->>'outcome', 'not_found', 'an unknown build is not found');
select pg_temp.keep('w1', pg_temp.claim(pg_temp.bid(21)));
select is(pg_temp.keys_of(pg_temp.res('w1')), array['outcome', 'retryAt'], 'a waiting answer carries its retry time and nothing else');
select is(pg_temp.res('w1')->>'outcome', 'waiting', 'item 5 is still being extracted, so the build waits');
select ok(pg_temp.res('w1')->>'retryAt' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$', 'the retry time is an ISO timestamp');
select ok((pg_temp.res('w1')->>'retryAt')::timestamptz <= pg_catalog.now() + interval '61 seconds', 'it is at most a minute away');
select is(pg_temp.bstate(pg_temp.bid(21)), 'queued:-:4:extraction_finished:false', 'a waiting build stays queued');
reset role;
select pg_temp.set_extraction(5, $set$started_at = pg_catalog.now() - interval '11 minutes'$set$);
set local role provena_worker;
select pg_temp.keep('c1', pg_temp.claim(pg_temp.bid(21)));
select is(pg_temp.res('c1'), jsonb_build_object('outcome', 'claimed', 'buildId', pg_temp.bid(21)),
  'an extraction past ten minutes no longer holds the build back, and a Role item''s extraction never did');
select is(pg_temp.bstate(pg_temp.bid(21)), 'composing:-:4:extraction_finished:true', 'the build is composing under the run');
select is(pg_temp.claim(pg_temp.bid(21)), pg_temp.res('c1'), 'the same run claiming again resumes it');
select pg_temp.keep('c1b', pg_temp.claim(pg_temp.bid(21), 'b-other'));
select is(pg_temp.keys_of(pg_temp.res('c1b')), array['outcome', 'retryAt'], 'a busy answer carries its retry time and nothing else');
select is(pg_temp.res('c1b')->>'outcome', 'busy', 'another run finds the lease live and waits');
select is(pg_temp.bstate(pg_temp.bid(21)), 'composing:-:4:extraction_finished:true', 'a busy answer changed nothing');
reset role;
select pg_temp.set_build(pg_temp.bid(21), $set$lease_expires_at = pg_catalog.now() - interval '1 minute'$set$);
set local role provena_worker;
select is(pg_temp.claim(pg_temp.bid(21), 'b-other'), jsonb_build_object('outcome', 'claimed', 'buildId', pg_temp.bid(21)),
  'a lapsed lease is taken over by another run');
select is(pg_temp.begin_b(pg_temp.bid(21), 'b-run')->>'outcome', 'stale', 'the first run is fenced out after the takeover');
reset role;
select pg_temp.set_build(pg_temp.bid(21), $set$lease_expires_at = pg_catalog.now() - interval '1 minute'$set$);
set local role provena_worker;
select is(pg_temp.claim(pg_temp.bid(21), 'b-run')->>'outcome', 'claimed', 'and takes it back once that lease lapses too');

-- Begin: shape, fence, then what the build reads.
select pg_temp.keep('fingerprint', pg_catalog.to_jsonb(pg_temp.research_fingerprint()));
select is(private.begin_context_brain_composition(null, 'b-run'), '{"outcome":"invalid_request"}'::jsonb, 'a missing build is an invalid request');
select is(private.begin_context_brain_composition(pg_temp.bid(21), null)->>'outcome', 'invalid_request', 'a missing run id is an invalid request');
select is(private.begin_context_brain_composition(pg_temp.bid(21), '')->>'outcome', 'invalid_request', 'an empty run id is an invalid request');
select is(pg_temp.begin_b(pg_temp.c(999))->>'outcome', 'not_found', 'an unknown build is not found');
select is(pg_temp.begin_b(pg_temp.bid(21), 'b-other')->>'outcome', 'stale', 'another run is fenced out');
select is(pg_temp.calls(21) is null and pg_temp.run_count(pg_temp.bid(21)) = 0, true, 'those refusals made no call and no run');

select pg_temp.keep('b21', pg_temp.begin_b(pg_temp.bid(21)));
select is(pg_temp.keys_of(pg_temp.res('b21')),
  array['facts', 'lockVersion', 'outcome', 'path', 'previousVersion', 'prompt', 'runs', 'segments', 'webItems'],
  'a begun build answers with exactly its nine keys');
select is(pg_temp.res('b21') ->> 'outcome' || ':' || (pg_temp.res('b21') ->> 'lockVersion') || ':' || (pg_temp.res('b21') ->> 'path'),
  'begun:0:single', 'it begins against lock version 0 and sends everything in one call');
select is(jsonb_array_length(pg_temp.res('b21') -> 'runs'), 1, 'one call means one AI run');
select is(pg_temp.res('b21') #>> '{runs,0,sectionKey}', null, 'a single call is not for one section');
select is(pg_temp.keys_of(pg_temp.res('b21') -> 'prompt'), array['model', 'outputSchema', 'reasoningEffort', 'template', 'versionId'],
  'the prompt has exactly its five keys');
select is(pg_temp.res('b21') #>> '{prompt,model}' || ':' || (pg_temp.res('b21') #>> '{prompt,reasoningEffort}'), 'gpt-5.6-luna:medium',
  'the model and effort come from the prompt row');
select is(pg_temp.res('b21') #> '{prompt,outputSchema}', pg_temp.prompt_schema(), 'the schema is the stored one');
select is(pg_temp.res('b21') #>> '{prompt,template}', pg_temp.prompt_template(), 'the template is the stored one');
select is((select pg_catalog.array_agg(fact_entry ->> 'statement' order by fact_ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('b21') -> 'facts') with ordinality as fact_entry(fact_entry, fact_ordinality)),
  array['Northwind sells freight software to carriers.', 'Customers include regional carriers and brokers.',
    'Northwind closed a Series C in March 2026.'],
  'the facts are those of extracted attempts of complete Company-wide items: a Role item, a redacted item and an attempt still running give none');
select is(pg_temp.keys_of(pg_temp.res('b21') #> '{facts,0}'),
  array['datedOn', 'id', 'itemId', 'itemKind', 'quotes', 'sectionKey', 'sourceGroup', 'statement', 'subject'],
  'a fact has exactly its nine keys');
select is(pg_temp.res('b21') #>> '{facts,2,datedOn}' || ':' || coalesce(pg_temp.res('b21') #>> '{facts,1,datedOn}', 'none'),
  '2026-04-01:none', 'a fact carries the date of its item, or none');
select is(pg_temp.res('b21') #> '{facts,2,quotes}',
  '[{"quote":"Northwind closed its Series C in March 2026.","segmentPosition":1}]'::jsonb, 'a fact carries its quotes by segment');
select is(jsonb_array_length(pg_temp.res('b21') -> 'webItems'), 4, 'the research items are the four with a source');
select is(pg_temp.res('b21') -> 'previousVersion', 'null'::jsonb, 'there is no previous version yet');
select is((select pg_catalog.array_agg((segment_entry ->> 'contextItemId') || ':' || (segment_entry ->> 'segmentPosition') || ':'
    || (segment_entry ->> 'text' is not null)::text order by segment_entry ->> 'contextItemId', segment_entry ->> 'segmentPosition')
  from pg_catalog.jsonb_array_elements(pg_temp.res('b21') -> 'segments') as segment_entry),
  array[pg_temp.c(101)::text || ':1:true', pg_temp.c(101)::text || ':2:true', pg_temp.c(102)::text || ':1:true'],
  'the text of every segment a quote cites comes with it');
select is(pg_temp.input_item_numbers(pg_temp.bid(21)), array[1, 2], 'the build records the two items it read');
select is(pg_temp.bcounts(pg_temp.bid(21)), '1/3/4/0/0/0/0/0/0', 'it records one call, three facts and four research items');
select is(pg_temp.calls(21), '1:true', 'the call is counted against the Company''s day');
select is(pg_temp.run_count(pg_temp.bid(21), 'processing'), 1, 'one AI run is open');
select is(pg_temp.manifest_keys(pg_temp.first_run(pg_temp.res('b21'))),
  array['buildId', 'factCount', 'previousVersionId', 'promptVersionId', 'researchVersionId', 'schemaVersion', 'sectionKey', 'webItemCount'],
  'the run''s manifest holds ids and counts only');
select is(pg_temp.bstate(pg_temp.bid(21)), 'composing:-:4:extraction_finished:true', 'the build is still composing');

-- A retried step begins again: the call that never settled is cancelled and a new one is written.
select pg_temp.keep('b21again', pg_temp.begin_b(pg_temp.bid(21)));
select is(pg_temp.res('b21again') ->> 'outcome', 'begun', 'a second begin is allowed');
select is(pg_temp.run_count(pg_temp.bid(21), 'cancelled') || ':' || pg_temp.run_count(pg_temp.bid(21), 'processing'), '1:1',
  'the earlier call is cancelled and one call is open');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b21'))), 'cancelled:superseded:unknown:-:0',
  'the cancelled call has an unknown cost');
select is(pg_temp.calls(21), '2:true', 'both calls count against the day');

-- Settle: the shape is checked before anything is written.
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', '[]'::jsonb, pg_temp.counts(1, 1), pg_temp.sections(array['what_they_do']), '[]'::jsonb)->>'outcome',
  'invalid_request', 'a settlement with no run is an invalid request');
select is(private.settle_context_brain_build(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), 'done', null, null,
  null, null, null, pg_temp.c(900))->>'outcome', 'invalid_request', 'an unknown outcome is an invalid request');
select is(private.settle_context_brain_build(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), 'failed', 'provider_timeout',
  null, null, null, null, pg_temp.c(900))->>'outcome', 'invalid_request', 'a failure must say whether it can be retried');
select is(private.settle_context_brain_build(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), 'failed', 'prompt_unavailable',
  true, null, null, null, pg_temp.c(900))->>'outcome', 'invalid_request', 'a failure code a call cannot have is an invalid request');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), '{"proposed":1,"kept":1}'::jsonb,
  pg_temp.sections(array['what_they_do']), '[]'::jsonb)->>'outcome', 'invalid_request', 'counts must have exactly their five keys');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), pg_temp.counts(1, 1), null, null)->>'outcome',
  'invalid_request', 'kept items need their sections and items');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), pg_temp.counts(1, 0),
  pg_temp.sections(array['what_they_do']), '[]'::jsonb)->>'outcome', 'invalid_request', 'with nothing kept there are no sections or items');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), pg_temp.counts(1, 2),
  pg_temp.sections(array['what_they_do']), '[]'::jsonb)->>'outcome', 'invalid_request', 'it cannot keep more than it proposed');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', jsonb_build_array(pg_temp.run_failed(pg_temp.first_run(pg_temp.res('b21again')), 'provider_timeout')),
  pg_temp.counts(1, 1), pg_temp.sections(array['what_they_do']), '[]'::jsonb)->>'outcome', 'invalid_request',
  'a composition cannot rest on a failed call');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', jsonb_build_array(pg_temp.run_ok(pg_temp.first_run(pg_temp.res('b21again'))) || '{"extra":1}'::jsonb),
  pg_temp.counts(1, 0), null, null)->>'outcome', 'invalid_request', 'a run with a further key is an invalid request');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', jsonb_build_array(pg_temp.run_ok(pg_temp.first_run(pg_temp.res('b21again')), -1)),
  pg_temp.counts(1, 0), null, null)->>'outcome', 'invalid_request', 'a negative cost is an invalid request');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', jsonb_build_array(pg_temp.run_ok(pg_temp.first_run(pg_temp.res('b21again'))),
  pg_temp.run_ok(pg_temp.first_run(pg_temp.res('b21again')))), pg_temp.counts(1, 0), null, null)->>'outcome', 'invalid_request',
  'the same run twice is an invalid request');
select is(pg_temp.settle(pg_temp.bid(21), 'b-run', jsonb_build_array(pg_temp.run_ok(pg_temp.c(999))), pg_temp.counts(1, 0), null, null)->>'outcome',
  'not_found', 'a run that is not the build''s is not found');
select is(pg_temp.settle(pg_temp.c(999), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')), pg_temp.counts(1, 0), null, null)->>'outcome',
  'not_found', 'an unknown build is not found');
select is(pg_temp.run_count(pg_temp.bid(21), 'processing'), 1, 'none of those refusals settled the call');

-- The composition: four items rest on the facts and research the build was given.
select pg_temp.keep('s21', pg_temp.settle(pg_temp.bid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b21again')),
  pg_temp.counts(6, 4, 1, 1, 1), pg_temp.sections(array['what_they_do', 'customers_and_business_model', 'competitors', 'stage_and_funding']),
  jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Northwind sells freight software to carriers.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Northwind sells freight software to carriers.'),
      pg_temp.web_ev(2, 'https://news.example.com/northwind', 'Northwind profile', 'news.example.com'))),
    pg_temp.item('customers_and_business_model', 1, 'Customers include regional carriers and brokers.', 2,
      jsonb_build_array(pg_temp.seg_ev(1, 2, 1, 'Customers include regional carriers and brokers.'))),
    pg_temp.item('competitors', 1, 'Northwind competes with Contoso Freight.', 3,
      jsonb_build_array(pg_temp.web_ev(1, 'https://example.org/contoso', 'Contoso Freight', 'example.org'))),
    pg_temp.item('stage_and_funding', 1, 'Northwind closed a Series C in March 2026.', 4,
      jsonb_build_array(pg_temp.seg_ev(1, 1, 1, 'Northwind closed its Series C in March 2026.'))))));
select is(pg_temp.keys_of(pg_temp.res('s21')), array['outcome', 'versionId', 'versionNumber'], 'a published answer carries the version and its number');
select is(pg_temp.res('s21') ->> 'outcome' || ':' || (pg_temp.res('s21') ->> 'versionNumber'), 'published:1', 'the first composition is version 1');
select is(pg_temp.bstate(pg_temp.bid(21)), 'published:-:4:extraction_finished:false', 'the build is published with the fence cleared');
select is(pg_temp.bcounts(pg_temp.bid(21)), '2/3/4/0/6/4/1/1/1', 'its counts are the call count and what the model proposed, kept, dropped and refused');
select is(pg_temp.live(21), '1:4:composed:published', 'the version is live, has four items and names the build that made it');
select is(pg_temp.res('s21') ->> 'versionId', pg_temp.live_id(21)::text, 'the answer names the live version');
select is(pg_temp.brain_state(21), '1:' || (pg_temp.res('s21') ->> 'versionId'), 'the Brain moved to it and its lock version with it');
select is(pg_temp.live_evidence(21, 'context_segment') || ':' || pg_temp.live_evidence(21, 'web_source'), '3:2',
  'the evidence rows are the quotes and the web sources the items cite');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b21again'))), 'succeeded:-:calculated:1234:100',
  'the call is settled and priced');
select is(pg_temp.run_output(pg_temp.first_run(pg_temp.res('b21again'))), pg_temp.counts(6, 4, 1, 1, 1), 'the run''s output holds the build''s counts only');
select is(pg_temp.run_count(pg_temp.bid(21), 'processing'), 0, 'no call is left open');

-- The unchanged shortcut: nothing the build reads differs from the build that published the live
-- version, so no call is made.
reset role;
set local role provena_migrator;
select pg_temp.mkremoved(4, n) from pg_catalog.generate_series(403, 420) as n;
reset role;
set local role provena_worker;
select pg_temp.keep('t2', pg_temp.trig(21, 'item_removed', pg_temp.c(104), pg_temp.c(403)));
select is(pg_temp.res('t2')->>'outcome', 'queued', 'a trigger after the publish queues a new build');
select is(pg_temp.claim((pg_temp.res('t2')->>'buildId')::uuid)->>'outcome', 'claimed', 'and a run claims it');
select pg_temp.keep('b2', pg_temp.begin_b((pg_temp.res('t2')->>'buildId')::uuid));
select is(pg_temp.keys_of(pg_temp.res('b2')), array['outcome', 'versionId', 'versionNumber'], 'an unchanged answer carries the version and its number');
select is(pg_temp.res('b2')->>'outcome' || ':' || (pg_temp.res('b2')->>'versionNumber'), 'unchanged:1', 'the input equals the one that made the live version');
select is(pg_temp.res('b2')->>'versionId', pg_temp.live_id(21)::text, 'and the answer names the live version');
select is(pg_temp.bstate((pg_temp.res('t2')->>'buildId')::uuid), 'unchanged:-:1:item_removed:false', 'the build ended unchanged');
select is(pg_temp.run_count((pg_temp.res('t2')->>'buildId')::uuid) || ':' || pg_temp.calls(21), '0:2:true', 'no call was written or counted');
select is(pg_temp.input_item_numbers((pg_temp.res('t2')->>'buildId')::uuid), array[1, 2], 'it still recorded what it read');
select is(pg_temp.version_count(21), 1, 'and no version was written');

-- The Member door: refusals write nothing, a request queues a build with its compose event.
reset role;
set local role provena_web;
select is(private.request_context_brain_build(pg_temp.c(12), pg_temp.c(2), pg_temp.c(21), null, pg_temp.c(900))->>'outcome',
  'actor_forbidden', 'a revoked Member is refused');
select is(private.request_context_brain_build(pg_temp.c(11), pg_temp.c(2), pg_temp.c(21), null, pg_temp.c(900))->>'outcome',
  'actor_forbidden', 'a Member with another Member''s identity is refused');
select is(private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), null, null, pg_temp.c(900))->>'outcome',
  'invalid_request', 'a missing Company is an invalid request');
select is(private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null)->>'outcome',
  'invalid_request', 'a missing correlation id is an invalid request');
select is(private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), pg_temp.c(999), pg_temp.c(900))->>'outcome',
  'not_found', 'a Role that is not one of the Company''s is not found');
select is(private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(999), null, pg_temp.c(900))->>'outcome',
  'not_found', 'an unknown Company is not found');
select is(private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(23), null, pg_temp.c(900))->>'outcome',
  'company_archived', 'an archived Company is refused');
select is(pg_temp.audit_count('context_brain.build_requested') || ':' || pg_temp.event_count('provena/context-brain.compose.requested.v1'), '0:0',
  'the refusals wrote no audit row and no event');
select pg_temp.keep('m3', private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, pg_temp.c(900)));
select is(pg_temp.keys_of(pg_temp.res('m3')), array['buildId', 'outboxEventId', 'outcome'], 'a queued answer carries the build and its event');
select is(pg_temp.res('m3')->>'outcome', 'queued', 'a Member''s request queues a build');
select is(pg_temp.bstate((pg_temp.res('m3')->>'buildId')::uuid), 'queued:-:1:member_request:false', 'with the reason member_request');
select is(pg_temp.audit_count('context_brain.build_requested') || ':' || pg_temp.event_count('provena/context-brain.compose.requested.v1'), '1:1',
  'one audit row and one compose event were written');
reset role;
select is((select audit_row.after_json::text from app.audit_events as audit_row where audit_row.action = 'context_brain.build_requested'),
  pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'roleId', null, 'outcome', 'queued')::text,
  'the audit row holds ids and the outcome');
select is((select event_row.payload_json ->> 'recordId' || ':' || (event_row.payload_json ->> 'outboxEventId') = event_row.aggregate_id::text || ':' || event_row.id::text
    and pg_catalog.array_agg(k order by k collate pg_catalog."C") = array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion']
  from app.outbox_events as event_row cross join pg_catalog.jsonb_object_keys(event_row.payload_json) as k
  where event_row.event_type = 'provena/context-brain.compose.requested.v1' group by event_row.id),
  true, 'the compose event is the registered ids-only envelope of the build');
select is((select build_row.driver_outbox_event_id::text from app.context_brain_builds as build_row where build_row.id = (pg_temp.res('m3')->>'buildId')::uuid),
  pg_temp.res('m3')->>'outboxEventId', 'and it drives the build');
set local role provena_web;
select is(private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, pg_temp.c(900))->>'outcome', 'coalesced',
  'a second request joins the queued build');
select is(pg_temp.bcount(21) || ':' || pg_temp.event_count('provena/context-brain.compose.requested.v1') || ':' || pg_temp.audit_count('context_brain.build_requested'), '3:1:2',
  'it wrote an audit row and no second event or build');
reset role;
set local role provena_worker;
select is(pg_temp.trig(21, 'compose_requested', (pg_temp.res('m3')->>'buildId')::uuid, (pg_temp.res('m3')->>'outboxEventId')::uuid),
  jsonb_build_object('outcome', 'queued', 'buildId', pg_temp.res('m3')->>'buildId'), 'the compose event of a queued build answers queued');
select is(pg_temp.trig(21, 'compose_requested', (pg_temp.res('m3')->>'buildId')::uuid, pg_temp.bevent(1))->>'outcome', 'not_found',
  'a compose request must be the build''s own event');

-- A rebuild a Member asked for is composed even though nothing changed, and the store answers unchanged.
select is(pg_temp.claim((pg_temp.res('m3')->>'buildId')::uuid)->>'outcome', 'claimed', 'the Member''s build is claimed');
select pg_temp.keep('b3', pg_temp.begin_b((pg_temp.res('m3')->>'buildId')::uuid));
select is(pg_temp.res('b3')->>'outcome', 'begun', 'a Member''s request skips the unchanged shortcut');
select is(pg_temp.res('b3') #>> '{previousVersion,versionNumber}', '1', 'it reads the live version');
select pg_temp.keep('s3', pg_temp.settle((pg_temp.res('m3')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b3')),
  pg_temp.counts(4, 4), pg_temp.sections(array['what_they_do', 'customers_and_business_model', 'competitors', 'stage_and_funding']),
  jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Northwind sells freight software to carriers.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Northwind sells freight software to carriers.'),
      pg_temp.web_ev(2, 'https://news.example.com/northwind', 'Northwind profile', 'news.example.com'))),
    pg_temp.item('customers_and_business_model', 1, 'Customers include regional carriers and brokers.', 2,
      jsonb_build_array(pg_temp.seg_ev(1, 2, 1, 'Customers include regional carriers and brokers.'))),
    pg_temp.item('competitors', 1, 'Northwind competes with Contoso Freight.', 3,
      jsonb_build_array(pg_temp.web_ev(1, 'https://example.org/contoso', 'Contoso Freight', 'example.org'))),
    pg_temp.item('stage_and_funding', 1, 'Northwind closed a Series C in March 2026.', 4,
      jsonb_build_array(pg_temp.seg_ev(1, 1, 1, 'Northwind closed its Series C in March 2026.'))))));
select is(pg_temp.res('s3')->>'outcome' || ':' || (pg_temp.res('s3')->>'versionNumber'), 'unchanged:1', 'the store found the content equal to the live version');
select is(pg_temp.bstate((pg_temp.res('m3')->>'buildId')::uuid), 'unchanged:-:2:member_request:false', 'the build ended unchanged and no version was written');
select is(pg_temp.version_count(21) || ':' || pg_temp.live(21), '1:1:4:composed:published', 'the live version is still the first');
reset role;
select is((select build_row.version_id::text from app.context_brain_builds as build_row where build_row.id = (pg_temp.res('m3')->>'buildId')::uuid),
  pg_temp.live_id(21)::text, 'the build names the live version');
set local role provena_worker;

-- Member content survives: a Member's own item and a pinned item are carried into the next version as
-- they are, whatever the model proposes.
reset role;
set local role provena_migrator;
select pg_temp.keep('member_edit', private.store_context_brain_version(pg_temp.c(21), null, pg_temp.live_lock(21), 'member_edit',
  null, null, null, pg_temp.c(11), null,
  pg_temp.sections(array['what_they_do', 'customers_and_business_model', 'competitors', 'stage_and_funding', 'founders_and_team']),
  jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Northwind sells freight software to carriers.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Northwind sells freight software to carriers.'),
      pg_temp.web_ev(2, 'https://news.example.com/northwind', 'Northwind profile', 'news.example.com'))),
    pg_temp.item('customers_and_business_model', 1, 'Customers include regional carriers and brokers.', 2,
      jsonb_build_array(pg_temp.seg_ev(1, 2, 1, 'Customers include regional carriers and brokers.'))),
    pg_temp.pinned(pg_temp.item('competitors', 1, 'Northwind competes with Contoso Freight.', 3,
      jsonb_build_array(pg_temp.web_ev(1, 'https://example.org/contoso', 'Contoso Freight', 'example.org')))),
    pg_temp.item('stage_and_funding', 1, 'Northwind closed a Series C in March 2026.', 4,
      jsonb_build_array(pg_temp.seg_ev(1, 1, 1, 'Northwind closed its Series C in March 2026.'))),
    pg_temp.member_item('founders_and_team', 1, 'The founders previously ran a haulage firm.', 5)),
  pg_temp.c(900)));
reset role;
select is(pg_temp.res('member_edit')->>'outcome' || ':' || (pg_temp.res('member_edit')->>'versionNumber'), 'published:2',
  'a Member edit made version 2, with one pinned item and one Member item');
set local role provena_worker;
select pg_temp.keep('x8', pg_temp.extract(8, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'growth_and_momentum', 'Northwind opened a Lisbon office last spring.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Northwind opened a Lisbon office last spring.'))))));
select pg_temp.keep('t4', pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(8), pg_temp.bevent(8)));
select is(pg_temp.res('t4')->>'outcome', 'queued', 'the new extraction queues a build');
select is(pg_temp.claim((pg_temp.res('t4')->>'buildId')::uuid)->>'outcome', 'claimed', 'a run claims it');
select pg_temp.keep('b4', pg_temp.begin_b((pg_temp.res('t4')->>'buildId')::uuid));
select is(pg_temp.res('b4')->>'outcome' || ':' || (pg_temp.res('b4')->>'lockVersion'), 'begun:' || pg_temp.live_lock(21)::text,
  'it begins against the Brain as the Member edit left it');
select is(pg_temp.res('b4') #>> '{previousVersion,versionNumber}' || ':' || (pg_temp.res('b4') #>> '{previousVersion,source}') || ':'
  || jsonb_array_length(pg_temp.res('b4') #> '{previousVersion,items}'), '2:member_edit:5', 'it reads version 2 with its five items');
select is(pg_temp.bcounts((pg_temp.res('t4')->>'buildId')::uuid), '1/4/4/2/0/0/0/0/0', 'it counts four facts, four research items and two carried items');
select is(pg_temp.input_item_numbers((pg_temp.res('t4')->>'buildId')::uuid), array[1, 2, 8], 'and records the three items whose facts it read');
select is(jsonb_array_length(pg_temp.res('b4') -> 'segments'), 4, 'the segments are those the four facts cite');
select pg_temp.keep('s4', pg_temp.settle((pg_temp.res('t4')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b4')),
  pg_temp.counts(4, 4, 0, 0, 0),
  pg_temp.sections(array['what_they_do', 'customers_and_business_model', 'competitors', 'stage_and_funding', 'founders_and_team', 'growth_and_momentum']),
  jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Northwind sells freight software to carriers.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Northwind sells freight software to carriers.'),
      pg_temp.web_ev(2, 'https://news.example.com/northwind', 'Northwind profile', 'news.example.com'))),
    pg_temp.item('customers_and_business_model', 1, 'Customers include regional carriers and brokers.', 2,
      jsonb_build_array(pg_temp.seg_ev(1, 2, 1, 'Customers include regional carriers and brokers.'))),
    pg_temp.pinned(pg_temp.item('competitors', 1, 'Northwind competes with Contoso Freight.', 3,
      jsonb_build_array(pg_temp.web_ev(1, 'https://example.org/contoso', 'Contoso Freight', 'example.org')))),
    pg_temp.item('stage_and_funding', 1, 'Northwind closed a Series C in March 2026.', 4,
      jsonb_build_array(pg_temp.seg_ev(1, 1, 1, 'Northwind closed its Series C in March 2026.'))),
    pg_temp.member_item('founders_and_team', 1, 'The founders previously ran a haulage firm.', 5),
    pg_temp.item('growth_and_momentum', 1, 'Northwind opened a Lisbon office last spring.', 6,
      jsonb_build_array(pg_temp.seg_ev(1, 8, 1, 'Northwind opened a Lisbon office last spring.'))))));
select is(pg_temp.res('s4')->>'outcome' || ':' || (pg_temp.res('s4')->>'versionNumber'), 'published:3', 'the build published version 3');
select is(pg_temp.live(21), '3:6:composed:published', 'it has six items and names the build');
select is(pg_temp.live_replaces(21), '2>3', 'it replaces the Member edit');
select is(pg_temp.live_flags(21),
  array['competitors#1:composed:true', 'customers_and_business_model#1:composed:false', 'founders_and_team#1:member:false',
    'growth_and_momentum#1:composed:false', 'stage_and_funding#1:composed:false', 'what_they_do#1:composed:false'],
  'the Member item and the pinned item came through with their origin and pin');
select is((pg_temp.live_texts(21))[3], 'founders_and_team#1=The founders previously ran a haulage firm.', 'the Member''s wording is unchanged');
select is((pg_temp.live_keys(21))[1] || (pg_temp.live_keys(21))[3], pg_catalog.lpad('3', 32, '0') || pg_catalog.lpad('5', 32, '0'),
  'and so are their stable keys');

-- Supersession: a build that finds a newer one queued ends superseded, until three in a row did.
reset role;
set local role provena_web;
select pg_temp.keep('m5', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m5')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 5 is claimed');
select pg_temp.keep('b5', pg_temp.begin_b((pg_temp.res('m5')->>'buildId')::uuid));
select is(pg_temp.res('b5')->>'outcome', 'begun', 'and begun');
reset role;
set local role provena_web;
select pg_temp.keep('m6', pg_temp.request());
select is(pg_temp.res('m6')->>'outcome', 'queued', 'a request while a build composes queues the next one');
reset role;
set local role provena_worker;
select pg_temp.keep('s5', pg_temp.settle_v3((pg_temp.res('m5')->>'buildId')::uuid, pg_temp.res('b5')));
select is(pg_temp.res('s5'), '{"outcome":"superseded"}'::jsonb, 'the composing build ends superseded');
select is(pg_temp.bstate((pg_temp.res('m5')->>'buildId')::uuid), 'superseded:-:1:member_request:false', 'with its fence cleared');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b5'))), 'succeeded:-:calculated:1234:100', 'its call was still settled and priced');
select is(pg_temp.version_count(21) || ':' || pg_temp.live(21), '3:3:6:composed:published', 'and the live version did not move');
select is(pg_temp.bstatus_count(21, 'queued'), 1, 'the newer build is still queued');

select is(pg_temp.claim((pg_temp.res('m6')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 6 is claimed');
select pg_temp.keep('b6', pg_temp.begin_b((pg_temp.res('m6')->>'buildId')::uuid));
reset role;
set local role provena_web;
select pg_temp.keep('m7', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.settle_v3((pg_temp.res('m6')->>'buildId')::uuid, pg_temp.res('b6')), '{"outcome":"superseded"}'::jsonb, 'build 6 is superseded by build 7');
select is(pg_temp.claim((pg_temp.res('m7')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 7 is claimed');
select pg_temp.keep('b7', pg_temp.begin_b((pg_temp.res('m7')->>'buildId')::uuid));
reset role;
set local role provena_web;
select pg_temp.keep('m8', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.settle_v3((pg_temp.res('m7')->>'buildId')::uuid, pg_temp.res('b7')), '{"outcome":"superseded"}'::jsonb,
  'build 7 is superseded: only two of the builds before it were');
select is(pg_temp.claim((pg_temp.res('m8')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 8 is claimed');
select pg_temp.keep('b8', pg_temp.begin_b((pg_temp.res('m8')->>'buildId')::uuid));
reset role;
set local role provena_web;
select pg_temp.keep('m9', pg_temp.request());
reset role;
set local role provena_worker;
select pg_temp.keep('s8', pg_temp.settle_v3((pg_temp.res('m8')->>'buildId')::uuid, pg_temp.res('b8')));
select is(pg_temp.res('s8')->>'outcome', 'unchanged', 'build 8 is not superseded after three in a row, so it is settled by the store');
select is(pg_temp.bstate((pg_temp.res('m8')->>'buildId')::uuid), 'unchanged:-:1:member_request:false', 'and ends unchanged');
select is(pg_temp.bstatus_count(21, 'superseded'), 3, 'three builds were superseded');
select is(pg_temp.bstatus_count(21, 'queued'), 1, 'and the newest is still queued');

-- A Brain that moved since the build read answers stale: the build ends superseded and a new one is queued.
select is(pg_temp.claim((pg_temp.res('m9')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 9 is claimed');
select pg_temp.keep('b9', pg_temp.begin_b((pg_temp.res('m9')->>'buildId')::uuid));
reset role;
set local role provena_migrator;
select pg_temp.keep('edit2', private.store_context_brain_version(pg_temp.c(21), null, pg_temp.live_lock(21), 'member_edit',
  null, null, null, pg_temp.c(11), null, pg_temp.v3_sections(),
  pg_temp.v3_items() || jsonb_build_array(pg_temp.member_item('founders_and_team', 2, 'A second note a Member wrote.', 7)),
  pg_temp.c(900)));
reset role;
select is(pg_temp.res('edit2')->>'versionNumber', '4', 'a Member edit made version 4 after build 9 read');
set local role provena_worker;
select pg_temp.keep('s9', pg_temp.settle_v3((pg_temp.res('m9')->>'buildId')::uuid, pg_temp.res('b9')));
select is(pg_temp.res('s9'), '{"outcome":"superseded"}'::jsonb, 'the publish found the Brain moved and the build ended superseded');
select is(pg_temp.bstate((pg_temp.res('m9')->>'buildId')::uuid), 'superseded:-:1:member_request:false', 'that is recorded');
select is(pg_temp.bstatus_count(21, 'queued'), 1, 'and one new build was queued');
select is(pg_temp.live(21), '4:7:member_edit:no-build', 'the Member''s version is live');
select is(pg_temp.bstate(pg_temp.latest_build(21)), 'queued:-:1:member_request:false', 'the new build has the reason of the old one');

-- An item removed since the read: the quote no longer resolves, so the build is superseded and read again.
select is(pg_temp.claim(pg_temp.latest_build(21))->>'outcome', 'claimed', 'the new build is claimed');
select pg_temp.keep('b10', pg_temp.begin_b(pg_temp.latest_build(21)));
select pg_temp.keep('s10', pg_temp.settle(pg_temp.latest_build(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b10')), pg_temp.counts(1, 1),
  pg_temp.sections(array['what_they_do']), jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Northwind sells freight software to partners.', 1,
      jsonb_build_array(pg_temp.seg_ev(1, 1, 2, 'Northwind sells freight software to partners.'))))));
select is(pg_temp.res('s10'), '{"outcome":"superseded"}'::jsonb, 'a quote that does not resolve ends the build superseded');
select is(pg_temp.bstatus_count(21, 'queued'), 1, 'and queues the next one');
select is(pg_temp.live(21), '4:7:member_edit:no-build', 'the live version stayed');

-- Refused content is not published.
select is(pg_temp.claim(pg_temp.latest_build(21))->>'outcome', 'claimed', 'that build is claimed');
select pg_temp.keep('b11', pg_temp.begin_b(pg_temp.latest_build(21)));
select pg_temp.keep('s11', pg_temp.settle(pg_temp.latest_build(21), 'b-run', pg_temp.ok_runs(pg_temp.res('b11')), pg_temp.counts(1, 1),
  pg_temp.sections(array['what_they_do']), jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Contact the founders at ceo@example.test for details.', 1,
      jsonb_build_array(pg_temp.seg_ev(1, 1, 2, 'Northwind sells freight software to carriers.'))))));
select is(pg_temp.res('s11'), '{"outcome":"failed","errorCode":"version_refused"}'::jsonb, 'text with an email address is refused by the store');
select is(pg_temp.bstate(pg_temp.latest_build(21)), 'failed:version_refused:1:member_request:false', 'the build failed as version_refused');
select is(pg_temp.live(21), '4:7:member_edit:no-build', 'and the live version stayed');

-- Failures: nothing grounded, a call that failed, a settlement by a run that lost the build, the
-- failure handler, the cap on begins and the daily ceiling.
reset role;
set local role provena_migrator;
create function pg_temp.call_total(p_company integer) returns integer language sql stable security definer as $fn$
  select coalesce((select counter_row.call_count from app.context_brain_composition_daily_counters as counter_row
    where counter_row.company_id = pg_temp.c(p_company)), 0);
$fn$;
create function pg_temp.event_of(p_build uuid) returns uuid language sql stable security definer as $fn$
  select build_row.driver_outbox_event_id from app.context_brain_builds as build_row where build_row.id = p_build;
$fn$;
grant execute on function pg_temp.call_total(integer), pg_temp.event_of(uuid) to public;
reset role;
set local role provena_web;
select pg_temp.keep('m12', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m12')->>'buildId')::uuid)->>'outcome', 'claimed', 'the next build is claimed');
select pg_temp.keep('b12', pg_temp.begin_b((pg_temp.res('m12')->>'buildId')::uuid));
select is(pg_temp.bcounts((pg_temp.res('m12')->>'buildId')::uuid), '1/4/4/3/0/0/0/0/0', 'it reads four facts and three carried items from the Member''s version');
select is(pg_temp.settle((pg_temp.res('m12')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b12')), pg_temp.counts(2, 0, 2),
  null, null), '{"outcome":"failed","errorCode":"no_grounded_items"}'::jsonb, 'a composition with nothing kept ends the build failed');
select is(pg_temp.bstate((pg_temp.res('m12')->>'buildId')::uuid) || ':' || pg_temp.bcounts((pg_temp.res('m12')->>'buildId')::uuid),
  'failed:no_grounded_items:1:member_request:false:1/4/4/3/2/0/2/0/0', 'with the counts stored and the live version left in place');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b12'))), 'succeeded:-:calculated:1234:100', 'the call that worked was still priced');

reset role;
set local role provena_web;
select pg_temp.keep('m13', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m13')->>'buildId')::uuid)->>'outcome', 'claimed', 'a build whose call fails is claimed');
select pg_temp.keep('b13a', pg_temp.begin_b((pg_temp.res('m13')->>'buildId')::uuid));
select is(pg_temp.settle_failed((pg_temp.res('m13')->>'buildId')::uuid, 'b-run',
  jsonb_build_array(pg_temp.run_failed(pg_temp.first_run(pg_temp.res('b13a')), 'provider_timeout')), 'provider_timeout', true),
  '{"outcome":"retry"}'::jsonb, 'a failure that can be retried keeps the build composing');
select is(pg_temp.bstate((pg_temp.res('m13')->>'buildId')::uuid), 'composing:-:1:member_request:true', 'it is still composing under the run');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b13a'))), 'failed:provider_timeout:unknown:-:0', 'the failed call is recorded with an unknown cost');
select pg_temp.keep('b13b', pg_temp.begin_b((pg_temp.res('m13')->>'buildId')::uuid));
select is(pg_temp.res('b13b')->>'outcome', 'begun', 'the retried step begins again');
select is(pg_temp.settle_failed((pg_temp.res('m13')->>'buildId')::uuid, 'b-run',
  jsonb_build_array(pg_temp.run_failed(pg_temp.first_run(pg_temp.res('b13b')), 'provider_refused')), 'provider_refused', false),
  '{"outcome":"failed","errorCode":"provider_refused"}'::jsonb, 'a failure that cannot be retried ends the build');
select is(pg_temp.bstate((pg_temp.res('m13')->>'buildId')::uuid), 'failed:provider_refused:1:member_request:false', 'with its error code');
select is(pg_temp.live(21), '4:7:member_edit:no-build', 'the live version never moved');

-- A run that lost the build is fenced out, and its call is still priced.
reset role;
set local role provena_web;
select pg_temp.keep('m14', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m14')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 14 is claimed');
select pg_temp.keep('b14', pg_temp.begin_b((pg_temp.res('m14')->>'buildId')::uuid));
select is(pg_temp.settle_v3((pg_temp.res('m14')->>'buildId')::uuid, pg_temp.res('b14'), 'b-other'), '{"outcome":"stale"}'::jsonb,
  'a settlement by another run is stale');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b14'))), 'succeeded:-:calculated:1234:100', 'but its call was settled and priced');
select is(pg_temp.bstate((pg_temp.res('m14')->>'buildId')::uuid), 'composing:-:1:member_request:true', 'and the build is untouched');

-- The failure handler: by the run that holds the build, or by the event that drives it.
select is(private.dead_letter_context_brain_build(null, 'b-run'), '{"outcome":"invalid_request"}'::jsonb, 'a missing event is an invalid request');
select is(private.dead_letter_context_brain_build(pg_temp.c(777), null)->>'outcome', 'invalid_request', 'a missing run is an invalid request');
select is(private.dead_letter_context_brain_build(pg_temp.c(777), ' b-run')->>'outcome', 'invalid_request', 'a run id with a leading space is an invalid request');
select is(private.dead_letter_context_brain_build(pg_temp.c(777), 'unknown-run')->>'outcome', 'not_eligible', 'an event and a run that match no build are not eligible');
select is(private.dead_letter_context_brain_build(pg_temp.c(777), 'b-run'),
  jsonb_build_object('outcome', 'dead_lettered', 'buildId', pg_temp.res('m14')->>'buildId'), 'the build the run holds is dead-lettered');
select is(pg_temp.bstate((pg_temp.res('m14')->>'buildId')::uuid), 'failed:automatic_retries_exhausted:1:member_request:false',
  'it failed with automatic_retries_exhausted');
reset role;
set local role provena_web;
select pg_temp.keep('m15', pg_temp.request());
reset role;
set local role provena_worker;
select is(private.dead_letter_context_brain_build(pg_temp.event_of((pg_temp.res('m15')->>'buildId')::uuid), 'run-that-never-claimed'),
  jsonb_build_object('outcome', 'dead_lettered', 'buildId', pg_temp.res('m15')->>'buildId'), 'a queued build the failed event drives is dead-lettered');
select is(private.dead_letter_context_brain_build(pg_temp.event_of((pg_temp.res('m15')->>'buildId')::uuid), 'run-that-never-claimed')->>'outcome',
  'replayed', 'asking again is a replay');
reset role;
set local role provena_web;
select pg_temp.keep('m16', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m16')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 16 is claimed');
select is(private.dead_letter_context_brain_build(pg_temp.event_of((pg_temp.res('m16')->>'buildId')::uuid), 'another-run')->>'outcome',
  'not_eligible', 'a build another run holds is not eligible');
select is(pg_temp.bstate((pg_temp.res('m16')->>'buildId')::uuid), 'composing:-:1:member_request:true', 'and is left alone');

-- A build begins at most four times.
select pg_temp.keep('calls17', pg_catalog.to_jsonb(pg_temp.call_total(21)));
select is(pg_temp.begin_b((pg_temp.res('m16')->>'buildId')::uuid)->>'outcome', 'begun', 'begin 1');
select is(pg_temp.begin_b((pg_temp.res('m16')->>'buildId')::uuid)->>'outcome', 'begun', 'begin 2');
select is(pg_temp.begin_b((pg_temp.res('m16')->>'buildId')::uuid)->>'outcome', 'begun', 'begin 3');
select is(pg_temp.begin_b((pg_temp.res('m16')->>'buildId')::uuid)->>'outcome', 'begun', 'begin 4');
select is(pg_temp.begin_b((pg_temp.res('m16')->>'buildId')::uuid), '{"outcome":"failed","errorCode":"compose_attempts_exhausted"}'::jsonb,
  'a fifth begin ends the build');
select is(pg_temp.call_total(21) - (pg_temp.res('calls17') #>> '{}')::integer, 4, 'and only the four begins were counted');
select is(pg_temp.run_count((pg_temp.res('m16')->>'buildId')::uuid, 'cancelled') || ':' || pg_temp.run_count((pg_temp.res('m16')->>'buildId')::uuid, 'processing'),
  '4:0', 'the last call that never settled was cancelled with the build');

-- The daily ceiling is 40 calls a Company and starts over on the next UTC day.
reset role;
select pg_temp.set_counter(21, 'call_count = 40, updated_at = pg_catalog.now()');
set local role provena_web;
select pg_temp.keep('m18', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m18')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 18 is claimed');
select is(pg_temp.begin_b((pg_temp.res('m18')->>'buildId')::uuid), '{"outcome":"failed","errorCode":"spend_ceiling_reached"}'::jsonb,
  'a Company at its ceiling is refused');
select is(pg_temp.calls(21) || ':' || pg_temp.run_count((pg_temp.res('m18')->>'buildId')::uuid), '40:true:0', 'no call was counted or written');
reset role;
select pg_temp.set_counter(21, $set$day_started_on = pg_catalog.timezone('UTC', pg_catalog.now())::date - 1$set$);
set local role provena_web;
select pg_temp.keep('m19', pg_temp.request());
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m19')->>'buildId')::uuid)->>'outcome', 'claimed', 'build 19 is claimed');
select is(pg_temp.begin_b((pg_temp.res('m19')->>'buildId')::uuid)->>'outcome', 'begun', 'an older day counts from zero');
select is(pg_temp.calls(21), '1:true', 'and the counter is on today with one call');
select is(pg_temp.settle_failed((pg_temp.res('m19')->>'buildId')::uuid, 'b-run',
  jsonb_build_array(pg_temp.run_failed((select (run_entry ->> 'aiRunId')::uuid from pg_catalog.jsonb_array_elements(
    private.begin_context_brain_composition((pg_temp.res('m19')->>'buildId')::uuid, 'b-run') -> 'runs') as run_entry limit 1),
    'provider_unavailable')), 'provider_unavailable', false)->>'outcome', 'failed', 'build 19 ends with a provider failure');

-- A Company with client facts and no research is composed from the facts alone.
select pg_temp.keep('t6', pg_temp.trig(22, 'extraction_finished', pg_temp.xrecord(6), pg_temp.bevent(6)));
select is(pg_temp.res('t6')->>'outcome', 'queued', 'Beta''s extraction queues a build');
select is(pg_temp.claim((pg_temp.res('t6')->>'buildId')::uuid)->>'outcome', 'claimed', 'a run claims it');
select pg_temp.keep('b6a', pg_temp.begin_b((pg_temp.res('t6')->>'buildId')::uuid));
select is(pg_temp.res('b6a')->>'outcome' || ':' || jsonb_array_length(pg_temp.res('b6a')->'facts') || ':' || jsonb_array_length(pg_temp.res('b6a')->'webItems'),
  'begun:1:0', 'it has one fact and no research');
select is(pg_temp.res('b6a') #>> '{previousVersion}', null, 'and no previous version');
select pg_temp.keep('s6a', pg_temp.settle((pg_temp.res('t6')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b6a')),
  pg_temp.counts(1, 1), pg_temp.sections(array['what_they_do']),
  jsonb_build_array(pg_temp.item('what_they_do', 1, 'Beta Freight moves cold-chain pallets by road.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 6, 1, 'Beta Freight moves cold-chain pallets by road.'))))));
select is(pg_temp.res('s6a')->>'outcome' || ':' || pg_temp.live(22), 'published:1:1:composed:published', 'a version is published from the facts alone');
select is(pg_temp.live_evidence(22, 'context_segment') || ':' || pg_temp.live_evidence(22, 'web_source'), '1:0', 'its one item cites a quote');

-- Another build of the Brain holds the claim until its lease lapses, and then loses it.
reset role;
set local role provena_web;
select pg_temp.keep('q1', pg_temp.request(22));
select pg_temp.keep('q2', pg_temp.request(22));
reset role;
set local role provena_worker;
select is(pg_temp.res('q2')->>'outcome', 'coalesced', 'a second request joins the queued build');
select is(pg_temp.claim((pg_temp.res('q1')->>'buildId')::uuid)->>'outcome', 'claimed', 'the first build is claimed');
reset role;
set local role provena_web;
select pg_temp.keep('q3', pg_temp.request(22));
reset role;
set local role provena_worker;
select is(pg_temp.res('q3')->>'outcome', 'queued', 'a request while it composes queues the next');
select pg_temp.keep('busy2', pg_temp.claim((pg_temp.res('q3')->>'buildId')::uuid, 'b-second'));
select is(pg_temp.keys_of(pg_temp.res('busy2')), array['outcome', 'retryAt'], 'the next build is told to wait for the lease');
select is(pg_temp.res('busy2')->>'outcome', 'busy', 'it is busy');
select is(pg_temp.bstate((pg_temp.res('q3')->>'buildId')::uuid), 'queued:-:1:member_request:false', 'and stays queued');
reset role;
select pg_temp.set_build((pg_temp.res('q1')->>'buildId')::uuid, $set$lease_expires_at = pg_catalog.now() - interval '1 minute'$set$);
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('q3')->>'buildId')::uuid, 'b-second')->>'outcome', 'claimed', 'once the lease lapsed the next build is claimed');
select is(pg_temp.bstate((pg_temp.res('q1')->>'buildId')::uuid), 'failed:lease_expired:2:member_request:false', 'and the build that lost it failed as lease_expired');

-- A Company with research and no client facts is composed from the research alone.
reset role;
set local role provena_web;
select pg_temp.keep('m24', pg_temp.request(24));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m24')->>'buildId')::uuid)->>'outcome', 'claimed', 'Delta''s build is claimed');
select pg_temp.keep('b24', pg_temp.begin_b((pg_temp.res('m24')->>'buildId')::uuid));
select is(pg_temp.res('b24')->>'outcome' || ':' || jsonb_array_length(pg_temp.res('b24')->'facts') || ':' || jsonb_array_length(pg_temp.res('b24')->'webItems'),
  'begun:0:1', 'it has no fact and one research item');
select is(pg_temp.bcounts((pg_temp.res('m24')->>'buildId')::uuid), '1/0/1/0/0/0/0/0/0', 'the counts say so');
select is(pg_temp.settle((pg_temp.res('m24')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b24')), pg_temp.counts(1, 1),
  pg_temp.sections(array['what_they_do']), jsonb_build_array(pg_temp.item('what_they_do', 1, 'Delta Freight brokers cold-chain capacity.', 1,
    jsonb_build_array(pg_temp.web_ev(1, 'https://example.com/delta', 'Delta profile', 'example.com')))))->>'outcome',
  'published', 'a version is published from the research alone');
select is(pg_temp.live(24) || ':' || pg_temp.live_evidence(24, 'web_source') || ':' || pg_temp.live_evidence(24, 'context_segment'),
  '1:1:composed:published:1:0', 'its item cites a web source');

-- No facts and no research: nothing is built and nothing is written.
reset role;
set local role provena_web;
select pg_temp.keep('m25', pg_temp.request(25));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m25')->>'buildId')::uuid)->>'outcome', 'claimed', 'Epsilon''s build is claimed');
select is(pg_temp.begin_b((pg_temp.res('m25')->>'buildId')::uuid), '{"outcome":"nothing_to_build"}'::jsonb, 'with nothing to read it ends nothing_to_build');
select is(pg_temp.bstate((pg_temp.res('m25')->>'buildId')::uuid) || ':' || pg_temp.run_count((pg_temp.res('m25')->>'buildId')::uuid) || ':' || coalesce(pg_temp.calls(25), 'no-counter'),
  'nothing_to_build:-:1:member_request:false:0:no-counter', 'no call was written or counted');
select is(pg_temp.brain_state(25) || ':' || pg_temp.version_count(25), '0:-:0', 'and no version was written');
reset role;
set local role provena_web;
select pg_temp.keep('m25b', pg_temp.request(25));
reset role;
select pg_temp.set_company(25, $set$status = 'archived', archived_at = pg_catalog.now()$set$);
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m25b')->>'buildId')::uuid)->>'outcome', 'company_unavailable', 'a build of a Company archived since it was queued is refused');
select is(pg_temp.bstate((pg_temp.res('m25b')->>'buildId')::uuid), 'failed:company_unavailable:1:member_request:false', 'and ends failed as company_unavailable');

-- Input that does not fit one call goes section by section; a section that fits no call fails.
reset role;
set local role provena_web;
select pg_temp.keep('m26', pg_temp.request(26));
select pg_temp.keep('m27', pg_temp.request(27));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m26')->>'buildId')::uuid)->>'outcome', 'claimed', 'Zeta''s build is claimed');
select pg_temp.keep('b26', pg_temp.begin_b((pg_temp.res('m26')->>'buildId')::uuid));
select is(pg_temp.res('b26')->>'path' || ':' || jsonb_array_length(pg_temp.res('b26')->'runs'), 'by_section:2', 'seventy long research items take one call per section');
select is((select pg_catalog.array_agg(run_entry ->> 'sectionKey' order by run_ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('b26')->'runs') with ordinality as run_entry(run_entry, run_ordinality)),
  array['what_they_do', 'customers_and_business_model'], 'for the two sections that have input');
select is(pg_temp.bcounts((pg_temp.res('m26')->>'buildId')::uuid) || ':' || pg_temp.calls(26), '2/0/70/0/0/0/0/0/0:2:true', 'both calls are counted');
select is((select pg_catalog.array_agg(pg_temp.manifest_keys((run_entry ->> 'aiRunId')::uuid) = array['buildId', 'factCount', 'previousVersionId', 'promptVersionId', 'researchVersionId', 'schemaVersion', 'sectionKey', 'webItemCount'])
  from pg_catalog.jsonb_array_elements(pg_temp.res('b26')->'runs') as run_entry), array[true, true], 'each call has the same ids-only manifest');
select pg_temp.keep('s26', pg_temp.settle((pg_temp.res('m26')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b26')), pg_temp.counts(2, 2),
  pg_temp.sections(array['what_they_do', 'customers_and_business_model']),
  jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Zeta item one.', 1, jsonb_build_array(pg_temp.web_ev(1, 'https://example.com/zeta/1', 'Zeta 1', 'example.com'))),
    pg_temp.item('customers_and_business_model', 1, 'Zeta item thirty-six.', 2,
      jsonb_build_array(pg_temp.web_ev(1, 'https://example.com/zeta/36', 'Zeta 36', 'example.com'))))));
select is(pg_temp.res('s26')->>'outcome' || ':' || pg_temp.live(26), 'published:1:2:composed:published', 'a version is published from two calls');
select is(pg_temp.run_count((pg_temp.res('m26')->>'buildId')::uuid, 'succeeded'), 2, 'both calls were settled');
reset role;
select is((select version_row.ai_run_id is null and build_row.ai_run_id is null
  from app.context_brain_builds as build_row join app.context_brain_versions as version_row on version_row.id = build_row.version_id
  where build_row.id = (pg_temp.res('m26')->>'buildId')::uuid), true, 'neither the build nor the version names one call when there were several');
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m27')->>'buildId')::uuid)->>'outcome', 'claimed', 'Eta''s build is claimed');
select is(pg_temp.begin_b((pg_temp.res('m27')->>'buildId')::uuid), '{"outcome":"failed","errorCode":"input_too_large"}'::jsonb,
  'seventy items in one section fit no call');
select is(pg_temp.run_count((pg_temp.res('m27')->>'buildId')::uuid) || ':' || coalesce(pg_temp.calls(27), 'no-counter'), '0:no-counter', 'so none was written or counted');

-- The sweep: it queues the Company Brain builds that are due, at most the limit in a pass, and wakes
-- the builds whose driver was lost. It queues Role Brains as well (supabase/tests/373), so the one Role these
-- cases hold is archived first and they keep counting Company Brains.
reset role;
set local role provena_migrator;
create function pg_temp.archive_role(p_role integer) returns void language plpgsql security definer as $fn$
begin
  update app.roles set status = 'archived'::app.role_status, archived_at = pg_catalog.now() where id = pg_temp.c(p_role);
end
$fn$;
grant execute on function pg_temp.archive_role(integer) to public;
select pg_temp.archive_role(51);
reset role;
create function pg_temp.mkcompany(p_n integer) returns void language sql as $fn$
  insert into app.companies(id, name, slug, time_zone, created_by_member_id)
  values (pg_temp.c(p_n), 'Sweep Company ' || p_n::text, 'sweep-company-' || p_n::text, 'UTC', pg_temp.c(11));
$fn$;
create function pg_temp.mkresearch(p_company integer, p_n integer) returns void language plpgsql as $fn$
begin
  insert into app.company_brains (id, company_id) values (pg_temp.c(5000 + p_n), pg_temp.c(p_company));
  insert into app.company_brain_versions(id, company_brain_id, version_number, source, schema_version, content_checksum,
    section_coverage_json, created_by_member_id)
  values (pg_temp.c(5100 + p_n), pg_temp.c(5000 + p_n), 1, 'human_edit', 3, pg_catalog.repeat('a', 64),
    pg_temp.manifest(array['what_they_do']), pg_temp.c(11));
  insert into app.company_brain_items(id, company_brain_version_id, section, display_text, ordinal, stable_key, origin_kind,
    created_by_member_id)
  values (pg_temp.c(5200 + p_n), pg_temp.c(5100 + p_n), 'what_they_do', 'Research line ' || p_n::text, 0, 'what_they_do:1',
    'web_researched', null);
  insert into app.company_brain_sources(id, company_brain_version_id, company_brain_item_id, url, title, publisher,
    retrieved_at, content_checksum)
  values (pg_temp.c(5300 + p_n), pg_temp.c(5100 + p_n), pg_temp.c(5200 + p_n), 'https://example.com/r/' || p_n::text,
    'Research ' || p_n::text, 'example.com', timestamptz '2026-11-01 00:00:00+00', pg_catalog.repeat('c', 64));
  update app.company_brains set current_version_id = pg_temp.c(5100 + p_n), lock_version = 1 where id = pg_temp.c(5000 + p_n);
end
$fn$;
set local role provena_migrator;
create function pg_temp.driver_is_compose(p_build uuid) returns boolean language sql stable security definer as $fn$
  select exists (select 1 from app.context_brain_builds as build_row
    join app.outbox_events as event_row on event_row.id = build_row.driver_outbox_event_id
    where build_row.id = p_build and event_row.event_type = 'provena/context-brain.compose.requested.v1'
      and event_row.payload_json ->> 'recordId' = build_row.id::text);
$fn$;
grant execute on function pg_temp.mkcompany(integer), pg_temp.mkresearch(integer, integer), pg_temp.driver_is_compose(uuid) to public;
set local role provena_migrator;
select pg_temp.mkcompany(31);
select pg_temp.mkcompany(35);
select pg_temp.mkresearch(31, 1);
select pg_temp.mkresearch(35, 2);
reset role;
set local role provena_worker;
select is(private.queue_due_context_brain_builds(null, pg_temp.c(900)), '{"outcome":"invalid_request"}'::jsonb, 'a missing limit is an invalid request');
select is(private.queue_due_context_brain_builds(0, pg_temp.c(900))->>'outcome', 'invalid_request', 'a limit of 0 is an invalid request');
select is(private.queue_due_context_brain_builds(26, pg_temp.c(900))->>'outcome', 'invalid_request', 'a limit of 26 is an invalid request');
select is(private.queue_due_context_brain_builds(25, null)->>'outcome', 'invalid_request', 'a missing correlation id is an invalid request');
select is(pg_temp.bcount(31) + pg_temp.bcount(35), 0, 'those refusals queued nothing');

select pg_temp.keep('sw1', pg_temp.sweep(1));
select is(pg_temp.keys_of(pg_temp.res('sw1')), array['expiredCount', 'hasMore', 'outcome', 'queuedCount', 'redispatchedCount'],
  'a sweep answers with counts and a flag, never an id');
select is(pg_temp.res('sw1'), '{"outcome":"queued","queuedCount":1,"redispatchedCount":0,"expiredCount":0,"hasMore":true}'::jsonb,
  'with a limit of one it queues one Company and says another is due');
select is(pg_temp.bcount(31) || ':' || pg_temp.bcount(35), '1:0', 'the Company with the lower id was queued first');
select is(pg_temp.bstate(pg_temp.latest_build(31)), 'queued:-:1:research_published:false', 'its reason is research_published');
select ok(pg_temp.driver_is_compose(pg_temp.latest_build(31)), 'and a compose event drives it');
select is(pg_temp.brain_state(31), '0:-', 'the sweep created its Brain with no version');
select pg_temp.keep('sw2', pg_temp.sweep());
select is(pg_temp.res('sw2'), '{"outcome":"queued","queuedCount":1,"redispatchedCount":0,"expiredCount":0,"hasMore":false}'::jsonb,
  'the next pass queues the other Company and has nothing more');
select is(pg_temp.bstate(pg_temp.latest_build(35)), 'queued:-:1:research_published:false', 'with the same reason');
select is(pg_temp.sweep(), '{"outcome":"queued","queuedCount":0,"redispatchedCount":0,"expiredCount":0,"hasMore":false}'::jsonb,
  'a Company with a queued build is not queued again');

-- A build whose driver was lost is woken with a new compose event; one of an archived Company ends.
select pg_temp.keep('driver_before', pg_catalog.to_jsonb(pg_temp.event_of(pg_temp.latest_build(31))));
select pg_temp.keep('events_before', pg_catalog.to_jsonb(pg_temp.event_count('provena/context-brain.compose.requested.v1')));
reset role;
select pg_temp.set_build(pg_temp.latest_build(31), $set$updated_at = pg_catalog.statement_timestamp() - interval '16 minutes'$set$);
select pg_temp.set_build(pg_temp.latest_build(35), $set$updated_at = pg_catalog.statement_timestamp() - interval '16 minutes'$set$);
select pg_temp.set_company(35, $set$status = 'archived', archived_at = pg_catalog.now()$set$);
set local role provena_worker;
select is(pg_temp.sweep(), '{"outcome":"queued","queuedCount":0,"redispatchedCount":1,"expiredCount":0,"hasMore":false}'::jsonb,
  'a queued build untouched for fifteen minutes is woken');
select isnt(pg_temp.event_of(pg_temp.latest_build(31))::text, pg_temp.res('driver_before') #>> '{}', 'its driver is a new event');
select ok(pg_temp.driver_is_compose(pg_temp.latest_build(31)), 'a compose event for the build');
select is(pg_temp.event_count('provena/context-brain.compose.requested.v1') - (pg_temp.res('events_before') #>> '{}')::integer, 1,
  'exactly one event was written');
select is(pg_temp.bstate(pg_temp.latest_build(31)), 'queued:-:1:research_published:false', 'the build is still queued');
select is(pg_temp.bstate(pg_temp.latest_build(35)), 'failed:company_unavailable:1:research_published:false', 'the build of the archived Company ended');
select is(pg_temp.trig(31, 'compose_requested', pg_temp.latest_build(31), pg_temp.event_of(pg_temp.latest_build(31))),
  jsonb_build_object('outcome', 'queued', 'buildId', pg_temp.latest_build(31)), 'the new event drives the build');
select is(pg_temp.trig(31, 'compose_requested', pg_temp.latest_build(31), (pg_temp.res('driver_before') #>> '{}')::uuid)->>'outcome', 'coalesced',
  'the replaced event, if it is delivered after all, only joins the build its newer event drives');

-- A Company with an extracted Company fact that no build has read is due, and so is one whose build
-- used an item that is gone.
reset role;
set local role provena_migrator;
select pg_temp.mkcompany(32);
select pg_temp.mkcompany(33);
select pg_temp.mkitem(9, pg_temp.c(32), null, array['Gamma Freight runs a depot in Lyon.']);
select pg_temp.mkitem(10, pg_temp.c(33), null, array['Harbor Freight leases forty trailers.']);
select pg_temp.mkevent(9);
select pg_temp.mkevent(10);
reset role;
set local role provena_worker;
select pg_temp.keep('x9', pg_temp.extract(9, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Gamma Freight runs a depot in Lyon.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Gamma Freight runs a depot in Lyon.'))))));
select pg_temp.keep('x10', pg_temp.extract(10, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Harbor Freight leases forty trailers.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Harbor Freight leases forty trailers.'))))));
select pg_temp.keep('sw3', pg_temp.sweep());
select is(pg_temp.res('sw3'), '{"outcome":"queued","queuedCount":2,"redispatchedCount":0,"expiredCount":0,"hasMore":false}'::jsonb,
  'both Companies with an unread fact are queued');
select is(pg_temp.bstate(pg_temp.latest_build(32)), 'queued:-:1:extraction_finished:false', 'with the reason extraction_finished');

-- Company 33's build runs to a published version, so it is no longer due.
select is(pg_temp.claim(pg_temp.latest_build(33))->>'outcome', 'claimed', 'the build is claimed');
select pg_temp.keep('b33', pg_temp.begin_b(pg_temp.latest_build(33)));
select is(pg_temp.settle(pg_temp.latest_build(33), 'b-run', pg_temp.ok_runs(pg_temp.res('b33')), pg_temp.counts(1, 1),
  pg_temp.sections(array['what_they_do']), jsonb_build_array(pg_temp.item('what_they_do', 1, 'Harbor Freight leases forty trailers.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 10, 1, 'Harbor Freight leases forty trailers.')))))->>'outcome', 'published',
  'it publishes');
select is(pg_temp.sweep()->>'queuedCount', '0', 'a Company whose build read every fact is not due');
reset role;
select pg_temp.redact(10);
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '1', 'once an item the build used is removed the Company is due again');
select is(pg_temp.bstate(pg_temp.latest_build(33)), 'queued:-:1:item_removed:false', 'with the reason item_removed');

-- Failed builds are not retried at once.
reset role;
set local role provena_migrator;
select pg_temp.mkcompany(34);
select pg_temp.mkresearch(34, 3);
reset role;
set local role provena_web;
select pg_temp.keep('f1', pg_temp.request(34));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('f1')->>'buildId')::uuid)->>'outcome', 'claimed', 'a build of Company 34 is claimed');
select pg_temp.keep('bf1', pg_temp.begin_b((pg_temp.res('f1')->>'buildId')::uuid));
select is(pg_temp.settle_failed((pg_temp.res('f1')->>'buildId')::uuid, 'b-run',
  jsonb_build_array(pg_temp.run_failed(pg_temp.first_run(pg_temp.res('bf1')), 'provider_unavailable')), 'provider_unavailable', false)->>'outcome',
  'failed', 'and fails');
select is(pg_temp.sweep()->>'queuedCount', '0', 'a Company whose build failed a moment ago is not queued again');
reset role;
select pg_temp.set_build((pg_temp.res('f1')->>'buildId')::uuid, $set$completed_at = pg_catalog.statement_timestamp() - interval '61 minutes'$set$);
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '1', 'after an hour it is queued again');
select is(pg_temp.bstate(pg_temp.latest_build(34)), 'queued:-:1:research_published:false', 'for the research it never read');
select is(pg_temp.claim(pg_temp.latest_build(34))->>'outcome', 'claimed', 'the second build is claimed');
select pg_temp.keep('bf2', pg_temp.begin_b(pg_temp.latest_build(34)));
select is(pg_temp.settle_failed(pg_temp.latest_build(34), 'b-run',
  jsonb_build_array(pg_temp.run_failed(pg_temp.first_run(pg_temp.res('bf2')), 'provider_unavailable')), 'provider_unavailable', false)->>'outcome',
  'failed', 'and fails too');
reset role;
select pg_temp.set_build(pg_temp.latest_build(34), $set$completed_at = pg_catalog.statement_timestamp() - interval '61 minutes'$set$);
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '1', 'another hour on it is queued a third time');
select is(pg_temp.claim(pg_temp.latest_build(34))->>'outcome', 'claimed', 'the third build is claimed');
select pg_temp.keep('bf3', pg_temp.begin_b(pg_temp.latest_build(34)));
select is(pg_temp.settle_failed(pg_temp.latest_build(34), 'b-run',
  jsonb_build_array(pg_temp.run_failed(pg_temp.first_run(pg_temp.res('bf3')), 'provider_unavailable')), 'provider_unavailable', false)->>'outcome',
  'failed', 'and fails as well');
reset role;
select pg_temp.set_build(pg_temp.latest_build(34), $set$completed_at = pg_catalog.statement_timestamp() - interval '2 hours'$set$);
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '0', 'three failures in a row within a day stop the sweep');
reset role;
select pg_temp.set_build(pg_temp.latest_build(34), $set$completed_at = pg_catalog.statement_timestamp() - interval '25 hours'$set$);
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '1', 'a day after the newest one the sweep tries again');

-- A Company that hit its ceiling today is left alone until tomorrow.
reset role;
set local role provena_migrator;
select pg_temp.mkcompany(36);
select pg_temp.mkresearch(36, 4);
reset role;
set local role provena_web;
select pg_temp.keep('cl36', pg_temp.request(36));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('cl36')->>'buildId')::uuid)->>'outcome', 'claimed', 'a build of Company 36 is claimed');
reset role;
set local role provena_migrator;
insert into app.context_brain_composition_daily_counters (company_id, day_started_on, call_count, updated_at)
values (pg_temp.c(36), pg_catalog.timezone('UTC', pg_catalog.now())::date, 40, pg_catalog.now());
reset role;
set local role provena_worker;
select is(pg_temp.begin_b((pg_temp.res('cl36')->>'buildId')::uuid)->>'errorCode', 'spend_ceiling_reached', 'it stops at the ceiling');
reset role;
select pg_temp.set_build((pg_temp.res('cl36')->>'buildId')::uuid,
  $set$completed_at = pg_catalog.timezone('UTC', pg_catalog.date_trunc('day', pg_catalog.timezone('UTC', pg_catalog.statement_timestamp()))) + interval '1 second'$set$);
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '0', 'the sweep leaves it alone for the rest of the day');
reset role;
select pg_temp.set_build((pg_temp.res('cl36')->>'buildId')::uuid,
  $set$completed_at = pg_catalog.timezone('UTC', pg_catalog.date_trunc('day', pg_catalog.timezone('UTC', pg_catalog.statement_timestamp()))) - interval '1 day' + interval '1 second'$set$);
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '1', 'and queues it again the next day');

-- A publication that keeps finding an item it cannot resolve is read again three times in a row. The fourth
-- build fails as version_refused instead of queueing a fifth, so the sweep's cooldown holds the Company back.
reset role;
set local role provena_migrator;
select pg_temp.mkcompany(37);
select pg_temp.mkresearch(37, 5);
reset role;
set local role provena_web;
select pg_temp.keep('r37', pg_temp.request(37));
reset role;
set local role provena_worker;
select is(pg_temp.claim(pg_temp.latest_build(37))->>'outcome', 'claimed', 'the first build of Company 37 is claimed');
select pg_temp.keep('b37a', pg_temp.begin_b(pg_temp.latest_build(37)));
select pg_temp.keep('s37a', pg_temp.settle(pg_temp.latest_build(37), 'b-run', pg_temp.ok_runs(pg_temp.res('b37a')),
  pg_temp.counts(1, 1), pg_temp.sections(array['what_they_do']), jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'A line whose source cannot be cited.', 1,
      jsonb_build_array(pg_temp.web_ev(1, 'http://example.com/not-https', 'Research', 'example.com'))))));
select is(pg_temp.res('s37a'), '{"outcome":"superseded"}'::jsonb, 'the first build is superseded and read again');
select is(pg_temp.claim(pg_temp.latest_build(37))->>'outcome', 'claimed', 'the second build of Company 37 is claimed');
select pg_temp.keep('b37b', pg_temp.begin_b(pg_temp.latest_build(37)));
select pg_temp.keep('s37b', pg_temp.settle(pg_temp.latest_build(37), 'b-run', pg_temp.ok_runs(pg_temp.res('b37b')),
  pg_temp.counts(1, 1), pg_temp.sections(array['what_they_do']), jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'A line whose source cannot be cited.', 1,
      jsonb_build_array(pg_temp.web_ev(1, 'http://example.com/not-https', 'Research', 'example.com'))))));
select is(pg_temp.res('s37b'), '{"outcome":"superseded"}'::jsonb, 'the second build is superseded: one before it was');
select is(pg_temp.claim(pg_temp.latest_build(37))->>'outcome', 'claimed', 'the third build of Company 37 is claimed');
select pg_temp.keep('b37c', pg_temp.begin_b(pg_temp.latest_build(37)));
select pg_temp.keep('s37c', pg_temp.settle(pg_temp.latest_build(37), 'b-run', pg_temp.ok_runs(pg_temp.res('b37c')),
  pg_temp.counts(1, 1), pg_temp.sections(array['what_they_do']), jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'A line whose source cannot be cited.', 1,
      jsonb_build_array(pg_temp.web_ev(1, 'http://example.com/not-https', 'Research', 'example.com'))))));
select is(pg_temp.res('s37c'), '{"outcome":"superseded"}'::jsonb, 'the third build is superseded: two before it were');
select is(pg_temp.bstatus_count(37, 'superseded') || ':' || pg_temp.bstatus_count(37, 'queued'), '3:1',
  'three builds are superseded and the next one is queued');
select is(pg_temp.claim(pg_temp.latest_build(37))->>'outcome', 'claimed', 'the fourth build of Company 37 is claimed');
select pg_temp.keep('b37d', pg_temp.begin_b(pg_temp.latest_build(37)));
select pg_temp.keep('s37d', pg_temp.settle(pg_temp.latest_build(37), 'b-run', pg_temp.ok_runs(pg_temp.res('b37d')),
  pg_temp.counts(1, 1), pg_temp.sections(array['what_they_do']), jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'A line whose source cannot be cited.', 1,
      jsonb_build_array(pg_temp.web_ev(1, 'http://example.com/not-https', 'Research', 'example.com'))))));
select is(pg_temp.res('s37d'), '{"outcome":"failed","errorCode":"version_refused"}'::jsonb,
  'the fourth is not read again: three in a row were superseded');
select is(pg_temp.bstate(pg_temp.latest_build(37)), 'failed:version_refused:1:member_request:false', 'it failed as version_refused');
select is(pg_temp.bstatus_count(37, 'queued') || ':' || pg_temp.bstatus_count(37, 'composing'), '0:0', 'and queued nothing');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b37d'))), 'succeeded:-:calculated:1234:100', 'its call was still settled and priced');
select is(pg_temp.version_count(37), 0, 'no version was published');
reset role;
set local role provena_worker;
select pg_temp.sweep();
select is(pg_temp.bstatus_count(37, 'queued'), 0, 'the sweep leaves the Company alone for the cooldown');
reset role;
select pg_temp.set_build(pg_temp.latest_build(37), $set$completed_at = pg_catalog.statement_timestamp() - interval '61 minutes'$set$);
set local role provena_worker;
select pg_temp.sweep();
select is(pg_temp.bstatus_count(37, 'queued'), 1, 'and queues a build again once it has passed');

-- A composing build whose run is gone is ended by the sweep once its lease has lapsed, so the Brain can be
-- built again after the cooldown.
reset role;
set local role provena_migrator;
select pg_temp.mkcompany(38);
select pg_temp.mkresearch(38, 6);
reset role;
set local role provena_web;
select pg_temp.keep('r38', pg_temp.request(38));
reset role;
set local role provena_worker;
select is(pg_temp.claim(pg_temp.latest_build(38))->>'outcome', 'claimed', 'a build of Company 38 is claimed');
select pg_temp.keep('b38', pg_temp.begin_b(pg_temp.latest_build(38)));
select is(pg_temp.run_count(pg_temp.latest_build(38), 'processing'), 1, 'its call is open');
select is(pg_temp.sweep()->>'expiredCount', '0', 'a sweep leaves a build whose lease is live alone');
select is(pg_temp.bstate(pg_temp.latest_build(38)), 'composing:-:1:member_request:true', 'it is still composing');
reset role;
select pg_temp.set_build(pg_temp.latest_build(38), $set$lease_expires_at = pg_catalog.statement_timestamp() - interval '1 minute'$set$);
set local role provena_worker;
select pg_temp.keep('sw38', pg_temp.sweep());
select is(pg_temp.res('sw38')->>'expiredCount', '1', 'a sweep ends the build whose lease lapsed');
select is(pg_temp.bstate(pg_temp.latest_build(38)), 'failed:lease_expired:1:member_request:false', 'as failed lease_expired, with its fence cleared');
select is(pg_temp.run_count(pg_temp.latest_build(38), 'processing') || ':' || pg_temp.run_count(pg_temp.latest_build(38), 'cancelled'),
  '0:1', 'and its open call is cancelled');
select is(pg_temp.bstatus_count(38, 'queued'), 0, 'nothing is queued while the failure holds the Company back');
select is(pg_temp.sweep()->>'expiredCount', '0', 'a second sweep has nothing to end');
reset role;
select pg_temp.set_build(pg_temp.latest_build(38), $set$completed_at = pg_catalog.statement_timestamp() - interval '61 minutes'$set$);
set local role provena_worker;
select pg_temp.sweep();
select is(pg_temp.bstate(pg_temp.latest_build(38)), 'queued:-:1:research_published:false', 'after the cooldown the Brain is queued for a build again');

-- What holds after every case above.
reset role;
select is(pg_temp.research_fingerprint(), pg_temp.res('fingerprint') #>> '{}',
  'no build changed a row of the current app''s Company Brain tables');
select is((select pg_catalog.count(*)::integer from (select brain_id, status from app.context_brain_builds
  where status in ('queued', 'composing') group by brain_id, status having pg_catalog.count(*) > 1) as doubled), 0,
  'no Brain has two queued or two composing builds');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.status in ('published', 'unchanged') and not exists (
    select 1 from app.context_brain_versions as version_row
    where version_row.id = build_row.version_id and version_row.brain_id = build_row.brain_id)), 0,
  'every published or unchanged build names a version of its own Brain');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.status = 'published' and not exists (
    select 1 from app.context_brain_versions as version_row
    where version_row.id = build_row.version_id and version_row.build_id = build_row.id)), 0,
  'every published build is named back by the version it made');
select is((select pg_catalog.count(*)::integer from app.context_brain_versions as version_row
  where version_row.build_id is not null), (select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
    where build_row.status = 'published'), 'and every version that names a build was made by a published one');
select is((select pg_catalog.count(*)::integer from app.ai_runs as run_row
  where run_row.capability = 'company_context_brain_composition' and run_row.status = 'succeeded'
    and run_row.cost_calculation_status is distinct from 'calculated'), 0, 'every succeeded composition call was priced');
select is((select pg_catalog.count(*)::integer from app.ai_runs as run_row
  join app.context_brain_builds as build_row on build_row.id::text = run_row.input_manifest_json ->> 'buildId'
  where run_row.capability = 'company_context_brain_composition' and run_row.status = 'processing'
    and build_row.status not in ('queued', 'composing')), 0, 'no call is left open for a build that ended');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.status = 'composing' and (build_row.workflow_run_id is null or build_row.lease_expires_at is null)), 0,
  'every composing build has its run and lease');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.event_type = 'provena/context-brain.compose.requested.v1'
    and event_row.payload_json::text ~* 'northwind|freight|carriers|trailers|depot|zeta|pallets'), 0,
  'no compose event carries text');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action = 'context_brain.build_requested'
    and audit_row.after_json::text ~* 'northwind|freight|carriers|trailers|depot|zeta|pallets'), 0, 'no audit row carries text');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.status = 'queued' and not exists (
    select 1 from app.outbox_events as event_row where event_row.id = build_row.driver_outbox_event_id)), 0,
  'every queued build is driven by an event that exists');

select * from finish();
rollback;
