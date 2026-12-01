-- Context Brains: the five tables and their immutability, the worker door that publishes a version and
-- moves the pointer, the worker read for a build, the two Member reads, the helper that withdraws
-- versions, and the grounding rules the writer checks again.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('37000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
-- A stable key for a fixture item: 32 lowercase hex digits.
create function pg_temp.k(n integer) returns text language sql immutable as $fn$
  select pg_catalog.lpad(pg_catalog.to_hex(n), 32, '0');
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
-- A refusal as 'reason:itemIndex' ('-' for none), so one assertion names both.
create function pg_temp.why(p_result jsonb) returns text language sql immutable as $fn$
  select case when p_result->>'outcome' = 'invalid_version'
    then (p_result->>'reason') || ':' || coalesce(p_result->>'itemIndex', '-') else p_result->>'outcome' end;
$fn$;

-- Payload builders. The section lists are spelled out so the builders need no grant on the helpers.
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
create function pg_temp.seg(p_position integer, p_item uuid, p_segment integer, p_quote text)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('position', p_position, 'kind', 'context_segment',
    'contextItemId', p_item, 'segmentPosition', p_segment, 'quote', p_quote, 'webUrl', null,
    'webTitle', null, 'webPublisher', null, 'memberId', null);
$fn$;
create function pg_temp.web(p_position integer, p_url text, p_title text, p_publisher text)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('position', p_position, 'kind', 'web_source',
    'contextItemId', null, 'segmentPosition', null, 'quote', null, 'webUrl', p_url,
    'webTitle', p_title, 'webPublisher', p_publisher, 'memberId', null);
$fn$;
create function pg_temp.mem(p_position integer, p_member uuid) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('position', p_position, 'kind', 'member_statement',
    'contextItemId', null, 'segmentPosition', null, 'quote', null, 'webUrl', null,
    'webTitle', null, 'webPublisher', null, 'memberId', p_member);
$fn$;
create function pg_temp.itm(p_section text, p_position integer, p_text text, p_key text, p_evidence jsonb,
  p_origin text default 'composed', p_pinned boolean default false)
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('sectionKey', p_section, 'position', p_position, 'text', p_text,
    'origin', p_origin, 'stableKey', p_key, 'pinned', p_pinned, 'evidence', p_evidence);
$fn$;

-- Direct inserts built from a stored row and overrides, run and rolled back. The result is the violated
-- constraint, the SQLSTATE when none is named, or 'none' when the row was accepted.
create function pg_temp.try_version(p_override jsonb, p_base text default 'v1') returns text language sql as $fn$
  select pg_temp.try_sql(pg_catalog.format(
    $sql$insert into app.context_brain_versions select * from pg_catalog.jsonb_populate_record(
      null::app.context_brain_versions, %L::jsonb)$sql$,
    (select pg_catalog.to_jsonb(version_row) || pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(),
        'version_number', 99, 'build_id', pg_catalog.gen_random_uuid(), 'content_checksum', pg_catalog.repeat('a', 64))
        || p_override
      from app.context_brain_versions as version_row where version_row.id = (pg_temp.res(p_base)->>'versionId')::uuid)));
$fn$;
create function pg_temp.try_section(p_override jsonb) returns text language sql as $fn$
  select pg_temp.try_sql(pg_catalog.format(
    $sql$insert into app.context_brain_sections select * from pg_catalog.jsonb_populate_record(
      null::app.context_brain_sections, %L::jsonb)$sql$,
    (select pg_catalog.to_jsonb(section_row) || p_override from app.context_brain_sections as section_row
      where section_row.version_id = (pg_temp.res('v2')->>'versionId')::uuid and section_row.section_key = 'what_they_do')));
$fn$;
create function pg_temp.try_item(p_override jsonb) returns text language sql as $fn$
  select pg_temp.try_sql(pg_catalog.format(
    $sql$insert into app.context_brain_items select * from pg_catalog.jsonb_populate_record(
      null::app.context_brain_items, %L::jsonb)$sql$,
    (select pg_catalog.to_jsonb(item_row) || pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(),
        'position', 9, 'stable_key', pg_temp.k(90)) || p_override
      from app.context_brain_items as item_row
      where item_row.version_id = (pg_temp.res('v2')->>'versionId')::uuid and item_row.stable_key = pg_temp.k(1))));
$fn$;
-- The base row is the context segment, web source or Member statement row of version 2.
create function pg_temp.try_evidence(p_kind text, p_override jsonb) returns text language sql as $fn$
  select pg_temp.try_sql(pg_catalog.format(
    $sql$insert into app.context_brain_item_evidence select * from pg_catalog.jsonb_populate_record(
      null::app.context_brain_item_evidence, %L::jsonb)$sql$,
    (select pg_catalog.to_jsonb(evidence_row) || pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(),
        'position', 5) || p_override
      from app.context_brain_item_evidence as evidence_row
      join app.context_brain_items as item_row on item_row.id = evidence_row.item_id
      where item_row.version_id = (pg_temp.res('v2')->>'versionId')::uuid and evidence_row.kind = p_kind
      order by item_row.section_key, item_row.position limit 1)));
$fn$;

-- Context items: A is the Company-wide item the Company Brain cites (its first segment has a double space and
-- a line break, its second curly quotes), B and C belong to two Roles of the Company, D to another Company,
-- E was redacted and G is still receiving.
create function pg_temp.mkitem(p_n integer, p_company uuid, p_role uuid, p_texts text[], p_status text default 'complete')
returns void language plpgsql as $fn$
declare
  body text := pg_catalog.array_to_string(p_texts, E'\n');
  at_time constant timestamptz := timestamptz '2026-11-29 10:00:00+00';
begin
  insert into app.context_items (id, company_id, role_id, added_by_member_id, provenance, kind, source_group,
    origin_label, title, part_count, content, content_sha256, byte_length, segment_count, status, received_at,
    receiving_expires_at, completed_at, redacted_at, redaction_reason, correlation_id)
  values (pg_temp.c(100 + p_n), p_company, p_role, pg_temp.c(11), 'member', 'note', 'member_paste',
    'Member paste', 'Brain fixture ' || p_n::text, 1,
    case when p_status = 'complete' then body end,
    case when p_status <> 'receiving' then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex') end,
    case when p_status <> 'receiving' then pg_catalog.octet_length(body) end,
    case when p_status <> 'receiving' then pg_catalog.cardinality(p_texts) end,
    p_status, at_time, at_time + interval '24 hours',
    case when p_status <> 'receiving' then at_time end,
    case when p_status = 'redacted' then at_time end,
    case when p_status = 'redacted' then 'member_removal' end, pg_temp.c(900));
  if p_status <> 'receiving' then
    insert into app.context_item_segments (item_id, position, text)
    select pg_temp.c(100 + p_n), segment.ordinality, case when p_status = 'redacted' then null else segment.body end
    from pg_catalog.unnest(p_texts) with ordinality as segment(body, ordinality);
  end if;
end
$fn$;

-- The Company Brain's first payload, and the Role Brain's.
create function pg_temp.company_secs() returns jsonb language sql immutable as $fn$
  select pg_temp.secs('company', array['what_they_do', 'selling_points']);
$fn$;
create function pg_temp.company_items() returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_array(
    pg_temp.itm('what_they_do', 1, 'Sells to mid-size logistics firms', pg_temp.k(1),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(101), 1, 'mid-size logistics firms'))),
    pg_temp.itm('selling_points', 1, 'Never ships on Fridays', pg_temp.k(2),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(101), 2, '"we don''t ship on Fridays"'))),
    pg_temp.itm('selling_points', 2, 'Has a public about page', pg_temp.k(3),
      pg_catalog.jsonb_build_array(pg_temp.web(1, 'https://example.test/about', 'About Example', 'example.test'))));
$fn$;
-- Version 2 of the Company Brain: the first version's items, one more segment item and a pinned Member
-- item. The Member item's fields can be changed to show what a composed build may not do with it.
create function pg_temp.v2_items(p_text text default 'Ships on Tuesdays', p_key text default pg_temp.k(5),
  p_pinned boolean default true, p_member uuid default pg_temp.c(11)) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_array(
    pg_temp.company_items() -> 0, pg_temp.company_items() -> 1, pg_temp.company_items() -> 2,
    pg_temp.itm('selling_points', 3, 'Offers a remote first culture', pg_temp.k(4),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(101), 1, 'We sell to mid-size logistics firms.'))),
    pg_temp.itm('what_they_do', 2, p_text, p_key, pg_catalog.jsonb_build_array(pg_temp.mem(1, p_member)),
      'member', p_pinned));
$fn$;
create function pg_temp.role_secs() returns jsonb language sql immutable as $fn$
  select pg_temp.secs('role', array['must_have', 'seniority']);
$fn$;
create function pg_temp.role_items() returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_array(
    pg_temp.itm('must_have', 1, 'Needs five years of Rust', pg_temp.k(10),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(102), 1, 'five years of Rust'),
        pg_temp.seg(2, pg_temp.c(101), 1, 'mid-size logistics firms'))),
    pg_temp.itm('seniority', 1, 'Senior level', pg_temp.k(11),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(102), 1, 'Needs five years'))));
$fn$;
create function pg_temp.band() returns jsonb language sql immutable as $fn$
  select '{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":8}'::jsonb;
$fn$;

-- The worker door and the reads, with defaults for everything a case does not vary. A case's build id is
-- c(2000 + n).
create function pg_temp.pub(p_build integer, p_secs jsonb, p_items jsonb, p_lock bigint default 0,
  p_company uuid default pg_temp.c(21), p_role uuid default null, p_band jsonb default null,
  p_run uuid default null) returns jsonb language sql as $fn$
  select private.publish_context_brain_version(p_company, p_role, p_lock, p_run,
    case when p_build is null then null else pg_temp.c(2000 + p_build) end, p_band, p_secs, p_items, pg_temp.c(900));
$fn$;
create function pg_temp.load(p_company uuid default pg_temp.c(21), p_role uuid default null,
  p_actor uuid default pg_temp.c(11), p_auth uuid default pg_temp.c(1)) returns jsonb language sql as $fn$
  select private.load_context_brain(p_actor, p_auth, p_company, p_role);
$fn$;
create function pg_temp.lst(p_limit integer default 50, p_before integer default null,
  p_company uuid default pg_temp.c(21), p_role uuid default null, p_actor uuid default pg_temp.c(11),
  p_auth uuid default pg_temp.c(1)) returns jsonb language sql as $fn$
  select private.list_context_brain_versions(p_actor, p_auth, p_company, p_role, p_limit, p_before);
$fn$;
create function pg_temp.for_build(p_company uuid default pg_temp.c(21), p_role uuid default null)
returns jsonb language sql as $fn$
  select private.load_context_brain_for_build(p_company, p_role);
$fn$;

