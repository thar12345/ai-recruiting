-- Context retention: the redaction record, the clock, the timed redaction that keeps the quotes, the three
-- deletion scopes and the Company deletion that removes them, the evidence guard, the Member removal record, the
-- sweeps, and the replaced due-reason checks.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('37400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.h(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.k(n integer) returns text language sql immutable as $fn$
  select pg_catalog.lpad(pg_catalog.to_hex(n), 32, '0');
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

-- An item of the given Company, Role and connection, made the way a door would leave it. A connector item names a
-- connection, a Member item does not. N makes the text unique, because one Company and Role may hold one complete
-- item of a text. The age is how many days ago it was received.
create function pg_temp.mkitem(p_n integer, p_company integer, p_role integer default null,
  p_connection integer default null, p_status text default 'complete', p_texts text[] default null,
  p_age_days integer default 1, p_reason text default 'member_removal')
returns void language plpgsql as $fn$
declare
  texts constant text[] := coalesce(p_texts,
    array['Fixture line one of item ' || p_n::text || '.', 'Fixture line two of item ' || p_n::text || '.']);
  body constant text := pg_catalog.array_to_string(texts, E'\n');
  received constant timestamptz := pg_catalog.statement_timestamp() - pg_catalog.make_interval(days => p_age_days);
  digested constant boolean := p_status in ('complete', 'redacted');
begin
  insert into app.context_items (id, company_id, role_id, connection_id, added_by_member_id, provenance, kind,
    source_group, origin_label, title, part_count, content, content_sha256, byte_length, segment_count, status,
    received_at, receiving_expires_at, completed_at, redacted_at, redaction_reason, correlation_id)
  values (pg_temp.c(100 + p_n), pg_temp.c(p_company), case when p_role is null then null else pg_temp.c(p_role) end,
    case when p_connection is null then null else pg_temp.c(p_connection) end,
    case when p_connection is null then pg_temp.c(11) end,
    case when p_connection is null then 'member' else 'assistant_reported' end,
    'document', case when p_connection is null then 'member_paste' else 'slack' end,
    'Origin ' || p_n::text, 'Retention fixture ' || p_n::text, 1,
    case when p_status = 'complete' then body end,
    case when digested then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex') end,
    case when digested then pg_catalog.octet_length(body) end,
    case when digested then pg_catalog.cardinality(texts) end,
    p_status, received, received + interval '24 hours',
    case when digested then received + interval '1 minute' end,
    case when p_status = 'redacted' then received + interval '2 minutes' end,
    case when p_status = 'redacted' then p_reason end, pg_temp.c(900));
  if digested then
    insert into app.context_item_segments (item_id, position, text)
    select pg_temp.c(100 + p_n), segment.ordinality, case when p_status = 'redacted' then null else segment.body end
    from pg_catalog.unnest(texts) with ordinality as segment(body, ordinality);
  else
    insert into app.context_item_parts (item_id, part_index, content, content_sha256, byte_length, received_at)
    values (pg_temp.c(100 + p_n), 1, body, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex'),
      pg_catalog.octet_length(body), received);
  end if;
end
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
create function pg_temp.extract(p_n integer, p_facts jsonb) returns jsonb language plpgsql as $fn$
declare started jsonb; begun jsonb;
begin
  started := pg_temp.start(p_n);
  begun := private.begin_context_extraction_window((started ->> 'extractionId')::uuid, 'x-run', 1);
  perform private.record_context_extraction_window((started ->> 'extractionId')::uuid, 'x-run', 1,
    (begun ->> 'aiRunId')::uuid, 'succeeded', null, null, p_facts,
    pg_catalog.jsonb_build_object('returned', pg_catalog.jsonb_array_length(p_facts), 'unquoted', 0, 'scope', 0,
      'refused', 0, 'privateIndividual', 0, 'duplicate', 0),
    100, 50, 'reported', 'resp_fixture', 1000, 'calculated');
  return private.complete_context_item_extraction((started ->> 'extractionId')::uuid, 'x-run', pg_temp.c(900));
end
$fn$;

-- Brain payload builders and the publish door, with defaults for everything a case does not vary.
create function pg_temp.secs(p_scope text, p_covered text[]) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('sectionKey', section_key,
    'coverage', case when section_key = any (p_covered) then 'covered' else 'not_covered' end) order by ordinality)
  from pg_catalog.unnest(case p_scope
    when 'company' then array['what_they_do', 'customers_and_business_model', 'competitors',
      'technology_and_engineering', 'stage_and_funding', 'growth_and_momentum', 'founders_and_team',
      'selling_points']
    else array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background',
      'salary_band', 'location_rule', 'seniority', 'selling_point'] end)
    with ordinality as listed(section_key, ordinality);
$fn$;
create function pg_temp.seg(p_position integer, p_item integer, p_segment integer, p_quote text)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('position', p_position, 'kind', 'context_segment',
    'contextItemId', pg_temp.c(100 + p_item), 'segmentPosition', p_segment, 'quote', p_quote, 'webUrl', null,
    'webTitle', null, 'webPublisher', null, 'memberId', null);
$fn$;
create function pg_temp.itm(p_section text, p_position integer, p_text text, p_key integer, p_evidence jsonb)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('sectionKey', p_section, 'position', p_position, 'text', p_text,
    'origin', 'composed', 'stableKey', pg_temp.k(p_key), 'pinned', false, 'evidence', p_evidence);
$fn$;
create function pg_temp.member_item(p_section text, p_position integer, p_text text, p_key integer)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('sectionKey', p_section, 'position', p_position, 'text', p_text,
    'origin', 'member', 'stableKey', pg_temp.k(p_key), 'pinned', false,
    'evidence', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('position', 1, 'kind', 'member_statement',
      'contextItemId', null, 'segmentPosition', null, 'quote', null, 'webUrl', null, 'webTitle', null,
      'webPublisher', null, 'memberId', pg_temp.c(11))));
$fn$;
-- A build's id is c(2000 + n).
create function pg_temp.pub(p_build integer, p_company integer, p_role integer, p_lock bigint, p_secs jsonb, p_items jsonb)
returns jsonb language sql as $fn$
  select private.publish_context_brain_version(pg_temp.c(p_company),
    case when p_role is null then null else pg_temp.c(p_role) end, p_lock, pg_temp.c(81), pg_temp.c(2000 + p_build),
    null, p_secs, p_items, pg_temp.c(900));
$fn$;
create function pg_temp.edit(p_company integer, p_role integer, p_lock bigint, p_secs jsonb, p_items jsonb)
returns jsonb language sql as $fn$
  select private.store_context_brain_version(pg_temp.c(p_company),
    case when p_role is null then null else pg_temp.c(p_role) end, p_lock, 'member_edit', null, null, null,
    pg_temp.c(11), null, p_secs, p_items, pg_temp.c(900));
$fn$;

-- The doors under test, with defaults for everything a case does not vary.
create function pg_temp.redact(p_limit integer default 100) returns jsonb language sql as $fn$
  select private.redact_expired_context_items(p_limit, pg_temp.c(900));
$fn$;
create function pg_temp.process(p_limit integer default 100) returns jsonb language sql as $fn$
  select private.process_context_deletion_requests(p_limit, pg_temp.c(900));
$fn$;
create function pg_temp.sweep(p_limit integer default 1000) returns jsonb language sql as $fn$
  select private.delete_expired_context_records(p_limit, pg_temp.c(900));
$fn$;
create function pg_temp.request(p_scope text, p_company integer, p_connection integer default null,
  p_item integer default null, p_key integer default 800, p_member uuid default pg_temp.c(11),
  p_auth uuid default pg_temp.c(1)) returns jsonb language sql as $fn$
  select private.request_context_deletion(p_member, p_auth, pg_temp.c(p_company), p_scope,
    case when p_connection is null then null else pg_temp.c(p_connection) end,
    case when p_item is null then null else pg_temp.c(100 + p_item) end, pg_temp.c(p_key), pg_temp.c(901));
$fn$;

-- What the doors keep, as text, read as the owner.
create function pg_temp.istate(p_n integer) returns text language sql stable as $fn$
  select coalesce(item_row.status || ':' || coalesce(item_row.redaction_reason, '-') || ':'
    || (item_row.content is null)::text || ':'
    || (select pg_catalog.count(*) from app.context_item_segments as segment_row
        where segment_row.item_id = item_row.id and segment_row.text is not null)::text, 'gone')
  from (select 1) as anchor left join app.context_items as item_row on item_row.id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.xstate(p_n integer) returns text language sql stable as $fn$
  select coalesce(pg_catalog.string_agg(extraction_row.status || ':' || coalesce(extraction_row.error_code, '-'), ',' order by extraction_row.attempt_number), 'none')
  from app.context_item_extractions as extraction_row where extraction_row.item_id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.live_citations(p_n integer) returns integer language sql stable as $fn$
  select pg_catalog.count(*)::integer
  from app.context_brain_item_evidence as evidence_row
  join app.context_brain_items as brain_item_row on brain_item_row.id = evidence_row.item_id
  join app.context_brain_versions as version_row on version_row.id = brain_item_row.version_id
  where evidence_row.context_item_id = pg_temp.c(100 + p_n) and version_row.withdrawn_at is null;
$fn$;
create function pg_temp.build_states(p_company integer) returns text language sql stable as $fn$
  select coalesce(pg_catalog.string_agg(coalesce(build_row.role_id::text, 'company') || ':' || build_row.reason || ':' || build_row.status,
    ',' order by build_row.scope), 'none')
  from app.context_brain_builds as build_row where build_row.company_id = pg_temp.c(p_company);
$fn$;
create function pg_temp.dated(p_n integer) returns boolean language sql stable as $fn$
  select item_row.retention_expires_at is not null from app.context_items as item_row where item_row.id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.days_left(p_n integer) returns integer language sql stable as $fn$
  select pg_catalog.round(extract(epoch from (item_row.retention_expires_at - pg_catalog.statement_timestamp())) / 86400)::integer
  from app.context_items as item_row where item_row.id = pg_temp.c(100 + p_n);
$fn$;
create function pg_temp.clock(p_company integer) returns timestamptz language sql stable as $fn$
  select private.context_retention_expires_at(pg_temp.c(p_company));
$fn$;
create function pg_temp.clock_days(p_company integer) returns text language sql stable as $fn$
  select coalesce(pg_catalog.round(extract(epoch from (private.context_retention_expires_at(pg_temp.c(p_company))
    - pg_catalog.statement_timestamp())) / 86400)::integer::text, 'none');
$fn$;
create function pg_temp.records(p_cause text, p_company integer default null) returns text language sql stable as $fn$
  select coalesce(pg_catalog.string_agg(record_row.scope || ':' || record_row.status || ':' || record_row.item_count::text
    || ':' || record_row.quote_count::text || ':' || record_row.withdrawn_version_count::text,
    ',' order by record_row.requested_at, record_row.item_count, record_row.id), 'none')
  from app.context_redactions as record_row
  where record_row.cause = p_cause and (p_company is null or record_row.company_id = pg_temp.c(p_company));
$fn$;
create function pg_temp.event_count(p_type text) returns integer language sql stable as $fn$
  select pg_catalog.count(*)::integer from app.outbox_events as event_row where event_row.event_type = p_type;
$fn$;
create function pg_temp.audit_count(p_action text) returns integer language sql stable as $fn$
  select pg_catalog.count(*)::integer from app.audit_events as audit_row where audit_row.action = p_action;
$fn$;
create function pg_temp.brain_state(p_company integer, p_role integer default null) returns text language sql stable as $fn$
  select brain_row.lock_version::text || ':' || coalesce(version_row.version_number::text, '-')
  from app.context_brains as brain_row left join app.context_brain_versions as version_row on version_row.id = brain_row.current_version_id
  where brain_row.company_id = pg_temp.c(p_company) and brain_row.role_id is not distinct from
    case when p_role is null then null else pg_temp.c(p_role) end;
$fn$;
create function pg_temp.version_flags(p_company integer, p_role integer default null) returns text language sql stable as $fn$
  select coalesce(pg_catalog.string_agg(version_row.version_number::text || case when version_row.withdrawn_at is null then 'live' else 'out' end,
    ',' order by version_row.version_number), 'none')
  from app.context_brain_versions as version_row
  where version_row.company_id = pg_temp.c(p_company) and version_row.role_id is not distinct from
    case when p_role is null then null else pg_temp.c(p_role) end;
