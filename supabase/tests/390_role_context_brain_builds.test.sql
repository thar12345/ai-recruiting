-- Role Brain builds: the two columns and the widened error code, the prompt row, the Role branch of the
-- queue, trigger, claim, begin, settle, sweep and Member doors, the band that publishes with the version,
-- the selling points read as background, the shared ceiling, and the Company answers that keep their keys.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('37300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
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

-- An item of a kind. N makes the text unique, because one Company and Role may hold one complete item of a text.
create function pg_temp.mkitem(p_n integer, p_company uuid, p_role uuid, p_kind text, p_texts text[],
  p_status text default 'complete', p_dated date default null)
returns void language plpgsql as $fn$
declare
  body text := pg_catalog.array_to_string(p_texts, E'\n');
  at_time constant timestamptz := timestamptz '2026-11-29 09:00:00+00';
begin
  insert into app.context_items (id, company_id, role_id, added_by_member_id, provenance, kind, source_group,
    origin_label, title, source_dated_on, part_count, content, content_sha256, byte_length, segment_count, status,
    received_at, receiving_expires_at, completed_at, redacted_at, redaction_reason, correlation_id)
  values (pg_temp.c(100 + p_n), p_company, p_role, pg_temp.c(11), 'member', p_kind, 'role_intake',
    'Role intake', 'Role build fixture ' || p_n::text, p_dated, 1,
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
-- A build request an extraction never wrote, naming a Role (or none), for the refusals.
create function pg_temp.mkrequest(p_event integer, p_company integer, p_role integer) returns void language sql as $fn$
  insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (pg_temp.c(p_event), 'context_item_extraction', pg_temp.c(p_event), 'provena/context-brain.build.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion', 1, 'correlationId', pg_temp.c(900), 'causationId', null,
      'outboxEventId', pg_temp.c(p_event), 'companyId', pg_temp.c(p_company),
      'roleId', case when p_role is null then null else pg_temp.c(p_role) end,
      'candidacyId', null, 'recordId', pg_temp.c(p_event)),
    1, 'build-requested-' || p_event::text, pg_temp.c(900));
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

-- The helpers that read or change what a role without table privileges cannot are made and owned by the owner
-- role, so every caller can use them.
set local role provena_migrator;
-- The build doors, with defaults for everything a case does not vary.
create function pg_temp.xrecord(p_n integer) returns uuid language sql stable security definer as $fn$
  select extraction_row.id from app.context_item_extractions as extraction_row
  where extraction_row.item_id = pg_temp.c(100 + p_n);
$fn$;
-- The build request an item's extraction wrote for a Role (or, with no Role, for the Company).
create function pg_temp.bevent(p_n integer, p_role integer default null) returns uuid language sql stable security definer as $fn$
  select event_row.id from app.outbox_events as event_row
  where event_row.event_type = 'provena/context-brain.build.requested.v1'
    and event_row.payload_json ->> 'recordId' = (
      select extraction_row.id::text from app.context_item_extractions as extraction_row
      where extraction_row.item_id = pg_temp.c(100 + p_n))
    and event_row.payload_json -> 'roleId' = coalesce(pg_catalog.to_jsonb(
      case when p_role is null then null else pg_temp.c(p_role) end), 'null'::jsonb);
$fn$;
create function pg_temp.trig(p_company integer, p_trigger text, p_record uuid, p_event uuid, p_role integer default null)
returns jsonb language sql as $fn$
  select private.queue_context_brain_build_for_trigger(pg_temp.c(p_company),
    case when p_role is null then null else pg_temp.c(p_role) end, p_trigger, p_record, p_event, pg_temp.c(900));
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
create function pg_temp.request(p_company integer default 21, p_role integer default null) returns jsonb language sql as $fn$
  select private.request_context_brain_build(pg_temp.c(11), pg_temp.c(1), pg_temp.c(p_company),
    case when p_role is null then null else pg_temp.c(p_role) end, pg_temp.c(900));
$fn$;

-- Builders for what the settle door takes.
create function pg_temp.run_ok(p_run uuid, p_cost bigint default 1234) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('aiRunId', p_run, 'outcome', 'succeeded', 'errorCode', null,
    'inputTokenCount', 100, 'outputTokenCount', 50, 'usageMeasurementStatus', 'reported',
    'providerResponseId', 'resp_fixture', 'costMicroUsd', p_cost, 'costCalculationStatus', 'calculated');
$fn$;
create function pg_temp.counts(p_proposed integer, p_kept integer, p_dropped integer default 0,
  p_refused integer default 0, p_conflicts integer default 0) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('proposed', p_proposed, 'kept', p_kept, 'dropped', p_dropped,
    'refused', p_refused, 'conflicts', p_conflicts);
$fn$;
create function pg_temp.sections_of(p_scope text, p_covered text[]) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('sectionKey', section_key,
    'coverage', case when section_key = any (p_covered) then 'covered' else 'not_covered' end)
    order by section_ordinality)
  from pg_catalog.unnest(case p_scope
    when 'role' then array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background',
      'salary_band', 'location_rule', 'seniority', 'selling_point']
    else array['what_they_do', 'customers_and_business_model', 'competitors', 'technology_and_engineering',
      'stage_and_funding', 'growth_and_momentum', 'founders_and_team', 'selling_points'] end)
    with ordinality as section(section_key, section_ordinality);
$fn$;
create function pg_temp.rsections(p_covered text[]) returns jsonb language sql immutable as $fn$
  select pg_temp.sections_of('role', p_covered);
$fn$;
create function pg_temp.csections(p_covered text[]) returns jsonb language sql immutable as $fn$
  select pg_temp.sections_of('company', p_covered);
$fn$;
create function pg_temp.seg_ev(p_position integer, p_item integer, p_segment integer, p_quote text)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('position', p_position, 'kind', 'context_segment',
    'contextItemId', pg_temp.c(100 + p_item), 'segmentPosition', p_segment, 'quote', p_quote, 'webUrl', null,
    'webTitle', null, 'webPublisher', null, 'memberId', null);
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
-- 25 long Member items in each of the nine Role sections: 225 items that cost about 40000 characters a section.
create function pg_temp.bulk_items() returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(pg_temp.member_item(section_key, item_position,
    pg_catalog.btrim(section_key || ' ' || item_position::text || ' ' || pg_catalog.repeat('lorem ipsum ', 120)),
    ((section_ordinality - 1) * 25 + item_position + 1000)::integer) order by section_ordinality, item_position)
  from pg_catalog.unnest(array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background',
    'salary_band', 'location_rule', 'seniority', 'selling_point']) with ordinality as section(section_key, section_ordinality)
  cross join pg_catalog.generate_series(1, 25) as item_position;
$fn$;
create function pg_temp.bulk_items_without_selling_point() returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(entry.value order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.bulk_items()) with ordinality as entry(value, ordinality)
  where entry.value ->> 'sectionKey' <> 'selling_point';
$fn$;
create function pg_temp.settle(p_build uuid, p_run text, p_runs jsonb, p_counts jsonb, p_sections jsonb, p_items jsonb,
  p_band jsonb default null)
returns jsonb language sql as $fn$
  select private.settle_context_brain_build(p_build, p_run, p_runs, 'composed', null, null, p_counts, p_sections,
    p_items, p_band, pg_temp.c(900));
$fn$;
create function pg_temp.first_run(p_begun jsonb) returns uuid language sql immutable as $fn$
  select (p_begun -> 'runs' -> 0 ->> 'aiRunId')::uuid;
$fn$;
create function pg_temp.ok_runs(p_begun jsonb) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(pg_temp.run_ok((run_entry ->> 'aiRunId')::uuid))
  from pg_catalog.jsonb_array_elements(p_begun -> 'runs') as run_entry;
$fn$;
create function pg_temp.band() returns jsonb language sql immutable as $fn$
  select '{"levelMin":"senior","levelMax":"lead","yearsMin":4,"yearsMax":10}'::jsonb;