-- What the doors write, as counts, so a refusal can be shown to have written nothing.
create function pg_temp.counts() returns text language sql stable security definer as $fn$
  select (select pg_catalog.count(*) from app.context_brains) || ':'
    || (select pg_catalog.count(*) from app.context_brain_versions) || ':'
    || (select pg_catalog.count(*) from app.context_brain_sections) || ':'
    || (select pg_catalog.count(*) from app.context_brain_items) || ':'
    || (select pg_catalog.count(*) from app.context_brain_item_evidence);
$fn$;
-- The rows of the current Brain tables, which nothing here may touch, as one digest.
create function pg_temp.legacy_digest() returns text language plpgsql stable security definer as $fn$
declare
  relation record;
  digest text := '';
begin
  for relation in select class_row.relname from pg_catalog.pg_class as class_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
    where namespace_row.nspname = 'app' and class_row.relkind = 'r'
      and class_row.relname ~ '^(company|role)_brain' order by class_row.relname loop
    digest := digest || relation.relname || '=' || (xpath('/row/n/text()',
      pg_catalog.query_to_xml(pg_catalog.format('select pg_catalog.count(*) as n from app.%I', relation.relname),
        false, true, '')))[1]::text || ';';
  end loop;
  return digest;
end
$fn$;
create function pg_temp.legacy_count() returns integer language sql stable security definer as $fn$
  select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
  where namespace_row.nspname = 'app' and class_row.relkind = 'r' and class_row.relname ~ '^(company|role)_brain';
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261130133846'
  and minimum_runtime_revision = '20261130074140' and release_sha is null),
  'the Context Brains revision is additive and keeps the runtime floor');

select has_function('private', 'context_brain_section_keys', array['text'], 'the section list exists');
select has_function('private', 'normalize_context_quote_text', array['text'], 'the quote normalizer exists');
select has_function('private', 'context_brain_version_document', array['uuid'], 'the version document exists');
select has_function('private', 'store_context_brain_version',
  array['uuid','uuid','bigint','text','uuid','uuid','uuid','uuid','jsonb','jsonb','jsonb','uuid'],
  'the writer exists');
select has_function('private', 'publish_context_brain_version',
  array['uuid','uuid','bigint','uuid','uuid','jsonb','jsonb','jsonb','uuid'], 'the publish door exists');
select has_function('private', 'load_context_brain', array['uuid','uuid','uuid','uuid'], 'the Member read door exists');
select has_function('private', 'list_context_brain_versions',
  array['uuid','uuid','uuid','uuid','integer','integer'], 'the Member list door exists');
select has_function('private', 'load_context_brain_for_build', array['uuid','uuid'], 'the build read door exists');
select has_function('private', 'withdraw_context_brain_versions', array['uuid[]'], 'the withdrawal helper exists');
select has_function('private', 'guard_context_brain', array[]::text[], 'the Brain guard exists');
select has_function('private', 'guard_context_brain_version', array[]::text[], 'the version guard exists');

select ok(pg_catalog.has_function_privilege('provena_web', 'private.load_context_brain(uuid,uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.list_context_brain_versions(uuid,uuid,uuid,uuid,integer,integer)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.load_context_brain(uuid,uuid,uuid,uuid)'),
      ('private.list_context_brain_versions(uuid,uuid,uuid,uuid,integer,integer)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the web runtime can call the two Member read doors');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.publish_context_brain_version(uuid,uuid,bigint,uuid,uuid,jsonb,jsonb,jsonb,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.load_context_brain_for_build(uuid,uuid)', 'EXECUTE')
  and not exists(
    select 1 from (values
      ('private.publish_context_brain_version(uuid,uuid,bigint,uuid,uuid,jsonb,jsonb,jsonb,uuid)'),
      ('private.load_context_brain_for_build(uuid,uuid)')) door(signature)
    cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'only the worker runtime can call the publish door and the build read');
select ok(not exists(
  select 1 from (values
    ('private.context_brain_section_keys(text)'),
    ('private.normalize_context_quote_text(text)'),
    ('private.context_brain_version_document(uuid)'),
    ('private.store_context_brain_version(uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb,uuid)'),
    ('private.withdraw_context_brain_versions(uuid[])'),
    ('private.guard_context_brain()'),
    ('private.guard_context_brain_version()')) helper(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE')),
  'no runtime role can call a helper, the writer, the withdrawal or a guard');
select is((select pg_catalog.array_agg(proc.proname::text || ':' || proc.provolatile::text || ':' || proc.prosecdef::text
    || ':' || (proc.proconfig = array['search_path=""'])::text order by proc.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc where proc.oid = any(array[
    'private.context_brain_section_keys(text)'::regprocedure,
    'private.normalize_context_quote_text(text)'::regprocedure,
    'private.context_brain_version_document(uuid)'::regprocedure,
    'private.store_context_brain_version(uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb,uuid)'::regprocedure,
    'private.publish_context_brain_version(uuid,uuid,bigint,uuid,uuid,jsonb,jsonb,jsonb,uuid)'::regprocedure,
    'private.load_context_brain(uuid,uuid,uuid,uuid)'::regprocedure,
    'private.list_context_brain_versions(uuid,uuid,uuid,uuid,integer,integer)'::regprocedure,
    'private.load_context_brain_for_build(uuid,uuid)'::regprocedure,
    'private.withdraw_context_brain_versions(uuid[])'::regprocedure,
    'private.guard_context_brain()'::regprocedure,
    'private.guard_context_brain_version()'::regprocedure])),
  array['context_brain_section_keys:i:true:true', 'context_brain_version_document:s:true:true',
    'guard_context_brain:v:true:true', 'guard_context_brain_version:v:true:true',
    'list_context_brain_versions:s:true:true', 'load_context_brain:s:true:true',
    'load_context_brain_for_build:s:true:true', 'normalize_context_quote_text:i:true:true',
    'publish_context_brain_version:v:true:true', 'store_context_brain_version:v:true:true',
    'withdraw_context_brain_versions:v:true:true'],
  'every function is security definer with an empty search path, the reads stable and the writers volatile');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  where relation.oid = any(array['app.context_brains'::regclass, 'app.context_brain_versions'::regclass,
    'app.context_brain_sections'::regclass, 'app.context_brain_items'::regclass,
    'app.context_brain_item_evidence'::regclass]) and relation.relrowsecurity),
  5, 'row-level security is on for all five Brain tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = any(array['app.context_brains'::regclass, 'app.context_brain_versions'::regclass,
    'app.context_brain_sections'::regclass, 'app.context_brain_items'::regclass,
    'app.context_brain_item_evidence'::regclass])
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no privilege on the Brain tables');
select is((select pg_catalog.array_agg(relation.relname::text || ':' || policy.polname::text order by relation.relname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy join pg_catalog.pg_class as relation on relation.oid = policy.polrelid
  where relation.relname in ('context_brains', 'context_brain_versions', 'context_brain_sections',
    'context_brain_items', 'context_brain_item_evidence')),
  array['context_brain_item_evidence:backup_select', 'context_brain_items:backup_select',
    'context_brain_sections:backup_select', 'context_brain_versions:backup_select', 'context_brains:backup_select'],
  'only the backup read policy exists on the Brain tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.context_brains', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_brain_versions', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_brain_sections', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_brain_items', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.context_brain_item_evidence', 'select'),
  'the backup role can read the Brain tables');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row where constraint_row.conrelid = 'app.context_brains'::regclass),
  array['context_brains_company_fkey', 'context_brains_current_version_fkey', 'context_brains_id_company_scope_key',
    'context_brains_id_role_key', 'context_brains_lock_version_check', 'context_brains_pkey',
    'context_brains_role_fkey', 'context_brains_scope_check', 'context_brains_scope_key',
    'context_brains_scope_value_check'],
  'a Brain has its named keys, foreign keys and checks');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row where constraint_row.conrelid = 'app.context_brain_versions'::regclass),
  array['context_brain_versions_ai_run_fkey', 'context_brain_versions_brain_fkey', 'context_brain_versions_brain_role_fkey',
    'context_brain_versions_checksum_check', 'context_brain_versions_id_brain_key',
    'context_brain_versions_id_company_key', 'context_brain_versions_id_company_scope_key',
    'context_brain_versions_item_count_check', 'context_brain_versions_member_fkey',
    'context_brain_versions_number_check', 'context_brain_versions_number_key', 'context_brain_versions_pkey',
    'context_brain_versions_replaces_check', 'context_brain_versions_replaces_fkey',
    'context_brain_versions_restored_fkey', 'context_brain_versions_rollback_check',
    'context_brain_versions_scope_check', 'context_brain_versions_scope_role_check',
    'context_brain_versions_seniority_band_check', 'context_brain_versions_source_check',
    'context_brain_versions_source_pairing_check'],
  'a version has its named keys, foreign keys and checks');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row where constraint_row.conrelid = 'app.context_brain_sections'::regclass),
  array['context_brain_sections_coverage_check', 'context_brain_sections_key_check', 'context_brain_sections_pkey',
    'context_brain_sections_version_fkey'],
  'a section has its named key, foreign key and checks');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row where constraint_row.conrelid = 'app.context_brain_items'::regclass),
  array['context_brain_items_id_company_key', 'context_brain_items_origin_check', 'context_brain_items_pkey',
    'context_brain_items_position_check', 'context_brain_items_position_key', 'context_brain_items_section_fkey',
    'context_brain_items_stable_key_check', 'context_brain_items_stable_key_key', 'context_brain_items_text_check',
    'context_brain_items_version_fkey'],
  'an item has its named keys, foreign keys and checks');
select is((select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row where constraint_row.conrelid = 'app.context_brain_item_evidence'::regclass),
  array['context_brain_item_evidence_context_item_fkey', 'context_brain_item_evidence_item_fkey',
    'context_brain_item_evidence_kind_check', 'context_brain_item_evidence_member_fkey',
    'context_brain_item_evidence_pairing_check', 'context_brain_item_evidence_pkey',
    'context_brain_item_evidence_position_check', 'context_brain_item_evidence_position_key',
    'context_brain_item_evidence_quote_check', 'context_brain_item_evidence_segment_fkey',
    'context_brain_item_evidence_segment_position_check', 'context_brain_item_evidence_web_publisher_check',
    'context_brain_item_evidence_web_title_check', 'context_brain_item_evidence_web_url_check'],
  'an evidence row has its named keys, foreign keys and checks');