$fn$;
create function pg_temp.quotes_left(p_company integer) returns text language sql stable as $fn$
  select (select pg_catalog.count(*) from app.context_fact_quotes as quote_row where quote_row.company_id = pg_temp.c(p_company))::text
    || ':' || (select pg_catalog.count(*) from app.context_facts as fact_row where fact_row.company_id = pg_temp.c(p_company))::text
    || ':' || (select pg_catalog.count(*) from app.context_brain_item_evidence as evidence_row
      where evidence_row.company_id = pg_temp.c(p_company) and evidence_row.quote is not null)::text
    || ':' || (select pg_catalog.count(*) from app.context_brain_item_evidence as evidence_row
      where evidence_row.company_id = pg_temp.c(p_company) and evidence_row.quote_removed_at is not null)::text;
$fn$;
create function pg_temp.company_due(p_company integer) returns text language sql stable as $fn$
  select coalesce(private.context_brain_build_due_reason(pg_temp.c(p_company)), 'none');
$fn$;
create function pg_temp.role_due(p_role integer) returns text language sql stable as $fn$
  select coalesce(private.role_context_brain_build_due_reason(pg_temp.c(p_role)), 'none');
$fn$;
create function pg_temp.set_item(p_n integer, p_set text) returns void language plpgsql as $fn$
begin
  execute pg_catalog.format('update app.context_items set %s where id = %L', p_set, pg_temp.c(100 + p_n));
end
$fn$;
create function pg_temp.redact_item(p_n integer, p_reason text) returns void language plpgsql as $fn$
begin
  update app.context_items set status = 'redacted', content = null, redacted_at = pg_catalog.statement_timestamp(),
    redaction_reason = p_reason where id = pg_temp.c(100 + p_n);
  update app.context_item_segments set text = null where item_id = pg_temp.c(100 + p_n);
end
$fn$;
create function pg_temp.sweep_counts() returns text language sql stable as $fn$
  select (select pg_catalog.count(*) from app.context_item_refusals)::text
    || ':' || (select pg_catalog.count(*) from app.client_connection_calls)::text
    || ':' || (select pg_catalog.count(*) from app.idempotency_records where scope in
      ('context_item.submit', 'context_item.member_add', 'context_deletion.request'))::text
    || ':' || (select pg_catalog.count(*) from app.mcp_oauth_authorization_requests)::text;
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

-- Fixtures: two Members (one revoked) and the Companies of the cases below.
--   Acme 21: an open Role (51) and a Role archived after its Brain was built (59). Deletion cases.
--   Beta 22: every Role archived long ago, so its text is due. A fact, a quote and a Brain cite item 111.
--   Gamma 23: its last Role archived 60 days ago, so its text is dated but not due. Due-reason cases.
--   Delta 24: an archived Company with an open Role. Epsilon 25: no Role. Zeta 26: an archived and a paused Role.
--   Eta 27: three due items, for the limit. Kappa 29: connection-scope cases and the sweeps.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'retention-owner@example.test', 'Retention Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'retention-revoked@example.test', 'Retention Revoked');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Retention', 'acme-retention', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Retention', 'beta-retention', 'UTC', pg_temp.c(11)),
  (pg_temp.c(23), 'Gamma Retention', 'gamma-retention', 'UTC', pg_temp.c(11)),
  (pg_temp.c(25), 'Epsilon Retention', 'epsilon-retention', 'UTC', pg_temp.c(11)),
  (pg_temp.c(26), 'Zeta Retention', 'zeta-retention', 'UTC', pg_temp.c(11)),
  (pg_temp.c(29), 'Kappa Retention', 'kappa-retention', 'UTC', pg_temp.c(11)),
  (pg_temp.c(30), 'Mu Retention', 'mu-retention', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(24), 'Delta Archived Retention', 'delta-archived-retention', 'UTC', 'archived',
  pg_catalog.now() - interval '100 days', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Open Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(59), pg_temp.c(21), 'Acme Later Archived Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(52), pg_temp.c(22), 'Beta Old Role', 'archived', 'UTC', pg_catalog.now() - interval '120 days', pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(22), 'Beta Newer Role', 'archived', 'UTC', pg_catalog.now() - interval '95 days', pg_temp.c(11)),
  (pg_temp.c(54), pg_temp.c(23), 'Gamma Later Archived Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(55), pg_temp.c(24), 'Delta Open Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(56), pg_temp.c(26), 'Zeta Old Role', 'archived', 'UTC', pg_catalog.now() - interval '200 days', pg_temp.c(11)),
  (pg_temp.c(57), pg_temp.c(26), 'Zeta Paused Role', 'paused', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(58), pg_temp.c(29), 'Kappa Open Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(63), pg_temp.c(30), 'Mu Open Role', 'active', 'UTC', null, pg_temp.c(11));
insert into app.mcp_oauth_clients (id, client_id, kind, client_name, redirect_uris_json, metadata_checksum, metadata_fetched_at)
values (pg_temp.c(101), 'https://retention.example.test/meta', 'cimd', 'Retention Client',
  '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, pg_temp.h('client-101'), pg_catalog.now());
select pg_temp.mkconn(31, 21);
select pg_temp.mkconn(33, 29);
select pg_temp.mkconn(34, 29);
select pg_temp.mkconn(35, 22);
select pg_temp.mkconn(36, 30);
insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
  input_manifest_json, completed_at)
select pg_temp.c(81), 'context_brain_fixture', prompt_row.id, prompt_row.provider, prompt_row.model_default,
  'succeeded', 'context-retention-fixture-' || pg_temp.c(81)::text, '{}'::jsonb, pg_catalog.now()
from app.ai_prompt_versions as prompt_row order by prompt_row.created_at, prompt_row.id limit 1;

-- Acme: 1 and 2 are Company-wide Member items the Company Brain cites, 3 is a Role 51 item and 4 a Role 59 item their
-- Role Brains cite, 5 a connector item and 6 a Member item no Brain cites, 7 was removed by a Member and 8 is a
-- connector item still receiving.
select pg_temp.mkitem(1, 21, null, null, 'complete', array['Alpha sells freight software to regional carriers.']);
select pg_temp.mkitem(2, 21, null, null, 'complete', array['Alpha was founded in Lisbon in 2019.']);
select pg_temp.mkitem(3, 21, 51, null, 'complete', array['The platform engineer needs five years of Rust.']);
select pg_temp.mkitem(4, 21, 59, null, 'complete', array['The data analyst works from the Porto office.']);
select pg_temp.mkitem(5, 21, null, 31, 'complete', array['A connector item nobody cites.']);
select pg_temp.mkitem(6, 21, null, null, 'complete', array['A Member item nobody cites.']);
select pg_temp.mkitem(7, 21, null, null, 'redacted', array['Gone already.']);
select pg_temp.mkitem(8, 21, null, 31, 'receiving', array['Still arriving from the connector.']);
-- Beta: 11 is cited and extracted, 12 is a connector item, 13 belongs to a Role.
select pg_temp.mkitem(11, 22, null, null, 'complete', array['Beta ships container tracking to customs brokers.'], p_age_days => 100);
select pg_temp.mkitem(12, 22, null, 35, 'complete', array['Beta connector item.'], p_age_days => 100);
select pg_temp.mkitem(13, 22, 53, null, 'complete', array['Beta role item.'], p_age_days => 100);
-- Gamma: 21 and 22 are inputs of its Company build, 23 and 24 of its Role build.
select pg_temp.mkitem(21, 23, null, null, 'complete', array['Gamma input one.'], p_age_days => 100);
select pg_temp.mkitem(22, 23, null, null, 'complete', array['Gamma input two.'], p_age_days => 100);
select pg_temp.mkitem(23, 23, 54, null, 'complete', array['Gamma role input three.'], p_age_days => 100);
select pg_temp.mkitem(24, 23, 54, null, 'complete', array['Gamma role input four.'], p_age_days => 100);
select pg_temp.mkitem(31, 24, null, null, 'complete', array['Delta archived Company text.'], p_age_days => 100);
select pg_temp.mkitem(41, 25, null, null, 'complete', array['Epsilon has no Role.']);
select pg_temp.mkitem(51, 26, null, null, 'complete', array['Zeta has an open Role.']);
select pg_temp.mkitem(61, 29, 58, 33, 'complete', array['Kappa connection 33 item.']);
select pg_temp.mkitem(62, 29, 58, 33, 'receiving', array['Kappa connection 33 item still arriving.'], 2);
select pg_temp.mkitem(63, 29, 58, 34, 'complete', array['Kappa connection 34 item.']);
select pg_temp.mkitem(64, 29, 58, 33, 'complete', array['Kappa connection 33 item received later.']);
select pg_temp.mkitem(66, 29, 58, null, 'complete', array['Kappa Member item.']);
select pg_temp.mkitem(101, 30, null, 36, 'complete', array['Mu builds drone dispatch software for farms.']);
select pg_temp.mkitem(102, 30, null, null, 'complete', array['Mu Member item nobody cites.']);
update app.context_items set received_at = pg_catalog.statement_timestamp() + interval '1 hour',
  receiving_expires_at = pg_catalog.statement_timestamp() + interval '25 hours', completed_at = pg_catalog.statement_timestamp() + interval '1 hour'
where id = pg_temp.c(164);
select pg_temp.mkevent(n) from pg_catalog.unnest(array[1, 2, 3, 4, 11, 12, 13, 61, 66, 101]) as n;
reset role;


-- Structure: the revision, the table, its checks and keys, the columns, the indexes and the trigger.
set local role provena_migrator;
select ok(exists(select 1 from app.schema_revisions where revision = '20261130133850'
  and minimum_runtime_revision = '20261130074140' and release_sha is null),
  'the retention revision is additive and keeps the ledger floor');
select has_table('app', 'context_redactions', 'the redaction record table exists');
select is((select pg_catalog.array_agg(column_name::text order by column_name collate pg_catalog."C")
  from information_schema.columns where table_schema = 'app' and table_name = 'context_redactions'),
  array['cause', 'company_id', 'completed_at', 'connection_id', 'correlation_id', 'id', 'item_count', 'item_id',
    'quote_count', 'requested_at', 'requested_by_member_id', 'scope', 'status', 'withdrawn_version_count'],
  'a redaction row has no column that could hold a title or text');
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.context_redactions'::regclass), 'row-level security is enabled on the record table');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.context_redactions'::regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'runtime roles hold no privilege on the record table');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy where policy.polrelid = 'app.context_redactions'::regclass),
  array['backup_select'], 'only the backup read policy exists on the record table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.context_redactions', 'select'),
  'the backup role can read the record table');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row where constraint_row.conrelid = 'app.context_redactions'::regclass),
  array['context_redactions_cause_check', 'context_redactions_cause_pairing_check', 'context_redactions_company_fkey',
    'context_redactions_completion_check', 'context_redactions_connection_fkey', 'context_redactions_counts_check',
    'context_redactions_item_fkey', 'context_redactions_member_fkey', 'context_redactions_pkey',
    'context_redactions_scope_check', 'context_redactions_scope_pairing_check', 'context_redactions_status_check'],
  'the record table has its named checks and keys');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.context_redactions'::regclass and constraint_row.contype = 'f'
    and constraint_row.confdeltype = 'r'), 4, 'every key of the record table restricts deletes');