$fn$;
-- What a Role 51 build publishes from the facts it was given.
create function pg_temp.r51_items() returns jsonb language sql immutable as $fn$
  select jsonb_build_array(
    pg_temp.item('must_have', 1, 'Four or more years of experience is enough.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 2, 1, 'Four plus years is fine for us if the person is strong.'))),
    pg_temp.item('salary_band', 1, 'The salary is £95,000–£115,000 a year.', 2, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Salary: £95,000–£115,000 a year.'))),
    pg_temp.item('location_rule', 1, 'The Platform Engineer works from Lisbon.', 3, jsonb_build_array(
      pg_temp.seg_ev(1, 3, 1, 'the Platform Engineer works from Lisbon'))),
    pg_temp.item('seniority', 1, 'The hire is senior, with four to ten years of experience.', 4, jsonb_build_array(
      pg_temp.seg_ev(1, 2, 2, 'We want someone senior, four to ten years in.'))));
$fn$;
create function pg_temp.r51_sections() returns jsonb language sql immutable as $fn$
  select pg_temp.rsections(array['must_have', 'salary_band', 'location_rule', 'seniority']);
$fn$;
create function pg_temp.company_selling_items() returns jsonb language sql immutable as $fn$
  select jsonb_build_array(
    pg_temp.member_item('selling_points', 1, 'Northwind tracks carriers in real time.', 21),
    pg_temp.member_item('selling_points', 2, 'Engineers choose their own tools.', 22));
$fn$;

-- What the doors keep, as text. Security definer so a role without table privileges can read them.
create function pg_temp.bid(p_role integer, p_ordinal integer default 1) returns uuid language sql stable security definer as $fn$
  select ordered.id from (
    select build_row.id, pg_catalog.row_number() over (order by build_row.created_at, build_row.id) as n
    from app.context_brain_builds as build_row where build_row.role_id = pg_temp.c(p_role)) as ordered
  where ordered.n = p_ordinal;
$fn$;
create function pg_temp.latest_build(p_role integer) returns uuid language sql stable security definer as $fn$
  select build_row.id from app.context_brain_builds as build_row where build_row.role_id = pg_temp.c(p_role)
  order by build_row.created_at desc, build_row.id desc limit 1;
$fn$;
create function pg_temp.cbid(p_company integer, p_ordinal integer default 1) returns uuid language sql stable security definer as $fn$
  select ordered.id from (
    select build_row.id, pg_catalog.row_number() over (order by build_row.created_at, build_row.id) as n
    from app.context_brain_builds as build_row
    where build_row.company_id = pg_temp.c(p_company) and build_row.role_id is null) as ordered
  where ordered.n = p_ordinal;
$fn$;
create function pg_temp.rcount(p_role integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_brain_builds as build_row where build_row.role_id = pg_temp.c(p_role);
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
create function pg_temp.bscope(p_build uuid) returns text language sql stable security definer as $fn$
  select build_row.scope || ':' || coalesce(build_row.role_id::text, '-') || ':' || coalesce(build_row.composition_path, '-')
    || ':' || coalesce(build_row.seniority_band_outcome, '-')
    || ':' || (build_row.background_version_id is not null)::text || ':' || (build_row.research_version_id is not null)::text
  from app.context_brain_builds as build_row where build_row.id = p_build;
$fn$;
create function pg_temp.background_of(p_build uuid) returns uuid language sql stable security definer as $fn$
  select build_row.background_version_id from app.context_brain_builds as build_row where build_row.id = p_build;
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
create function pg_temp.archive_role(p_role integer) returns void language plpgsql security definer as $fn$
begin
  update app.roles set status = 'archived'::app.role_status, archived_at = pg_catalog.now() where id = pg_temp.c(p_role);
end
$fn$;
create function pg_temp.redact(p_n integer) returns void language plpgsql security definer as $fn$
begin
  update app.context_items set status = 'redacted', content = null, redacted_at = pg_catalog.statement_timestamp(), redaction_reason = 'member_removal'
  where id = pg_temp.c(100 + p_n);
  update app.context_item_segments set text = null where item_id = pg_temp.c(100 + p_n);
end
$fn$;
create function pg_temp.calls(p_company integer) returns text language sql stable security definer as $fn$
  select counter_row.call_count::text || ':' || (counter_row.day_started_on = pg_catalog.timezone('UTC', pg_catalog.now())::date)::text
  from app.context_brain_composition_daily_counters as counter_row where counter_row.company_id = pg_temp.c(p_company);
$fn$;
create function pg_temp.call_total(p_company integer) returns integer language sql stable security definer as $fn$
  select coalesce((select counter_row.call_count from app.context_brain_composition_daily_counters as counter_row
    where counter_row.company_id = pg_temp.c(p_company)), 0);
$fn$;
create function pg_temp.run_state(p_run uuid) returns text language sql stable security definer as $fn$
  select run_row.status::text || ':' || coalesce(run_row.error_code, '-') || ':' || coalesce(run_row.cost_calculation_status, '-')
    || ':' || coalesce(run_row.cost_micro_usd::text, '-') || ':' || run_row.input_token_count::text
  from app.ai_runs as run_row where run_row.id = p_run;
$fn$;
create function pg_temp.run_count(p_build uuid, p_capability text, p_status text default null) returns integer
language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.ai_runs as run_row
  where run_row.capability = p_capability and run_row.input_manifest_json ->> 'buildId' = p_build::text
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
create function pg_temp.input_item_numbers(p_build uuid) returns integer[] language sql stable security definer as $fn$
  select pg_catalog.array_agg((pg_catalog.right(input_row.context_item_id::text, 3))::integer - 100
    order by input_row.context_item_id)
  from app.context_brain_build_inputs as input_row where input_row.build_id = p_build;
$fn$;
-- The Role Brain of a Role: its lock version and pointer, and its live version.
create function pg_temp.rbrain(p_role integer) returns text language sql stable security definer as $fn$
  select brain_row.scope || ':' || brain_row.lock_version::text || ':' || coalesce(brain_row.current_version_id::text, '-')
  from app.context_brains as brain_row where brain_row.role_id = pg_temp.c(p_role);
$fn$;
create function pg_temp.rbrain_count(p_role integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_brains as brain_row where brain_row.role_id = pg_temp.c(p_role);
$fn$;
create function pg_temp.rlive(p_role integer) returns text language sql stable security definer as $fn$
  select version_row.version_number::text || ':' || version_row.item_count::text || ':' || version_row.source || ':'
    || coalesce((select build_row.status from app.context_brain_builds as build_row
      where build_row.id = version_row.build_id), 'no-build')
  from app.context_brains as brain_row join app.context_brain_versions as version_row on version_row.id = brain_row.current_version_id
  where brain_row.role_id = pg_temp.c(p_role);
$fn$;
create function pg_temp.rlive_lock(p_role integer) returns bigint language sql stable security definer as $fn$
  select brain_row.lock_version from app.context_brains as brain_row where brain_row.role_id = pg_temp.c(p_role);
$fn$;
create function pg_temp.rlive_band(p_role integer) returns jsonb language sql stable security definer as $fn$
  select version_row.seniority_band_json
  from app.context_brains as brain_row join app.context_brain_versions as version_row on version_row.id = brain_row.current_version_id
  where brain_row.role_id = pg_temp.c(p_role);
$fn$;
create function pg_temp.rlive_flags(p_role integer) returns text[] language sql stable security definer as $fn$
  select pg_catalog.array_agg(item_row.section_key || '#' || item_row.position::text || ':' || item_row.origin || ':' || item_row.pinned::text
    order by item_row.section_key collate pg_catalog."C", item_row.position)
  from app.context_brains as brain_row join app.context_brain_items as item_row on item_row.version_id = brain_row.current_version_id
  where brain_row.role_id = pg_temp.c(p_role);
$fn$;
create function pg_temp.rlive_sections(p_role integer) returns text language sql stable security definer as $fn$
  select pg_catalog.string_agg(section_row.section_key || '=' || section_row.coverage, ',' order by section_row.section_key collate pg_catalog."C")
  from app.context_brains as brain_row join app.context_brain_sections as section_row on section_row.version_id = brain_row.current_version_id
  where brain_row.role_id = pg_temp.c(p_role) and section_row.section_key in ('must_have', 'seniority');
$fn$;
create function pg_temp.rversion_count(p_role integer) returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from app.context_brain_versions as version_row where version_row.role_id = pg_temp.c(p_role);
$fn$;
create function pg_temp.company_live_id(p_company integer) returns uuid language sql stable security definer as $fn$
  select brain_row.current_version_id from app.context_brains as brain_row
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.company_lock(p_company integer) returns bigint language sql stable security definer as $fn$
  select brain_row.lock_version from app.context_brains as brain_row
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
create function pg_temp.company_live(p_company integer) returns text language sql stable security definer as $fn$
  select version_row.version_number::text || ':' || version_row.item_count::text || ':' || version_row.source
  from app.context_brains as brain_row join app.context_brain_versions as version_row on version_row.id = brain_row.current_version_id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is null;
$fn$;
-- What the sweep would find due, by Role and by Company, as the helper reads it.
create function pg_temp.role_due(p_role integer) returns text language sql stable as $fn$
  select coalesce(private.role_context_brain_build_due_reason(pg_temp.c(p_role)), 'none');
$fn$;
create function pg_temp.company_due(p_company integer) returns text language sql stable as $fn$
  select coalesce(private.context_brain_build_due_reason(pg_temp.c(p_company)), 'none');
$fn$;
create function pg_temp.due_roles(p_company integer) returns text language sql stable as $fn$
  select coalesce(pg_catalog.string_agg(role_row.id::text, ',' order by role_row.id), 'none')
  from app.roles as role_row
  where role_row.company_id = pg_temp.c(p_company) and role_row.status <> 'archived'::app.role_status
    and private.role_context_brain_build_due_reason(role_row.id) is not null;
$fn$;
create function pg_temp.driver_roles(p_build uuid) returns text language sql stable security definer as $fn$
  select coalesce(event_row.payload_json ->> 'roleId', '-')
  from app.context_brain_builds as build_row
  join app.outbox_events as event_row on event_row.id = build_row.driver_outbox_event_id
  where build_row.id = p_build and event_row.event_type = 'provena/context-brain.compose.requested.v1'
    and event_row.payload_json ->> 'recordId' = build_row.id::text;
$fn$;
create function pg_temp.event_of(p_build uuid) returns uuid language sql stable security definer as $fn$
  select build_row.driver_outbox_event_id from app.context_brain_builds as build_row where build_row.id = p_build;
$fn$;
create function pg_temp.prompt_schema() returns jsonb language sql stable security definer as $fn$
  select prompt_row.output_schema_json from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'role_context_brain_composition';
$fn$;
create function pg_temp.prompt_template() returns text language sql stable security definer as $fn$
  select prompt_row.prompt_template from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'role_context_brain_composition';
$fn$;
-- A checksum of every row of the current app's Role Brain tables, to prove a build never changes them.
create function pg_temp.role_brain_fingerprint() returns text language sql stable security definer as $fn$
  select pg_catalog.md5(
    coalesce((select pg_catalog.string_agg(t::text, '|' order by t.id) from app.role_brains as t), '')
    || coalesce((select pg_catalog.string_agg(t::text, '|' order by t.id) from app.role_brain_versions as t), '')
    || coalesce((select pg_catalog.string_agg(t::text, '|' order by t.id) from app.role_brain_items as t), '')
    || coalesce((select pg_catalog.string_agg(t::text, '|' order by t.id) from app.role_brain_approvals as t), '')
    || coalesce((select pg_catalog.string_agg(t::text, '|' order by t.id) from app.role_brain_change_sets as t), '')
    || coalesce((select pg_catalog.string_agg(t::text, '|' order by t.id) from app.role_brain_change_proposals as t), ''));
$fn$;

-- Temp-schema functions are not executable by other roles, so the helpers the runtimes call are opened to them
-- before the first role switch. A role can grant only the functions it owns, so the block runs once as the
-- owner role and once as the session user.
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

-- Structure: the revision, the functions, who can call them.
select ok(exists(select 1 from app.schema_revisions where revision = '20261130133849'
  and minimum_runtime_revision = '20261130074140' and release_sha is null),
  'the Role build revision is additive and keeps the ledger floor');
select has_function('private', 'role_context_brain_build_input_document', array['uuid'], 'the Role input read exists');
select has_function('private', 'role_context_brain_build_due_reason', array['uuid'], 'the Role due check exists');
select has_function('private', 'settle_context_brain_build',
  array['uuid','text','jsonb','text','text','boolean','jsonb','jsonb','jsonb','jsonb','uuid'],
  'the settle door that carries a band exists');
select has_function('private', 'settle_context_brain_build',
  array['uuid','text','jsonb','text','text','boolean','jsonb','jsonb','jsonb','uuid'],
  'the ten-argument settle door still exists');
select ok(pg_catalog.has_function_privilege('provena_worker',
    'private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,jsonb,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,jsonb,uuid)'),
      ('private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,uuid)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the worker runtime can call either settle door');
select ok(not exists(
  select 1 from (values
    ('private.role_context_brain_build_input_document(uuid)'),
    ('private.role_context_brain_build_due_reason(uuid)')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role can call a Role helper');
select is((select pg_catalog.array_agg(proc.proname::text || ':' || proc.provolatile::text || ':' || proc.prosecdef::text
    || ':' || (proc.proconfig = array['search_path=""'])::text order by proc.proname collate pg_catalog."C", proc.pronargs)
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.role_context_brain_build_input_document(uuid)'::regprocedure,
    'private.role_context_brain_build_due_reason(uuid)'::regprocedure,
    'private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,jsonb,uuid)'::regprocedure,
    'private.settle_context_brain_build(uuid,text,jsonb,text,text,boolean,jsonb,jsonb,jsonb,uuid)'::regprocedure])),
  array['role_context_brain_build_due_reason:s:true:true', 'role_context_brain_build_input_document:s:true:true',
    'settle_context_brain_build:v:true:true', 'settle_context_brain_build:v:true:true'],
  'every new function is security definer with an empty search path, the two reads stable and the doors volatile');

-- The columns, their checks, their key and the widened error code.
select has_column('app', 'context_brain_builds', 'background_version_id', 'a build records the background version it read');
select has_column('app', 'context_brain_builds', 'seniority_band_outcome', 'a build records its band outcome');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.context_brain_builds'::regclass and constraint_row.contype = 'f'),
  array['context_brain_builds_ai_run_fkey', 'context_brain_builds_background_version_fkey',
    'context_brain_builds_brain_fkey', 'context_brain_builds_brain_role_fkey', 'context_brain_builds_member_fkey',
    'context_brain_builds_previous_version_fkey', 'context_brain_builds_prompt_fkey', 'context_brain_builds_version_fkey'],
  'the background version is a key to a Brain version');
select is((select confdeltype::text from pg_catalog.pg_constraint
  where conname = 'context_brain_builds_background_version_fkey'), 'r', 'and it restricts deletes');
select ok((select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%role_unavailable%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%lease_expired%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%company_unavailable%'
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.context_brain_builds'::regclass
    and constraint_row.conname = 'context_brain_builds_error_code_check'),
  'the error code check holds role_unavailable beside every earlier code');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.context_brain_builds'::regclass
    and constraint_row.conname in ('context_brain_builds_background_scope_check', 'context_brain_builds_band_outcome_check')),
  2, 'the two new checks exist');

-- The prompt row shipped by the migration.
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions
  where capability = 'role_context_brain_composition'), 1, 'the capability has exactly one prompt version');
select is((select prompt_row.id::text || ':' || prompt_row.version_number::text || ':' || prompt_row.provider || ':'
    || prompt_row.model_default || ':' || prompt_row.reasoning_effort || ':' || (prompt_row.activated_at is not null)::text
    || ':' || (prompt_row.retired_at is null)::text
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'role_context_brain_composition'),
  'ac000000-0000-4000-8000-000000000003:1:openai:gpt-5.6-luna:medium:true:true',
  'version 1 ships active on the reviewed model at medium effort');
select is((select prompt_row.schema_hash from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'role_context_brain_composition'),
  (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'role_context_brain_composition'),
  'the schema hash is the SHA-256 of the stored schema text');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'role_context_brain_composition'),
  '7ea426e541cfd9ce5f7f223b656a115de0a49373b8dfd10c0cc7f001a0bd91a0', 'the template is the reviewed one');