select is((select pg_catalog.array_agg(index_row.indexname::text order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row where index_row.schemaname = 'app'
    and index_row.indexname in ('context_brain_versions_build_key', 'context_brain_versions_live_idx',
      'context_brain_item_evidence_segment_idx')),
  array['context_brain_item_evidence_segment_idx', 'context_brain_versions_build_key', 'context_brain_versions_live_idx'],
  'the build, live-version and segment indexes exist');
select is((select pg_catalog.array_agg(trigger_row.tgname::text order by trigger_row.tgname collate pg_catalog."C")
  from pg_catalog.pg_trigger as trigger_row
  where not trigger_row.tgisinternal and trigger_row.tgrelid = any(array['app.context_brains'::regclass,
    'app.context_brain_versions'::regclass, 'app.context_brain_sections'::regclass,
    'app.context_brain_items'::regclass, 'app.context_brain_item_evidence'::regclass])),
  array['context_brain_item_evidence_immutable', 'context_brain_items_immutable', 'context_brain_sections_immutable',
    'context_brain_versions_guard', 'context_brains_guard'],
  'the guard and immutability triggers exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  join pg_catalog.pg_class as referenced on referenced.oid = constraint_row.confrelid
  where constraint_row.contype = 'f'
    and constraint_row.conrelid = any(array['app.context_brains'::regclass, 'app.context_brain_versions'::regclass,
      'app.context_brain_sections'::regclass, 'app.context_brain_items'::regclass,
      'app.context_brain_item_evidence'::regclass])
    and referenced.relname ~ '^(company_brain|role_brain|company_brains|role_brains)'),
  0, 'no foreign key reaches the current Company Brain or Role Brain tables');
select ok(not exists(select 1 from pg_catalog.pg_proc as proc
  where proc.oid = any(array[
    'private.store_context_brain_version(uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb,uuid)'::regprocedure,
    'private.publish_context_brain_version(uuid,uuid,bigint,uuid,uuid,jsonb,jsonb,jsonb,uuid)'::regprocedure,
    'private.load_context_brain(uuid,uuid,uuid,uuid)'::regprocedure,
    'private.list_context_brain_versions(uuid,uuid,uuid,uuid,integer,integer)'::regprocedure,
    'private.load_context_brain_for_build(uuid,uuid)'::regprocedure,
    'private.withdraw_context_brain_versions(uuid[])'::regprocedure])
    and proc.prosrc ~ 'app\.(company|role)_brain'),
  'no door or helper reads or writes the current Company Brain or Role Brain tables');
-- The helpers have no grant, so they are called as the owner role.
set local role provena_migrator;
select is(private.context_brain_section_keys('company'),
  array['what_they_do', 'customers_and_business_model', 'competitors', 'technology_and_engineering',
    'stage_and_funding', 'growth_and_momentum', 'founders_and_team', 'selling_points'],
  'the Company Brain has its eight sections in order');
select is(private.context_brain_section_keys('role'),
  array['must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background', 'salary_band',
    'location_rule', 'seniority', 'selling_point'],
  'a Role Brain has its nine sections in order');
select is(private.context_brain_section_keys('other'), null::text[], 'an unknown scope has no sections');

-- The quote normalizer, with the same vectors the domain tests use.
select is(private.normalize_context_quote_text(E'  \u201Ca\u2003b\u201D\n'), '"a b"',
  'curly double quotes, an em space and the ends are normalized');
select is(private.normalize_context_quote_text(E'don\u2019t \u2018x\u2018 \u201Awhy\u201B \u2032'),
  'don''t ''x'' ''why'' ''', 'every typographic single quote becomes an apostrophe');
select is(private.normalize_context_quote_text(E'\u201E\u201F\u2033'), '"""', 'every typographic double quote becomes a straight one');
select is(private.normalize_context_quote_text(E'x\uFEFFy\u3000\u00A0\u1680\u2028\u2029\u202F\u205F\u2000\u200Az\t\v\f\r\nw'),
  'x y z w', 'every kind of white space collapses to one space');
select is(private.normalize_context_quote_text('Case Stays'), 'Case Stays', 'case is kept');
select is(private.normalize_context_quote_text(null), null::text, 'a null stays null');
reset role;

-- Fixtures: two Members (one revoked), three Companies (one archived), Roles in each state, an AI run and the
-- context items the Brains cite.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'brain-owner@example.test', 'Brain Owner'),
  (pg_temp.c(12), pg_temp.c(2), 'brain-revoked@example.test', 'Brain Revoked');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Brain', 'acme-brain', 'UTC', pg_temp.c(11)),
  (pg_temp.c(22), 'Beta Brain', 'beta-brain', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id)
values (pg_temp.c(23), 'Gamma Archived Brain', 'gamma-archived-brain', 'UTC', 'archived', pg_catalog.now(),
  pg_temp.c(11));
insert into app.roles(id, company_id, title, status, time_zone, archived_at, created_by_member_id) values
  (pg_temp.c(51), pg_temp.c(21), 'Acme Active Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(52), pg_temp.c(21), 'Acme Second Role', 'active', 'UTC', null, pg_temp.c(11)),
  (pg_temp.c(53), pg_temp.c(21), 'Acme Archived Role', 'archived', 'UTC', pg_catalog.now(), pg_temp.c(11)),
  (pg_temp.c(54), pg_temp.c(22), 'Beta Draft Role', 'draft', null, null, pg_temp.c(11)),
  (pg_temp.c(55), pg_temp.c(23), 'Gamma Role', 'active', 'UTC', null, pg_temp.c(11));
insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
  input_manifest_json, completed_at)
select pg_temp.c(81), 'context_brain_fixture', prompt_row.id, prompt_row.provider, prompt_row.model_default,
  'succeeded', 'context-brain-fixture-' || pg_temp.c(81)::text, '{}'::jsonb, pg_catalog.now()
from app.ai_prompt_versions as prompt_row order by prompt_row.created_at, prompt_row.id limit 1;
select pg_temp.mkitem(1, pg_temp.c(21), null,
  array[E'We sell to  mid-size\nlogistics firms.',
    E'The CTO said: \u201Cwe don\u2019t ship on Fridays\u201D and it stuck.']);
select pg_temp.mkitem(2, pg_temp.c(21), pg_temp.c(51), array['Needs five years of Rust.']);
select pg_temp.mkitem(3, pg_temp.c(21), pg_temp.c(52), array['Another role wants Go.']);
select pg_temp.mkitem(4, pg_temp.c(22), null, array['Beta keeps its own notes.']);
select pg_temp.mkitem(5, pg_temp.c(21), null, array['Redacted soon text.'], 'redacted');
select pg_temp.mkitem(7, pg_temp.c(21), null, array['Still arriving.'], 'receiving');
select pg_temp.mkitem(8, pg_temp.c(22), null, array['Beta ships on Thursdays.']);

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
reset role;

select pg_temp.keep('legacy_before', pg_catalog.to_jsonb(pg_temp.legacy_digest()));

-- The first Company Brain version.
set local role provena_worker;
select is(pg_temp.counts(), '0:0:0:0:0', 'no Brain exists before the first publish');
select pg_temp.keep('v1', pg_temp.pub(1, pg_temp.company_secs(), pg_temp.company_items(), 0, p_run => pg_temp.c(81)));
select is(pg_temp.keys_of(pg_temp.res('v1')),
  array['brainId', 'lockVersion', 'outcome', 'versionId', 'versionNumber'], 'a publish answers with exactly its five keys');
select is(pg_temp.res('v1') - 'brainId' - 'versionId',
  '{"outcome":"published","versionNumber":1,"lockVersion":1}'::jsonb,
  'the first publish is version 1 and moves the lock to 1');
select is(pg_temp.counts(), '1:1:8:3:3', 'one Brain, one version, all eight sections, three items and their evidence were written');
set local role provena_migrator;
select is((select pg_catalog.to_jsonb(brain_row) - 'id' - 'created_at' - 'updated_at' - 'company_id'
  from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(21)),
  pg_catalog.jsonb_build_object('role_id', null, 'scope', 'company', 'lock_version', 1,
    'current_version_id', pg_temp.res('v1')->>'versionId'),
  'the Brain points at its first version, with no Role, at lock 1');
select is((select pg_catalog.to_jsonb(version_row) - 'id' - 'brain_id' - 'created_at' - 'content_checksum'
  from app.context_brain_versions as version_row where version_row.id = (pg_temp.res('v1')->>'versionId')::uuid),
  pg_catalog.jsonb_build_object('company_id', pg_temp.c(21), 'role_id', null, 'scope', 'company',
    'version_number', 1, 'source', 'composed', 'ai_run_id', pg_temp.c(81), 'build_id', pg_temp.c(2001),
    'replaces_version_id', null, 'restored_from_version_id', null, 'created_by_member_id', null,
    'seniority_band_json', null, 'item_count', 3, 'withdrawn_at', null, 'correlation_id', pg_temp.c(900)),
  'the version records how it was made: composed, by this build and run, replacing nothing');
select ok((select version_row.content_checksum ~ '^[a-f0-9]{64}$' from app.context_brain_versions as version_row
  where version_row.id = (pg_temp.res('v1')->>'versionId')::uuid), 'the version carries a 64-digit checksum');
select is((select pg_catalog.array_agg(section_row.section_key || ':' || section_row.coverage
    order by pg_catalog.array_position(private.context_brain_section_keys('company'), section_row.section_key))
  from app.context_brain_sections as section_row where section_row.version_id = (pg_temp.res('v1')->>'versionId')::uuid),
  array['what_they_do:covered', 'customers_and_business_model:not_covered', 'competitors:not_covered',
    'technology_and_engineering:not_covered', 'stage_and_funding:not_covered', 'growth_and_momentum:not_covered',
    'founders_and_team:not_covered', 'selling_points:covered'],
  'every section is recorded, covered only where an item exists');
select is((select pg_catalog.array_agg(evidence_row.quote order by item_row.section_key, item_row.position)
  from app.context_brain_item_evidence as evidence_row
  join app.context_brain_items as item_row on item_row.id = evidence_row.item_id
  where evidence_row.kind = 'context_segment' and item_row.version_id = (pg_temp.res('v1')->>'versionId')::uuid),
  array['"we don''t ship on Fridays"', 'mid-size logistics firms'],
  'a quote that matches after whitespace and curly-quote normalization is stored in its normalized form');
select is((select pg_catalog.array_agg(evidence_row.web_url || '|' || evidence_row.web_title || '|' || evidence_row.web_publisher)
  from app.context_brain_item_evidence as evidence_row where evidence_row.kind = 'web_source'),
  array['https://example.test/about|About Example|example.test'], 'a Company Brain item can cite a web source');
reset role;

-- Retries, stale locks and replacement.
set local role provena_worker;
select pg_temp.keep('counts_v1', pg_catalog.to_jsonb(pg_temp.counts()));
select is(pg_temp.pub(2, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}', '"Sells to logistics firms"'), 0),
  pg_catalog.jsonb_build_object('outcome', 'stale', 'lockVersion', 1),
  'a publish that names an older lock version is stale and says the current one');