select is((select pg_catalog.array_agg(index_row.indexname::text order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row where index_row.schemaname = 'app' and index_row.indexname in (
    'client_connection_calls_occurred_idx', 'context_item_refusals_occurred_idx', 'context_redactions_company_idx',
    'context_redactions_pending_idx', 'context_redactions_pending_key', 'mcp_oauth_authorization_requests_unconsumed_idx')),
  array['client_connection_calls_occurred_idx', 'context_item_refusals_occurred_idx', 'context_redactions_company_idx',
    'context_redactions_pending_idx', 'context_redactions_pending_key', 'mcp_oauth_authorization_requests_unconsumed_idx'],
  'the record and sweep indexes exist');
select ok((select pg_catalog.pg_get_indexdef(index_row.indexrelid) like '%NULLS NOT DISTINCT%'
    and pg_catalog.pg_get_indexdef(index_row.indexrelid) like '%pending%'
  from pg_catalog.pg_index as index_row where index_row.indexrelid = 'app.context_redactions_pending_key'::regclass),
  'at most one identical request is pending, nulls included');
select has_column('app', 'context_items', 'redaction_reason', 'an item records why it was redacted');
select has_column('app', 'context_brain_item_evidence', 'quote_removed_at', 'evidence records when its quote was emptied');
select is((select function_row.proname::text from pg_catalog.pg_trigger as trigger_row
  join pg_catalog.pg_proc as function_row on function_row.oid = trigger_row.tgfoid
  where trigger_row.tgrelid = 'app.context_brain_item_evidence'::regclass
    and trigger_row.tgname = 'context_brain_item_evidence_immutable' and not trigger_row.tgisinternal),
  'guard_context_brain_item_evidence', 'the evidence trigger keeps its name and runs the new guard');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.context_brain_item_evidence'::regclass and not trigger_row.tgisinternal), 1,
  'and it is the only trigger on evidence');

-- Functions: who can call what.
select has_function('private', 'context_retention_expires_at', array['uuid'], 'the clock helper exists');
select has_function('private', 'guard_context_brain_item_evidence', array[]::text[], 'the evidence guard exists');
select has_function('private', 'request_context_deletion',
  array['uuid','uuid','uuid','text','uuid','uuid','uuid','uuid'], 'the deletion request door exists');
select has_function('private', 'process_context_deletion_requests', array['integer','uuid'], 'the processing door exists');
select has_function('private', 'redact_expired_context_items', array['integer','uuid'], 'the timed redaction door exists');
select has_function('private', 'delete_expired_context_records', array['integer','uuid'], 'the sweep door exists');
select ok(pg_catalog.has_function_privilege('provena_web',
    'private.request_context_deletion(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.remove_member_context_item(uuid,uuid,uuid,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.request_context_deletion(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)'),
      ('private.remove_member_context_item(uuid,uuid,uuid,uuid)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
      ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the web runtime can call the deletion request door and the Member removal door');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.process_context_deletion_requests(integer,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.redact_expired_context_items(integer,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.delete_expired_context_records(integer,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.process_context_deletion_requests(integer,uuid)'),
      ('private.redact_expired_context_items(integer,uuid)'),
      ('private.delete_expired_context_records(integer,uuid)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
      ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the worker runtime can call the three worker doors');
select ok(not exists(
  select 1 from (values
    ('private.context_retention_expires_at(uuid)'),
    ('private.guard_context_brain_item_evidence()'),
    ('private.context_brain_build_due_reason(uuid)'),
    ('private.role_context_brain_build_due_reason(uuid)')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role can call a helper or a guard');
select is((select pg_catalog.array_agg(proc.proname::text || ':' || proc.provolatile::text || ':' || proc.prosecdef::text
    || ':' || (proc.proconfig = array['search_path=""'])::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.context_retention_expires_at(uuid)'::regprocedure,
    'private.guard_context_brain_item_evidence()'::regprocedure,
    'private.request_context_deletion(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)'::regprocedure,
    'private.process_context_deletion_requests(integer,uuid)'::regprocedure,
    'private.redact_expired_context_items(integer,uuid)'::regprocedure,
    'private.delete_expired_context_records(integer,uuid)'::regprocedure])),
  array['context_retention_expires_at:s:true:true', 'delete_expired_context_records:v:true:true',
    'guard_context_brain_item_evidence:v:true:true', 'process_context_deletion_requests:v:true:true',
    'redact_expired_context_items:v:true:true', 'request_context_deletion:v:true:true'],
  'every new function is security definer with an empty search path, the clock stable and the rest volatile');

-- The checks, by direct insert and update as the owner.
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status, correlation_id)
  values (%L, 'retention', 'company', 'pending', %L)$sql$, pg_temp.c(22), pg_temp.c(900))),
  'context_redactions_cause_pairing_check', 'a retention row is written completed');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status, completed_at,
  requested_by_member_id, correlation_id) values (%L, 'retention', 'company', 'completed', pg_catalog.now(), %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_cause_pairing_check',
  'a retention row has no Member');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status, completed_at,
  requested_by_member_id, correlation_id) values (%L, 'member_removal', 'company', 'completed', pg_catalog.now(), %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_cause_pairing_check',
  'a Member removal is about one item');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status, correlation_id)
  values (%L, 'deletion_request', 'company', 'pending', %L)$sql$, pg_temp.c(22), pg_temp.c(900))),
  'context_redactions_cause_pairing_check', 'a deletion request names the Member who recorded it');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  requested_by_member_id, correlation_id) values (%L, 'deletion_request', 'connection', 'pending', %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_scope_pairing_check',
  'a connection request names its connection');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  connection_id, item_id, requested_by_member_id, correlation_id)
  values (%L, 'deletion_request', 'company', 'pending', %L, null, %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(35), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_scope_pairing_check',
  'a Company request names neither a connection nor an item');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  requested_by_member_id, correlation_id) values (%L, 'deletion_request', 'everything', 'pending', %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_scope_check', 'the scope is one of three words');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  requested_by_member_id, correlation_id) values (%L, 'deletion_request', 'company', 'working', %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_status_check', 'the status is pending or completed');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  correlation_id) values (%L, 'retention', 'company', 'completed', %L)$sql$, pg_temp.c(22), pg_temp.c(900))),
  'context_redactions_completion_check', 'a completed row has a completion time');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  completed_at, item_count, quote_count, correlation_id)
  values (%L, 'retention', 'company', 'completed', pg_catalog.now(), 1, 1, %L)$sql$, pg_temp.c(22), pg_temp.c(900))),
  'context_redactions_counts_check', 'a retention redaction keeps quotes, so it counts none');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  completed_at, item_count, withdrawn_version_count, correlation_id)
  values (%L, 'retention', 'company', 'completed', pg_catalog.now(), 1, 1, %L)$sql$,
  pg_temp.c(22), pg_temp.c(900))), 'context_redactions_counts_check',
  'only a deletion request withdraws versions');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  item_id, requested_by_member_id, completed_at, item_count, withdrawn_version_count, correlation_id)
  values (%L, 'deletion_request', 'item', 'completed', %L, %L, pg_catalog.now(), 1, 1, %L)$sql$,
  pg_temp.c(21), pg_temp.c(106), pg_temp.c(11), pg_temp.c(900))), 'none',
  'an item or connection request withdraws the versions that cite what it deleted');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  item_id, requested_by_member_id, completed_at, item_count, quote_count, correlation_id)
  values (%L, 'deletion_request', 'item', 'completed', %L, %L, pg_catalog.now(), 1, 2, %L)$sql$,
  pg_temp.c(21), pg_temp.c(106), pg_temp.c(11), pg_temp.c(900))), 'none',
  'an item deletion counts the fact quotes it deleted');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  completed_at, item_count, correlation_id) values (%L, 'retention', 'company', 'completed', pg_catalog.now(), -1, %L)$sql$,
  pg_temp.c(22), pg_temp.c(900))), 'context_redactions_counts_check', 'a count is not negative');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  completed_at, item_count, quote_count, withdrawn_version_count, requested_by_member_id, correlation_id)
  values (%L, 'deletion_request', 'company', 'completed', pg_catalog.now(), 1, 3, 2, %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(11), pg_temp.c(900))), 'none', 'a Company deletion may count quotes and withdrawn versions');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  item_id, requested_by_member_id, correlation_id) values (%L, 'deletion_request', 'item', 'pending', %L, %L, %L)$sql$,
  pg_temp.c(21), pg_temp.c(106), pg_temp.c(11), pg_temp.c(900))), 'none', 'an item request names an item of the Company');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  item_id, requested_by_member_id, correlation_id) values (%L, 'deletion_request', 'item', 'pending', %L, %L, %L)$sql$,
  pg_temp.c(22), pg_temp.c(106), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_item_fkey',
  'but not an item of another Company');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_redactions (company_id, cause, scope, status,
  connection_id, requested_by_member_id, correlation_id) values (%L, 'deletion_request', 'connection', 'pending', %L, %L, %L)$sql$,
  pg_temp.c(21), pg_temp.c(33), pg_temp.c(11), pg_temp.c(900))), 'context_redactions_connection_fkey',
  'nor a connection of another Company');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_items set status = 'redacted', content = null,
  redacted_at = pg_catalog.now() where id = %L$sql$, pg_temp.c(106))), 'context_items_redaction_reason_pairing',
  'a redacted item has a reason');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_items set redaction_reason = 'retention' where id = %L$sql$,
  pg_temp.c(106))), 'context_items_redaction_reason_pairing', 'a reason belongs to a redacted item');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_items set redaction_reason = 'whim' where id = %L$sql$,
  pg_temp.c(106))), 'context_items_redaction_reason_check', 'the reason is one of three words');
select is((select pg_temp.istate(7)), 'redacted:member_removal:true:0',
  'a redacted item shows its reason and holds no text');
reset role;

-- The first Company Brain versions and the facts they and the Brains rest on come from the doors that write them.
set local role provena_worker;
select pg_temp.keep('x1', pg_temp.extract(1, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Alpha sells freight software to carriers.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'sells freight software to regional carriers'))))));
select pg_temp.keep('x2', pg_temp.extract(2, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'founders_and_team', 'Alpha was founded in Lisbon in 2019.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'founded in Lisbon in 2019'))))));
select pg_temp.keep('x3', pg_temp.extract(3, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(51), 'must_have', 'Five years of Rust are required.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'needs five years of Rust'))))));
select pg_temp.keep('x11', pg_temp.extract(11, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Beta ships container tracking to brokers.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'container tracking to customs brokers'))))));
select pg_temp.keep('x12', pg_temp.extract(12, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Beta also files customs paperwork.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Beta connector item.'))))));
select pg_temp.keep('x101', pg_temp.extract(101, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Mu builds dispatch software for farms.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'builds drone dispatch software for farms'))))));
select pg_temp.keep('a_v1', pg_temp.pub(1, 21, null, 0, pg_temp.secs('company', array['what_they_do']),
  pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Alpha sells freight software to carriers', 1,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 1, 1, 'sells freight software to regional carriers'))))));
select pg_temp.keep('a_v2', pg_temp.pub(2, 21, null, 1, pg_temp.secs('company', array['founders_and_team']),
  pg_catalog.jsonb_build_array(pg_temp.itm('founders_and_team', 1, 'Alpha was founded in Lisbon in 2019', 2,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 2, 1, 'founded in Lisbon in 2019'))))));
reset role;
set local role provena_migrator;
select pg_temp.keep('a_v3', pg_temp.edit(21, null, 2, pg_temp.secs('company', array['selling_points']),
  pg_catalog.jsonb_build_array(pg_temp.member_item('selling_points', 1, 'Alpha tracks carriers in real time.', 3))));
reset role;
set local role provena_worker;
select pg_temp.keep('a_r51', pg_temp.pub(3, 21, 51, 0, pg_temp.secs('role', array['must_have']),
  pg_catalog.jsonb_build_array(pg_temp.itm('must_have', 1, 'Needs five years of Rust', 4,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 3, 1, 'needs five years of Rust'))))));
select pg_temp.keep('a_r59', pg_temp.pub(4, 21, 59, 0, pg_temp.secs('role', array['must_have']),
  pg_catalog.jsonb_build_array(pg_temp.itm('must_have', 1, 'Works from the Porto office', 5,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 4, 1, 'works from the Porto office'))))));