select is((select prompt_row.output_schema_json #>> '{required}'
    from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'role_context_brain_composition'),
  '["sections", "conflicts", "seniorityBand"]', 'the stored schema asks for sections, conflicts and the band');
set local role provena_migrator;
select is(pg_temp.try_sql($sql$insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
    prompt_template, output_schema_json, schema_hash, reasoning_effort, activated_at)
  select pg_catalog.gen_random_uuid(), capability, version_number, provider, model_default, prompt_template,
    output_schema_json, schema_hash, reasoning_effort, null from app.ai_prompt_versions
  where capability = 'role_context_brain_composition'$sql$), 'ai_prompt_versions_capability_version_key',
  'a second version 1 of the capability is refused');
reset role;
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions
  where capability = 'company_context_brain_composition' and id = 'ac000000-0000-4000-8000-000000000002'::uuid
    and retired_at is null and activated_at is not null), 1, 'the Company prompt is untouched');

-- Fixtures: a Member, two Companies, and the Roles of the cases below. Acme (21) holds Role 51 (the one that
-- builds), 53 (a rejected band, a moved Brain and an archive at the settle), 54 (the long input), 55 (archived
-- before the claim), 56 (archived before the begin) and 58 (no fact); Beta (22) holds Role 52.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'role-build-owner@example.test', 'Role Build Owner');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Role Build', 'acme-role-build', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Role Build', 'beta-role-build', 'UTC', pg_temp.c(11)),
  (pg_temp.c(31), 'Sweep Role Build', 'sweep-role-build', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Platform Engineer', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(52), pg_temp.c(22), 'Beta Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(21), 'Graduate Account Executive', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(54), pg_temp.c(21), 'Data Platform Lead', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(55), pg_temp.c(21), 'Archived Early Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(56), pg_temp.c(21), 'Archived Late Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(58), pg_temp.c(21), 'Empty Role', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(61), pg_temp.c(31), 'Sweep Role One', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(62), pg_temp.c(31), 'Sweep Role Two', 'active', 'UTC', pg_temp.c(11)),
  (pg_temp.c(63), pg_temp.c(31), 'Sweep Role Three', 'active', 'UTC', pg_temp.c(11));

-- Acme's items: 1 and 2 are the Platform Engineer's job description and kickoff transcript, 3 is Company-wide
-- and names the Role, 4 is the graduate Role's, 5 is a Role item still being extracted, 6 a Company-wide one
-- still being extracted, 7 a Role item removed after its extraction, 9 the data Role's.
select pg_temp.mkitem(1, pg_temp.c(21), pg_temp.c(51), 'job_description',
  array['You have 6+ years of experience building platforms.', 'Salary: £95,000–£115,000 a year.'], 'complete', date '2026-08-01');
select pg_temp.mkitem(2, pg_temp.c(21), pg_temp.c(51), 'meeting_transcript',
  array['Four plus years is fine for us if the person is strong.', 'We want someone senior, four to ten years in.'],
  'complete', date '2026-10-05');
select pg_temp.mkitem(3, pg_temp.c(21), null, 'document',
  array['Northwind is remote-first and the Platform Engineer works from Lisbon.', 'Northwind sells freight software to regional carriers.']);
select pg_temp.mkitem(4, pg_temp.c(21), pg_temp.c(53), 'job_description', array['Clear written communication is required.']);
select pg_temp.mkitem(5, pg_temp.c(21), pg_temp.c(51), 'note', array['Experience with Terraform is a plus for the team.']);
select pg_temp.mkitem(6, pg_temp.c(21), null, 'document', array['Northwind plans a second office next year.']);
select pg_temp.mkitem(7, pg_temp.c(21), pg_temp.c(51), 'note', array['The role is reviewed by a staff engineer panel.']);
select pg_temp.mkitem(9, pg_temp.c(21), pg_temp.c(54), 'job_description',
  array['The role owns the data platform roadmap and reports to engineering.']);
select pg_temp.mkitem(11, pg_temp.c(31), pg_temp.c(61), 'job_description', array['Sweep role one builds internal tools for analysts.']);
select pg_temp.mkitem(12, pg_temp.c(31), pg_temp.c(62), 'job_description', array['Sweep role two runs the reliability programme.']);
select pg_temp.mkitem(13, pg_temp.c(31), pg_temp.c(63), 'job_description', array['Sweep role three leads the security team.']);
select pg_temp.mkitem(16, pg_temp.c(31), pg_temp.c(61), 'note', array['Sweep role one also reviews dashboards each week.']);
select pg_temp.mkevent(n) from pg_catalog.unnest(array[1, 2, 3, 4, 5, 6, 7, 9, 11, 12, 13, 16]) as n;
reset role;

-- The Company Brain's current version has two selling points, which a Role build reads as background.
set local role provena_migrator;
select pg_temp.keep('company_v1', private.store_context_brain_version(pg_temp.c(21), null, 0, 'member_edit',
  null, null, null, pg_temp.c(11), null, pg_temp.csections(array['selling_points']), pg_temp.company_selling_items(),
  pg_temp.c(900)));
select pg_temp.mkremoved(7, 701);
select pg_temp.mkremoved(7, 705);
select pg_temp.mkremoved(7, 706);
select pg_temp.mkremoved(3, 702);
select pg_temp.mkrequest(703, 21, 52);
select pg_temp.mkrequest(704, 21, 53);
reset role;
select is(pg_temp.res('company_v1') ->> 'outcome', 'published', 'the Company Brain has a first version with its selling points');
select pg_temp.keep('fingerprint', pg_catalog.to_jsonb(pg_temp.role_brain_fingerprint()));

-- The facts come from the extraction doors, as the extraction function calls them.
set local role provena_worker;
select pg_temp.keep('x1', pg_temp.extract(1, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(51), 'must_have', 'Six or more years of experience building platforms are required.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'You have 6+ years of experience building platforms.'))),
  pg_temp.f('role', pg_temp.c(51), 'salary_band', 'The salary is £95,000–£115,000 a year.',
    pg_catalog.jsonb_build_array(pg_temp.q(2, 'Salary: £95,000–£115,000 a year.'))))));
select pg_temp.keep('x2', pg_temp.extract(2, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(51), 'must_have', 'Four or more years of experience is enough.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Four plus years is fine for us if the person is strong.'))),
  pg_temp.f('role', pg_temp.c(51), 'seniority', 'The hire is senior, with four to ten years of experience.',
    pg_catalog.jsonb_build_array(pg_temp.q(2, 'We want someone senior, four to ten years in.'))))));
select pg_temp.keep('x3', pg_temp.extract(3, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(51), 'location_rule', 'The Platform Engineer works from Lisbon.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'the Platform Engineer works from Lisbon'))),
  pg_temp.f('company', null, 'what_they_do', 'Northwind sells freight software to regional carriers.',
    pg_catalog.jsonb_build_array(pg_temp.q(2, 'Northwind sells freight software to regional carriers.'))))));
select pg_temp.keep('x4', pg_temp.extract(4, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(53), 'must_have', 'Clear written communication is required.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Clear written communication is required.'))))));
select pg_temp.keep('x5', pg_temp.extract(5, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(51), 'nice_to_have', 'Experience with Terraform is a plus.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Experience with Terraform is a plus for the team.')))), false));
select pg_temp.keep('x6', pg_temp.extract(6, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'growth_and_momentum', 'Northwind plans a second office next year.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Northwind plans a second office next year.')))), false));
select pg_temp.keep('x7', pg_temp.extract(7, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(51), 'must_have', 'The role is reviewed by a staff engineer panel.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'The role is reviewed by a staff engineer panel.'))))));
select pg_temp.keep('x9', pg_temp.extract(9, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(54), 'must_have', 'The role owns the data platform roadmap.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'The role owns the data platform roadmap and reports to engineering.'))))));
select pg_temp.keep('x11', pg_temp.extract(11, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(61), 'must_have', 'Sweep role one builds internal tools.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Sweep role one builds internal tools for analysts.'))))));
select pg_temp.keep('x16', pg_temp.extract(16, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(61), 'nice_to_have', 'Sweep role one also reviews dashboards.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Sweep role one also reviews dashboards each week.'))))));
select pg_temp.keep('x12', pg_temp.extract(12, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(62), 'must_have', 'Sweep role two runs the reliability programme.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Sweep role two runs the reliability programme.'))))));
select pg_temp.keep('x13', pg_temp.extract(13, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(63), 'must_have', 'Sweep role three leads the security team.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Sweep role three leads the security team.'))))));
reset role;
select pg_temp.redact(7);
select is(pg_temp.res('x1') ->> 'outcome', 'extracted', 'item 1 was extracted with its two Role facts');
select is(pg_temp.res('x1') ->> 'buildRequestCount', '1', 'and asked for one build, the Role''s');
select is(pg_temp.res('x3') ->> 'buildRequestCount', '2', 'the Company-wide item that names the Role asked for the Company build and the Role build');
select is(pg_temp.res('x5') ->> 'outcome', 'recorded', 'item 5 has a recorded window and is still being extracted');

set local role provena_worker;
-- The trigger door: a refusal writes nothing, and the Role the event names must be the Role asked for.
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1, 51), 53)->>'outcome', 'not_found',
  'an event that names one Role is not the request of another');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1, 51))->>'outcome', 'not_found',
  'an event that names a Role is not a Company build request');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(3), pg_temp.bevent(3), 51)->>'outcome', 'not_found',
  'an event that names no Role is not a Role build request');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.c(703), pg_temp.c(703), 52)->>'outcome', 'not_found',
  'a Role of another Company is not found');
select is(pg_temp.rbrain_count(52) + pg_temp.rcount(53) + pg_temp.rcount(51), 0, 'those refusals created no Brain and no build');