select is(pg_temp.counts(), (select v #>> '{}' from r where name = 'counts_v1'), 'a stale publish wrote nothing');
select is(pg_temp.pub(3, pg_temp.company_secs(), pg_temp.company_items(), 1),
  (pg_temp.res('v1') - 'brainId' - 'versionId' - 'outcome') || pg_catalog.jsonb_build_object('outcome', 'unchanged',
    'versionId', pg_temp.res('v1')->>'versionId'),
  'identical content under a new build answers unchanged with the current version');
select is(pg_temp.pub(3, pg_temp.company_secs(), pg_temp.company_items(), 0)->>'outcome', 'unchanged',
  'unchanged is answered before the lock check, so a retry of committed content is safe');
select is(pg_temp.pub(1, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}', '"Different text"'), 7),
  pg_catalog.jsonb_build_object('outcome', 'replayed', 'versionId', pg_temp.res('v1')->>'versionId', 'versionNumber', 1),
  'a known build id is replayed with the version it made, whatever else was sent');
select is(pg_temp.counts(), (select v #>> '{}' from r where name = 'counts_v1'), 'unchanged and replayed publishes wrote nothing');

-- Version 2 is a Member edit that adds an item and a pinned Member item. Only a Member door authors a
-- Member item, so the writer is called as its owner role.
set local role provena_migrator;
select pg_temp.keep('v2', private.store_context_brain_version(pg_temp.c(21), null, 1, 'member_edit', null, null, null,
  pg_temp.c(11), null, pg_temp.company_secs(), pg_temp.v2_items(), pg_temp.c(900)));
reset role;
select is(pg_temp.res('v2') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":2,"lockVersion":2}'::jsonb,
  'a Member edit at the current lock is version 2 and moves the lock to 2');
set local role provena_migrator;
select is((select pg_catalog.to_jsonb(version_row) - 'id' - 'brain_id' - 'created_at' - 'content_checksum' - 'company_id'
    - 'role_id' - 'scope' - 'correlation_id' - 'created_by_member_id' - 'ai_run_id'
  from app.context_brain_versions as version_row where version_row.id = (pg_temp.res('v2')->>'versionId')::uuid),
  pg_catalog.jsonb_build_object('version_number', 2, 'source', 'member_edit', 'build_id', null,
    'replaces_version_id', pg_temp.res('v1')->>'versionId', 'restored_from_version_id', null,
    'seniority_band_json', null, 'item_count', 5, 'withdrawn_at', null),
  'version 2 replaces version 1');
select is((select brain_row.current_version_id from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(21)),
  (pg_temp.res('v2')->>'versionId')::uuid, 'the pointer moved to version 2 in the same transaction');
select is((select pg_catalog.array_agg(version_row.version_number order by version_row.version_number)
  from app.context_brain_versions as version_row where version_row.company_id = pg_temp.c(21)), array[1, 2],
  'version 1 is still there, unchanged');
select is((select item_row.pinned || ':' || item_row.origin from app.context_brain_items as item_row
  where item_row.version_id = (pg_temp.res('v2')->>'versionId')::uuid and item_row.stable_key = pg_temp.k(5)),
  'true:member', 'a Member item with a Member statement is kept, pinned');
reset role;

-- A Role Brain, separate from the Company Brain, with a seniority band.
set local role provena_worker;
select pg_temp.keep('r1', pg_temp.pub(5, pg_temp.role_secs(), pg_temp.role_items(), 0, pg_temp.c(21), pg_temp.c(51),
  pg_temp.band()));
select is(pg_temp.res('r1') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":1,"lockVersion":1}'::jsonb,
  'a Role Brain publishes its own version 1 at its own lock, citing its Role''s item and a Company-wide item');
set local role provena_migrator;
select is((select pg_catalog.array_agg(brain_row.scope || ':' || (brain_row.role_id is not null)::text || ':' || brain_row.lock_version::text
    order by brain_row.scope) from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(21)),
  array['company:false:2', 'role:true:1'], 'the Company and the Role each have one Brain');
select is((select version_row.seniority_band_json from app.context_brain_versions as version_row
  where version_row.id = (pg_temp.res('r1')->>'versionId')::uuid), pg_temp.band(),
  'the seniority band is stored on the Role Brain version');
reset role;

-- Refusals write nothing. Each case names the reason and the item that caused it.
set local role provena_worker;
select pg_temp.keep('counts_before_refusals', pg_catalog.to_jsonb(pg_temp.counts()));
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs() - 7, pg_temp.company_items(), 2)), 'sections_incomplete:-',
  'a missing section is refused');
select is(pg_temp.why(pg_temp.pub(10, jsonb_set(pg_temp.company_secs(), '{7}', pg_temp.company_secs() -> 0), pg_temp.company_items(), 2)),
  'sections_incomplete:-', 'a repeated section is refused');
select is(pg_temp.why(pg_temp.pub(10, jsonb_set(pg_temp.company_secs(), '{0,sectionKey}', '"nope"'), pg_temp.company_items(), 2)),
  'sections_incomplete:-', 'an unknown section is refused');
select is(pg_temp.why(pg_temp.pub(10, jsonb_set(pg_temp.company_secs(), '{0,extra}', '1'), pg_temp.company_items(), 2)),
  'sections_incomplete:-', 'a section with an extra key is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.secs('company', array['what_they_do']), pg_temp.company_items(), 2)),
  'coverage_mismatch:-', 'a section with items that is not covered is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.secs('company', array['what_they_do', 'selling_points', 'competitors']),
    pg_temp.company_items(), 2)), 'coverage_mismatch:-', 'a covered section with no item is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), '[]'::jsonb, 2)), 'item_invalid:-', 'a version with no item is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,extra}', '1'), 2)),
  'item_invalid:0', 'an item with an extra key is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.company_items() #- '{0,pinned}', 2)),
  'item_invalid:0', 'an item missing a key is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{1,position}', '3'), 2)),
  'item_invalid:-', 'positions with a gap are refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{2,position}', '1'), 2)),
  'item_invalid:2', 'a repeated position is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{2,stableKey}',
    pg_catalog.to_jsonb(pg_temp.k(2))), 2)), 'item_invalid:2', 'a repeated stable key is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,stableKey}', '"XYZ"'), 2)),
  'item_invalid:0', 'a stable key of the wrong form is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}', '" padded"'), 2)),
  'item_invalid:0', 'text with a leading space is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}',
    pg_catalog.to_jsonb(E'two\nlines'::text)), 2)), 'item_invalid:0', 'text with a line break is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}',
    pg_catalog.to_jsonb(pg_catalog.repeat('x', 1501))), 2)), 'item_invalid:0', 'text over 1500 characters is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,origin}', '"other"'), 2)),
  'item_invalid:0', 'an unknown origin is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,pinned}', '"true"'), 2)),
  'item_invalid:0', 'a pinned flag that is not a boolean is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,position}', '"1"'), 2)),
  'item_invalid:0', 'a position that is not a number is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence}', '{}'::jsonb), 2)),
  'item_invalid:0', 'evidence that is not a list is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.company_items() #- '{2,evidence,0,webUrl}', 2)),
  'item_invalid:2', 'an evidence row missing a key is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,position}', '2'), 2)),
  'item_invalid:0', 'evidence positions that do not run from 1 are refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,kind}', '"other"'), 2)),
  'item_invalid:0', 'an unknown evidence kind is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,webUrl}',
    '"https://example.test/"'), 2)), 'item_invalid:0', 'a context segment row carrying a web address is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}',
    '"Mail jane.doe@example.test"'), 2)), 'refused_content:0', 'an email address in item text is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{1,text}',
    '"Call +44 20 7946 0958"'), 2)), 'refused_content:1', 'a phone number in item text is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}',
    '"See https://www.linkedin.com/in/someone"'), 2)), 'refused_content:0', 'a personal profile link in item text is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{2,evidence,0,webTitle}',
    '"Reach jane.doe@example.test"'), 2)), 'refused_content:2', 'an email address in a web title is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence}', '[]'::jsonb), 2)),
  'evidence_missing:0', 'a composed item with no evidence is refused by the door');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence}',
    (pg_temp.company_items() #> '{0,evidence}') || pg_catalog.jsonb_build_array(pg_temp.mem(2, pg_temp.c(11)))), 2)),
  'evidence_missing:0', 'a composed item cannot carry a Member statement');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,origin}', '"member"'), 2)),
  'evidence_missing:0', 'a Member item without a Member statement is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence}',
    (select pg_catalog.jsonb_agg(pg_temp.seg(n, pg_temp.c(101), 1, 'mid-size') order by n) from generate_series(1, 11) as n)), 2)),
  'evidence_missing:0', 'more than ten evidence rows are refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,quote}',
    '"mid-size shipping firms"'), 2)), 'evidence_unresolved:0', 'a quote with one word changed is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,quote}',
    '"Mid-size logistics firms"'), 2)), 'evidence_unresolved:0', 'a quote with a changed case is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,quote}',
    '"mid-size  logistics firms"'), 2)), 'evidence_unresolved:0', 'a quote that is not in normalized form is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{1,evidence,0,quote}',
    pg_catalog.to_jsonb(E'\u201Cwe don\u2019t ship on Fridays\u201D'::text)), 2)), 'evidence_unresolved:1',
  'a quote with curly quotes, which is not the normalized form, is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,quote}', '""'), 2)),
  'evidence_unresolved:0', 'an empty quote is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,segmentPosition}', '9'), 2)),
  'evidence_unresolved:0', 'a segment that does not exist is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,contextItemId}',
    pg_catalog.to_jsonb(pg_temp.c(999))), 2)), 'evidence_unresolved:0', 'a context item that does not exist is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,evidence,0,contextItemId}',
    pg_catalog.to_jsonb(pg_temp.c(104))), 2)), 'evidence_unresolved:0', 'another Company''s item is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(jsonb_set(pg_temp.company_items(), '{0,evidence,0,contextItemId}',
    pg_catalog.to_jsonb(pg_temp.c(102))), '{0,evidence,0,quote}', '"five years of Rust"'), 2)), 'evidence_unresolved:0',
  'a Company Brain cannot cite a Role''s item');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(jsonb_set(pg_temp.company_items(), '{0,evidence,0,contextItemId}',
    pg_catalog.to_jsonb(pg_temp.c(105))), '{0,evidence,0,quote}', '"Redacted soon text."'), 2)), 'evidence_unresolved:0',
  'a redacted item cannot be cited');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(jsonb_set(pg_temp.company_items(), '{0,evidence,0,contextItemId}',
    pg_catalog.to_jsonb(pg_temp.c(107))), '{0,evidence,0,quote}', '"Still arriving."'), 2)), 'evidence_unresolved:0',
  'an item that is still receiving cannot be cited');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{2,evidence,0,webUrl}',
    '"http://example.test/about"'), 2)), 'evidence_unresolved:2', 'a web address that is not https is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{2,evidence,0,webPublisher}',
    '"Example Inc"'), 2)), 'evidence_unresolved:2', 'a web publisher that is not a host name is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{2,evidence,0,webTitle}',
    pg_catalog.to_jsonb(pg_catalog.repeat('t', 301))), 2)), 'evidence_unresolved:2', 'a web title over 300 characters is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(jsonb_set(pg_temp.company_items(), '{0,origin}', '"member"'),
    '{0,evidence}', pg_catalog.jsonb_build_array(pg_temp.mem(1, pg_temp.c(99)))), 2)), 'evidence_unresolved:0',
  'a Member statement naming an unknown Member is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.v2_items(), 2)), 'unchanged',
  'a Member item carried over unchanged is accepted in a composed publish');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.v2_items(p_text => 'Ships on Wednesdays'), 2)),
  'evidence_unresolved:4', 'a composed publish cannot change the text of a Member item');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.v2_items(p_key => pg_temp.k(15)), 2)),
  'evidence_unresolved:4', 'a composed publish cannot add a Member item under a new key');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.v2_items(p_pinned => false), 2)),
  'evidence_unresolved:4', 'a composed publish cannot change the pinned flag of a Member item');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.v2_items(p_member => pg_temp.c(12)), 2)),
  'evidence_unresolved:4', 'a composed publish cannot give a Member item another Member');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.secs('role', array['must_have', 'seniority', 'selling_point']),
    pg_catalog.jsonb_build_array(pg_temp.role_items() -> 0, pg_temp.role_items() -> 1,
      pg_temp.itm('selling_point', 1, 'Ships on Tuesdays', pg_temp.k(30), pg_catalog.jsonb_build_array(pg_temp.mem(1, pg_temp.c(11))),
        'member', false)),
    1, pg_temp.c(21), pg_temp.c(51), pg_temp.band())), 'evidence_unresolved:2',
  'a Brain with no Member item cannot get one from a composed publish');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{0,text}',
    pg_catalog.to_jsonb(E'Mail \u00e9jane@example.com'::text)), 2)), 'refused_content:0',
  'an email address after an accented letter in item text is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), jsonb_set(pg_temp.company_items(), '{2,evidence,0,webTitle}',
    pg_catalog.to_jsonb(E'Reach \u00e9jane@example.com'::text)), 2)), 'refused_content:2',
  'an email address after an accented letter in a web title is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.role_secs(), pg_temp.role_items(), 1, pg_temp.c(21), pg_temp.c(51), pg_temp.band())),
  'unchanged', 'the Role Brain content, republished, is unchanged');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.role_secs(), jsonb_set(pg_temp.role_items(), '{0,evidence,0,contextItemId}',
    pg_catalog.to_jsonb(pg_temp.c(103))), 1, pg_temp.c(21), pg_temp.c(51), pg_temp.band())), 'evidence_unresolved:0',
  'a Role Brain cannot cite another Role''s item');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.role_secs(), jsonb_set(pg_temp.role_items(), '{0,evidence,1}',
    pg_temp.web(2, 'https://example.test/about', 'About Example', 'example.test')), 1, pg_temp.c(21), pg_temp.c(51),
    pg_temp.band())), 'evidence_unresolved:0', 'a Role Brain cannot cite a web source');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.company_secs(), pg_temp.company_items(), 2, pg_temp.c(21), null, pg_temp.band())),
  'band_invalid:-', 'a seniority band on a Company Brain is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.role_secs(), jsonb_set(pg_temp.role_items(), '{1,text}', '"Mid level"'), 1,
    pg_temp.c(21), pg_temp.c(51), '{"levelMin":"senior","levelMax":"mid","yearsMin":3,"yearsMax":8}'::jsonb)),
  'band_invalid:-', 'a seniority band of the wrong shape is refused');