select pg_temp.keep('m_v1', pg_temp.pub(7, 30, null, 0, pg_temp.secs('company', array['what_they_do']),
  pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Mu builds drone dispatch software', 8,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 101, 1, 'builds drone dispatch software for farms'))))));
select pg_temp.keep('b_v1', pg_temp.pub(5, 22, null, 0, pg_temp.secs('company', array['what_they_do']),
  pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Beta ships container tracking', 6,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 11, 1, 'container tracking to customs brokers'))))));
reset role;

-- Gamma's Brains and builds, which the due-reason cases read. A version needs an active Role, so Gamma's are stored
-- first. Then the Roles that were kept open for the Brains are archived: Role 59 ten days ago, Role 54 sixty days ago.
set local role provena_migrator;
select pg_temp.keep('g_company', pg_temp.edit(23, null, 0, pg_temp.secs('company', array['selling_points']),
  pg_catalog.jsonb_build_array(pg_temp.member_item('selling_points', 1, 'Gamma tracks parcels.', 11))));
select pg_temp.keep('g_role', pg_temp.edit(23, 54, 0, pg_temp.secs('role', array['must_have']),
  pg_catalog.jsonb_build_array(pg_temp.member_item('must_have', 1, 'Gamma wants an engineer.', 12))));
insert into app.context_brain_builds (id, brain_id, company_id, role_id, scope, reason, last_requested_at, status,
  version_id, read_at, completed_at, correlation_id)
select pg_temp.c(1100 + case when brain_row.role_id is null then 0 else 1 end), brain_row.id, brain_row.company_id,
  brain_row.role_id, brain_row.scope, 'extraction_finished', pg_catalog.now() - interval '2 hours', 'unchanged',
  brain_row.current_version_id, pg_catalog.now() - interval '1 hour', pg_catalog.now() - interval '1 hour', pg_temp.c(900)
from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(23);
insert into app.context_brain_build_inputs (build_id, company_id, context_item_id, fact_count) values
  (pg_temp.c(1100), pg_temp.c(23), pg_temp.c(121), 1), (pg_temp.c(1100), pg_temp.c(23), pg_temp.c(122), 1),
  (pg_temp.c(1101), pg_temp.c(23), pg_temp.c(123), 1), (pg_temp.c(1101), pg_temp.c(23), pg_temp.c(124), 1);
select is(pg_temp.clock_days(23), 'none', 'a Company whose last Role is still active has no day');
update app.roles set status = 'archived', archived_at = pg_catalog.now() - interval '10 days' where id = pg_temp.c(59);
update app.roles set status = 'archived', archived_at = pg_catalog.now() - interval '60 days' where id = pg_temp.c(54);
reset role;
select is((select pg_temp.res('x1') ->> 'outcome' || ':' || (pg_temp.res('x2') ->> 'outcome') || ':' || (pg_temp.res('x3') ->> 'outcome')
    || ':' || (pg_temp.res('x11') ->> 'outcome') || ':' || (pg_temp.res('x12') ->> 'outcome')
    || ':' || (pg_temp.res('x101') ->> 'outcome')), 'extracted:extracted:extracted:extracted:extracted:extracted',
  'six items have extracted facts with their quotes');
select is((select pg_temp.res('a_v1') ->> 'outcome' || ':' || (pg_temp.res('a_v2') ->> 'outcome') || ':' || (pg_temp.res('a_v3') ->> 'outcome')
    || ':' || (pg_temp.res('a_r51') ->> 'outcome') || ':' || (pg_temp.res('a_r59') ->> 'outcome')
    || ':' || (pg_temp.res('b_v1') ->> 'outcome') || ':' || (pg_temp.res('m_v1') ->> 'outcome')),
  'published:published:published:published:published:published:published',
  'the Brains cite the items by segment and quote');

set local role provena_migrator;
select is(pg_temp.brain_state(21), '3:3', 'the Company Brain points at its Member version after two composed ones');
select is(pg_temp.version_flags(21), '1live,2live,3live', 'and none of its versions is withdrawn');
select is(pg_temp.quotes_left(21), '3:3:4:0', 'Acme has three facts with their quotes and four evidence quotes');
select is(pg_temp.quotes_left(22), '2:2:1:0', 'Beta has two facts with their quotes and one evidence quote');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_brain_item_evidence set quote = null,
  quote_removed_at = pg_catalog.now() where id = (select evidence_row.id from app.context_brain_item_evidence as evidence_row
  where evidence_row.context_item_id = %L)$sql$, pg_temp.c(101))), '55000',
  'a quote of a live version is not emptied');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_brain_item_evidence set quote = 'Changed'
  where context_item_id = %L$sql$, pg_temp.c(101))), '55000', 'a quote is not changed');
select is(pg_temp.try_sql('delete from app.context_brain_item_evidence'), '55000', 'evidence is not deleted');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_brain_item_evidence set segment_position = 2
  where context_item_id = %L$sql$, pg_temp.c(101))), '55000', 'no other column of evidence changes');
select is(pg_temp.try_sql($sql$update app.context_brain_item_evidence set quote_removed_at = pg_catalog.now()
  where kind = 'member_statement'$sql$), '55000', 'a Member statement row does not change either');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_brain_item_evidence select * from pg_catalog.jsonb_populate_record(
    null::app.context_brain_item_evidence, %L::jsonb)$sql$, (select pg_catalog.to_jsonb(evidence_row)
      || pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(), 'position', 5, 'quote', null)
      from app.context_brain_item_evidence as evidence_row where evidence_row.context_item_id = pg_temp.c(101)))),
  'context_brain_item_evidence_pairing_check', 'a context segment row has a quote or a removal time');
select is(pg_temp.try_sql(pg_catalog.format($sql$insert into app.context_brain_item_evidence select * from pg_catalog.jsonb_populate_record(
    null::app.context_brain_item_evidence, %L::jsonb)$sql$, (select pg_catalog.to_jsonb(evidence_row)
      || pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(), 'position', 5, 'quote_removed_at', pg_catalog.now())
      from app.context_brain_item_evidence as evidence_row where evidence_row.context_item_id = pg_temp.c(101)))),
  'context_brain_item_evidence_pairing_check', 'but not both');
reset role;

-- The clock: an open Role, every Role archived, a Company archived, no Role at all.
set local role provena_migrator;
select is(pg_temp.clock_days(21), 'none', 'a Company with an open Role has no day');
select is(pg_temp.clock_days(22), '-5', 'a Company whose Roles are all archived has a day 90 days after the later archive');
select is(pg_temp.clock_days(24), '-10', 'an archived Company counts from its own archive date, an open Role or not');
select is(pg_temp.clock_days(25), 'none', 'a Company with no Role has no day');
select is(pg_temp.clock_days(26), 'none', 'a paused Role is open');
select is(pg_temp.clock(29) is null, true, 'a Company with an open Role has no day');
select is(private.context_retention_expires_at(pg_temp.c(999)) is null, true, 'an unknown Company has none');
select is(pg_temp.clock_days(23), '30', 'a Role archived 60 days ago leaves 30 days');
select is((select private.context_retention_expires_at(pg_temp.c(23)) = pg_catalog.timezone('UTC',
    pg_catalog.timezone('UTC', role_row.archived_at) + interval '90 days')
  from app.roles as role_row where role_row.id = pg_temp.c(54)), true, 'the day is the archive time plus 90 UTC days');
reset role;

select is(pg_temp.res('g_company') ->> 'outcome' || ':' || (pg_temp.res('g_role') ->> 'outcome'), 'published:published',
  'Gamma has a Company Brain and a Role Brain, each with a build that read items');

set local role provena_migrator;
select is(pg_temp.company_due(23) || ':' || pg_temp.role_due(54), 'none:none',
  'before any redaction neither Brain of Gamma is due');

-- Timed redaction, first call: Beta (every Role archived 95 and 120 days ago) and Delta (an archived Company) are
-- due, Gamma is only dated, and no other Company has a date.
select is(pg_temp.istate(11) || '|' || pg_temp.istate(31) || '|' || pg_temp.istate(21),
  'complete:-:false:1|complete:-:false:1|complete:-:false:1', 'before the job the texts are in place');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row where item_row.retention_expires_at is not null),
  0, 'and no item has a date');
reset role;
set local role provena_worker;
select pg_temp.keep('t1', pg_temp.redact());
reset role;
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('t1')), array['clearedCount', 'datedCount', 'hasMore', 'outcome', 'redactedCount'],
  'the answer holds counts and a flag, never an identifier');
select is(pg_temp.res('t1'), jsonb_build_object('outcome', 'redacted', 'datedCount', 8, 'clearedCount', 0,
  'redactedCount', 4, 'hasMore', false),
  'eight items were dated (Beta three, Delta one, Gamma four) and four redacted (Beta three, Delta one)');
select is(pg_temp.istate(11) || '|' || pg_temp.istate(12) || '|' || pg_temp.istate(13) || '|' || pg_temp.istate(31),
  'redacted:retention:true:0|redacted:retention:true:0|redacted:retention:true:0|redacted:retention:true:0',
  'a due item has no content and no segment text, and the reason retention');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row
  where item_row.company_id = pg_temp.c(22) and item_row.status = 'redacted' and item_row.redacted_at is not null
    and item_row.completed_at is not null and item_row.content_sha256 ~ '^[a-f0-9]{64}$' and item_row.title like 'Retention fixture %'
    and item_row.origin_label like 'Origin %' and item_row.kind = 'document' and item_row.source_group in ('member_paste', 'slack')
    and item_row.byte_length > 0 and item_row.segment_count > 0), 3,
  'it keeps its title, origin, kind, source group, completion time and digest');
select is((select pg_catalog.count(*)::integer from app.context_item_segments as segment_row
  where segment_row.item_id = pg_temp.c(111)), 1, 'and the segment position stays');
select is(pg_temp.istate(21) || '|' || pg_temp.dated(21)::text || '|' || pg_temp.days_left(21)::text,
  'complete:-:false:1|true|30', 'Gamma is dated 30 days out and untouched');
select is(pg_temp.istate(1) || '|' || pg_temp.dated(1)::text || '|' || pg_temp.dated(41)::text || '|' || pg_temp.dated(51)::text
    || '|' || pg_temp.dated(61)::text, 'complete:-:false:1|false|false|false|false',
  'a Company with an open Role, with no Role, or with a paused Role has no date');
select is(pg_temp.records('retention'), 'company:completed:1:0:0,company:completed:3:0:0',
  'one record per Company that lost text, with its count');
select is((select pg_catalog.count(*)::integer from app.context_redactions as record_row
  where record_row.cause = 'retention' and record_row.requested_by_member_id is null and record_row.connection_id is null
    and record_row.item_id is null and record_row.completed_at is not null), 2, 'and a retention record has no Member and no target');
select is(pg_temp.quotes_left(22), '2:2:1:0', 'the facts, their quotes and the Brain evidence quote of Beta are kept');
select is(pg_temp.brain_state(22) || ':' || pg_temp.version_flags(22), '1:1:1live',
  'the live Brain version of Beta is still current and not withdrawn');
select is(pg_temp.event_count('provena/context-item.removed.v1') || ':' || pg_temp.audit_count('context_item.removed'), '0:0',
  'a timed redaction writes no removal event and no audit row');
reset role;

set local role provena_worker;
select pg_temp.keep('t2', pg_temp.redact());
reset role;
set local role provena_migrator;
select is(pg_temp.res('t2'), jsonb_build_object('outcome', 'redacted', 'datedCount', 0, 'clearedCount', 0,
  'redactedCount', 0, 'hasMore', false), 'a second call finds nothing to do');
select is(pg_temp.records('retention'), 'company:completed:1:0:0,company:completed:3:0:0', 'and writes no record');
reset role;

-- Skipped by extraction: a redacted item cannot be extracted, and the sweep does not queue it.
set local role provena_worker;
select is(pg_temp.start(12)->>'outcome', 'not_extractable', 'an item redacted by the clock is not extractable');
select pg_temp.keep('rq', private.requeue_context_item_extractions(25, pg_temp.c(900)));
reset role;
set local role provena_migrator;
select is((select pg_catalog.string_agg(extraction_row.item_id::text || ':' || extraction_row.status || ':' || extraction_row.attempt_number::text,
    ',' order by extraction_row.item_id) from app.context_item_extractions as extraction_row
  where extraction_row.item_id = any (array[pg_temp.c(112), pg_temp.c(113), pg_temp.c(131)])),
  pg_temp.c(112)::text || ':extracted:1',
  'the requeue sweep gave no new attempt to a redacted item, only the finished one of 12 remains');
reset role;