-- The first trigger queues a Role build and creates the Role Brain with no version.
select pg_temp.keep('t1', pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1, 51), 51));
select is(pg_temp.keys_of(pg_temp.res('t1')), array['buildId', 'outcome'], 'a queued answer carries the build id and nothing else');
select is(pg_temp.res('t1')->>'outcome', 'queued', 'the first trigger queues a Role build');
select is(pg_temp.res('t1')->>'buildId', pg_temp.bid(51)::text, 'and it names the one build of the Role');
select is(pg_temp.bstate(pg_temp.bid(51)), 'queued:-:1:extraction_finished:false', 'the build is queued with its first reason and no run');
select is(pg_temp.bscope(pg_temp.bid(51)), 'role:' || pg_temp.c(51)::text || ':-:-:false:false', 'it is a Role build of Role 51, with nothing read yet');
select is(pg_temp.rbrain(51), 'role:0:-', 'the Role Brain exists, scope role, lock version 0 and no version');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(1), pg_temp.bevent(1, 51), 51), pg_temp.res('t1'),
  'the same event again is still the queued build');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(2), pg_temp.bevent(2, 51), 51),
  jsonb_build_object('outcome', 'coalesced', 'buildId', pg_temp.bid(51)), 'a trigger while a build is queued joins it');
select is(pg_temp.trig(21, 'item_removed', pg_temp.c(107), pg_temp.c(701), 51)->>'outcome', 'coalesced',
  'so does the removal of a Role item');
select is(pg_temp.bstate(pg_temp.bid(51)) || ':' || pg_temp.rcount(51), 'queued:-:3:extraction_finished:false:1',
  'three triggers share one build and its first reason');
select is(pg_temp.event_count('provena/context-brain.compose.requested.v1'), 0, 'none of them wrote a compose event');
select is(pg_temp.trig(21, 'compose_requested', pg_temp.bid(51), pg_temp.c(999), 51)->>'outcome', 'not_found',
  'a compose request needs its event');

-- The Company-wide item''s removal queues the Company Brain only, and that build is not the Role''s.
select pg_temp.keep('t_company', pg_temp.trig(21, 'item_removed', pg_temp.c(103), pg_temp.c(702)));
select is(pg_temp.res('t_company')->>'outcome', 'queued', 'the removal of a Company-wide item queues the Company Brain');
select is(pg_temp.bscope(pg_temp.cbid(21)), 'company:-:-:-:false:false', 'it is a Company build');
select is(pg_temp.rcount(51), 1, 'and the Role has still one build');
select pg_temp.keep('t53', pg_temp.trig(21, 'extraction_finished', pg_temp.xrecord(4), pg_temp.bevent(4, 53), 53));
select is(pg_temp.res('t53')->>'outcome', 'queued', 'another Role of the Company has a build of its own');
select is(pg_temp.rbrain(53), 'role:0:-', 'with a Brain of its own');
select is(pg_temp.bid(53) = pg_temp.bid(51), false, 'and the two Roles'' builds are two builds');
reset role;
select is((select build_row.driver_outbox_event_id::text from app.context_brain_builds as build_row where build_row.id = pg_temp.bid(51)),
  pg_temp.bevent(1, 51)::text, 'the event of the first trigger drives the Role build');

-- Claim: a Role build waits for the Company-wide extractions and for its own Role's, and for no other Role's.
set local role provena_worker;
select pg_temp.keep('w53', pg_temp.claim(pg_temp.bid(53)));
select is(pg_temp.res('w53')->>'outcome', 'waiting', 'a Company-wide item still being extracted holds a Role build back');
select is(pg_temp.keys_of(pg_temp.res('w53')), array['outcome', 'retryAt'], 'a waiting answer carries its retry time and nothing else');
select is(pg_temp.bstate(pg_temp.bid(53)), 'queued:-:1:extraction_finished:false', 'a waiting build stays queued');
reset role;
select pg_temp.set_extraction(6, $set$status = 'cancelled', error_code = 'item_unavailable', completed_at = pg_catalog.statement_timestamp()$set$);
set local role provena_worker;
select is(pg_temp.claim(pg_temp.bid(53)), jsonb_build_object('outcome', 'claimed', 'buildId', pg_temp.bid(53)),
  'a Role item of another Role (item 5, Role 51''s, fresh and still being extracted) does not hold Role 53 back once the Company-wide one has ended');
select is(pg_temp.bstate(pg_temp.bid(53)), 'composing:-:1:extraction_finished:true', 'the Role build is composing under the run');
select is(pg_temp.claim(pg_temp.bid(51))->>'outcome', 'waiting',
  'the Role''s own item still being extracted holds that Role''s build back');
reset role;
select pg_temp.set_extraction(5, $set$started_at = pg_catalog.now() - interval '11 minutes'$set$);
set local role provena_worker;
select is(pg_temp.claim(pg_temp.bid(51)), jsonb_build_object('outcome', 'claimed', 'buildId', pg_temp.bid(51)),
  'once that is past ten minutes the Role build is claimed');
select is(pg_temp.claim(pg_temp.bid(51)), jsonb_build_object('outcome', 'claimed', 'buildId', pg_temp.bid(51)),
  'the same run claiming again resumes it');
select is(pg_temp.claim(pg_temp.bid(51), 'b-other')->>'outcome', 'busy', 'another run finds the lease live and waits');
select is(pg_temp.claim(pg_temp.cbid(21))->>'outcome', 'claimed', 'the Company build is claimed beside the Roles'' builds');

-- Begin, Role 51: the Role''s facts, the selling points as background, no previous version.
select pg_temp.keep('b51', pg_temp.begin_b(pg_temp.bid(51)));
select is(pg_temp.keys_of(pg_temp.res('b51')),
  array['facts', 'lockVersion', 'outcome', 'path', 'previousVersion', 'prompt', 'runs', 'scope', 'segments', 'sellingPoints'],
  'a begun Role build answers with exactly its ten keys, scope and selling points in place of web items');
select is(pg_temp.res('b51') ->> 'outcome' || ':' || (pg_temp.res('b51') ->> 'scope') || ':' || (pg_temp.res('b51') ->> 'lockVersion')
  || ':' || (pg_temp.res('b51') ->> 'path'), 'begun:role:0:single', 'it begins against lock version 0 in one call');