select is(pg_temp.why(pg_temp.pub(10, pg_temp.secs('role', array['must_have']), pg_catalog.jsonb_build_array(pg_temp.role_items() -> 0), 1,
    pg_temp.c(21), pg_temp.c(51), pg_temp.band())), 'band_invalid:-', 'a seniority band without a covered seniority section is refused');
select is(pg_temp.counts(), (select v #>> '{}' from r where name = 'counts_before_refusals'),
  'no refusal wrote a row');

-- Scope refusals, and a refused first publish creates no Brain.
select is(pg_temp.pub(null, pg_temp.company_secs(), pg_temp.company_items(), 2)->>'outcome', 'invalid_request',
  'a publish without a build id is invalid');
select is(pg_temp.pub(11, pg_temp.company_secs(), pg_temp.company_items(), -1)->>'outcome', 'invalid_request', 'a negative lock version is invalid');
select is(pg_temp.pub(11, '{}'::jsonb, pg_temp.company_items(), 2)->>'outcome', 'invalid_request', 'sections that are not a list are invalid');
select is(pg_temp.pub(11, pg_temp.company_secs(), null, 2)->>'outcome', 'invalid_request', 'items that are null are invalid');
select is(pg_temp.pub(11, pg_temp.company_secs(), pg_temp.company_items(), 2, p_run => pg_temp.c(98))->>'outcome', 'invalid_request',
  'an AI run that does not exist is invalid');
select is(private.publish_context_brain_version(null, null, 0, null, pg_temp.c(2011), null, pg_temp.company_secs(),
  pg_temp.company_items(), pg_temp.c(900))->>'outcome', 'invalid_request', 'a publish with no Company is invalid');
select is(private.publish_context_brain_version(pg_temp.c(21), null, 0, null, pg_temp.c(2011), null, pg_temp.company_secs(),
  pg_temp.company_items(), null)->>'outcome', 'invalid_request', 'a publish with no correlation id is invalid');
select is(pg_temp.pub(11, pg_temp.company_secs(), pg_temp.company_items(), 0, pg_temp.c(98))->>'outcome', 'not_found', 'an unknown Company is not found');
select is(pg_temp.pub(11, pg_temp.role_secs(), pg_temp.role_items(), 0, pg_temp.c(21), pg_temp.c(54))->>'outcome', 'not_found',
  'a Role of another Company is not found');
select is(pg_temp.pub(11, pg_temp.role_secs(), pg_temp.role_items(), 0, pg_temp.c(21), pg_temp.c(98))->>'outcome', 'not_found',
  'an unknown Role is not found');
select is(pg_temp.pub(11, pg_temp.company_secs(), pg_temp.company_items(), 0, pg_temp.c(23))->>'outcome', 'company_archived',
  'an archived Company is refused');
select is(pg_temp.pub(11, pg_temp.role_secs(), pg_temp.role_items(), 0, pg_temp.c(23), pg_temp.c(55))->>'outcome', 'company_archived',
  'a Role of an archived Company is refused');
select is(pg_temp.pub(11, pg_temp.role_secs(), pg_temp.role_items(), 0, pg_temp.c(21), pg_temp.c(53))->>'outcome', 'role_archived',
  'an archived Role is refused');
select is(pg_temp.pub(11, pg_temp.company_secs(), pg_temp.company_items(), 0, pg_temp.c(22))->>'outcome', 'invalid_version',
  'a first publish for Beta that cites Acme''s items is refused');
select is(pg_temp.pub(11, pg_temp.secs('company', array['what_they_do']),
    pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Ships on Thursdays', pg_temp.k(20),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(108), 1, 'ships on Thursdays')))), 5, pg_temp.c(22)),
  pg_catalog.jsonb_build_object('outcome', 'stale', 'lockVersion', 0),
  'a valid first publish that names a lock version other than 0 is stale');
select is(pg_temp.counts(), (select v #>> '{}' from r where name = 'counts_before_refusals'),
  'no scope refusal wrote a row, and no Brain was created for Beta');
reset role;

-- Immutability and constraints, as the owner role that holds the tables.
set local role provena_migrator;
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_versions set item_count = 9 where id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'a version column cannot change');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_versions set source = ''rollback'' where id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'the source of a version cannot change');
select is(pg_temp.try_sql(pg_catalog.format('delete from app.context_brain_versions where id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'a version cannot be deleted');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_versions set withdrawn_at = pg_catalog.now() where id = %L',
  pg_temp.res('v2')->>'versionId')), '55000', 'the current version cannot be withdrawn');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_versions set withdrawn_at = pg_catalog.now() where id = %L',
  pg_temp.res('v1')->>'versionId')), 'none', 'a version that is not current can be withdrawn');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_sections set coverage = ''not_covered'' where version_id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'a section cannot change');
select is(pg_temp.try_sql(pg_catalog.format('delete from app.context_brain_sections where version_id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'a section cannot be deleted');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_items set text = ''Changed'' where version_id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'an item cannot change');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_items set pinned = true where version_id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'an item cannot be pinned after the fact');
select is(pg_temp.try_sql(pg_catalog.format('delete from app.context_brain_items where version_id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'an item cannot be deleted');
select is(pg_temp.try_sql('update app.context_brain_item_evidence set quote = ''Changed'' where kind = ''context_segment'''),
  '55000', 'evidence cannot change');
select is(pg_temp.try_sql('delete from app.context_brain_item_evidence'), '55000', 'evidence cannot be deleted');
select is(pg_temp.try_sql('delete from app.context_brains'), '55000', 'a Brain cannot be deleted');
select is(pg_temp.try_sql('update app.context_brains set scope = ''role'''), '55000', 'a Brain''s scope cannot change');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brains set company_id = %L where role_id is null',
  pg_temp.c(22))), '55000', 'a Brain''s Company cannot change');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brains set current_version_id = %L where role_id is null',
  pg_temp.res('v1')->>'versionId')), 'none', 'the pointer can move to another version of its Brain');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brains set current_version_id = %L where role_id = %L',
  pg_temp.res('v1')->>'versionId', pg_temp.c(51))), 'context_brains_current_version_fkey',
  'the pointer cannot name a version of another Brain');

select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope) values (%L, null, ''role'')',
  pg_temp.c(22))), 'context_brains_scope_check', 'a Role Brain needs a Role');
select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope) values (%L, %L, ''company'')',
  pg_temp.c(22), pg_temp.c(54))), 'context_brains_scope_check', 'a Company Brain has no Role');
select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope) values (%L, %L, ''other'')',
  pg_temp.c(22), pg_temp.c(54))), 'context_brains_scope_value_check', 'a scope is company or role');
select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope) values (%L, null, ''company'')',
  pg_temp.c(21))), 'context_brains_scope_key', 'a Company has one Company Brain');
select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope) values (%L, %L, ''role'')',
  pg_temp.c(21), pg_temp.c(51))), 'context_brains_scope_key', 'a Role has one Brain');
select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope) values (%L, %L, ''role'')',
  pg_temp.c(22), pg_temp.c(51))), 'context_brains_role_fkey', 'a Brain''s Role must belong to its Company');
select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope, lock_version) values (%L, null, ''company'', -1)',
  pg_temp.c(22))), 'context_brains_lock_version_check', 'the lock version is not negative');
select is(pg_temp.try_sql(pg_catalog.format('insert into app.context_brains (company_id, role_id, scope) values (%L, null, ''company'')',
  pg_temp.c(22))), 'none', 'a Company Brain for a Company without one is accepted');

select is(pg_temp.try_version('{}'::jsonb), 'none', 'a version row built from a stored one is accepted');
select is(pg_temp.try_version('{"build_id":null}'::jsonb), 'context_brain_versions_source_pairing_check', 'a composed version needs a build');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('created_by_member_id', pg_temp.c(11))),
  'context_brain_versions_source_pairing_check', 'a composed version has no Member');