-- The Brain cannot cite a redacted segment: a publish that names Beta's redacted item fails closed.
set local role provena_worker;
select is(pg_temp.pub(6, 22, null, 1, pg_temp.secs('company', array['founders_and_team']),
    pg_catalog.jsonb_build_array(pg_temp.itm('founders_and_team', 1, 'Beta ships to brokers', 7,
      pg_catalog.jsonb_build_array(pg_temp.seg(1, 11, 1, 'container tracking to customs brokers')))))
  - 'itemIndex', jsonb_build_object('outcome', 'invalid_version', 'reason', 'evidence_unresolved'),
  'a version that cites a redacted segment is refused');
reset role;

-- The clock moves with the Roles: a new Role clears the date, archiving it dates the items again.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, created_by_member_id)
values (pg_temp.c(60), pg_temp.c(23), 'Gamma Reopened Role', 'draft', pg_temp.c(11));
reset role;
set local role provena_worker;
select pg_temp.keep('t3', pg_temp.redact());
reset role;
set local role provena_migrator;
select is(pg_temp.res('t3'), jsonb_build_object('outcome', 'redacted', 'datedCount', 0, 'clearedCount', 4,
  'redactedCount', 0, 'hasMore', false), 'a new Role clears the date of every complete item of the Company');
select is(pg_temp.dated(21)::text || pg_temp.dated(24)::text, 'falsefalse', 'and nothing is dated');
update app.roles set status = 'archived', time_zone = 'UTC', archived_at = pg_catalog.now() - interval '1 day' where id = pg_temp.c(60);
reset role;
set local role provena_worker;
select pg_temp.keep('t4', pg_temp.redact());
reset role;
set local role provena_migrator;
select is(pg_temp.res('t4'), jsonb_build_object('outcome', 'redacted', 'datedCount', 4, 'clearedCount', 0,
  'redactedCount', 0, 'hasMore', false), 'archiving it dates them again');
select is(pg_temp.days_left(21)::text, '89', 'from that archive date, not the earlier one');
reset role;

-- Eta: three due items and a limit of two.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(27), 'Eta Retention', 'eta-retention', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id)
values (pg_temp.c(61), pg_temp.c(27), 'Eta Old Role', 'archived', 'UTC', pg_catalog.now() - interval '150 days', pg_temp.c(11));
select pg_temp.mkitem(71, 27, p_age_days => 100);
select pg_temp.mkitem(72, 27, p_age_days => 100);
select pg_temp.mkitem(73, 27, p_age_days => 100);
select pg_temp.mkevent(71);
reset role;
set local role provena_worker;
select pg_temp.keep('eta_start', pg_temp.start(71));
select pg_temp.keep('t5', pg_temp.redact(2));
select pg_temp.keep('t6', pg_temp.redact(2));
reset role;
set local role provena_migrator;
select is(pg_temp.res('t5'), jsonb_build_object('outcome', 'redacted', 'datedCount', 3, 'clearedCount', 0,
  'redactedCount', 2, 'hasMore', true), 'the limit bounds a call and the answer says more is waiting');
select is(pg_temp.res('t6'), jsonb_build_object('outcome', 'redacted', 'datedCount', 0, 'clearedCount', 0,
  'redactedCount', 1, 'hasMore', false), 'the next call finishes it');
select is(pg_temp.records('retention', 27), 'company:completed:2:0:0,company:completed:1:0:0', 'each call wrote its own record');
select is(pg_temp.res('eta_start') ->> 'outcome' || ':' || pg_temp.xstate(71), 'claimed:cancelled:item_unavailable',
  'an extraction still open for an item the clock redacted is cancelled with it');
reset role;
-- Theta: its Role was archived 150 days ago. An item received 100 days ago is past its day and one received 10 days
-- ago keeps until 90 days after it arrived.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(28), 'Theta Retention', 'theta-retention', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id)
values (pg_temp.c(62), pg_temp.c(28), 'Theta Old Role', 'archived', 'UTC', pg_catalog.now() - interval '150 days', pg_temp.c(11));
select pg_temp.mkitem(75, 28, p_age_days => 100);
select pg_temp.mkitem(76, 28, p_age_days => 10);
reset role;
set local role provena_worker;
select pg_temp.keep('t7', pg_temp.redact());
reset role;
set local role provena_migrator;
select is(pg_temp.res('t7'), jsonb_build_object('outcome', 'redacted', 'datedCount', 2, 'clearedCount', 0,
  'redactedCount', 1, 'hasMore', false), 'an item received after the Company''s day is dated and not redacted');
select is(pg_temp.istate(75) || '|' || pg_temp.istate(76), 'redacted:retention:true:0|complete:-:false:2',
  'the old item is redacted and the one that arrived 10 days ago stays');
select is(pg_temp.days_left(76)::text || ':' || pg_temp.days_left(75)::text, '80:-10',
  'its day is 90 days after it was received, and the old item''s is its own 90 days');
select is(pg_temp.clock_days(28), '-60', 'while the Company''s own day passed 60 days ago');
reset role;
set local role provena_worker;
select is(private.redact_expired_context_items(0, pg_temp.c(900)), jsonb_build_object('outcome', 'invalid_request'),
  'a limit of zero is an answer, not an error');
select is(private.redact_expired_context_items(101, pg_temp.c(900)), jsonb_build_object('outcome', 'invalid_request'),
  'so is a limit above 100');
select is(private.redact_expired_context_items(5, null), jsonb_build_object('outcome', 'invalid_request'),
  'and a missing correlation id');
select is(private.process_context_deletion_requests(101, pg_temp.c(900)), jsonb_build_object('outcome', 'invalid_request'),
  'the processing door checks its limit the same way');
select is(private.delete_expired_context_records(1001, pg_temp.c(900)), jsonb_build_object('outcome', 'invalid_request'),
  'the sweep door allows 1000');
reset role;

-- The Brains of Gamma: a redaction by the clock does not make a build due, a removal by a client or a Member does.
set local role provena_migrator;
select pg_temp.redact_item(21, 'retention');
select pg_temp.redact_item(23, 'retention');
select is(pg_temp.company_due(23) || ':' || pg_temp.role_due(54), 'none:none',
  'inputs redacted by the clock do not make either build due');
select pg_temp.redact_item(22, 'deletion_request');
select is(pg_temp.company_due(23), 'item_removed', 'an input redacted at a client''s request makes the Company build due');
select is(pg_temp.role_due(54), 'none', 'and the Role build is not due while its own inputs are in order');
select pg_temp.redact_item(24, 'member_removal');
select is(pg_temp.role_due(54), 'item_removed', 'an input a Member removed makes the Role build due');
reset role;

-- The deletion request door.
set local role provena_web;
select is(pg_temp.request('company', 21, p_member => pg_temp.c(12), p_auth => pg_temp.c(2)), jsonb_build_object('outcome', 'actor_forbidden'),
  'a revoked Member cannot record a request');
select is(pg_temp.request('company', 21, p_auth => pg_temp.c(2)), jsonb_build_object('outcome', 'actor_forbidden'),
  'a Member and an auth user that do not belong together are forbidden');
select is(pg_temp.request('item', 21), jsonb_build_object('outcome', 'invalid_request'), 'an item request needs an item');
select is(pg_temp.request('company', 21, p_item => 1), jsonb_build_object('outcome', 'invalid_request'),
  'a Company request names no item');
select is(pg_temp.request('company', 21, p_connection => 31), jsonb_build_object('outcome', 'invalid_request'),
  'nor a connection');
select is(pg_temp.request('connection', 21), jsonb_build_object('outcome', 'invalid_request'), 'a connection request needs a connection');
select is(pg_temp.request('connection', 21, p_connection => 31, p_item => 1), jsonb_build_object('outcome', 'invalid_request'),
  'and no item');
select is(pg_temp.request('everything', 21), jsonb_build_object('outcome', 'invalid_request'), 'the scope is one of three words');
select is(private.request_context_deletion(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), 'company', null, null, null, pg_temp.c(901)),
  jsonb_build_object('outcome', 'invalid_request'), 'a request needs its idempotency key');
select is(pg_temp.request('company', 999), jsonb_build_object('outcome', 'not_found'), 'an unknown Company is not found');
select is(pg_temp.request('connection', 22, p_connection => 31), jsonb_build_object('outcome', 'not_found'),
  'a connection of another Company is not found');
select is(pg_temp.request('item', 22, p_item => 1), jsonb_build_object('outcome', 'not_found'), 'an item of another Company is not found');
select is(pg_temp.request('item', 21, p_item => 8), jsonb_build_object('outcome', 'not_found'),
  'an item still receiving is not found: the sweep deletes it');
select is(pg_temp.request('item', 21, p_item => 7), jsonb_build_object('outcome', 'already_redacted', 'itemId', pg_temp.c(107)),
  'an item that is already redacted says so');
reset role;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.context_redactions as record_row where record_row.cause = 'deletion_request'), 0,
  'no refusal wrote a request');
select is(pg_temp.audit_count('context_deletion.requested'), 0, 'and none wrote an audit row');
reset role;

-- Item scope, a Member item and a connector item: recorded, replayed, found pending, then carried out.
set local role provena_web;
select pg_temp.keep('rq6', pg_temp.request('item', 21, p_item => 6, p_key => 801));
select pg_temp.keep('rq5', pg_temp.request('item', 21, p_item => 5, p_key => 802));
select pg_temp.keep('rq6again', pg_temp.request('item', 21, p_item => 6, p_key => 801));
select pg_temp.keep('rq6other', pg_temp.request('item', 21, p_item => 6, p_key => 803));
select pg_temp.keep('rq6conflict', pg_temp.request('item', 21, p_item => 5, p_key => 801));
reset role;
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('rq6')), array['outcome', 'requestId'], 'a recorded answer holds the outcome and the request id');
select is(pg_temp.res('rq6') ->> 'outcome' || ':' || (pg_temp.res('rq5') ->> 'outcome'), 'recorded:recorded',
  'a request for a Member item and for a connector item is recorded');
select is(pg_temp.res('rq6again'), pg_temp.res('rq6'), 'the same key and request replays the first answer');
select is(pg_temp.res('rq6other'), jsonb_build_object('outcome', 'already_pending', 'requestId', pg_temp.res('rq6') ->> 'requestId'),
  'another key for the same target finds the pending request');
select is(pg_temp.res('rq6conflict'), jsonb_build_object('outcome', 'idempotency_conflict'),
  'the same key for another request is a conflict');
select is((select pg_catalog.count(*)::integer from app.context_redactions as record_row where record_row.cause = 'deletion_request'),
  2, 'two requests are stored');
select is((select record_row.status || ':' || record_row.scope || ':' || (record_row.requested_by_member_id = pg_temp.c(11))::text
    || ':' || record_row.item_count::text || ':' || (record_row.completed_at is null)::text
  from app.context_redactions as record_row where record_row.id = (pg_temp.res('rq6') ->> 'requestId')::uuid),
  'pending:item:true:0:true', 'a request is pending, names its Member and has counted nothing');
select is((select pg_catalog.count(*)::integer from app.idempotency_records as record_row
  where record_row.scope = 'context_deletion.request' and record_row.expires_at > pg_catalog.now() + interval '29 days'), 2,
  'recorded requests are remembered for 30 days');
select is((select audit_row.after_json::text from app.audit_events as audit_row
  where audit_row.action = 'context_deletion.requested' and audit_row.resource_id = (pg_temp.res('rq6') ->> 'requestId')::uuid),
  pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'scope', 'item', 'connectionId', null, 'itemId', pg_temp.c(106))::text,
  'the audit row holds ids only');
select is(pg_temp.audit_count('context_deletion.requested'), 2, 'one audit row per recorded request');
select is(pg_temp.istate(6) || '|' || pg_temp.istate(5), 'complete:-:false:1|complete:-:false:1',
  'nothing was redacted by recording the request');
reset role;
set local role provena_worker;
select pg_temp.keep('p1', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('p1')), array['completedCount', 'hasMore', 'itemCount', 'outcome', 'purgedCount'], 'the processing answer holds counts and a flag');
select is(pg_temp.res('p1'), jsonb_build_object('outcome', 'processed', 'completedCount', 2, 'itemCount', 2, 'purgedCount', 0, 'hasMore', false),
  'the next run carries both out');