select is(pg_temp.res('b51') #>> '{runs,0,sectionKey}', null, 'a single call is not for one section');
select is(pg_temp.res('b51') #> '{prompt,outputSchema}', pg_temp.prompt_schema(), 'the schema is the Role prompt''s stored one');
select is(pg_temp.res('b51') #>> '{prompt,template}', pg_temp.prompt_template(), 'the template is the Role prompt''s stored one');
select is((select pg_catalog.array_agg(fact_entry ->> 'sectionKey' || ':' || (fact_entry ->> 'statement') order by fact_ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('b51') -> 'facts') with ordinality as fact_entry(fact_entry, fact_ordinality)),
  array['must_have:Six or more years of experience building platforms are required.',
    'must_have:Four or more years of experience is enough.',
    'salary_band:The salary is £95,000–£115,000 a year.',
    'location_rule:The Platform Engineer works from Lisbon.',
    'seniority:The hire is senior, with four to ten years of experience.'],
  'the facts are the Role''s own, in Role section order: not the Company fact, not another Role''s, not an unfinished extraction, not a removed item');
select is(pg_temp.keys_of(pg_temp.res('b51') #> '{facts,0}'),
  array['datedOn', 'id', 'itemId', 'itemKind', 'quotes', 'sectionKey', 'sourceGroup', 'statement', 'subject'],
  'a fact has exactly the keys of a Company fact');
select is(pg_temp.res('b51') #>> '{facts,0,itemKind}' || ':' || (pg_temp.res('b51') #>> '{facts,1,itemKind}') || ':'
  || (pg_temp.res('b51') #>> '{facts,3,itemKind}') || ':' || (pg_temp.res('b51') #>> '{facts,0,datedOn}') || ':'
  || (pg_temp.res('b51') #>> '{facts,1,datedOn}'),
  'job_description:meeting_transcript:document:2026-08-01:2026-10-05', 'a fact carries the kind and the date of its item');
select is(pg_temp.res('b51') -> 'sellingPoints',
  '[{"text":"Northwind tracks carriers in real time."},{"text":"Engineers choose their own tools."}]'::jsonb,
  'the selling points are the Company Brain''s current ones, as text and nothing else');
select is(pg_temp.res('b51') -> 'previousVersion', 'null'::jsonb, 'there is no previous version yet');
select is(jsonb_array_length(pg_temp.res('b51') -> 'segments'), 5, 'the text of every segment a quote cites comes with it');
select is(pg_temp.input_item_numbers(pg_temp.bid(51)), array[1, 2, 3], 'the build records the three items whose Role facts it read');
select is(pg_temp.bcounts(pg_temp.bid(51)), '1/5/0/0/0/0/0/0/0', 'it records one call, five facts and no web item');
select is(pg_temp.bscope(pg_temp.bid(51)), 'role:' || pg_temp.c(51)::text || ':single:-:true:false',
  'it records the path and that it read a background version, and no research');
select is(pg_temp.background_of(pg_temp.bid(51)), pg_temp.company_live_id(21), 'the background version is the Company Brain''s current one');
select is(pg_temp.run_count(pg_temp.bid(51), 'role_context_brain_composition', 'processing') || ':'
  || pg_temp.run_count(pg_temp.bid(51), 'company_context_brain_composition'), '1:0', 'one Role call is open and no Company call was written');
select is(pg_temp.manifest_keys(pg_temp.first_run(pg_temp.res('b51'))),
  array['backgroundVersionId', 'buildId', 'factCount', 'previousVersionId', 'promptVersionId', 'schemaVersion', 'sectionKey'],
  'the call''s manifest holds ids and counts only');
select is(pg_temp.bstate(pg_temp.bid(51)), 'composing:-:3:extraction_finished:true', 'the build is still composing');

-- A Company build keeps the keys MC-15 answered with.
select pg_temp.keep('bc', pg_temp.begin_b(pg_temp.cbid(21)));
select is(pg_temp.keys_of(pg_temp.res('bc')),
  array['facts', 'lockVersion', 'outcome', 'path', 'previousVersion', 'prompt', 'runs', 'segments', 'webItems'],
  'a Company build''s begin answer has its nine keys and neither scope nor selling points');
select is(pg_temp.bscope(pg_temp.cbid(21)), 'company:-:single:-:false:false', 'and a Company build records no background version');
select is(pg_temp.manifest_keys(pg_temp.first_run(pg_temp.res('bc'))),
  array['buildId', 'factCount', 'previousVersionId', 'promptVersionId', 'researchVersionId', 'schemaVersion', 'sectionKey', 'webItemCount'],
  'with the Company manifest');
select is((select pg_catalog.array_agg(fact_entry ->> 'statement') from pg_catalog.jsonb_array_elements(pg_temp.res('bc') -> 'facts') as fact_entry),
  array['Northwind sells freight software to regional carriers.'], 'its facts are the Company facts, not the Role facts of the same item');
select is(pg_temp.run_count(pg_temp.cbid(21), 'company_context_brain_composition', 'processing'), 1, 'its call is a Company call');
select is(private.settle_context_brain_build(pg_temp.cbid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('bc')), 'composed', null, null,
  pg_temp.counts(1, 1), pg_temp.csections(array['what_they_do']), jsonb_build_array(pg_temp.item('what_they_do', 1,
    'Northwind sells freight software to regional carriers.', 31, jsonb_build_array(
      pg_temp.seg_ev(1, 3, 2, 'Northwind sells freight software to regional carriers.')))),
  pg_temp.band(), pg_temp.c(900)), '{"outcome":"invalid_request"}'::jsonb, 'a band on a Company build is an invalid request');
select is(pg_temp.run_count(pg_temp.cbid(21), 'company_context_brain_composition', 'processing'), 1, 'and settled nothing');
select is(private.settle_context_brain_build(pg_temp.cbid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('bc')), 'failed', 'provider_timeout', true,
  null, null, null, pg_temp.band(), pg_temp.c(900))->>'outcome', 'invalid_request', 'and so is a band on a failed outcome');
select is(pg_temp.settle(pg_temp.bid(51), 'b-run', pg_temp.ok_runs(pg_temp.res('b51')), pg_temp.counts(1, 0), null, null,
  pg_temp.band())->>'outcome', 'invalid_request', 'and so is a band when nothing was kept');
select is(pg_temp.settle(pg_temp.bid(51), 'b-run', pg_temp.ok_runs(pg_temp.res('b51')), pg_temp.counts(1, 1), pg_temp.r51_sections(),
  pg_temp.r51_items(), '"senior"'::jsonb)->>'outcome', 'invalid_request', 'a band that is not an object is an invalid request');
select is(pg_temp.settle(pg_temp.bid(51), 'b-run', jsonb_build_array(pg_temp.run_ok(pg_temp.c(999))), pg_temp.counts(1, 0), null, null)->>'outcome',
  'not_found', 'a run that is not one of the Role build''s Role calls is not found');
select is(pg_temp.settle(pg_temp.bid(51), 'b-run', jsonb_build_array(pg_temp.run_ok(pg_temp.first_run(pg_temp.res('bc')))),
  pg_temp.counts(1, 0), null, null)->>'outcome', 'not_found', 'a Company call is not one of the Role build''s calls');
select is(pg_temp.run_count(pg_temp.bid(51), 'role_context_brain_composition', 'processing'), 1, 'none of those refusals settled the call');

-- Settle, Role 51: the version and its band are published in the settling transaction.
select pg_temp.keep('s51', pg_temp.settle(pg_temp.bid(51), 'b-run', pg_temp.ok_runs(pg_temp.res('b51')),
  pg_temp.counts(5, 4, 1, 0, 0), pg_temp.r51_sections(), pg_temp.r51_items(), pg_temp.band()));
select is(pg_temp.keys_of(pg_temp.res('s51')), array['outcome', 'versionId', 'versionNumber'], 'a published answer carries the version and its number');
select is(pg_temp.res('s51') ->> 'outcome' || ':' || (pg_temp.res('s51') ->> 'versionNumber'), 'published:1', 'the first Role composition is version 1');
select is(pg_temp.bstate(pg_temp.bid(51)), 'published:-:3:extraction_finished:false', 'the build is published with the fence cleared');
select is(pg_temp.bcounts(pg_temp.bid(51)), '1/5/0/0/5/4/1/0/0', 'its counts are the call count and what the model proposed, kept and dropped');
select is(pg_temp.bscope(pg_temp.bid(51)), 'role:' || pg_temp.c(51)::text || ':single:proposed:true:false', 'and the band outcome is proposed');
select is(pg_temp.rlive(51), '1:4:composed:published', 'the Role''s version is live, has four items and names the build that made it');
select is(pg_temp.rlive_band(51), pg_temp.band(), 'the band is on the version');
select is(pg_temp.rlive_sections(51), 'must_have=covered,seniority=covered', 'the seniority section is covered');
select is(pg_temp.rbrain(51), 'role:1:' || (pg_temp.res('s51') ->> 'versionId'), 'the Brain moved to it and its lock version with it');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b51'))), 'succeeded:-:calculated:1234:100', 'the call is settled and priced');
select is(pg_temp.run_output(pg_temp.first_run(pg_temp.res('b51'))), pg_temp.counts(5, 4, 1, 0, 0), 'the run''s output holds the build''s counts only');

-- The unchanged shortcut: nothing the Role build reads differs, so no call is made.
select pg_temp.keep('t2', pg_temp.trig(21, 'item_removed', pg_temp.c(107), pg_temp.c(705), 51));
select is(pg_temp.res('t2')->>'outcome', 'queued', 'a trigger after the publish queues a new Role build');
select is(pg_temp.claim((pg_temp.res('t2')->>'buildId')::uuid)->>'outcome', 'claimed', 'and a run claims it');
select pg_temp.keep('b51b', pg_temp.begin_b((pg_temp.res('t2')->>'buildId')::uuid));
select is(pg_temp.keys_of(pg_temp.res('b51b')), array['outcome', 'versionId', 'versionNumber'], 'an unchanged answer carries the version and its number');
select is(pg_temp.res('b51b')->>'outcome' || ':' || (pg_temp.res('b51b')->>'versionNumber'), 'unchanged:1', 'the input equals the one that made the live version');
select is(pg_temp.bstate((pg_temp.res('t2')->>'buildId')::uuid), 'unchanged:-:1:item_removed:false', 'the build ended unchanged');
select is(pg_temp.run_count((pg_temp.res('t2')->>'buildId')::uuid, 'role_context_brain_composition'), 0, 'no call was written');
select is(pg_temp.rversion_count(51), 1, 'and no version was written');

-- The Company Brain publishing is a new background version: the next Role build reads again.
select is(private.settle_context_brain_build(pg_temp.cbid(21), 'b-run', pg_temp.ok_runs(pg_temp.res('bc')), 'composed', null, null,
  pg_temp.counts(1, 1), pg_temp.csections(array['what_they_do', 'selling_points']), jsonb_build_array(
    pg_temp.item('what_they_do', 1, 'Northwind sells freight software to regional carriers.', 31, jsonb_build_array(
      pg_temp.seg_ev(1, 3, 2, 'Northwind sells freight software to regional carriers.'))),
    pg_temp.member_item('selling_points', 1, 'Northwind tracks carriers in real time.', 21),
    pg_temp.member_item('selling_points', 2, 'Engineers choose their own tools.', 22)), pg_temp.c(900))->>'outcome',
  'published', 'the ten-argument settle door still settles a Company build');
select is(pg_temp.company_live(21), '2:3:composed', 'the Company Brain is on version 2');
select is(pg_temp.bscope(pg_temp.cbid(21)), 'company:-:single:-:false:false', 'and a Company build records no band outcome');
select pg_temp.keep('t3', pg_temp.trig(21, 'item_removed', pg_temp.c(107), pg_temp.c(706), 51));
select is(pg_temp.claim((pg_temp.res('t3')->>'buildId')::uuid)->>'outcome', 'claimed', 'a third Role build is claimed');
select pg_temp.keep('b51c', pg_temp.begin_b((pg_temp.res('t3')->>'buildId')::uuid));
select is(pg_temp.res('b51c')->>'outcome', 'begun', 'a changed Company Brain version is a changed input, so it is composed again');
select is(pg_temp.background_of((pg_temp.res('t3')->>'buildId')::uuid), pg_temp.company_live_id(21), 'the build read the new background version');
select is(pg_temp.res('b51c') #>> '{previousVersion,versionNumber}', '1', 'and the live Role version');
select is(pg_temp.settle((pg_temp.res('t3')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b51c')), pg_temp.counts(5, 4, 1),
  pg_temp.r51_sections(), pg_temp.r51_items(), pg_temp.band())->>'outcome' || ':' || pg_temp.rlive(51), 'unchanged:1:4:composed:published',
  'the store found the content equal to the live version');
select is(pg_temp.bscope((pg_temp.res('t3')->>'buildId')::uuid), 'role:' || pg_temp.c(51)::text || ':single:proposed:true:false',
  'and the unchanged build still records its band outcome');

-- Member content is carried: a Member''s item and a pinned item of the live version are given to the model as kept.
reset role;
set local role provena_migrator;
select pg_temp.keep('member_edit', private.store_context_brain_version(pg_temp.c(21), pg_temp.c(51), pg_temp.rlive_lock(51), 'member_edit',
  null, null, null, pg_temp.c(11), pg_temp.band(),
  pg_temp.rsections(array['must_have', 'anti_pattern', 'salary_band', 'location_rule', 'seniority']),
  jsonb_build_array(
    pg_temp.item('must_have', 1, 'Four or more years of experience is enough.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 2, 1, 'Four plus years is fine for us if the person is strong.'))),
    pg_temp.member_item('anti_pattern', 1, 'No agency veterans.', 5),
    pg_temp.pinned(pg_temp.item('salary_band', 1, 'The salary is £95,000–£115,000 a year.', 2, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Salary: £95,000–£115,000 a year.')))),
    pg_temp.item('location_rule', 1, 'The Platform Engineer works from Lisbon.', 3, jsonb_build_array(
      pg_temp.seg_ev(1, 3, 1, 'the Platform Engineer works from Lisbon'))),
    pg_temp.item('seniority', 1, 'The hire is senior, with four to ten years of experience.', 4, jsonb_build_array(
      pg_temp.seg_ev(1, 2, 2, 'We want someone senior, four to ten years in.')))),
  pg_temp.c(900)));
reset role;
select is(pg_temp.res('member_edit')->>'outcome' || ':' || (pg_temp.res('member_edit')->>'versionNumber'), 'published:2',
  'a Member edit made version 2 with one Member item and one pinned item');
set local role provena_web;
select pg_temp.keep('m51', pg_temp.request(21, 51));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m51')->>'buildId')::uuid)->>'outcome', 'claimed', 'the Member''s build is claimed');
select pg_temp.keep('b51d', pg_temp.begin_b((pg_temp.res('m51')->>'buildId')::uuid));
select is(pg_temp.res('b51d')->>'outcome', 'begun', 'a Member''s request skips the unchanged shortcut');
select is(pg_temp.res('b51d') #>> '{previousVersion,versionNumber}' || ':' || jsonb_array_length(pg_temp.res('b51d') #> '{previousVersion,items}'),
  '2:5', 'it reads version 2 with its five items');
select is(pg_temp.bcounts((pg_temp.res('m51')->>'buildId')::uuid), '1/5/0/2/0/0/0/0/0', 'and counts the Member item and the pinned item as carried');
select is(pg_temp.settle((pg_temp.res('m51')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b51d')), pg_temp.counts(3, 3, 0),
  pg_temp.rsections(array['must_have', 'nice_to_have', 'anti_pattern', 'salary_band', 'location_rule']),
  jsonb_build_array(
    pg_temp.item('must_have', 1, 'Four or more years of experience is enough.', 1, jsonb_build_array(
      pg_temp.seg_ev(1, 2, 1, 'Four plus years is fine for us if the person is strong.'))),
    pg_temp.item('nice_to_have', 1, 'Experience with Terraform is a plus.', 6, jsonb_build_array(
      pg_temp.seg_ev(1, 5, 1, 'Experience with Terraform is a plus for the team.'))),
    pg_temp.member_item('anti_pattern', 1, 'No agency veterans.', 5),
    pg_temp.pinned(pg_temp.item('salary_band', 1, 'The salary is £95,000–£115,000 a year.', 2, jsonb_build_array(
      pg_temp.seg_ev(1, 1, 2, 'Salary: £95,000–£115,000 a year.')))),
    pg_temp.item('location_rule', 1, 'The Platform Engineer works from Lisbon.', 3, jsonb_build_array(
      pg_temp.seg_ev(1, 3, 1, 'the Platform Engineer works from Lisbon')))), null)->>'outcome',
  'published', 'a version without the band is published when the sources earned none');
select is(pg_temp.rlive(51), '3:5:composed:published', 'version 3 is live');
select ok(pg_temp.rlive_band(51) is null, 'with no band');
select is(pg_temp.bscope((pg_temp.res('m51')->>'buildId')::uuid), 'role:' || pg_temp.c(51)::text || ':single:unsupported:true:false',
  'and the build records the gap: the band outcome is unsupported');
select is(pg_temp.rlive_flags(51),
  array['anti_pattern#1:member:false', 'location_rule#1:composed:false', 'must_have#1:composed:false', 'nice_to_have#1:composed:false',
    'salary_band#1:composed:true'], 'the Member item and the pinned item came through with their origin and pin');
select is(pg_temp.rlive_sections(51), 'must_have=covered,seniority=not_covered', 'the seniority section is not covered');

-- Role 53: a band the store refuses fails the build and leaves the live version; a moved Brain supersedes it and
-- queues the next Role build; an archived Role ends it as role_unavailable.
select pg_temp.keep('b53a', pg_temp.begin_b(pg_temp.bid(53)));
select is(pg_temp.res('b53a')->>'outcome' || ':' || (pg_temp.res('b53a')->>'scope'), 'begun:role', 'Role 53''s build begins');
select is(pg_temp.settle(pg_temp.bid(53), 'b-run', pg_temp.ok_runs(pg_temp.res('b53a')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'Clear written communication is required.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 4, 1, 'Clear written communication is required.')))), '{"levelMin":"senior"}'::jsonb),
  '{"outcome":"failed","errorCode":"version_refused"}'::jsonb, 'a band of the wrong shape is refused by the store');
select is(pg_temp.bstate(pg_temp.bid(53)) || ':' || pg_temp.rbrain(53), 'failed:version_refused:1:extraction_finished:false:role:0:-',
  'the build failed as version_refused and the Brain has no version');
select is(pg_temp.bscope(pg_temp.bid(53)), 'role:' || pg_temp.c(53)::text || ':single:-:true:false', 'a refused build records no band outcome');
reset role;
set local role provena_web;
select pg_temp.keep('m53', pg_temp.request(21, 53));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m53')->>'buildId')::uuid)->>'outcome', 'claimed', 'a Member''s rebuild of Role 53 is claimed');
select pg_temp.keep('b53b', pg_temp.begin_b((pg_temp.res('m53')->>'buildId')::uuid));
reset role;
set local role provena_migrator;
select pg_temp.keep('edit53', private.store_context_brain_version(pg_temp.c(21), pg_temp.c(53), pg_temp.rlive_lock(53), 'member_edit',
  null, null, null, pg_temp.c(11), null, pg_temp.rsections(array['anti_pattern']),
  jsonb_build_array(pg_temp.member_item('anti_pattern', 1, 'No flat hierarchies.', 7)), pg_temp.c(900)));
reset role;
select is(pg_temp.res('edit53')->>'versionNumber', '1', 'a Member edit made version 1 of Role 53 after the build read');
set local role provena_worker;
select is(pg_temp.settle((pg_temp.res('m53')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b53b')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'Clear written communication is required.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 4, 1, 'Clear written communication is required.')))), null),
  '{"outcome":"superseded"}'::jsonb, 'a Brain that moved since the read supersedes the Role build');
select is(pg_temp.rcount(53), 3, 'and one new build of the same Role was queued');
select is(pg_temp.bstate(pg_temp.latest_build(53)), 'queued:-:1:member_request:false', 'with the reason of the old one');
select is(pg_temp.bscope(pg_temp.latest_build(53)), 'role:' || pg_temp.c(53)::text || ':-:-:false:false', 'for the same Role');
select is(pg_temp.claim(pg_temp.latest_build(53))->>'outcome', 'claimed', 'the new build is claimed');
select pg_temp.keep('b53c', pg_temp.begin_b(pg_temp.latest_build(53)));
reset role;
select pg_temp.archive_role(53);
set local role provena_worker;
select is(pg_temp.settle(pg_temp.latest_build(53), 'b-run', pg_temp.ok_runs(pg_temp.res('b53c')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'Clear written communication is required.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 4, 1, 'Clear written communication is required.')))), null),
  '{"outcome":"failed","errorCode":"role_unavailable"}'::jsonb, 'a Role archived before the settle ends the build as role_unavailable');
select is(pg_temp.bstate(pg_temp.latest_build(53)), 'failed:role_unavailable:1:member_request:false', 'that is recorded');
select is(pg_temp.rversion_count(53), 1, 'and the live version stayed');
select is(pg_temp.trig(21, 'extraction_finished', pg_temp.c(704), pg_temp.c(704), 53), '{"outcome":"role_archived"}'::jsonb,
  'a trigger for the archived Role is refused');
select is(pg_temp.rcount(53), 3, 'and queues nothing');

-- An archived Role is refused at the claim and at the begin, and by the Member door.
reset role;
set local role provena_web;
select pg_temp.keep('m55', pg_temp.request(21, 55));
reset role;
select pg_temp.archive_role(55);
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m55')->>'buildId')::uuid),
  jsonb_build_object('outcome', 'role_unavailable', 'buildId', pg_temp.res('m55')->>'buildId'), 'a build of a Role archived since it was queued is refused at the claim');
select is(pg_temp.bstate((pg_temp.res('m55')->>'buildId')::uuid), 'failed:role_unavailable:1:member_request:false', 'and ends failed as role_unavailable');
reset role;
set local role provena_web;
select pg_temp.keep('m56', pg_temp.request(21, 56));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m56')->>'buildId')::uuid)->>'outcome', 'claimed', 'a build of Role 56 is claimed');
reset role;
select pg_temp.archive_role(56);
set local role provena_worker;
select is(pg_temp.begin_b((pg_temp.res('m56')->>'buildId')::uuid), '{"outcome":"failed","errorCode":"role_unavailable"}'::jsonb,
  'a Role archived between the claim and the begin ends the build at the begin');
select is(pg_temp.run_count((pg_temp.res('m56')->>'buildId')::uuid, 'role_context_brain_composition') || ':' || pg_temp.bstate((pg_temp.res('m56')->>'buildId')::uuid),
  '0:failed:role_unavailable:1:member_request:false', 'with no call written');
reset role;
set local role provena_web;
select is(pg_temp.request(21, 53), '{"outcome":"role_archived"}'::jsonb, 'the Member door refuses an archived Role');
select is(pg_temp.request(21, 52)->>'outcome', 'not_found', 'and a Role that is not one of the Company''s');
select is(pg_temp.request(22, 51)->>'outcome', 'not_found', 'and a Role asked for under another Company');
reset role;

-- A Role with no Role fact builds nothing, even though the Company Brain has selling points.
set local role provena_web;
select pg_temp.keep('m58', pg_temp.request(21, 58));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m58')->>'buildId')::uuid)->>'outcome', 'claimed', 'the build of a Role with no fact is claimed');
select is(pg_temp.begin_b((pg_temp.res('m58')->>'buildId')::uuid), '{"outcome":"nothing_to_build"}'::jsonb,
  'it ends nothing_to_build: carried items and selling points alone never build');
select is(pg_temp.bstate((pg_temp.res('m58')->>'buildId')::uuid) || ':' || pg_temp.run_count((pg_temp.res('m58')->>'buildId')::uuid, 'role_context_brain_composition'),
  'nothing_to_build:-:1:member_request:false:0', 'no call was written');

-- The ceiling is the Company''s: a Company at 40 calls refuses a Role build too, and the next day counts from zero.
reset role;
set local role provena_migrator;
select pg_temp.keep('bulk54', private.store_context_brain_version(pg_temp.c(21), pg_temp.c(54), 0, 'member_edit',
  null, null, null, pg_temp.c(11), null,
  pg_temp.rsections(array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background', 'salary_band',
    'location_rule', 'seniority', 'selling_point']), pg_temp.bulk_items(), pg_temp.c(900)));
reset role;
select is(pg_temp.res('bulk54')->>'outcome' || ':' || (pg_temp.res('bulk54')->>'versionNumber'), 'published:1',
  'a Role Brain can hold 225 items, 25 in each of its nine sections');
select pg_temp.set_counter(21, 'call_count = 40, updated_at = pg_catalog.now()');
set local role provena_web;
select pg_temp.keep('m54a', pg_temp.request(21, 54));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m54a')->>'buildId')::uuid)->>'outcome', 'claimed', 'Role 54''s build is claimed');
select is(pg_temp.begin_b((pg_temp.res('m54a')->>'buildId')::uuid), '{"outcome":"failed","errorCode":"spend_ceiling_reached"}'::jsonb,
  'a Company at its ceiling is refused for a Role Brain as well');
reset role;
select pg_temp.set_counter(21, 'call_count = 0');
set local role provena_web;
select pg_temp.keep('m54b', pg_temp.request(21, 54));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m54b')->>'buildId')::uuid)->>'outcome', 'claimed', 'a second build of Role 54 is claimed');
select pg_temp.keep('b54', pg_temp.begin_b((pg_temp.res('m54b')->>'buildId')::uuid));
select is(pg_temp.res('b54')->>'path' || ':' || jsonb_array_length(pg_temp.res('b54')->'runs'), 'by_section:8',
  'a Role''s 225 long items take one call for each section but selling_point: it has no fact and no earlier item of its own');
select is((select pg_catalog.array_agg(run_entry ->> 'sectionKey' order by run_ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('b54')->'runs') with ordinality as run_entry(run_entry, run_ordinality)),
  array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background', 'salary_band', 'location_rule',
    'seniority'], 'in Role section order, though the Company Brain has selling points to read as background');
select is(pg_temp.bcounts((pg_temp.res('m54b')->>'buildId')::uuid) || ':' || pg_temp.calls(21), '8/1/0/225/0/0/0/0/0:8:true',
  'eight calls are counted against the Company, and 225 carried items');
select is(pg_temp.bscope((pg_temp.res('m54b')->>'buildId')::uuid), 'role:' || pg_temp.c(54)::text || ':by_section:-:true:false', 'the path is recorded');
select is(pg_temp.settle((pg_temp.res('m54b')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b54')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background', 'salary_band',
    'location_rule', 'seniority', 'selling_point']), pg_temp.bulk_items(), null)->>'outcome',
  'unchanged', 'eight calls and 225 items are accepted by the settle door');
select is(pg_temp.run_count((pg_temp.res('m54b')->>'buildId')::uuid, 'role_context_brain_composition', 'succeeded'), 8, 'and all eight calls were settled');
reset role;

-- A fact for the selling_point section brings its call back: nine calls, one for each of the nine sections.
set local role provena_migrator;
select pg_temp.mkitem(10, pg_temp.c(21), pg_temp.c(54), 'note',
  array['Candidates hear that the team ships weekly and values calm releases.']);
select pg_temp.mkevent(10);
reset role;
set local role provena_worker;
select pg_temp.keep('x10', pg_temp.extract(10, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(54), 'selling_point', 'The team ships weekly and values calm releases.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'the team ships weekly and values calm releases'))))));
reset role;
set local role provena_web;
select pg_temp.keep('m54c', pg_temp.request(21, 54));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m54c')->>'buildId')::uuid)->>'outcome', 'claimed', 'a third build of Role 54 is claimed');
select pg_temp.keep('b54c', pg_temp.begin_b((pg_temp.res('m54c')->>'buildId')::uuid));
select is(pg_temp.res('b54c')->>'path' || ':' || jsonb_array_length(pg_temp.res('b54c')->'runs'), 'by_section:9',
  'a Role with a selling_point fact takes one call for each of its nine sections');
select is((select pg_catalog.array_agg(run_entry ->> 'sectionKey' order by run_ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('b54c')->'runs') with ordinality as run_entry(run_entry, run_ordinality)),
  array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background', 'salary_band', 'location_rule',
    'seniority', 'selling_point'], 'in Role section order, selling_point last');
select is(pg_temp.bcounts((pg_temp.res('m54c')->>'buildId')::uuid) || ':' || pg_temp.calls(21), '9/2/0/225/0/0/0/0/0:17:true',
  'nine more calls are counted against the Company');
select is(pg_temp.settle((pg_temp.res('m54c')->>'buildId')::uuid, 'b-run', pg_temp.ok_runs(pg_temp.res('b54c')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background', 'salary_band',
    'location_rule', 'seniority', 'selling_point']), pg_temp.bulk_items(), null)->>'outcome',
  'unchanged', 'and nine calls are accepted by the settle door');
reset role;

-- An earlier composed selling_point item is something to rework, so a Role that has one and no selling_point fact
-- still gets the selling_point call. Role 57's live version holds 200 long Member items and that one composed item.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.c(57), pg_temp.c(21), 'Cadence Role', 'active', 'UTC', pg_temp.c(11));
select pg_temp.mkitem(17, pg_temp.c(21), pg_temp.c(57), 'job_description',
  array['The role ships weekly releases.', 'Candidates hear that the team ships weekly and values calm releases.']);
select pg_temp.mkevent(17);
reset role;
set local role provena_worker;
select pg_temp.keep('x17', pg_temp.extract(17, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(57), 'must_have', 'The role ships weekly releases.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'The role ships weekly releases.'))))));
reset role;
set local role provena_migrator;
select pg_temp.keep('prev57', private.store_context_brain_version(pg_temp.c(21), pg_temp.c(57), 0, 'member_edit',
  null, null, null, pg_temp.c(11), null,
  pg_temp.rsections(array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background', 'salary_band',
    'location_rule', 'seniority', 'selling_point']),
  pg_temp.bulk_items_without_selling_point() || pg_catalog.jsonb_build_array(
    pg_temp.item('selling_point', 1, 'The team ships weekly and values calm releases.', 77, pg_catalog.jsonb_build_array(
      pg_temp.seg_ev(1, 17, 2, 'Candidates hear that the team ships weekly and values calm releases.')))),
  pg_temp.c(900)));
reset role;
select is(pg_temp.res('prev57')->>'outcome', 'published', 'Role 57 has a live version with a composed selling_point item and no selling_point fact');
set local role provena_web;
select pg_temp.keep('m57', pg_temp.request(21, 57));
reset role;
set local role provena_worker;
select is(pg_temp.claim((pg_temp.res('m57')->>'buildId')::uuid)->>'outcome', 'claimed', 'Role 57''s build is claimed');
select pg_temp.keep('b57', pg_temp.begin_b((pg_temp.res('m57')->>'buildId')::uuid));
select is(pg_temp.res('b57')->>'path' || ':' || jsonb_array_length(pg_temp.res('b57')->'runs'), 'by_section:9',
  'the selling_point section keeps its call because the Role has an earlier composed item there');
select is(pg_temp.res('b57') #>> '{runs,8,sectionKey}', 'selling_point', 'as the last of the nine');
select is(private.settle_context_brain_build((pg_temp.res('m57')->>'buildId')::uuid, 'b-run', (
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('aiRunId', run_entry ->> 'aiRunId', 'outcome', 'failed',
    'errorCode', 'provider_unavailable', 'inputTokenCount', 0, 'outputTokenCount', 0, 'usageMeasurementStatus', 'unknown',
    'providerResponseId', null, 'costMicroUsd', null, 'costCalculationStatus', 'unknown'))
  from pg_catalog.jsonb_array_elements(pg_temp.res('b57') -> 'runs') as run_entry),
  'failed', 'provider_unavailable', false, null, null, null, null, pg_temp.c(900))->>'outcome',
  'failed', 'Role 57''s build ends without publishing, so it is no sweep candidate for an hour');
reset role;

-- The Member door: a Role is accepted, the audit row and the compose event name it.
set local role provena_web;
select pg_temp.keep('m51b', pg_temp.request(21, 51));
select is(pg_temp.keys_of(pg_temp.res('m51b')), array['buildId', 'outboxEventId', 'outcome'], 'a queued answer carries the build and its event');
select is(pg_temp.res('m51b')->>'outcome', 'queued', 'a Member''s request for a Role queues a build');
select is(pg_temp.bstate((pg_temp.res('m51b')->>'buildId')::uuid), 'queued:-:1:member_request:false', 'with the reason member_request');
select is(pg_temp.request(21, 51)->>'outcome', 'coalesced', 'a second request joins the queued build');
reset role;
select is((select audit_row.after_json::text from app.audit_events as audit_row where audit_row.action = 'context_brain.build_requested'
    and audit_row.resource_id = (pg_temp.res('m51b')->>'buildId')::uuid order by audit_row.occurred_at limit 1),
  pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'roleId', pg_temp.c(51), 'outcome', 'queued')::text,
  'the audit row holds the Company, the Role and the outcome');
select is(pg_temp.driver_roles((pg_temp.res('m51b')->>'buildId')::uuid), pg_temp.c(51)::text, 'the compose event names the Role');
select is((select pg_catalog.array_agg(k order by k collate pg_catalog."C")
  from app.outbox_events as event_row cross join pg_catalog.jsonb_object_keys(event_row.payload_json) as k
  where event_row.id = (pg_temp.res('m51b')->>'outboxEventId')::uuid),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId', 'roleId', 'schemaVersion'],
  'and is the registered ids-only envelope');
set local role provena_worker;
select is(pg_temp.trig(21, 'compose_requested', (pg_temp.res('m51b')->>'buildId')::uuid, (pg_temp.res('m51b')->>'outboxEventId')::uuid, 51),
  jsonb_build_object('outcome', 'queued', 'buildId', pg_temp.res('m51b')->>'buildId'), 'the compose event of the Role''s build answers queued');
select is(pg_temp.trig(21, 'compose_requested', (pg_temp.res('m51b')->>'buildId')::uuid, (pg_temp.res('m51b')->>'outboxEventId')::uuid)->>'outcome',
  'not_found', 'and not for a request that names no Role');
select is(pg_temp.trig(21, 'compose_requested', (pg_temp.res('m51b')->>'buildId')::uuid, (pg_temp.res('m51b')->>'outboxEventId')::uuid, 53)->>'outcome',
  'not_found', 'or another Role');
reset role;

-- The Role due check and the sweep. Company 31 has three Roles with a Role fact each.
set local role provena_migrator;
select is(pg_temp.role_due(61) || ':' || pg_temp.role_due(62) || ':' || pg_temp.role_due(63), 'extraction_finished:extraction_finished:extraction_finished',
  'a Role with an extracted Role fact no build has read is due');
select is(pg_temp.role_due(51), 'none', 'a Role with a queued build is not due');
select is(pg_temp.due_roles(21), 'none', 'no other Role of Acme is due');
select is(pg_temp.company_due(21) || ':' || pg_temp.company_due(31), 'none:none', 'and neither is a Company Brain');
reset role;
select pg_temp.archive_role(63);
set local role provena_migrator;
select is(pg_temp.due_roles(31), pg_temp.c(61)::text || ',' || pg_temp.c(62)::text, 'an archived Role is not a sweep candidate');
reset role;
set local role provena_worker;
select pg_temp.keep('sw1', pg_temp.sweep(1));
select is(pg_temp.res('sw1'), '{"outcome":"queued","queuedCount":1,"redispatchedCount":0,"expiredCount":0,"hasMore":true}'::jsonb,
  'with a limit of one the sweep queues one Role and says another is due');
select is(pg_temp.rcount(61) || ':' || pg_temp.rcount(62), '1:0', 'the Role with the lower id was queued first');
select is(pg_temp.bstate(pg_temp.latest_build(61)), 'queued:-:1:extraction_finished:false', 'its reason is extraction_finished');
select is(pg_temp.driver_roles(pg_temp.latest_build(61)), pg_temp.c(61)::text, 'and a compose event naming the Role drives it');
select is(pg_temp.rbrain(61), 'role:0:-', 'the sweep created its Role Brain with no version');
select is(pg_temp.sweep(), '{"outcome":"queued","queuedCount":1,"redispatchedCount":0,"expiredCount":0,"hasMore":false}'::jsonb,
  'the next pass queues the other Role and has nothing more');
select is(pg_temp.rcount(63), 0, 'an archived Role was never queued');
select is(pg_temp.sweep(), '{"outcome":"queued","queuedCount":0,"redispatchedCount":0,"expiredCount":0,"hasMore":false}'::jsonb,
  'a Role with a queued build is not queued again');

-- A queued build whose driver was lost is woken with a compose event naming its Role; an archived Role's ends.
select pg_temp.keep('driver_before', pg_catalog.to_jsonb(pg_temp.event_of(pg_temp.latest_build(61))));
select pg_temp.keep('events_before', pg_catalog.to_jsonb(pg_temp.event_count('provena/context-brain.compose.requested.v1')));
reset role;
select pg_temp.set_build(pg_temp.latest_build(61), $set$updated_at = pg_catalog.statement_timestamp() - interval '16 minutes'$set$);
select pg_temp.set_build(pg_temp.latest_build(62), $set$updated_at = pg_catalog.statement_timestamp() - interval '16 minutes'$set$);
select pg_temp.archive_role(62);
set local role provena_worker;
select is(pg_temp.sweep(), '{"outcome":"queued","queuedCount":0,"redispatchedCount":1,"expiredCount":0,"hasMore":false}'::jsonb,
  'a queued Role build untouched for fifteen minutes is woken');
select isnt(pg_temp.event_of(pg_temp.latest_build(61))::text, pg_temp.res('driver_before') #>> '{}', 'its driver is a new event');
select is(pg_temp.driver_roles(pg_temp.latest_build(61)), pg_temp.c(61)::text, 'which names the Role');
select is(pg_temp.event_count('provena/context-brain.compose.requested.v1') - (pg_temp.res('events_before') #>> '{}')::integer, 1, 'exactly one event was written');
select is(pg_temp.bstate(pg_temp.latest_build(62)), 'failed:role_unavailable:1:extraction_finished:false', 'the queued build of the archived Role ended');

-- A Role whose build used an item that is gone is due again.
select is(pg_temp.claim(pg_temp.latest_build(61))->>'outcome', 'claimed', 'Role 61''s build is claimed');
select pg_temp.keep('b61', pg_temp.begin_b(pg_temp.latest_build(61)));
select is(pg_temp.settle(pg_temp.latest_build(61), 'b-run', pg_temp.ok_runs(pg_temp.res('b61')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'Sweep role one builds internal tools.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 11, 1, 'Sweep role one builds internal tools for analysts.')))), null)->>'outcome',
  'published', 'it publishes');
select is(pg_temp.sweep()->>'queuedCount', '0', 'a Role whose build read every fact is not due');
reset role;
select pg_temp.redact(11);
set local role provena_migrator;
select is(pg_temp.role_due(61), 'item_removed', 'once an item the build used is removed the Role is due again');
reset role;
set local role provena_worker;
select is(pg_temp.sweep()->>'queuedCount', '1', 'and the sweep queues it');
select is(pg_temp.bstate(pg_temp.latest_build(61)), 'queued:-:1:item_removed:false', 'with the reason item_removed');

-- Failed Role builds are not retried at once.
select is(pg_temp.claim(pg_temp.latest_build(61))->>'outcome', 'claimed', 'the rebuild is claimed');
select pg_temp.keep('b61b', pg_temp.begin_b(pg_temp.latest_build(61)));
select is(private.settle_context_brain_build(pg_temp.latest_build(61), 'b-run', jsonb_build_array(jsonb_build_object('aiRunId', pg_temp.first_run(pg_temp.res('b61b')),
  'outcome', 'failed', 'errorCode', 'provider_unavailable', 'inputTokenCount', 0, 'outputTokenCount', 0, 'usageMeasurementStatus', 'unknown',
  'providerResponseId', null, 'costMicroUsd', null, 'costCalculationStatus', 'unknown')), 'failed', 'provider_unavailable', false,
  null, null, null, null, pg_temp.c(900))->>'outcome', 'failed', 'and it fails');
reset role;
set local role provena_migrator;
select is(pg_temp.role_due(61), 'none', 'a Role whose build failed a moment ago is not due');
reset role;
select pg_temp.set_build(pg_temp.latest_build(61), $set$completed_at = pg_catalog.statement_timestamp() - interval '61 minutes'$set$);
set local role provena_migrator;
select is(pg_temp.role_due(61), 'item_removed', 'after an hour it is due again');
reset role;

-- A composing Role build whose run is gone is ended by the sweep once its lease has lapsed, so the Role can be
-- built again after the cooldown. Role builds are ended as Company builds are.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(34), 'Lapse Role Build', 'lapse-role-build', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.c(67), pg_temp.c(34), 'Lapse Role', 'active', 'UTC', pg_temp.c(11));
select pg_temp.mkitem(14, pg_temp.c(34), pg_temp.c(67), 'job_description', array['The lapse role keeps the lights on for analysts.']);
select pg_temp.mkevent(14);
reset role;
set local role provena_worker;
select pg_temp.keep('x14', pg_temp.extract(14, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(67), 'must_have', 'The lapse role keeps the lights on.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'The lapse role keeps the lights on for analysts.'))))));
reset role;
set local role provena_web;
select pg_temp.keep('m67', pg_temp.request(34, 67));
reset role;
set local role provena_worker;
select is(pg_temp.claim(pg_temp.latest_build(67))->>'outcome', 'claimed', 'a Role build of Company 34 is claimed');
select pg_temp.keep('b67', pg_temp.begin_b(pg_temp.latest_build(67)));
select is(pg_temp.run_count(pg_temp.latest_build(67), 'role_context_brain_composition', 'processing'), 1, 'its call is open');
select is(pg_temp.sweep()->>'expiredCount', '0', 'a sweep leaves a Role build whose lease is live alone');
select is(pg_temp.bstate(pg_temp.latest_build(67)), 'composing:-:1:member_request:true', 'it is still composing');
reset role;
select pg_temp.set_build(pg_temp.latest_build(67), $set$lease_expires_at = pg_catalog.statement_timestamp() - interval '1 minute'$set$);
set local role provena_worker;
select pg_temp.keep('sw67', pg_temp.sweep());
select is(pg_temp.res('sw67')->>'expiredCount', '1', 'a sweep ends the Role build whose lease lapsed');
select is(pg_temp.bstate(pg_temp.latest_build(67)), 'failed:lease_expired:1:member_request:false', 'as failed lease_expired, with its fence cleared');
select is(pg_temp.run_count(pg_temp.latest_build(67), 'role_context_brain_composition', 'processing') || ':'
  || pg_temp.run_count(pg_temp.latest_build(67), 'role_context_brain_composition', 'cancelled'), '0:1', 'and its open call is cancelled');
select is(pg_temp.rcount(67), 1, 'nothing is queued while the failure holds the Role back');
select is(pg_temp.sweep()->>'expiredCount', '0', 'a second sweep has nothing to end');
reset role;
select pg_temp.set_build(pg_temp.latest_build(67), $set$completed_at = pg_catalog.statement_timestamp() - interval '61 minutes'$set$);
set local role provena_worker;
select pg_temp.sweep();
select is(pg_temp.bstate(pg_temp.latest_build(67)), 'queued:-:1:extraction_finished:false', 'after the cooldown the Role is queued for a build again');
reset role;

-- A publication that keeps finding an item it cannot resolve is read again three times in a row. The fourth Role
-- build fails as version_refused instead of queueing a fifth, so the sweep''s cooldown holds the Role back.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(33), 'Limit Role Build', 'limit-role-build', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.c(66), pg_temp.c(33), 'Limit Role', 'active', 'UTC', pg_temp.c(11));
select pg_temp.mkitem(15, pg_temp.c(33), pg_temp.c(66), 'job_description', array['The limit role audits the release process.']);
select pg_temp.mkevent(15);
reset role;
set local role provena_worker;
select pg_temp.keep('x15', pg_temp.extract(15, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(66), 'must_have', 'The limit role audits the release process.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'The limit role audits the release process.'))))));
reset role;
set local role provena_web;
select pg_temp.keep('m66', pg_temp.request(33, 66));
reset role;
set local role provena_worker;
select is(pg_temp.claim(pg_temp.latest_build(66))->>'outcome', 'claimed', 'the first build of Role 66 is claimed');
select pg_temp.keep('b66a', pg_temp.begin_b(pg_temp.latest_build(66)));
select is(pg_temp.settle(pg_temp.latest_build(66), 'b-run', pg_temp.ok_runs(pg_temp.res('b66a')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'The limit role audits the release process.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 15, 1, 'A quote the item does not hold.')))), null),
  '{"outcome":"superseded"}'::jsonb, 'the first Role build is superseded and read again');
select is(pg_temp.claim(pg_temp.latest_build(66))->>'outcome', 'claimed', 'the second build of Role 66 is claimed');
select pg_temp.keep('b66b', pg_temp.begin_b(pg_temp.latest_build(66)));
select is(pg_temp.settle(pg_temp.latest_build(66), 'b-run', pg_temp.ok_runs(pg_temp.res('b66b')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'The limit role audits the release process.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 15, 1, 'A quote the item does not hold.')))), null),
  '{"outcome":"superseded"}'::jsonb, 'the second is superseded: one before it was');
select is(pg_temp.claim(pg_temp.latest_build(66))->>'outcome', 'claimed', 'the third build of Role 66 is claimed');
select pg_temp.keep('b66c', pg_temp.begin_b(pg_temp.latest_build(66)));
select is(pg_temp.settle(pg_temp.latest_build(66), 'b-run', pg_temp.ok_runs(pg_temp.res('b66c')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'The limit role audits the release process.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 15, 1, 'A quote the item does not hold.')))), null),
  '{"outcome":"superseded"}'::jsonb, 'the third is superseded: two before it were');
select is(pg_temp.rcount(66), 4, 'three builds are superseded and a fourth is queued');
select is(pg_temp.bstate(pg_temp.latest_build(66)), 'queued:-:1:member_request:false', 'with the reason of the others');
select is(pg_temp.claim(pg_temp.latest_build(66))->>'outcome', 'claimed', 'the fourth build of Role 66 is claimed');
select pg_temp.keep('b66d', pg_temp.begin_b(pg_temp.latest_build(66)));
select is(pg_temp.settle(pg_temp.latest_build(66), 'b-run', pg_temp.ok_runs(pg_temp.res('b66d')), pg_temp.counts(1, 1),
  pg_temp.rsections(array['must_have']), jsonb_build_array(pg_temp.item('must_have', 1, 'The limit role audits the release process.', 1,
    jsonb_build_array(pg_temp.seg_ev(1, 15, 1, 'A quote the item does not hold.')))), null),
  '{"outcome":"failed","errorCode":"version_refused"}'::jsonb, 'the fourth is not read again: three in a row were superseded');
select is(pg_temp.bstate(pg_temp.latest_build(66)), 'failed:version_refused:1:member_request:false', 'it failed as version_refused');
select is(pg_temp.rcount(66), 4, 'and queued nothing');
select is(pg_temp.run_state(pg_temp.first_run(pg_temp.res('b66d'))), 'succeeded:-:calculated:1234:100', 'its call was still settled and priced');
select is(pg_temp.rversion_count(66), 0, 'no version was published');
select pg_temp.sweep();
select is(pg_temp.rcount(66), 4, 'the sweep leaves the Role alone for the cooldown');
reset role;
select pg_temp.set_build(pg_temp.latest_build(66), $set$completed_at = pg_catalog.statement_timestamp() - interval '61 minutes'$set$);
set local role provena_worker;
select pg_temp.sweep();
select is(pg_temp.rcount(66), 5, 'and queues a build again once it has passed');
reset role;

-- What holds after every case above.
select is(pg_temp.role_brain_fingerprint(), pg_temp.res('fingerprint') #>> '{}', 'no build changed a row of the current app''s Role Brain tables');
select is((select pg_catalog.count(*)::integer from (select brain_id, status from app.context_brain_builds
  where status in ('queued', 'composing') group by brain_id, status having pg_catalog.count(*) > 1) as doubled), 0,
  'no Brain has two queued or two composing builds');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.scope = 'role' and build_row.role_id is null), 0, 'every Role build names its Role');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.scope = 'company' and (build_row.background_version_id is not null or build_row.seniority_band_outcome is not null)), 0,
  'no Company build records a background version or a band outcome');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.status in ('published', 'unchanged') and not exists (
    select 1 from app.context_brain_versions as version_row
    where version_row.id = build_row.version_id and version_row.brain_id = build_row.brain_id)), 0,
  'every published or unchanged build names a version of its own Brain');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.scope = 'role' and build_row.status in ('published', 'unchanged') and build_row.call_count > 0
    and build_row.seniority_band_outcome is null), 0,
  'every Role build that composed and published or found its content live recorded its band outcome');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  join app.context_brain_versions as version_row on version_row.id = build_row.version_id
  where build_row.seniority_band_outcome = 'proposed' and version_row.seniority_band_json is null), 0,
  'a proposed band outcome names a version that carries a band');
select is((select pg_catalog.count(*)::integer from app.ai_runs as run_row
  where run_row.capability = 'role_context_brain_composition' and run_row.status = 'succeeded'
    and run_row.cost_calculation_status is distinct from 'calculated'), 0, 'every succeeded Role call was priced');
select is((select pg_catalog.count(*)::integer from app.ai_runs as run_row
  join app.context_brain_builds as build_row on build_row.id::text = run_row.input_manifest_json ->> 'buildId'
  where run_row.capability in ('role_context_brain_composition', 'company_context_brain_composition') and run_row.status = 'processing'
    and build_row.status not in ('queued', 'composing')), 0, 'no call is left open for a build that ended');
select is((select pg_catalog.count(*)::integer from app.outbox_events as event_row
  where event_row.event_type = 'provena/context-brain.compose.requested.v1'
    and event_row.payload_json::text ~* 'northwind|platform|lisbon|salary|agency|terraform|graduate'), 0, 'no compose event carries text');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action = 'context_brain.build_requested'
    and audit_row.after_json::text ~* 'northwind|platform|lisbon|salary|agency|terraform|graduate'), 0, 'no audit row carries text');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.status = 'queued' and not exists (
    select 1 from app.outbox_events as event_row where event_row.id = build_row.driver_outbox_event_id)), 0,
  'every queued build is driven by an event that exists');

select * from finish();