select is(pg_temp.try_version('{"source":"member_edit","build_id":null,"ai_run_id":null,"created_by_member_id":null}'::jsonb),
  'context_brain_versions_source_pairing_check', 'a Member edit names its Member');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('source', 'member_edit', 'build_id', null, 'ai_run_id', null,
  'created_by_member_id', pg_temp.c(11))), 'none', 'a Member edit with a Member, no build and no AI run is accepted');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('source', 'rollback', 'build_id', null, 'ai_run_id', null,
  'created_by_member_id', pg_temp.c(11))), 'context_brain_versions_rollback_check', 'a rollback names the version it copies');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('source', 'member_edit', 'build_id', null, 'ai_run_id', null,
  'created_by_member_id', pg_temp.c(11), 'restored_from_version_id', pg_temp.res('v1')->>'versionId')),
  'context_brain_versions_rollback_check', 'only a rollback names a version it copies');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('seniority_band_json', pg_temp.band())),
  'context_brain_versions_seniority_band_check', 'a Company Brain version has no seniority band');
select is(pg_temp.try_version('{"seniority_band_json":{"levelMin":"x"}}'::jsonb, 'r1'),
  'context_brain_versions_seniority_band_check', 'a band of the wrong shape is refused');
select is(pg_temp.try_version('{"seniority_band_json":{"levelMin":"junior","levelMax":"lead","yearsMin":1,"yearsMax":5}}'::jsonb, 'r1'),
  'none', 'a band of the right shape on a Role Brain version is accepted');
select is(pg_temp.try_version('{"content_checksum":"XYZ"}'::jsonb), 'context_brain_versions_checksum_check', 'the checksum is 64 hex digits');
select is(pg_temp.try_version('{"item_count":0}'::jsonb), 'context_brain_versions_item_count_check', 'a version has an item');
select is(pg_temp.try_version('{"item_count":226}'::jsonb), 'context_brain_versions_item_count_check', 'a version has at most 225 items');
select is(pg_temp.try_version('{"version_number":0}'::jsonb), 'context_brain_versions_number_check', 'a version number is positive');
select is(pg_temp.try_version('{"version_number":2}'::jsonb), 'context_brain_versions_number_key', 'a version number is used once per Brain');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('build_id', pg_temp.c(2001))), 'context_brain_versions_build_key',
  'a build makes one version');
select is(pg_temp.try_version('{"source":"x"}'::jsonb), 'context_brain_versions_source_check', 'a source is composed, member_edit or rollback');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('id', pg_temp.c(777), 'replaces_version_id', pg_temp.c(777))),
  'context_brain_versions_replaces_check', 'a version does not replace itself');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('replaces_version_id', pg_temp.res('r1')->>'versionId')),
  'context_brain_versions_replaces_fkey', 'a version replaces a version of its own Brain');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('company_id', pg_temp.c(22))),
  'context_brain_versions_brain_fkey', 'a version carries its Brain''s Company and scope');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('role_id', pg_temp.c(52)), 'r1'),
  'context_brain_versions_brain_role_fkey', 'a Role Brain version carries its Brain''s Role');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('ai_run_id', pg_temp.c(97))), 'context_brain_versions_ai_run_fkey',
  'a version names an AI run that exists');
select is(pg_temp.try_version(pg_catalog.jsonb_build_object('source', 'member_edit', 'build_id', null, 'ai_run_id', null,
  'created_by_member_id', pg_temp.c(97))), 'context_brain_versions_member_fkey', 'a version names a Member that exists');

select is(pg_temp.try_section('{"section_key":"must_have"}'::jsonb), 'context_brain_sections_key_check',
  'a Company Brain has no Role section');
select is(pg_temp.try_section('{"coverage":"x"}'::jsonb), 'context_brain_sections_coverage_check', 'coverage is covered or not_covered');
select is(pg_temp.try_section('{"scope":"role","section_key":"must_have"}'::jsonb), 'context_brain_sections_version_fkey',
  'a section carries its version''s Company and scope');
select is(pg_temp.try_section('{}'::jsonb), 'context_brain_sections_pkey', 'a section is recorded once per version');

select is(pg_temp.try_item('{}'::jsonb), 'none', 'an item row built from a stored one is accepted');
select is(pg_temp.try_item('{"text":" padded"}'::jsonb), 'context_brain_items_text_check', 'item text has no leading space');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('text', pg_catalog.repeat('x', 1501))), 'context_brain_items_text_check',
  'item text is at most 1500 characters');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('text', E'two\nlines')), 'context_brain_items_text_check', 'item text has no line break');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('text', E'e\u0301')), 'context_brain_items_text_check',
  'item text is in Unicode normal form C');
select is(pg_temp.try_item('{"position":26}'::jsonb), 'context_brain_items_position_check', 'a section holds at most 25 items');
select is(pg_temp.try_item('{"origin":"other"}'::jsonb), 'context_brain_items_origin_check', 'an origin is composed or member');
select is(pg_temp.try_item('{"stable_key":"XYZ"}'::jsonb), 'context_brain_items_stable_key_check', 'a stable key is 32 hex digits');
select is(pg_temp.try_item('{"position":1}'::jsonb), 'context_brain_items_position_key', 'a position is used once per section');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('stable_key', pg_temp.k(1))), 'context_brain_items_stable_key_key',
  'a stable key is used once per version');
select is(pg_temp.try_item('{"section_key":"must_have"}'::jsonb), 'context_brain_items_section_fkey',
  'an item sits in a section of its version');
select is(pg_temp.try_item(pg_catalog.jsonb_build_object('company_id', pg_temp.c(22))), 'context_brain_items_version_fkey',
  'an item carries its version''s Company');

select is(pg_temp.try_evidence('context_segment', '{}'::jsonb), 'none', 'an evidence row built from a stored one is accepted');
select is(pg_temp.try_evidence('context_segment', '{"quote":null}'::jsonb), 'context_brain_item_evidence_pairing_check',
  'a context segment row needs its quote');
select is(pg_temp.try_evidence('context_segment', '{"web_url":"https://example.test/"}'::jsonb),
  'context_brain_item_evidence_pairing_check', 'a context segment row has no web address');
select is(pg_temp.try_evidence('web_source', '{"quote":"x"}'::jsonb), 'context_brain_item_evidence_pairing_check',
  'a web source row has no quote');
select is(pg_temp.try_evidence('web_source', '{"web_title":null}'::jsonb), 'context_brain_item_evidence_pairing_check',
  'a web source row needs its title');
select is(pg_temp.try_evidence('member_statement', '{"web_url":"https://example.test/"}'::jsonb),
  'context_brain_item_evidence_pairing_check', 'a Member statement row holds only the Member');
select is(pg_temp.try_evidence('member_statement', '{"member_id":null}'::jsonb), 'context_brain_item_evidence_pairing_check',
  'a Member statement row needs its Member');
select is(pg_temp.try_evidence('context_segment', '{"kind":"other"}'::jsonb), 'context_brain_item_evidence_kind_check',
  'an evidence kind is one of the three');
select is(pg_temp.try_evidence('context_segment', '{"position":11}'::jsonb), 'context_brain_item_evidence_position_check',
  'an item has at most ten evidence rows');
select is(pg_temp.try_evidence('context_segment', '{"quote":""}'::jsonb), 'context_brain_item_evidence_quote_check', 'a quote is not empty');
select is(pg_temp.try_evidence('context_segment', pg_catalog.jsonb_build_object('quote', pg_catalog.repeat('q', 2001))),
  'context_brain_item_evidence_quote_check', 'a quote is at most 2000 characters');
select is(pg_temp.try_evidence('context_segment', '{"segment_position":0}'::jsonb),
  'context_brain_item_evidence_segment_position_check', 'a segment position is positive');
select is(pg_temp.try_evidence('web_source', '{"web_url":"http://example.test/"}'::jsonb),
  'context_brain_item_evidence_web_url_check', 'a web address is https');
select is(pg_temp.try_evidence('web_source', '{"web_url":"https://example.test/a b"}'::jsonb),
  'context_brain_item_evidence_web_url_check', 'a web address has no white space');
select is(pg_temp.try_evidence('web_source', pg_catalog.jsonb_build_object('web_url', 'https://example.test/' || pg_catalog.repeat('a', 2030))),
  'context_brain_item_evidence_web_url_check', 'a web address is at most 2048 characters');
select is(pg_temp.try_evidence('web_source', '{"web_title":""}'::jsonb), 'context_brain_item_evidence_web_title_check', 'a web title is not empty');
select is(pg_temp.try_evidence('web_source', '{"web_publisher":"Bad Publisher"}'::jsonb), 'context_brain_item_evidence_web_publisher_check',
  'a web publisher is a host name');
select is(pg_temp.try_evidence('context_segment', '{"segment_position":9}'::jsonb), 'context_brain_item_evidence_segment_fkey',
  'a quote names a segment that exists');
select is(pg_temp.try_evidence('context_segment', pg_catalog.jsonb_build_object('context_item_id', pg_temp.c(104))),
  'context_brain_item_evidence_context_item_fkey', 'a quote names an item of the same Company');
select is(pg_temp.try_evidence('member_statement', pg_catalog.jsonb_build_object('member_id', pg_temp.c(97))),
  'context_brain_item_evidence_member_fkey', 'a Member statement names a Member that exists');
select is(pg_temp.try_evidence('member_statement', pg_catalog.jsonb_build_object('company_id', pg_temp.c(22))),
  'context_brain_item_evidence_item_fkey', 'an evidence row carries its item''s Company');
select is(pg_temp.try_evidence('context_segment', '{"position":1}'::jsonb), 'context_brain_item_evidence_position_key',
  'an evidence position is used once per item');
reset role;

-- The Member reads.
set local role provena_web;
select is(pg_temp.load(p_auth => pg_temp.c(98))->>'outcome', 'actor_forbidden', 'the Brain read refuses an unknown auth user');
select is(pg_temp.load(p_actor => pg_temp.c(12), p_auth => pg_temp.c(2))->>'outcome', 'actor_forbidden', 'the Brain read refuses a revoked Member');
select is(pg_temp.lst(p_auth => pg_temp.c(98))->>'outcome', 'actor_forbidden', 'the version list refuses an unknown auth user');
select is(pg_temp.lst(p_actor => pg_temp.c(12), p_auth => pg_temp.c(2))->>'outcome', 'actor_forbidden', 'the version list refuses a revoked Member');
select is(private.load_context_brain(pg_temp.c(11), pg_temp.c(1), null, null)->>'outcome', 'invalid_request', 'the Brain read needs a Company');
select is(private.list_context_brain_versions(pg_temp.c(11), pg_temp.c(1), null, null, 10, null)->>'outcome', 'invalid_request',
  'the version list needs a Company');
select is(pg_temp.lst(0)->>'outcome', 'invalid_request', 'a page of no versions is invalid');
select is(pg_temp.lst(51)->>'outcome', 'invalid_request', 'a page over 50 versions is invalid');
select is(private.list_context_brain_versions(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null, null)->>'outcome', 'invalid_request',
  'a page needs a limit');