select is(pg_temp.istate(6) || '|' || pg_temp.istate(5), 'redacted:deletion_request:true:0|redacted:deletion_request:true:0',
  'the Member item and the connector item are redacted at a client''s request');
select is(pg_temp.records('deletion_request', 21), 'item:completed:1:0:0,item:completed:1:0:0', 'each request counted its item and no quote');
select is(pg_temp.quotes_left(21), '3:3:4:0', 'an item request leaves facts, quotes and evidence alone');
select is(pg_temp.version_flags(21) || '|' || pg_temp.brain_state(21), '1live,2live,3live|3:3', 'and withdraws no version');
reset role;
set local role provena_worker;
select is(pg_temp.process(), jsonb_build_object('outcome', 'processed', 'completedCount', 0, 'itemCount', 0, 'purgedCount', 0, 'hasMore', false),
  'a second run finds nothing pending');
reset role;
set local role provena_web;
select is(pg_temp.request('item', 21, p_item => 6, p_key => 804), jsonb_build_object('outcome', 'already_redacted', 'itemId', pg_temp.c(106)),
  'a finished item now answers already_redacted');
reset role;

-- Connection scope: Kappa's connection 33 holds 61 (complete), 62 (receiving, two days old, with a part), 64 (received
-- an hour from now); connection 34 holds 63 and a Member added 66.
set local role provena_worker;
select pg_temp.keep('x61', pg_temp.extract(61, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(58), 'must_have', 'The Kappa role needs a connection item.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Kappa connection 33 item.'))))));
select pg_temp.keep('x66', pg_temp.start(66));
reset role;
set local role provena_migrator;
select is(pg_temp.quotes_left(29), '1:1:0:0', 'a connector item of Kappa has a fact with its quote');
select is(pg_temp.xstate(66), 'extracting:-', 'and a Member item has an extraction still open');
reset role;
set local role provena_web;
select pg_temp.keep('rc', pg_temp.request('connection', 29, p_connection => 33, p_key => 805));
reset role;
set local role provena_worker;
select pg_temp.keep('p2', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('rc') ->> 'outcome', 'recorded', 'a request for a connection is recorded');
select is(pg_temp.res('p2'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 2, 'purgedCount', 0, 'hasMore', false),
  'it covers the complete item and the one still receiving');
select is(pg_temp.istate(61) || '|' || pg_temp.istate(62), 'redacted:deletion_request:true:0|gone',
  'the complete item is redacted and the receiving one is deleted');
select is((select pg_catalog.count(*)::integer from app.context_item_parts as part_row where part_row.item_id = pg_temp.c(162)), 0,
  'with its parts');
select is(pg_temp.istate(63) || '|' || pg_temp.istate(66), 'complete:-:false:1|complete:-:false:1',
  'another connection''s item and a Member item stay');
select is(pg_temp.istate(64), 'complete:-:false:1', 'an item received after the request stays');
select is(pg_temp.records('deletion_request', 29), 'connection:completed:2:1:0', 'the record counts both items and the one quote');
select is(pg_temp.quotes_left(29), '0:0:0:0', 'the facts and quotes read out of the connection''s items are deleted with them');
reset role;
set local role provena_web;
select pg_temp.keep('ri', pg_temp.request('item', 29, p_item => 66, p_key => 809));
reset role;
set local role provena_worker;
select pg_temp.keep('p2b', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('p2b'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 1, 'purgedCount', 0, 'hasMore', false),
  'a request for one item is carried out');
select is(pg_temp.istate(66) || '|' || pg_temp.xstate(66), 'redacted:deletion_request:true:0|cancelled:item_unavailable',
  'the item is redacted and its open extraction is cancelled');
reset role;

-- A connection that has been disconnected keeps its items.
set local role provena_web;
select pg_temp.keep('dc', private.disconnect_client_connection(pg_temp.c(11), pg_temp.c(1), pg_temp.c(29), pg_temp.c(34),
  'person_left', 0, pg_temp.c(821)));
reset role;
set local role provena_migrator;
select is(pg_temp.res('dc') ->> 'outcome', 'disconnected', 'a Member disconnects connection 34');
select is(pg_temp.istate(63) || '|' || pg_temp.dated(63)::text, 'complete:-:false:1|false',
  'its item keeps its text, and the disconnect redacted nothing');
reset role;
set local role provena_web;
select pg_temp.keep('rc_ended', pg_temp.request('connection', 29, p_connection => 34, p_key => 806));
reset role;
set local role provena_worker;
select pg_temp.keep('p3', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('rc_ended') ->> 'outcome' || ':' || (pg_temp.res('p3') ->> 'itemCount'), 'recorded:1',
  'a request can still name an ended connection and redacts what it sent');
select is(pg_temp.istate(63), 'redacted:deletion_request:true:0', 'the item of the ended connection is redacted');
reset role;

-- Company scope: Acme's items 1 to 4 and the receiving connector item 8, the facts and quotes, the versions that cite
-- them, the evidence quotes, and a rebuild of every Brain whose scope is still open.
set local role provena_web;
select pg_temp.keep('rall', pg_temp.request('company', 21, p_key => 807));
reset role;
set local role provena_migrator;
select is(pg_temp.records('deletion_request', 21), 'item:completed:1:0:0,item:completed:1:0:0,company:pending:0:0:0',
  'the Company request is pending');
reset role;
set local role provena_worker;
select pg_temp.keep('p4', pg_temp.process(3));
select pg_temp.keep('p5', pg_temp.process());
select pg_temp.keep('p6', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('p4'), jsonb_build_object('outcome', 'processed', 'completedCount', 0, 'itemCount', 3, 'purgedCount', 0, 'hasMore', true),
  'a limit of three redacts three items and leaves the request pending');
select is(pg_temp.res('p5'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 2, 'purgedCount', 0, 'hasMore', false),
  'the next run finishes the Company: two more items and the final step');
select is(pg_temp.res('p6'), jsonb_build_object('outcome', 'processed', 'completedCount', 0, 'itemCount', 0, 'purgedCount', 0, 'hasMore', false),
  'and a third finds nothing to do');
select is(pg_temp.records('deletion_request', 21), 'item:completed:1:0:0,item:completed:1:0:0,company:completed:5:7:4',
  'the Company request counts five items (one deleted while receiving), seven quotes and four versions');
select is(pg_temp.istate(1) || '|' || pg_temp.istate(2) || '|' || pg_temp.istate(3) || '|' || pg_temp.istate(4) || '|' || pg_temp.istate(8),
  'redacted:deletion_request:true:0|redacted:deletion_request:true:0|redacted:deletion_request:true:0|redacted:deletion_request:true:0|gone',
  'every item of the Company is redacted and the one still receiving is deleted');
select is(pg_temp.quotes_left(21), '0:0:0:4', 'the facts and their quotes are gone, and the four evidence quotes are emptied');
select is(pg_temp.version_flags(21) || '|' || pg_temp.version_flags(21, 51) || '|' || pg_temp.version_flags(21, 59),
  '1out,2out,3live|1out|1out', 'every version that cited an item is withdrawn and the Member version is not');
select is(pg_temp.brain_state(21), '3:3', 'the Company Brain still points at its Member version, which cites nothing, and its lock did not move');
select is(pg_temp.brain_state(21, 51) || '|' || pg_temp.brain_state(21, 59), '2:-|2:-',
  'a Role Brain whose only version was withdrawn points at none and its lock moved once');
select is((select pg_catalog.count(*)::integer from app.context_brain_item_evidence as evidence_row
  where evidence_row.kind = 'context_segment' and evidence_row.quote is null and evidence_row.quote_removed_at is not null), 4,
  'each emptied quote records when it was emptied');
select is(pg_temp.event_count('provena/context-brain.compose.requested.v1'), 2, 'two compose requests were written');
select is((select pg_catalog.string_agg(coalesce(build_row.role_id::text, 'company') || ':' || build_row.reason || ':' || build_row.status,
    ',' order by build_row.scope) from app.context_brain_builds as build_row where build_row.company_id = pg_temp.c(21)),
  'company:item_removed:queued,' || pg_temp.c(51)::text || ':item_removed:queued',
  'a rebuild was queued for the Company Brain and for the Role Brain of the open Role');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row where build_row.role_id = pg_temp.c(59)), 0,
  'and none for the archived Role');
select is((select pg_catalog.count(*)::integer from app.context_item_segments as segment_row
  join app.context_items as item_row on item_row.id = segment_row.item_id
  where item_row.company_id = pg_temp.c(21) and segment_row.text is not null), 0, 'no segment of the Company holds text');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row where item_row.company_id = pg_temp.c(21)
  and item_row.status = 'redacted' and item_row.content_sha256 ~ '^[a-f0-9]{64}$' and item_row.title like 'Retention fixture %'), 7,
  'the seven items that remain keep their title and digest');
select is(pg_temp.try_sql(pg_catalog.format($sql$update app.context_brain_item_evidence set quote = null,
  quote_removed_at = pg_catalog.now() where context_item_id = %L$sql$, pg_temp.c(101))), '55000', 'a quote is emptied once');
reset role;
set local role provena_web;
select is(pg_temp.request('company', 21, p_key => 808) ->> 'outcome', 'recorded',
  'a Company can be asked about again, since the earlier request is finished');
reset role;
set local role provena_worker;
select is(pg_temp.process(), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 0, 'purgedCount', 0, 'hasMore', false),
  'and it finds nothing to redact and changes no Brain');
reset role;
set local role provena_migrator;
select is(pg_temp.version_flags(21) || '|' || pg_temp.brain_state(21), '1out,2out,3live|3:3', 'the second Company request left the Brains as they were');
select is(pg_temp.event_count('provena/context-brain.compose.requested.v1'), 2, 'and queued nothing more');
reset role;

-- An item a Member removes carries its reason and a record, and the outcomes are unchanged.
set local role provena_migrator;
select pg_temp.mkitem(91, 25);
select pg_temp.mkevent(91);
reset role;
set local role provena_worker;
select pg_temp.keep('x91', pg_temp.extract(91, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Epsilon has a fixture item.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Fixture line one of item 91.'))))));
reset role;
set local role provena_web;
select pg_temp.keep('rm', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(191), pg_temp.c(902)));
select pg_temp.keep('rm_again', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(191), pg_temp.c(902)));
select pg_temp.keep('rm_conn', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(105), pg_temp.c(902)));
reset role;
set local role provena_migrator;
select is(pg_temp.res('rm') ->> 'outcome' || ':' || (pg_temp.res('rm_again') ->> 'outcome') || ':' || (pg_temp.res('rm_conn') ->> 'outcome'),
  'removed:already_removed:connector_item', 'a removal answers as before');
select is(pg_temp.istate(91), 'redacted:member_removal:true:0', 'a removed item has the reason member_removal');
select is((select record_row.cause || ':' || record_row.scope || ':' || record_row.status || ':' || record_row.item_count::text
    || ':' || (record_row.requested_by_member_id = pg_temp.c(11))::text || ':' || (record_row.item_id = pg_temp.c(191))::text
  from app.context_redactions as record_row where record_row.cause = 'member_removal' and record_row.company_id = pg_temp.c(25)),
  'member_removal:item:completed:1:true:true', 'and one completed record naming the Member and the item');
select is(pg_temp.quotes_left(25) || ':' || (select record_row.quote_count from app.context_redactions as record_row
  where record_row.cause = 'member_removal' and record_row.company_id = pg_temp.c(25))::text, '0:0:0:0:1',
  'the removal deleted the fact and quote read out of the item and the record counts the quote');
select is((select pg_catalog.count(*)::integer from app.context_redactions as record_row where record_row.cause = 'member_removal'), 1,
  'a refusal wrote no record');
select is(pg_temp.event_count('provena/context-item.removed.v1') || ':' || pg_temp.audit_count('context_item.removed'), '1:1',
  'the removal event and audit row are still written');
reset role;

-- A client's request reaches what a timed redaction kept. Beta's item 11 was emptied by the clock and still has a
-- fact, its quote and a quote in the live Brain version; item 12 is a connector item with a fact and no evidence.
set local role provena_migrator;
select is(pg_temp.live_citations(11) || ':' || pg_temp.version_flags(22) || ':' || pg_temp.brain_state(22), '1:1live:1:1',
  'the live Brain version of Beta cites item 11 before the request');
reset role;
set local role provena_web;
select pg_temp.keep('rb_item', pg_temp.request('item', 22, p_item => 11, p_key => 810));
reset role;
set local role provena_worker;
select pg_temp.keep('pb1', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('rb_item') ->> 'outcome', 'recorded',
  'a request for an item the clock emptied is recorded while a fact and a quote of it remain');
select is(pg_temp.res('pb1'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 0, 'purgedCount', 1, 'hasMore', false),
  'it completes without counting the item again');
select is(pg_temp.records('deletion_request', 22), 'item:completed:0:2:1',
  'and records the fact quote it deleted, the evidence quote it emptied and the version it withdrew');
select is(pg_temp.quotes_left(22), '1:1:0:1', 'only the fact of item 12 is left of Beta''s facts and quotes');
select is(pg_temp.live_citations(11) || ':' || pg_temp.version_flags(22) || ':' || pg_temp.brain_state(22), '0:1out:2:-',
  'no live version cites item 11 and the Brain points at none');
select is(pg_temp.build_states(22) || ':' || pg_temp.event_count('provena/context-brain.compose.requested.v1'),
  'company:item_removed:queued:3', 'a rebuild of the Company Brain was queued, with its event');
reset role;
set local role provena_web;
select is(pg_temp.request('item', 22, p_item => 11, p_key => 811), jsonb_build_object('outcome', 'already_redacted', 'itemId', pg_temp.c(111)),
  'an item with nothing left answers already_redacted');
select pg_temp.keep('rb_conn', pg_temp.request('connection', 22, p_connection => 35, p_key => 812));
reset role;
set local role provena_worker;
select pg_temp.keep('pb2', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('pb2'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 0, 'purgedCount', 1, 'hasMore', false),
  'a request for a connection reaches the connector item the clock emptied');
select is(pg_temp.records('deletion_request', 22), 'item:completed:0:2:1,connection:completed:0:1:0',
  'and records the one fact quote it deleted');
select is(pg_temp.quotes_left(22), '0:0:0:1', 'Beta holds no fact or quote left');
reset role;

-- A connection request over live items: the facts and quotes go with the text, the version that cites the connector
-- item is withdrawn, and a rebuild is queued.
set local role provena_migrator;
select is(pg_temp.live_citations(101) || ':' || pg_temp.version_flags(30) || ':' || pg_temp.quotes_left(30), '1:1live:1:1:1:0',
  'Mu has a live version that cites its connector item, a fact and its quote');
reset role;
set local role provena_web;
select pg_temp.keep('rm_conn36', pg_temp.request('connection', 30, p_connection => 36, p_key => 813));
reset role;
set local role provena_worker;
select pg_temp.keep('pm1', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('pm1'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 1, 'purgedCount', 0, 'hasMore', false),
  'the connection request redacts the one item it sent');
select is(pg_temp.records('deletion_request', 30), 'connection:completed:1:2:1',
  'and records its fact quote, its evidence quote and the withdrawn version');
select is(pg_temp.live_citations(101) || ':' || pg_temp.version_flags(30) || ':' || pg_temp.brain_state(30) || ':' || pg_temp.quotes_left(30),
  '0:1out:2:-:0:0:0:1', 'no live version cites the deleted item and the Brain points at none');
select is(pg_temp.build_states(30) || ':' || pg_temp.event_count('provena/context-brain.compose.requested.v1'),
  'company:item_removed:queued:4', 'a rebuild of the Company Brain was queued, with its event');
select is(pg_temp.istate(101) || '|' || pg_temp.istate(102), 'redacted:deletion_request:true:0|complete:-:false:1',
  'the Member item of the Company stays');
reset role;

-- The sweeps.
set local role provena_migrator;
select pg_temp.mkitem(81, 29, 58, 33, 'receiving', null, 2);
select pg_temp.mkitem(82, 29, 58, 33, 'receiving', null, 0);
insert into app.context_item_refusals (id, connection_id, company_id, reason, source_group, occurred_at, correlation_id) values
  (pg_temp.c(701), pg_temp.c(33), pg_temp.c(29), 'too_large', 'slack', pg_catalog.now() - interval '91 days', pg_temp.c(900)),
  (pg_temp.c(702), pg_temp.c(33), pg_temp.c(29), 'too_large', 'slack', pg_catalog.now() - interval '89 days', pg_temp.c(900));
insert into app.client_connection_calls (id, connection_id, company_id, tool, outcome, duration_ms, occurred_at, correlation_id) values
  (pg_temp.c(711), pg_temp.c(33), pg_temp.c(29), 'submit_context', 'ok', 5, pg_catalog.now() - interval '91 days', pg_temp.c(900)),
  (pg_temp.c(712), pg_temp.c(33), pg_temp.c(29), 'submit_context', 'ok', 5, pg_catalog.now() - interval '89 days', pg_temp.c(900));
insert into app.idempotency_records (scope, idempotency_key, request_hash, status, started_at, completed_at, expires_at) values
  ('context_item.submit', 'retention-k1', 'h', 'completed', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '10 days'),
  ('context_item.member_add', 'retention-k2', 'h', 'completed', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '1 day'),
  ('context_deletion.request', 'retention-k3', 'h', 'completed', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '1 day'),
  ('context_item.submit', 'retention-k4', 'h', 'completed', pg_catalog.now() - interval '1 day', pg_catalog.now() - interval '1 day', pg_catalog.now() + interval '29 days'),
  ('retention.other', 'retention-k5', 'h', 'completed', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '40 days', pg_catalog.now() - interval '10 days');
insert into app.mcp_oauth_authorization_requests (id, handle_hash, oauth_client_id, redirect_uri, code_challenge, resource, scopes, state,
  created_at, expires_at, consumed_at) values
  (pg_temp.c(721), pg_temp.h('r721'), pg_temp.c(101), 'https://claude.ai/api/mcp/auth_callback', pg_catalog.repeat('a', 43),
    'https://mcp.example.test/mcp', array['context:write'], 'state', pg_catalog.now() - interval '25 hours 10 minutes',
    pg_catalog.now() - interval '25 hours', null),
  (pg_temp.c(722), pg_temp.h('r722'), pg_temp.c(101), 'https://claude.ai/api/mcp/auth_callback', pg_catalog.repeat('a', 43),
    'https://mcp.example.test/mcp', array['context:write'], 'state', pg_catalog.now() - interval '25 hours 10 minutes',
    pg_catalog.now() - interval '25 hours', pg_catalog.now() - interval '25 hours 5 minutes'),
  (pg_temp.c(723), pg_temp.h('r723'), pg_temp.c(101), 'https://claude.ai/api/mcp/auth_callback', pg_catalog.repeat('a', 43),
    'https://mcp.example.test/mcp', array['context:write'], 'state', pg_catalog.now() - interval '1 hour',
    pg_catalog.now() - interval '50 minutes', null);
select is(pg_temp.sweep_counts(), '2:2:14:3',
  'the rows to sweep are in place, with the ten requests the doors remembered');
reset role;
set local role provena_worker;
select pg_temp.keep('s1', pg_temp.sweep(1));
reset role;
set local role provena_migrator;
select is(pg_temp.res('s1'), jsonb_build_object('outcome', 'deleted', 'receivingItemCount', 1, 'refusalCount', 1, 'callCount', 1,
  'idempotencyRecordCount', 1, 'authorizationRequestCount', 1, 'questionTextCount', 0, 'hasMore', true),
  'a limit of one deletes one row of each kind and says more is waiting');
select is(pg_temp.istate(81) || '|' || pg_temp.istate(82), 'gone|receiving:-:true:0', 'an item still receiving after 24 hours is deleted, a younger one is kept');
select is((select pg_catalog.count(*)::integer from app.context_item_parts as part_row
  where part_row.item_id = any (array[pg_temp.c(181), pg_temp.c(182)])), 1, 'with its parts');
reset role;
set local role provena_worker;
select pg_temp.keep('s2', pg_temp.sweep());
select pg_temp.keep('s3', pg_temp.sweep());
reset role;
set local role provena_migrator;
select is(pg_temp.keys_of(pg_temp.res('s2')),
  array['authorizationRequestCount', 'callCount', 'hasMore', 'idempotencyRecordCount', 'outcome', 'questionTextCount',
    'receivingItemCount', 'refusalCount'],
  'the sweep answer holds counts and a flag');
select is(pg_temp.res('s2'), jsonb_build_object('outcome', 'deleted', 'receivingItemCount', 0, 'refusalCount', 0, 'callCount', 0,
  'idempotencyRecordCount', 2, 'authorizationRequestCount', 0, 'questionTextCount', 0, 'hasMore', false),
  'the rest of the expired records go on the next call');
select is(pg_temp.res('s3'), jsonb_build_object('outcome', 'deleted', 'receivingItemCount', 0, 'refusalCount', 0, 'callCount', 0,
  'idempotencyRecordCount', 0, 'authorizationRequestCount', 0, 'questionTextCount', 0, 'hasMore', false),
  'and a third finds nothing');
select is((select pg_catalog.string_agg(refusal_row.id::text, ',') from app.context_item_refusals as refusal_row), pg_temp.c(702)::text,
  'a refusal row 91 days old is deleted and one 89 days old is kept');
select is((select pg_catalog.string_agg(call_row.id::text, ',') from app.client_connection_calls as call_row), pg_temp.c(712)::text,
  'so is a call-log row');
select is((select pg_catalog.string_agg(record_row.idempotency_key, ',' order by record_row.idempotency_key)
  from app.idempotency_records as record_row where record_row.idempotency_key like 'retention-k%'), 'retention-k4,retention-k5',
  'expired records of the three context scopes are deleted, a live one and another scope''s are kept');
select is((select pg_catalog.string_agg(request_row.id::text, ',' order by request_row.id) from app.mcp_oauth_authorization_requests as request_row
  where request_row.id = any (array[pg_temp.c(721), pg_temp.c(722), pg_temp.c(723)])), pg_temp.c(722)::text || ',' || pg_temp.c(723)::text,
  'an authorization request nobody consumed is deleted 24 hours after it expired, a consumed one and a recent one are kept');
reset role;

-- A Member removal withdraws the Brain versions that cite the item, as a deletion request does. Nu has a Company
-- Brain version that cites a Member item and a Role Brain version that cites an item of its open Role.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(31), 'Nu Retention', 'nu-retention', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id)
values (pg_temp.c(64), pg_temp.c(31), 'Nu Open Role', 'active', 'UTC', null, pg_temp.c(11));
select pg_temp.mkitem(94, 31, null, null, 'complete', array['Nu sells ledger software to clinics.']);
select pg_temp.mkitem(95, 31, 64, null, 'complete', array['Nu needs a systems engineer.']);
select pg_temp.mkevent(94);
select pg_temp.mkevent(95);
reset role;
set local role provena_worker;
select pg_temp.keep('x94', pg_temp.extract(94, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Nu sells ledger software.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'sells ledger software to clinics'))))));
select pg_temp.keep('x95', pg_temp.extract(95, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(64), 'must_have', 'A systems engineer is needed.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'needs a systems engineer'))))));
select pg_temp.keep('n_v1', pg_temp.pub(20, 31, null, 0, pg_temp.secs('company', array['what_they_do']),
  pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Nu sells ledger software', 20,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 94, 1, 'sells ledger software to clinics'))))));
select pg_temp.keep('n_r1', pg_temp.pub(21, 31, 64, 0, pg_temp.secs('role', array['must_have']),
  pg_catalog.jsonb_build_array(pg_temp.itm('must_have', 1, 'Needs a systems engineer', 21,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 95, 1, 'needs a systems engineer'))))));
reset role;
set local role provena_migrator;
select is(pg_temp.live_citations(94) || ':' || pg_temp.live_citations(95) || ':' || pg_temp.version_flags(31) || ':'
    || pg_temp.version_flags(31, 64) || ':' || pg_temp.quotes_left(31), '1:1:1live:1live:2:2:2:0',
  'Nu has a live Company version and a live Role version that cite its two items, with two facts and four quotes');
reset role;
set local role provena_web;
select pg_temp.keep('rm94', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(194), pg_temp.c(902)));
select pg_temp.keep('rm95', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(195), pg_temp.c(902)));
reset role;
set local role provena_migrator;
select is(pg_temp.res('rm94') ->> 'outcome' || ':' || (pg_temp.res('rm95') ->> 'outcome'), 'removed:removed',
  'a Member removes both items');