select is(pg_temp.lst(10, 0)->>'outcome', 'invalid_request', 'a page before version 0 is invalid');
select is(pg_temp.load(pg_temp.c(98))->>'outcome', 'not_found', 'the Brain read refuses an unknown Company');
select is(pg_temp.load(pg_temp.c(21), pg_temp.c(54))->>'outcome', 'not_found', 'the Brain read refuses a Role of another Company');
select is(pg_temp.lst(10, null, pg_temp.c(98))->>'outcome', 'not_found', 'the version list refuses an unknown Company');
select is(pg_temp.lst(10, null, pg_temp.c(21), pg_temp.c(54))->>'outcome', 'not_found', 'the version list refuses a Role of another Company');
select is(pg_temp.load(pg_temp.c(22))->>'outcome', 'not_built', 'a Company with no Brain is not built');
select is(pg_temp.load(pg_temp.c(21), pg_temp.c(52))->>'outcome', 'not_built', 'a Role with no Brain is not built');
select is(pg_temp.load(pg_temp.c(23))->>'outcome', 'not_built', 'an archived Company is readable, and not built');
select is(pg_temp.lst(10, null, pg_temp.c(22))->>'outcome', 'not_built', 'the version list of a Company with no Brain is not built');

select pg_temp.keep('read_v2', pg_temp.load());
select is(pg_temp.keys_of(pg_temp.res('read_v2')), array['brain', 'comparedWithVersionId', 'newStableKeys', 'outcome', 'version'],
  'the Brain read answers with exactly its keys');
select is(pg_temp.res('read_v2')->>'outcome', 'found', 'the Company Brain is found');
select is(pg_temp.keys_of(pg_temp.res('read_v2')->'brain'), array['companyId', 'id', 'lockVersion', 'roleId', 'scope'],
  'the Brain object has exactly its keys');
select is((pg_temp.res('read_v2')->'brain') - 'id',
  pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'roleId', null, 'scope', 'company', 'lockVersion', 2),
  'the Brain is the Company Brain at lock 2');
select is(pg_temp.keys_of(pg_temp.res('read_v2')->'version'),
  array['aiRunId', 'buildId', 'createdAt', 'createdByMemberId', 'id', 'items', 'replacesVersionId', 'restoredFromVersionId',
    'sections', 'seniorityBand', 'source', 'versionNumber', 'withdrawn'], 'the version document has exactly its keys');
select is(pg_temp.keys_of(pg_temp.res('read_v2') #> '{version,items,0}'),
  array['evidence', 'id', 'origin', 'pinned', 'position', 'sectionKey', 'stableKey', 'text'], 'an item has exactly its keys');
select is(pg_temp.keys_of(pg_temp.res('read_v2') #> '{version,items,0,evidence,0}'),
  array['contextItemId', 'kind', 'memberId', 'position', 'quote', 'segmentPosition', 'webPublisher', 'webTitle', 'webUrl'],
  'an evidence object has all nine keys');
select is(pg_temp.res('read_v2') #> '{version,sections,0}', '{"sectionKey":"what_they_do","coverage":"covered"}'::jsonb,
  'the sections start with the first Company section');
select is(pg_catalog.jsonb_array_length(pg_temp.res('read_v2') #> '{version,sections}'), 8, 'all eight sections are listed');
select is((select pg_catalog.array_agg(item.value->>'stableKey' order by item.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('read_v2') #> '{version,items}') with ordinality as item(value, ordinality)),
  array[pg_temp.k(1), pg_temp.k(5), pg_temp.k(2), pg_temp.k(3), pg_temp.k(4)],
  'items come by section in catalogue order, then by position');
select is((pg_temp.res('read_v2') #> '{version,items,1}') - 'id',
  pg_catalog.jsonb_build_object('sectionKey', 'what_they_do', 'position', 2, 'text', 'Ships on Tuesdays', 'origin', 'member',
    'stableKey', pg_temp.k(5), 'pinned', true, 'evidence', pg_catalog.jsonb_build_array(pg_temp.mem(1, pg_temp.c(11)))),
  'a Member item reads back with its Member statement');
select is(pg_temp.res('read_v2') #> '{version,items,0,evidence,0}', pg_temp.seg(1, pg_temp.c(101), 1, 'mid-size logistics firms'),
  'a quote reads back with its item, segment and normalized text');
select is(pg_temp.res('read_v2') #>> '{version,replacesVersionId}', pg_temp.res('v1')->>'versionId',
  'the document names the version it replaced');
select is(pg_temp.res('read_v2')->>'comparedWithVersionId', pg_temp.res('v1')->>'versionId',
  'the comparison base is the previous version');
select is(pg_temp.res('read_v2')->'newStableKeys', pg_catalog.jsonb_build_array(pg_temp.k(5), pg_temp.k(4)),
  'the keys new since the previous version come in section and position order');
select pg_temp.keep('read_r1', pg_temp.load(pg_temp.c(21), pg_temp.c(51)));
select is((pg_temp.res('read_r1')->'brain') - 'id',
  pg_catalog.jsonb_build_object('companyId', pg_temp.c(21), 'roleId', pg_temp.c(51), 'scope', 'role', 'lockVersion', 1),
  'the Role Brain is read for its own Role');
select is(pg_temp.res('read_r1') #> '{version,seniorityBand}', pg_temp.band(), 'the seniority band is read back');
select is(pg_catalog.jsonb_array_length(pg_temp.res('read_r1') #> '{version,sections}'), 9, 'all nine Role sections are listed');
select is(pg_temp.res('read_r1')->'comparedWithVersionId', 'null'::jsonb, 'a first version has no comparison base');
select is(pg_temp.res('read_r1')->'newStableKeys', '[]'::jsonb, 'a first version has no new keys');

select pg_temp.keep('list_all', pg_temp.lst());
select is(pg_temp.keys_of(pg_temp.res('list_all')), array['hasMore', 'outcome', 'versions'], 'the version list answers with exactly its keys');
select is(pg_temp.keys_of(pg_temp.res('list_all') #> '{versions,0}'),
  array['aiRunId', 'buildId', 'coveredSectionCount', 'createdAt', 'createdByMemberId', 'current', 'id', 'itemCount',
    'replacesVersionId', 'restoredFromVersionId', 'source', 'versionNumber', 'withdrawn'],
  'a version entry has exactly its keys');
select is((select pg_catalog.array_agg((entry.value->>'versionNumber') || ':' || (entry.value->>'current') || ':'
    || (entry.value->>'withdrawn') || ':' || (entry.value->>'itemCount') || ':' || (entry.value->>'coveredSectionCount')
    order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.res('list_all')->'versions') with ordinality as entry(value, ordinality)),
  array['2:true:false:5:2', '1:false:false:3:2'], 'versions come newest first with their flags and counts');
select is(pg_temp.res('list_all')->'hasMore', 'false'::jsonb, 'two versions fit one page');
select is(pg_temp.lst(1)->'versions' #>> '{0,versionNumber}', '2', 'a page of one holds the newest version');
select is(pg_temp.lst(1)->'hasMore', 'true'::jsonb, 'an older version means more');
select is(pg_temp.lst(1, 2)->'versions' #>> '{0,versionNumber}', '1', 'a page before version 2 holds version 1');
select is(pg_temp.lst(1, 2)->'hasMore', 'false'::jsonb, 'nothing is older than version 1');
select is(pg_catalog.jsonb_array_length(pg_temp.lst(10, 1)->'versions'), 0, 'a page before version 1 is empty');
select is(pg_temp.lst(10, null, pg_temp.c(21), pg_temp.c(51)) #>> '{versions,0,versionNumber}', '1', 'the Role Brain lists its own versions');
select is(pg_temp.lst(10, null, pg_temp.c(21), pg_temp.c(51)) #>> '{versions,0,aiRunId}', null::text, 'a version made without a run lists no run');
select is(pg_temp.res('list_all') #>> '{versions,1,aiRunId}', pg_temp.c(81)::text, 'a version lists the AI run that made it');
reset role;

set local role provena_worker;
select pg_temp.keep('build_read', pg_temp.for_build());
select is(pg_temp.keys_of(pg_temp.res('build_read')), array['brain', 'outcome', 'version'], 'the build read answers with exactly its keys');
select is(pg_temp.res('build_read') #>> '{version,id}', pg_temp.res('v2')->>'versionId', 'the build read returns the current version');
select is(pg_temp.res('build_read') #> '{version,items}', pg_temp.res('read_v2') #> '{version,items}', 'the build read and the Member read agree on the items');
select is(pg_temp.for_build(pg_temp.c(21), pg_temp.c(52)), '{"outcome":"not_built","lockVersion":0}'::jsonb,
  'a Role with no Brain is not built, at lock 0');
select is(pg_temp.for_build(pg_temp.c(22)), '{"outcome":"not_built","lockVersion":0}'::jsonb, 'a Company with no Brain is not built, at lock 0');
select is(pg_temp.for_build(null)->>'outcome', 'invalid_request', 'the build read needs a Company');
select is(pg_temp.for_build(pg_temp.c(98))->>'outcome', 'not_found', 'the build read refuses an unknown Company');
select is(pg_temp.for_build(pg_temp.c(21), pg_temp.c(54))->>'outcome', 'not_found', 'the build read refuses a Role of another Company');
select is(pg_temp.for_build(pg_temp.c(21), pg_temp.c(51)) #>> '{brain,scope}', 'role', 'the build read finds a Role Brain');

-- Another Company publishes its own Brain, and nothing leaks between them.
select pg_temp.keep('beta1', pg_temp.pub(21, pg_temp.secs('company', array['what_they_do']),
  pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Ships on Thursdays', pg_temp.k(20),
    pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(108), 1, 'ships on Thursdays')))), 0, pg_temp.c(22)));
select is(pg_temp.res('beta1') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":1,"lockVersion":1}'::jsonb,
  'another Company publishes its own first version');
reset role;
set local role provena_web;
select is(pg_temp.load(pg_temp.c(22)) #>> '{version,items,0,text}', 'Ships on Thursdays', 'the other Company reads its own item');
select is(pg_temp.load(pg_temp.c(21))::text !~ 'Thursdays', true, 'and the first Company''s read does not hold it');
reset role;

-- Withdrawal, and what a Member read and the next publish make of it.
set local role provena_worker;
select pg_temp.keep('v3', pg_temp.pub(6, pg_temp.company_secs(),
  pg_catalog.jsonb_build_array(
    pg_temp.company_items() -> 0, pg_temp.company_items() -> 1, pg_temp.company_items() -> 2,
    pg_temp.v2_items() -> 4,
    pg_temp.itm('what_they_do', 3, 'Ships on Wednesdays', pg_temp.k(6),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(101), 2, 'it stuck')))), 2));
select is(pg_temp.res('v3') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":3,"lockVersion":3}'::jsonb,
  'version 3 is published at lock 3, carrying the Member item over unchanged');
reset role;
set local role provena_migrator;
select pg_temp.keep('w1', private.withdraw_context_brain_versions(array[(pg_temp.res('v2')->>'versionId')::uuid]));
select is(pg_temp.res('w1'), '{"withdrawnCount":1,"pointerMovedCount":0}'::jsonb, 'withdrawing a version that is not current moves no pointer');
select is((select brain_row.lock_version::text || ':' || (brain_row.current_version_id = (pg_temp.res('v3')->>'versionId')::uuid)::text
  from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(21) and brain_row.role_id is null), '3:true',
  'the pointer and the lock stay where they were');
select is((select version_row.withdrawn_at is not null from app.context_brain_versions as version_row
  where version_row.id = (pg_temp.res('v2')->>'versionId')::uuid), true, 'the version is marked withdrawn');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_versions set withdrawn_at = null where id = %L',
  pg_temp.res('v2')->>'versionId')), '55000', 'a withdrawal cannot be undone');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_versions set withdrawn_at = pg_catalog.now() + interval ''1 day'' where id = %L',
  pg_temp.res('v2')->>'versionId')), '55000', 'a withdrawal time cannot be moved');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brains set current_version_id = %L where role_id is null',
  pg_temp.res('v2')->>'versionId')), '55000', 'a pointer cannot name a withdrawn version');
reset role;
set local role provena_web;
select pg_temp.keep('read_v3', pg_temp.load());
select is(pg_temp.res('read_v3')->>'comparedWithVersionId', pg_temp.res('v1')->>'versionId',
  'the comparison skips a withdrawn version');
select is(pg_temp.res('read_v3')->'newStableKeys', pg_catalog.jsonb_build_array(pg_temp.k(5), pg_temp.k(6)),
  'the new keys are those the base lacks');
select is((select pg_catalog.array_agg((entry.value->>'versionNumber') || ':' || (entry.value->>'withdrawn') || ':' || (entry.value->>'current')
    order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.lst()->'versions') with ordinality as entry(value, ordinality)),
  array['3:false:true', '2:true:false', '1:false:false'], 'the list still shows a withdrawn version, flagged');
reset role;
set local role provena_migrator;
select pg_temp.keep('w2', private.withdraw_context_brain_versions(array[(pg_temp.res('v3')->>'versionId')::uuid]));
select is(pg_temp.res('w2'), '{"withdrawnCount":1,"pointerMovedCount":1}'::jsonb, 'withdrawing the current version moves the pointer');
select is((select brain_row.lock_version::text || ':' || (brain_row.current_version_id = (pg_temp.res('v1')->>'versionId')::uuid)::text
  from app.context_brains as brain_row where brain_row.company_id = pg_temp.c(21) and brain_row.role_id is null), '4:true',
  'the pointer fell back to the newest earlier version that is not withdrawn, and the lock rose');
select is(pg_temp.try_sql(pg_catalog.format('update app.context_brain_versions set withdrawn_at = pg_catalog.now() where id = %L',
  pg_temp.res('v1')->>'versionId')), '55000', 'the version the pointer fell back to cannot be withdrawn directly');
select is(private.withdraw_context_brain_versions(null), '{"withdrawnCount":0,"pointerMovedCount":0}'::jsonb, 'no set changes nothing');
select is(private.withdraw_context_brain_versions(array[]::uuid[]), '{"withdrawnCount":0,"pointerMovedCount":0}'::jsonb, 'an empty set changes nothing');
select is(private.withdraw_context_brain_versions(array[pg_temp.c(998)]), '{"withdrawnCount":0,"pointerMovedCount":0}'::jsonb,
  'an unknown id is ignored');
select is(private.withdraw_context_brain_versions(array[(pg_temp.res('v2')->>'versionId')::uuid]),
  '{"withdrawnCount":0,"pointerMovedCount":0}'::jsonb, 'a version that is already withdrawn is not counted again');
reset role;
set local role provena_worker;
select pg_temp.keep('v4', pg_temp.pub(7, pg_temp.company_secs(),
  pg_catalog.jsonb_build_array(
    pg_temp.company_items() -> 0, pg_temp.company_items() -> 1, pg_temp.company_items() -> 2,
    pg_temp.itm('what_they_do', 2, 'Ships on Fridays never', pg_temp.k(7),
      pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(101), 2, 'it stuck')))), 4));
select is(pg_temp.res('v4') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":4,"lockVersion":5}'::jsonb,
  'the next publish continues the version numbers and replaces the version the pointer fell back to');
set local role provena_migrator;
select is((select version_row.replaces_version_id from app.context_brain_versions as version_row
  where version_row.id = (pg_temp.res('v4')->>'versionId')::uuid), (pg_temp.res('v1')->>'versionId')::uuid,
  'version 4 replaces version 1');
reset role;

-- The writer for the Member doors: Member edits and rollbacks, and what makes them invalid.
set local role provena_migrator;
select is(private.store_context_brain_version(pg_temp.c(21), null, 5, 'rollback', null, null,
  (pg_temp.res('v2')->>'versionId')::uuid, pg_temp.c(11), null, pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900))
  ->>'reason', 'restored_from_invalid', 'a rollback cannot copy a withdrawn version');
select is(private.store_context_brain_version(pg_temp.c(21), null, 5, 'rollback', null, null,
  (pg_temp.res('r1')->>'versionId')::uuid, pg_temp.c(11), null, pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900))
  ->>'reason', 'restored_from_invalid', 'a rollback cannot copy a version of another Brain');
select is(private.store_context_brain_version(pg_temp.c(22), null, 1, 'rollback', null, null,
  (pg_temp.res('v1')->>'versionId')::uuid, pg_temp.c(11), null, pg_temp.secs('company', array['what_they_do']),
  pg_catalog.jsonb_build_array(pg_temp.itm('what_they_do', 1, 'Ships on Thursdays', pg_temp.k(20),
    pg_catalog.jsonb_build_array(pg_temp.seg(1, pg_temp.c(108), 1, 'ships on Thursdays')))), pg_temp.c(900))->>'reason',
  'restored_from_invalid', 'a rollback cannot copy a version of another Company''s Brain');
select pg_temp.keep('rb', private.store_context_brain_version(pg_temp.c(21), null, 5, 'rollback', null, null,
  (pg_temp.res('v1')->>'versionId')::uuid, pg_temp.c(11), null, pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900)));