select is(pg_temp.live_citations(94) || ':' || pg_temp.live_citations(95) || ':' || pg_temp.version_flags(31) || ':'
    || pg_temp.version_flags(31, 64), '0:0:1out:1out',
  'no live version cites a removed item');
select is(pg_temp.brain_state(31) || '|' || pg_temp.brain_state(31, 64), '2:-|2:-',
  'each Brain points at no version, its lock version risen by one');
select is(pg_temp.quotes_left(31), '0:0:0:2', 'the fact quotes, the facts and the Brain evidence quotes are gone');
select is(pg_temp.records('member_removal', 31), 'item:completed:1:2:1,item:completed:1:2:1',
  'each removal records the fact quote and evidence quote it removed and the version it withdrew');
select is(pg_temp.istate(94) || '|' || pg_temp.istate(95), 'redacted:member_removal:true:0|redacted:member_removal:true:0',
  'and the items hold no text');
reset role;
set local role provena_worker;
select pg_temp.keep('nq_c', private.queue_context_brain_build_for_trigger(pg_temp.c(31), null, 'item_removed',
  pg_temp.c(194), (pg_temp.res('rm94') ->> 'outboxEventId')::uuid, pg_temp.c(900)));
select pg_temp.keep('nq_r', private.queue_context_brain_build_for_trigger(pg_temp.c(31), pg_temp.c(64), 'item_removed',
  pg_temp.c(195), (pg_temp.res('rm95') ->> 'outboxEventId')::uuid, pg_temp.c(900)));
reset role;
set local role provena_migrator;
select is(pg_temp.res('nq_c') ->> 'outcome' || ':' || (pg_temp.res('nq_r') ->> 'outcome'), 'queued:queued',
  'the removal events the door wrote queue a Company build and a Role build');
select is((select pg_catalog.string_agg(build_row.scope || ':' || build_row.reason || ':' || build_row.status, ',' order by build_row.scope)
  from app.context_brain_builds as build_row where build_row.company_id = pg_temp.c(31)),
  'company:item_removed:queued,role:item_removed:queued', 'and both builds are queued once, for the removal');
reset role;

-- A request made only of items a timed redaction emptied counts them as progress and finishes over several calls.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(35), 'Omicron Retention', 'omicron-retention', 'UTC', pg_temp.c(11));
select pg_temp.mkitem(111, 35, null, null, 'complete', array['Omicron item one.']);
select pg_temp.mkitem(112, 35, null, null, 'complete', array['Omicron item two.']);
select pg_temp.mkitem(113, 35, null, null, 'complete', array['Omicron item three.']);
select pg_temp.mkevent(111);
select pg_temp.mkevent(112);
select pg_temp.mkevent(113);
reset role;
set local role provena_worker;
select pg_temp.keep('x111', pg_temp.extract(111, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Omicron fact one.', pg_catalog.jsonb_build_array(pg_temp.q(1, 'Omicron item one.'))))));
select pg_temp.keep('x112', pg_temp.extract(112, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Omicron fact two.', pg_catalog.jsonb_build_array(pg_temp.q(1, 'Omicron item two.'))))));
select pg_temp.keep('x113', pg_temp.extract(113, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Omicron fact three.', pg_catalog.jsonb_build_array(pg_temp.q(1, 'Omicron item three.'))))));
reset role;
set local role provena_migrator;
select pg_temp.redact_item(111, 'retention');
select pg_temp.redact_item(112, 'retention');
select pg_temp.redact_item(113, 'retention');
select is(pg_temp.quotes_left(35), '3:3:0:0', 'three items the clock emptied still have their facts and quotes');
reset role;
set local role provena_web;
select is(pg_temp.request('company', 35, p_key => 830) ->> 'outcome', 'recorded', 'a Company request over them is recorded');
reset role;
set local role provena_worker;
select pg_temp.keep('o1', pg_temp.process(2));
select pg_temp.keep('o2', pg_temp.process(2));
reset role;
set local role provena_migrator;
select is(pg_temp.res('o1'), jsonb_build_object('outcome', 'processed', 'completedCount', 0, 'itemCount', 0, 'purgedCount', 2,
  'hasMore', true), 'a call that only purges reports the purged items and that more waits');
select is(pg_temp.res('o2'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 0, 'purgedCount', 1,
  'hasMore', false), 'the next call purges the last one and finishes the request');
select is(pg_temp.quotes_left(35) || '|' || pg_temp.records('deletion_request', 35), '0:0:0:0|company:completed:0:3:0',
  'no fact or quote is left, and the record counts the three fact quotes');
reset role;

-- A call stops after a request that withdrew versions, because it holds Brain locks, and the next call goes on.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(33), 'Rho Retention', 'rho-retention', 'UTC', pg_temp.c(11)),
  (pg_temp.c(34), 'Sigma Retention', 'sigma-retention', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id)
values (pg_temp.c(66), pg_temp.c(33), 'Rho Open Role', 'active', 'UTC', null, pg_temp.c(11));
select pg_temp.mkitem(98, 33, null, null, 'complete', array['Rho sells maps to farmers.']);
select pg_temp.mkitem(99, 34);
select pg_temp.mkevent(98);
reset role;
set local role provena_worker;
select pg_temp.keep('x98', pg_temp.extract(98, pg_catalog.jsonb_build_array(
  pg_temp.f('company', null, 'what_they_do', 'Rho sells maps.', pg_catalog.jsonb_build_array(pg_temp.q(1, 'Rho sells maps to farmers.'))))));
select pg_temp.keep('r_v1', pg_temp.pub(23, 33, null, 0, pg_temp.secs('company', array['what_they_do']),
  pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Rho sells maps', 23,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 98, 1, 'Rho sells maps to farmers.'))))));
reset role;
set local role provena_web;
select pg_temp.keep('rr1', pg_temp.request('item', 33, p_item => 98, p_key => 831));
select pg_temp.keep('rr2', pg_temp.request('company', 34, p_key => 832));
reset role;
set local role provena_worker;
select pg_temp.keep('r1', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('rr1') ->> 'outcome' || ':' || (pg_temp.res('rr2') ->> 'outcome'), 'recorded:recorded', 'two requests are pending');
select is(pg_temp.res('r1'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 1, 'purgedCount', 0,
  'hasMore', true), 'the call stops after the request that withdrew a version and says another waits');
select is(pg_temp.live_citations(98) || ':' || pg_temp.version_flags(33) || ':' || pg_temp.istate(99),
  '0:1out:complete:-:false:2', 'the first request is carried out and the second has not been started');
reset role;
set local role provena_worker;
select pg_temp.keep('r2', pg_temp.process());
reset role;
set local role provena_migrator;
select is(pg_temp.res('r2'), jsonb_build_object('outcome', 'processed', 'completedCount', 1, 'itemCount', 1, 'purgedCount', 0,
  'hasMore', false), 'the next call carries out the second');
select is(pg_temp.istate(99), 'redacted:deletion_request:true:0', 'and redacts its item');
reset role;

-- A Member removing a Company-wide item withdraws the Role versions that cite it, but the removal event names no
-- Role, so only the Company Brain is queued. The sweep queues the Role Brain, which it finds from the removed input.
set local role provena_migrator;
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.c(32), 'Xi Retention', 'xi-retention', 'UTC', pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id)
values (pg_temp.c(65), pg_temp.c(32), 'Xi Open Role', 'active', 'UTC', null, pg_temp.c(11));
select pg_temp.mkitem(96, 32, null, null, 'complete', array['Xi needs a hardware designer.']);
select pg_temp.mkitem(97, 32, 65, null, 'complete', array['Xi prefers a Rust background.']);
select pg_temp.mkevent(96);
select pg_temp.mkevent(97);
reset role;
set local role provena_worker;
select pg_temp.keep('x96', pg_temp.extract(96, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(65), 'must_have', 'A hardware designer is needed.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Xi needs a hardware designer.'))))));
select pg_temp.keep('x97', pg_temp.extract(97, pg_catalog.jsonb_build_array(
  pg_temp.f('role', pg_temp.c(65), 'nice_to_have', 'A Rust background is liked.',
    pg_catalog.jsonb_build_array(pg_temp.q(1, 'Xi prefers a Rust background.'))))));
select pg_temp.keep('xi_r1', pg_temp.pub(24, 32, 65, 0, pg_temp.secs('role', array['must_have']),
  pg_catalog.jsonb_build_array(pg_temp.itm('must_have', 1, 'Needs a hardware designer', 24,
    pg_catalog.jsonb_build_array(pg_temp.seg(1, 96, 1, 'Xi needs a hardware designer.'))))));
reset role;
set local role provena_migrator;
insert into app.context_brain_builds (id, brain_id, company_id, role_id, scope, reason, last_requested_at, status,
  version_id, read_at, completed_at, correlation_id)
select pg_temp.c(2100), brain_row.id, brain_row.company_id, brain_row.role_id, brain_row.scope, 'extraction_finished',
  pg_catalog.now() - interval '2 hours', 'unchanged', brain_row.current_version_id, pg_catalog.clock_timestamp(),
  pg_catalog.clock_timestamp(), pg_temp.c(900)
from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(32);
insert into app.context_brain_build_inputs (build_id, company_id, context_item_id, fact_count)
values (pg_temp.c(2100), pg_temp.c(32), pg_temp.c(196), 1);
select is(pg_temp.live_citations(96) || ':' || pg_temp.version_flags(32, 65) || ':'
    || coalesce(private.role_context_brain_build_due_reason(pg_temp.c(65)), 'none'), '1:1live:none',
  'the Role Brain of Xi has a live version that cites a Company-wide item and nothing is due');
reset role;
set local role provena_web;
select pg_temp.keep('rm96', private.remove_member_context_item(pg_temp.c(11), pg_temp.c(1), pg_temp.c(196), pg_temp.c(902)));
reset role;
set local role provena_migrator;
select is(pg_temp.res('rm96') ->> 'outcome' || ':' || pg_temp.live_citations(96) || ':' || pg_temp.version_flags(32, 65),
  'removed:0:1out', 'the removal withdraws the Role version that cites the item');
select is((select event_row.payload_json -> 'roleId' from app.outbox_events as event_row
  where event_row.id = (pg_temp.res('rm96') ->> 'outboxEventId')::uuid), 'null'::jsonb, 'the removal event names no Role');
select is((select pg_catalog.count(*)::integer from app.context_brain_builds as build_row
  where build_row.role_id = pg_temp.c(65) and build_row.status in ('queued', 'composing')), 0,
  'so no Role build is queued by the removal');
select is(private.role_context_brain_build_due_reason(pg_temp.c(65)), 'item_removed',
  'and the sweep finds the Role Brain due for the removed input, while a fact of the Role is left');
select is(pg_temp.quotes_left(32), '1:1:0:1', 'the fact of the other item is kept');
reset role;

-- Nothing the job wrote holds text.
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action like 'context_deletion.%' and audit_row.after_json::text ~* 'alpha|beta|gamma|rust|porto|lisbon|freight|container'),
  0, 'no audit row carries text');
select is((select pg_catalog.count(*)::integer from app.context_redactions as record_row where record_row.status = 'completed'
  and record_row.completed_at is null), 0, 'every completed record has its time');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row where item_row.status = 'redacted'
  and (item_row.content is not null or item_row.redaction_reason is null or exists (
    select 1 from app.context_item_segments as segment_row where segment_row.item_id = item_row.id and segment_row.text is not null))), 0,
  'no redacted item holds text or lacks its reason');
select is((select pg_catalog.count(*)::integer from app.context_items as item_row where item_row.status = 'complete'
  and item_row.company_id = any (array[pg_temp.c(21), pg_temp.c(22), pg_temp.c(24)])), 0,
  'and Acme, Beta and Delta hold no complete item');
reset role;

select * from finish();