select is(pg_temp.res('rb') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":5,"lockVersion":6}'::jsonb,
  'a rollback of a version that is not withdrawn is published as a new version');
select is((select version_row.source || ':' || (version_row.restored_from_version_id = (pg_temp.res('v1')->>'versionId')::uuid)::text
    || ':' || (version_row.build_id is null)::text || ':' || (version_row.created_by_member_id = pg_temp.c(11))::text
  from app.context_brain_versions as version_row where version_row.id = (pg_temp.res('rb')->>'versionId')::uuid),
  'rollback:true:true:true', 'the rollback records the version it copies and its Member');
select pg_temp.keep('me', private.store_context_brain_version(pg_temp.c(21), null, 6, 'member_edit', null, null, null,
  pg_temp.c(11), null, pg_temp.company_secs(),
  pg_catalog.jsonb_build_array(
    pg_temp.company_items() -> 0, pg_temp.company_items() -> 1, pg_temp.company_items() -> 2,
    pg_temp.itm('what_they_do', 2, 'Ships on Mondays', pg_temp.k(8), pg_catalog.jsonb_build_array(pg_temp.mem(1, pg_temp.c(11))),
      'member', false)), pg_temp.c(900)));
select is(pg_temp.res('me') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":6,"lockVersion":7}'::jsonb,
  'a Member edit is published as a new version');
select is(private.store_context_brain_version(pg_temp.c(21), null, 7, 'composed', null, null, null, pg_temp.c(11), null,
  pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900))->>'outcome', 'invalid_request', 'a composed version has no Member');
select is(private.store_context_brain_version(pg_temp.c(21), null, 7, 'rollback', null, null, null, pg_temp.c(11), null,
  pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900))->>'outcome', 'invalid_request', 'a rollback names a version');
select is(private.store_context_brain_version(pg_temp.c(21), null, 7, 'member_edit', null, pg_temp.c(2050), null, pg_temp.c(11), null,
  pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900))->>'outcome', 'invalid_request', 'a Member edit has no build');
select is(private.store_context_brain_version(pg_temp.c(21), null, 7, 'member_edit', null, null, null, pg_temp.c(97), null,
  pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900))->>'outcome', 'invalid_request', 'a Member edit names a Member that exists');
select is(private.store_context_brain_version(pg_temp.c(21), null, 7, 'other', null, null, null, pg_temp.c(11), null,
  pg_temp.company_secs(), pg_temp.company_items(), pg_temp.c(900))->>'outcome', 'invalid_request', 'an unknown source is invalid');
reset role;

-- A Role Brain whose only version is withdrawn has no current version, and publishes again at its lock.
set local role provena_migrator;
select pg_temp.keep('w3', private.withdraw_context_brain_versions(array[(pg_temp.res('r1')->>'versionId')::uuid]));
select is(pg_temp.res('w3'), '{"withdrawnCount":1,"pointerMovedCount":1}'::jsonb, 'withdrawing the only version leaves the Brain with none');
select is((select brain_row.lock_version::text || ':' || (brain_row.current_version_id is null)::text
  from app.context_brains as brain_row where brain_row.role_id = pg_temp.c(51)), '2:true', 'the pointer is null and the lock rose');
reset role;
set local role provena_web;
select is(pg_temp.load(pg_temp.c(21), pg_temp.c(51))->>'outcome', 'not_built', 'a Brain with no current version is not built');
select is((pg_temp.lst(10, null, pg_temp.c(21), pg_temp.c(51)) #>> '{versions,0,withdrawn}'), 'true',
  'its withdrawn version is still listed');
reset role;
set local role provena_worker;
select is(pg_temp.for_build(pg_temp.c(21), pg_temp.c(51)), '{"outcome":"not_built","lockVersion":2}'::jsonb,
  'the build read gives the lock to publish against');
select pg_temp.keep('r2', pg_temp.pub(22, pg_temp.role_secs(), pg_temp.role_items(), 2, pg_temp.c(21), pg_temp.c(51), pg_temp.band()));
select is(pg_temp.res('r2') - 'brainId' - 'versionId', '{"outcome":"published","versionNumber":2,"lockVersion":3}'::jsonb,
  'the Role Brain publishes version 2 at that lock');
set local role provena_migrator;
select is((select version_row.replaces_version_id is null from app.context_brain_versions as version_row
  where version_row.id = (pg_temp.res('r2')->>'versionId')::uuid), true, 'it replaces nothing, because nothing was current');
reset role;

select is(pg_temp.legacy_digest(), (select v #>> '{}' from r where name = 'legacy_before'),
  'no row of the current Company Brain or Role Brain tables was touched');

select * from finish();
rollback;
