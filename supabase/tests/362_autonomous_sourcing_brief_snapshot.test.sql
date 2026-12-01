-- PRO-781. The brief snapshot: a table of immutable, fingerprinted briefs of a Role, a brief column on
-- the cycles that a role_personas cycle must fill and never changes, and three worker doors: one reads
-- a Role's raw inputs and writes nothing, one saves a brief once, one reads a saved brief.
begin;
select plan(122);

create temporary table brief_objects (signature text primary key, runtime_role text) on commit drop;
insert into brief_objects (signature, runtime_role) values
  ('private.autonomous_sourcing_brief_key_count(jsonb)', null),
  ('private.autonomous_sourcing_brief_json_is_valid(jsonb)', null),
  ('private.pin_autonomous_sourcing_cycle_brief()', null),
  ('private.load_autonomous_sourcing_brief_inputs(uuid)', 'provena_worker'),
  ('private.save_autonomous_sourcing_brief(uuid, text, uuid, uuid, bigint, jsonb, text, integer, integer, integer)', 'provena_worker'),
  ('private.load_autonomous_sourcing_brief(uuid, uuid)', 'provena_worker');
grant select on brief_objects to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer from brief_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  6, 'the three doors, the two helpers and the trigger function exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129121209'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from brief_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the three doors run only as the worker and the helpers and the trigger function as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join brief_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (not proc_row.prosecdef
      or proc_row.proconfig is distinct from array['search_path=""']::text[])),
  2, 'every door and the trigger function is security definer with an empty search path, and only the two immutable helpers are not');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join brief_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_brief_json_is_valid:i,autonomous_sourcing_brief_key_count:i,'
  || 'load_autonomous_sourcing_brief:s,load_autonomous_sourcing_brief_inputs:s,'
  || 'pin_autonomous_sourcing_cycle_brief:v,save_autonomous_sourcing_brief:v',
  'the two helpers are immutable, the two read doors are stable and the save door and the trigger function are volatile');
select is(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.save_autonomous_sourcing_brief(uuid,text,uuid,uuid,bigint,jsonb,text,integer,integer,integer)'::pg_catalog.regprocedure),
    'for share') > 0, true,
  'the save door takes the rows it checks for share, so an approval and a save cannot both pass');

-- The table.
select is(pg_catalog.to_regclass('app.autonomous_sourcing_briefs') is not null, true,
  'the brief table exists');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,role_id:uuid:true,source_kind:text:true,role_brain_version_id:uuid:false,'
  || 'company_brain_version_id:uuid:false,client_stage_lock_version:bigint:false,'
  || 'schema_version:smallint:true,brief_json:jsonb:true,fingerprint:text:true,'
  || 'protected_items_dropped:smallint:true,career_stage_phrases_replaced:smallint:true,'
  || 'items_over_limit:smallint:true,created_at:timestamp with time zone:true',
  'the brief table has the columns the doors read and write');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_briefs_company_brain_version_fkey:f,autonomous_sourcing_briefs_counts_check:c,'
  || 'autonomous_sourcing_briefs_fingerprint_check:c,autonomous_sourcing_briefs_id_role_key:u,'
  || 'autonomous_sourcing_briefs_pkey:p,autonomous_sourcing_briefs_role_brain_version_fkey:f,'
  || 'autonomous_sourcing_briefs_role_fingerprint_key:u,autonomous_sourcing_briefs_role_fkey:f,'
  || 'autonomous_sourcing_briefs_role_match_check:c,autonomous_sourcing_briefs_schema_version_check:c,'
  || 'autonomous_sourcing_briefs_shape_check:c,autonomous_sourcing_briefs_size_check:c,'
  || 'autonomous_sourcing_briefs_source_check:c,autonomous_sourcing_briefs_source_kind_check:c',
  'the table has its fourteen named, validated constraints');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 3,
  'its three foreign keys restrict deletes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_briefs'
    and index_row.indexname = 'autonomous_sourcing_briefs_role_created_idx'), 1,
  'the Role and creation time index exists');
select is((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass), true,
  'row-level security is enabled on the brief table');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'the runtime roles hold no privilege on the brief table');
select is(pg_catalog.has_table_privilege('provena_backup', 'app.autonomous_sourcing_briefs', 'select'), true,
  'the backup role can read the brief table');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the brief table');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgrelid::pg_catalog.regclass::text
    || ':' || trigger_row.tgfoid::pg_catalog.regproc::text, ',' order by trigger_row.tgname)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgname in ('autonomous_sourcing_briefs_immutable', 'autonomous_sourcing_cycles_brief_pin')
    and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O'),
  'autonomous_sourcing_briefs_immutable:app.autonomous_sourcing_briefs:private.reject_immutable_product_row,'
  || 'autonomous_sourcing_cycles_brief_pin:app.autonomous_sourcing_cycles:private.pin_autonomous_sourcing_cycle_brief',
  'the immutability trigger and the cycle pin are enabled row triggers');
select is((select pg_catalog.string_agg(attribute_row.attrelid::pg_catalog.regclass::text || '.' || attribute_row.attname
    || ':' || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',')
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
    and attribute_row.attname = 'brief_id' and not attribute_row.attisdropped),
  'app.autonomous_sourcing_cycles.brief_id:uuid:false', 'the cycles have a nullable brief_id');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text
    || ':' || coalesce(nullif(constraint_row.confdeltype::text, ' '), '-'), ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
    and constraint_row.conname in ('autonomous_sourcing_cycles_brief_fkey',
      'autonomous_sourcing_cycles_brief_mode_check')
    and constraint_row.convalidated),
  'autonomous_sourcing_cycles_brief_fkey:f:r,autonomous_sourcing_cycles_brief_mode_check:c:-',
  'the cycle brief foreign key restricts deletes and the mode check is validated');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_cycles_brief_fkey'),
  'FOREIGN KEY (brief_id) REFERENCES app.autonomous_sourcing_briefs(id) ON DELETE RESTRICT',
  'the cycle foreign key names the brief only, so Prisma does not read it as one-to-one through the unique index on role_id');
select is((select pg_catalog.pg_get_triggerdef(trigger_row.oid) like '%BEFORE INSERT OR UPDATE OF brief_id ON app.autonomous_sourcing_cycles%'
  from pg_catalog.pg_trigger as trigger_row where trigger_row.tgname = 'autonomous_sourcing_cycles_brief_pin'),
  true, 'and the pin trigger runs before an insert and before an update of the column, which is where the same-Role check lives');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_cycles'
    and index_row.indexname = 'autonomous_sourcing_cycles_brief_idx'), 1,
  'the cycle brief index exists');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.brief_id is not null), 0, 'no cycle that existed before has a brief');

-- ---------------------------------------------------------------------------
-- Fixtures: a Member, three Companies, Roles and a helper to write briefs
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036201');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000362' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would have
-- succeeded, else the violated constraint or the SQLSTATE.
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      get stacked diagnostics violated = constraint_name;
      outcome := coalesce(nullif(violated, ''), sqlstate);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036201',
   'brief-active@example.test', 'Active Member', 'active', null);
-- Company 21 has a Company Brain and a client stage, Company 22 a stage and no Company Brain, Company 23 a
-- Company Brain and no stage.
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Brief Alpha', 'brief-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Brief Beta', 'brief-beta', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Brief Gamma', 'brief-gamma', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, latest_round, funding_total_usd,
  growth_basis_points, source) values
  (pg_temp.tid(21), 50, 'series_b', 40000000, 18000, 'provider'),
  (pg_temp.tid(22), 80, null, null, null, 'provider');
insert into app.company_brains (id, company_id) values
  (pg_temp.tid(41), pg_temp.tid(21)), (pg_temp.tid(43), pg_temp.tid(23));
-- Company 21's version is a schema version 3 version: it is the only one that may hold the growth and
-- customers sections, and it holds at most ten items of a section. Company 23's is a legacy version 1, which
-- holds only the five old sections and has no limit on items, so it carries the 21 items the door cuts.
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
select pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 3, pg_catalog.repeat('a', 64),
  pg_catalog.jsonb_object_agg(section.name, pg_catalog.jsonb_build_object(
    'coverage', case when section.name in ('technology_and_engineering', 'founders_and_team')
      then 'unknown' else 'supported' end,
    'provenance', 'cpl_edited', 'researched_at', null, 'human_edit_reason', 'Fixture.')),
  pg_temp.tid(11)
from (values ('what_they_do'), ('customers_and_business_model'), ('competitor'),
  ('technology_and_engineering'), ('stage_and_funding'), ('growth_and_momentum'),
  ('founders_and_team'), ('selling_point'), ('talent_source')) as section (name);
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(53), pg_temp.tid(43), 1, 'human_edit', 1, 'brief-fixture-23', '{}'::jsonb, pg_temp.tid(11));
insert into app.company_brain_items (company_brain_version_id, section, display_text, ordinal, stable_key,
  origin_kind, created_by_member_id) values
  (pg_temp.tid(51), 'what_they_do', 'Builds observability for platform teams', 0, 'what:0', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'customers_and_business_model', 'Sells annual contracts to engineering leaders', 0, 'cust:0', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'stage_and_funding', 'Series B led by a large fund', 0, 'stage:0', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'competitor', 'Another Observability Co', 0, 'comp:0', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'selling_point', 'Strong brand', 0, 'sell:0', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'talent_source', 'Platform teams at larger companies', 0, 'talent:0', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'what_they_do', '   ', 1, 'what:1', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'growth_and_momentum', 'Growth line 0', 0, 'growth:0', 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'growth_and_momentum', 'Growth line 1', 1, 'growth:1', 'human_authored', pg_temp.tid(11));
insert into app.company_brain_items (company_brain_version_id, section, display_text, ordinal)
select pg_temp.tid(53), 'what_they_do', 'Legacy line ' || series.n::text, series.n
from pg_catalog.generate_series(0, 20) as series (n);
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(53) where id = pg_temp.tid(43);

-- A Role with an approved current Role Brain and a band. p_company picks the Company.
create function pg_temp.mk_role(p_n integer, p_company integer default 21,
  p_band jsonb default '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
  p_full boolean default false) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Brief Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'brief-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), p_band);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id) values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 1, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11));
  if p_full then
    insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
      origin_kind, created_by_member_id) values
      (approved_id, 'must_have:blank', 'must_have', '   ', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'nice:long', 'nice_to_have', pg_catalog.repeat('n', 6000), 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'anti:1', 'anti_pattern', 'Only ever worked in agencies', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'bg:1', 'target_background', 'Sold developer tools to engineering leaders', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'sen:1', 'seniority', 'Has been a head of sales at least once', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'loc:1', 'location_rule', 'Based in Berlin or able to work its hours', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'sell:1', 'selling_point', 'Great equity', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'sal:1', 'salary_band', '100k to 200k', 0, 'human_authored', pg_temp.tid(11));
    insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
      origin_kind, created_by_member_id)
    select approved_id, 'must_have:extra:' || series.n::text, 'must_have',
      'Must-have number ' || series.n::text, series.n, 'human_authored', pg_temp.tid(11)
    from pg_catalog.generate_series(2, 51) as series (n);
  end if;
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
end
$function$;

-- Role 1 is the full one: 51 must-haves and a blank at ordinal 0, a 6,000 character nice-to-have and an
-- item in every section the brief ignores. Roles 2 to 6 are each short of one part. Role 8 is a second
-- Role of Company 21 that only owns briefs.
select pg_temp.mk_role(1, p_full => true);
insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
values (pg_temp.tid(200), pg_temp.tid(21), 'Brief Role 2', 'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
select pg_temp.mk_role(3);
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
select pg_temp.tid(302), brain_row.id, 2, 'human_edit', 1, 'brief-v2-3', '{}'::jsonb, pg_temp.tid(11)
from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(300);
update app.role_brains set current_version_id = pg_temp.tid(302) where role_id = pg_temp.tid(300);
select pg_temp.mk_role(4, 21, null);
select pg_temp.mk_role(5, 22);
select pg_temp.mk_role(6, 23);
select pg_temp.mk_role(8);

-- A valid brief of Role p_role in Company p_company; p_marker makes its text, and so its fingerprint, differ.
create function pg_temp.brief(p_role integer, p_company integer, p_marker text default 'a') returns jsonb
language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_role * 100), 'companyId', pg_temp.tid(p_company),
      'title', 'Brief Role ' || p_role::text),
    'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems ' || p_marker)),
    'niceToHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', 'n1', 'sourceKey', 'nice:1', 'text', 'Speaks German')),
    'antiPatterns', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', 'a1', 'sourceKey', 'anti:1', 'text', 'Only ever worked in agencies')),
    'targetBackgrounds', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'sourceKey', 'bg:1', 'text', 'Sold developer tools')),
    'seniority', pg_catalog.jsonb_build_object(
      'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
      'texts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'sourceKey', 'sen:1', 'text', 'Has been a head of sales'))),
    'locationRule', '[]'::jsonb,
    'namedCompanies', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'sourceKey', 'target:1', 'text', 'Aurora Pay')),
    'company', pg_catalog.jsonb_build_object(
      'whatTheyDo', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('text', 'Builds observability')),
      'sellsTo', '[]'::jsonb, 'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
      'stage', pg_catalog.jsonb_build_object('latestRound', 'series_b', 'headcount', 50,
        'fundingTotalUsd', 40000000, 'growthBasisPoints', 18000)))
$function$;
-- A 64 character lowercase hex string from any seed.
create function pg_temp.fp(p_seed text) returns text language sql immutable as $function$
  select pg_catalog.md5(p_seed) || pg_catalog.md5(p_seed || 'x')
$function$;
grant execute on function pg_temp.brief(integer, integer, text), pg_temp.fp(text) to public;

-- A brief row written by hand as the owner, for the cycle and immutability tests.
create function pg_temp.mk_brief(p_id integer, p_role integer, p_marker text) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (pg_temp.tid(p_id), pg_temp.tid(p_role * 100), 'role_brain', pg_temp.tid(p_role * 100 + 1),
    pg_temp.tid(51), 1, 1, pg_temp.brief(p_role, 21, p_marker), pg_temp.fp('hand-' || p_marker));
end
$function$;
grant execute on function pg_temp.mk_brief(integer, integer, text) to public;
reset role;


-- The doors as text. Called as the worker, which is the only role that may.
create function pg_temp.inp(p_role uuid) returns jsonb language sql as $function$
  select loaded.inputs_json from private.load_autonomous_sourcing_brief_inputs(p_role) as loaded
$function$;
create function pg_temp.inp_outcome(p_role uuid) returns text language sql as $function$
  select loaded.outcome from private.load_autonomous_sourcing_brief_inputs(p_role) as loaded
$function$;
-- State, version, item count and band type of a Role's Role Brain.
create function pg_temp.brain_line(p_role integer) returns text language sql as $function$
  select (pg_temp.inp(pg_temp.tid(p_role * 100)) #>> '{roleBrain,state}') || '|'
    || coalesce(pg_temp.inp(pg_temp.tid(p_role * 100)) #>> '{roleBrain,versionId}', '-') || '|'
    || pg_catalog.jsonb_array_length(pg_temp.inp(pg_temp.tid(p_role * 100)) #> '{roleBrain,items}')::text || '|'
    || pg_catalog.jsonb_typeof(pg_temp.inp(pg_temp.tid(p_role * 100)) #> '{roleBrain,seniorityBand}')
$function$;
-- The distinct sections of a Role's item list, sorted, and how many items one section has.
create function pg_temp.sections(p_role integer, p_path text[]) returns text language sql as $function$
  select pg_catalog.string_agg(listed.section, ',' order by listed.section collate pg_catalog."C")
  from (select distinct item ->> 'section' as section
    from pg_catalog.jsonb_array_elements(pg_temp.inp(pg_temp.tid(p_role * 100)) #> p_path) as item) as listed
$function$;
create function pg_temp.section_count(p_role integer, p_path text[], p_section text) returns integer
language sql as $function$
  select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.inp(pg_temp.tid(p_role * 100)) #> p_path) as item
  where item ->> 'section' = p_section
$function$;
create function pg_temp.save(p_role uuid, p_kind text, p_rbv uuid, p_cbv uuid, p_lock bigint, p_brief jsonb,
  p_fp text, p_dropped integer, p_replaced integer, p_over integer) returns text language sql as $function$
  select saved.outcome || '|' || coalesce(saved.brief_id::text, '-') || '|' || coalesce(saved.was_created::text, '-')
    || '|' || coalesce(saved.fingerprint, '-')
  from private.save_autonomous_sourcing_brief(p_role, p_kind, p_rbv, p_cbv, p_lock, p_brief, p_fp,
    p_dropped, p_replaced, p_over) as saved
$function$;
-- A save for Role 1 with the Role Brain and Company Brain versions and stage lock version it has now.
create function pg_temp.save1(p_brief jsonb, p_fp text) returns text language sql as $function$
  select pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1, p_brief, p_fp, 0, 0, 0)
$function$;
create function pg_temp.outcome_of(p_result text) returns text language sql immutable as $function$
  select pg_catalog.split_part(p_result, '|', 1)
$function$;
create function pg_temp.id_of(p_result text) returns text language sql immutable as $function$
  select pg_catalog.split_part(p_result, '|', 2)
$function$;
create temporary table brief_runs (name text primary key, result text not null) on commit drop;
grant all on brief_runs to public;
create function pg_temp.remember(p_name text, p_result text) returns text language sql as $function$
  insert into brief_runs (name, result) values (p_name, p_result) returning result
$function$;
create function pg_temp.recalled(p_name text) returns text language sql as $function$
  select run_row.result from brief_runs as run_row where run_row.name = p_name
$function$;
create function pg_temp.loaded(p_role uuid, p_brief uuid) returns text language sql as $function$
  select read_row.outcome || '|' || coalesce(read_row.fingerprint, '-') || '|'
    || coalesce(read_row.source_json::text, '-') || '|' || case when read_row.brief_json is null then '-' else 'true' end
  from private.load_autonomous_sourcing_brief(p_role, p_brief) as read_row
$function$;
create function pg_temp.table_counts() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.roles)::text
    || ',' || (select pg_catalog.count(*) from app.role_brains)::text
    || ',' || (select pg_catalog.count(*) from app.role_brain_versions)::text
    || ',' || (select pg_catalog.count(*) from app.role_brain_items)::text
    || ',' || (select pg_catalog.count(*) from app.company_brains)::text
    || ',' || (select pg_catalog.count(*) from app.company_brain_versions)::text
    || ',' || (select pg_catalog.count(*) from app.company_brain_items)::text
    || ',' || (select pg_catalog.count(*) from app.client_company_stages)::text
    || ',' || (select pg_catalog.count(*) from app.autonomous_sourcing_briefs)::text
    || ',' || (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text
    || ',' || (select pg_catalog.count(*) from app.audit_events)::text
    || ',' || (select pg_catalog.count(*) from app.outbox_events)::text$q$)
$function$;
create function pg_temp.brief_rows(p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format(
    $q$select pg_catalog.count(*)::text from app.autonomous_sourcing_briefs where role_id = %L$q$,
    pg_temp.tid(p_role * 100)))::integer
$function$;
grant execute on function pg_temp.inp(uuid), pg_temp.inp_outcome(uuid), pg_temp.brain_line(integer),
  pg_temp.sections(integer, text[]), pg_temp.section_count(integer, text[], text),
  pg_temp.save(uuid, text, uuid, uuid, bigint, jsonb, text, integer, integer, integer),
  pg_temp.save1(jsonb, text), pg_temp.outcome_of(text), pg_temp.id_of(text),
  pg_temp.remember(text, text), pg_temp.recalled(text), pg_temp.loaded(uuid, uuid),
  pg_temp.table_counts(), pg_temp.brief_rows(integer) to public;

select pg_temp.x(pg_catalog.format(
  $q$select pg_temp.remember('counts-before', %L)$q$, pg_temp.table_counts()));

-- ---------------------------------------------------------------------------
-- The inputs door
-- ---------------------------------------------------------------------------

set local role provena_worker;
select is(pg_temp.inp_outcome(pg_temp.tid(100)), 'loaded', 'a Role with everything loads');
select is(pg_temp.inp(pg_temp.tid(100)) -> 'role',
  pg_catalog.jsonb_build_object('id', pg_temp.tid(100), 'companyId', pg_temp.tid(21), 'title', 'Brief Role 1'),
  'the Role, its Company and its title are named');
select is(pg_catalog.split_part(pg_temp.brain_line(1), '|', 1) || '|' || pg_catalog.split_part(pg_temp.brain_line(1), '|', 2)
  || '|' || pg_catalog.split_part(pg_temp.brain_line(1), '|', 4), 'approved|' || pg_temp.tid(101)::text || '|object',
  'the approved current version is read, with its band');
select is(pg_temp.inp(pg_temp.tid(100)) #> '{roleBrain,seniorityBand}',
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb, 'and the band is the stored one');
select is(pg_temp.section_count(1, '{roleBrain,items}', 'must_have'), 50,
  '51 must-haves and a blank are cut to 50');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.inp(pg_temp.tid(100)) #> '{roleBrain,items}') as item
  where pg_catalog.btrim(item ->> 'text') = ''), 0, 'a blank item is left out');
select is((select pg_catalog.max((item ->> 'ordinal')::integer)
  from pg_catalog.jsonb_array_elements(pg_temp.inp(pg_temp.tid(100)) #> '{roleBrain,items}') as item
  where item ->> 'section' = 'must_have'), 50, 'the first 50 by ordinal are kept, the blank not counted');
select is((select pg_catalog.char_length(item ->> 'text')
  from pg_catalog.jsonb_array_elements(pg_temp.inp(pg_temp.tid(100)) #> '{roleBrain,items}') as item
  where item ->> 'section' = 'nice_to_have'), 5000, 'a 6,000 character item is cut to 5,000');
select is(pg_temp.sections(1, '{roleBrain,items}'),
  'anti_pattern,location_rule,must_have,nice_to_have,seniority,target_background,target_company',
  'only the seven sections the brief reads come back, never salary or selling points');
select is((select item ->> 'sourceKey'
  from pg_catalog.jsonb_array_elements(pg_temp.inp(pg_temp.tid(100)) #> '{roleBrain,items}') as item
  where item ->> 'section' = 'target_company'), 'target:1', 'every item carries its stable key');
select is(pg_temp.inp(pg_temp.tid(100)) #>> '{companyBrain,versionId}', pg_temp.tid(51)::text,
  'the Company Brain version of the Role''s Company is read');
select is(pg_temp.section_count(6, '{companyBrain,items}', 'what_they_do'), 20, 'a legacy Company Brain version with 21 items in a section is cut to 20');
select is(pg_temp.sections(1, '{companyBrain,items}'),
  'customers_and_business_model,growth_and_momentum,stage_and_funding,what_they_do',
  'only the four company sections come back, never competitors, selling points or talent sources');
select is(pg_temp.section_count(1, '{companyBrain,items}', 'what_they_do'), 1, 'a blank company item is left out');
select is(pg_temp.inp(pg_temp.tid(100)) -> 'clientStage',
  '{"headcount": 50, "latestRound": "series_b", "lockVersion": 1, "fundingTotalUsd": 40000000, "growthBasisPoints": 18000}'::jsonb,
  'the client stage is read with its lock version');
select is(pg_temp.brain_line(2), 'missing|-|0|null', 'a Role with no Role Brain reads missing, with no item and no band');
select is(pg_temp.brain_line(3), 'not_approved|-|0|null',
  'a current version newer than the approved one reads not_approved, with no item and no band');
select is(pg_temp.brain_line(4), 'approved|' || pg_temp.tid(401)::text || '|2|null',
  'an approved version with no band reads approved and a null band');
select is(pg_catalog.jsonb_typeof(pg_temp.inp(pg_temp.tid(500)) #> '{companyBrain}'), 'null',
  'a Company with no Company Brain gives a null Company Brain');
select is(pg_catalog.jsonb_typeof(pg_temp.inp(pg_temp.tid(500)) #> '{clientStage}'), 'object',
  'and its client stage is still read');
select is(pg_catalog.jsonb_typeof(pg_temp.inp(pg_temp.tid(600)) #> '{clientStage}'), 'null',
  'a Company with no client stage gives a null stage');
select is(pg_catalog.jsonb_typeof(pg_temp.inp(pg_temp.tid(600)) #> '{companyBrain}'), 'object',
  'and its Company Brain is still read');
select is(pg_temp.inp_outcome(pg_temp.tid(9999)) || '|' || coalesce(pg_temp.inp(pg_temp.tid(9999))::text, '-'),
  'role_not_found|-', 'an unknown Role is role_not_found with no inputs');
select is(pg_temp.inp_outcome(null) || '|' || coalesce(pg_temp.inp(null)::text, '-'),
  'invalid_request|-', 'a null Role id is invalid_request');
reset role;
select is(pg_temp.table_counts(), pg_temp.recalled('counts-before'),
  'the inputs door wrote nothing: no Brain, stage, brief, cycle, audit or outbox row changed');

-- ---------------------------------------------------------------------------
-- The shape helper
-- ---------------------------------------------------------------------------

create function pg_temp.valid(p_brief jsonb) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format(
    $q$select coalesce(private.autonomous_sourcing_brief_json_is_valid(%L::jsonb)::text, 'null')$q$, p_brief::text))
$function$;
grant execute on function pg_temp.valid(jsonb) to public;
create temporary table brief_shapes (n serial primary key, rule text not null, expected boolean not null, document jsonb) on commit drop;
grant all on brief_shapes to public;
insert into brief_shapes (rule, expected, document)
with base as (select pg_temp.brief(1, 21, 'a') as brief)
select cases.rule, cases.expected, cases.document from (
  select 'the brief the doors are tested with' as rule, true as expected, base.brief as document from base
  union all select 'every list empty', true, base.brief
    || '{"mustHaves": [], "niceToHaves": [], "antiPatterns": [], "targetBackgrounds": [], "namedCompanies": []}' from base
  union all select 'a stage of nulls', true, pg_catalog.jsonb_set(base.brief, '{company,stage}',
    '{"latestRound": null, "headcount": null, "fundingTotalUsd": null, "growthBasisPoints": null}') from base
  union all select 'a negative growth', true, pg_catalog.jsonb_set(base.brief, '{company,stage,growthBasisPoints}', '-500') from base
  union all select 'a text of 1000 characters', true, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,text}',
    pg_catalog.to_jsonb(pg_catalog.repeat('x', 1000))) from base
  union all select 'exactly 20 must-haves', true, pg_catalog.jsonb_set(base.brief, '{mustHaves}',
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', 'm' || series.n::text,
      'sourceKey', 'k' || series.n::text, 'text', 't' || series.n::text) order by series.n)
     from pg_catalog.generate_series(1, 20) as series (n))) from base
  union all select 'a text of 1000 characters that are 4 bytes each', true, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,text}',
    pg_catalog.to_jsonb(pg_catalog.repeat(pg_catalog.chr(128512), 1000))) from base
  union all select 'a stage of the largest whole numbers', true, pg_catalog.jsonb_set(base.brief, '{company,stage,fundingTotalUsd}',
    '9007199254740991') from base
  union all select 'not an object: an array', false, '[]'::jsonb from base
  union all select 'not an object: a string', false, '"brief"'::jsonb from base
  union all select 'a missing top-level key', false, base.brief - 'locationRule' from base
  union all select 'an extra top-level key', false, base.brief || '{"extra": 1}' from base
  union all select 'schemaVersion 2', false, pg_catalog.jsonb_set(base.brief, '{schemaVersion}', '2') from base
  union all select 'schemaVersion as text', false, pg_catalog.jsonb_set(base.brief, '{schemaVersion}', '"1"') from base
  union all select 'an extra role key', false, pg_catalog.jsonb_set(base.brief, '{role,name}', '"x"') from base
  union all select 'a role id that is not a uuid', false, pg_catalog.jsonb_set(base.brief, '{role,id}', '"not-a-uuid"') from base
  union all select 'an upper-case company id', false, pg_catalog.jsonb_set(base.brief, '{role,companyId}',
    '"0000000A-0000-4000-8000-000000362021"') from base
  union all select 'an empty title', false, pg_catalog.jsonb_set(base.brief, '{role,title}', '""') from base
  union all select 'a title of 201 characters', false, pg_catalog.jsonb_set(base.brief, '{role,title}',
    pg_catalog.to_jsonb(pg_catalog.repeat('t', 201))) from base
  union all select 'a band missing a field', false, base.brief #- '{seniority,band,yearsMax}' from base
  union all select 'a band with its levels reversed', false, pg_catalog.jsonb_set(pg_catalog.jsonb_set(base.brief,
    '{seniority,band,levelMin}', '"senior"'), '{seniority,band,levelMax}', '"mid"') from base
  union all select 'a null band', false, pg_catalog.jsonb_set(base.brief, '{seniority,band}', 'null') from base
  union all select 'an extra seniority key', false, pg_catalog.jsonb_set(base.brief, '{seniority,note}', '"x"') from base
  union all select 'an extra company key', false, pg_catalog.jsonb_set(base.brief, '{company,industry}', '[]') from base
  union all select 'a 21st must-have', false, pg_catalog.jsonb_set(base.brief, '{mustHaves}',
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', 'm' || series.n::text,
      'sourceKey', 'k' || series.n::text, 'text', 't' || series.n::text) order by series.n)
     from pg_catalog.generate_series(1, 21) as series (n))) from base
  union all select 'a 21st company line', false, pg_catalog.jsonb_set(base.brief, '{company,growth}',
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('text', 't' || series.n::text) order by series.n)
     from pg_catalog.generate_series(1, 21) as series (n))) from base
  union all select 'a list that is an object', false, pg_catalog.jsonb_set(base.brief, '{mustHaves}', '{}') from base
  union all select 'an entry that is a string', false, pg_catalog.jsonb_set(base.brief, '{niceToHaves}', '["Speaks German"]') from base
  union all select 'a skipped id', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,id}', '"m2"') from base
  union all select 'an id that starts at 0', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,id}', '"m0"') from base
  union all select 'an id with the wrong letter', false, pg_catalog.jsonb_set(base.brief, '{niceToHaves,0,id}', '"m1"') from base
  union all select 'a padded id', false, pg_catalog.jsonb_set(base.brief, '{antiPatterns,0,id}', '"a01"') from base
  union all select 'an extra entry key', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,extra}', '1') from base
  union all select 'a company line with a source key', false, pg_catalog.jsonb_set(base.brief,
    '{company,whatTheyDo,0,sourceKey}', '"k"') from base
  union all select 'a background without a source key', false, base.brief #- '{targetBackgrounds,0,sourceKey}' from base
  union all select 'an empty text', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,text}', '""') from base
  union all select 'a text of 1001 characters', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,text}',
    pg_catalog.to_jsonb(pg_catalog.repeat('x', 1001))) from base
  union all select 'a text that is a number', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,text}', '5') from base
  union all select 'an empty source key', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,sourceKey}', '""') from base
  union all select 'a source key of 201 characters', false, pg_catalog.jsonb_set(base.brief, '{mustHaves,0,sourceKey}',
    pg_catalog.to_jsonb(pg_catalog.repeat('k', 201))) from base
  union all select 'an extra stage key', false, pg_catalog.jsonb_set(base.brief, '{company,stage,extra}', '1') from base
  union all select 'a fractional headcount', false, pg_catalog.jsonb_set(base.brief, '{company,stage,headcount}', '1.5') from base
  union all select 'a negative headcount', false, pg_catalog.jsonb_set(base.brief, '{company,stage,headcount}', '-1') from base
  union all select 'a negative funding total', false, pg_catalog.jsonb_set(base.brief, '{company,stage,fundingTotalUsd}', '-1') from base
  union all select 'a funding total above the largest safe integer', false, pg_catalog.jsonb_set(base.brief,
    '{company,stage,fundingTotalUsd}', '9007199254740992') from base
  union all select 'growth as text', false, pg_catalog.jsonb_set(base.brief, '{company,stage,growthBasisPoints}', '"18000"') from base
  union all select 'a round token with a capital', false, pg_catalog.jsonb_set(base.brief, '{company,stage,latestRound}', '"Series_B"') from base
  union all select 'a round token of 81 characters', false, pg_catalog.jsonb_set(base.brief, '{company,stage,latestRound}',
    pg_catalog.to_jsonb(pg_catalog.repeat('a', 81))) from base
) as cases;
select is((select pg_catalog.count(*)::integer from brief_shapes), 48, 'the helper is tried on 48 documents');
select is((select pg_catalog.count(*)::integer from brief_shapes where expected), 8, 'eight of them are valid');
select is((select coalesce(pg_catalog.string_agg(shape.rule || ' => ' || pg_temp.valid(shape.document), '; ' order by shape.n), '')
  from brief_shapes as shape
  where pg_temp.valid(shape.document) is distinct from shape.expected::text), '',
  'the helper answers true for each valid document and false for every other, each by its own rule');
select is(pg_temp.q($q$select coalesce(private.autonomous_sourcing_brief_json_is_valid(null)::text, 'null')$q$), 'false',
  'a null document is false');
select is(pg_temp.q($q$select private.autonomous_sourcing_brief_key_count('{"a": 1, "b": 2}')::text || ','
  || private.autonomous_sourcing_brief_key_count('[1]')::text || ',' || private.autonomous_sourcing_brief_key_count('1')::text$q$),
  '2,-1,-1', 'the key counter counts an object and reads anything else as -1');

-- ---------------------------------------------------------------------------
-- The save door
-- ---------------------------------------------------------------------------

set local role provena_worker;
select is(pg_temp.outcome_of(pg_temp.remember('first', pg_temp.save1(pg_temp.brief(1, 21, 'a'), pg_temp.fp('a')))) || '|'
  || pg_catalog.split_part(pg_temp.recalled('first'), '|', 3), 'saved|true',
  'a brief whose sources are current is saved and the door says it created the row');
select is(pg_catalog.split_part(pg_temp.recalled('first'), '|', 4), pg_temp.fp('a'), 'with the fingerprint it was given');
select is(pg_temp.brief_rows(1), 1, 'one row exists');
select is(pg_temp.q(pg_catalog.format($q$select brief_row.source_kind || ':' || brief_row.role_brain_version_id::text
    || ':' || brief_row.company_brain_version_id::text || ':' || brief_row.client_stage_lock_version::text
    || ':' || brief_row.schema_version::text || ':' || brief_row.protected_items_dropped::text
    || ':' || (brief_row.brief_json = %L::jsonb)::text
  from app.autonomous_sourcing_briefs as brief_row where brief_row.id = %L$q$,
  pg_temp.brief(1, 21, 'a')::text, pg_temp.id_of(pg_temp.recalled('first'))::uuid)),
  'role_brain:' || pg_temp.tid(101)::text || ':' || pg_temp.tid(51)::text || ':1:1:0:true',
  'the row points at the Brain versions and the stage it was read from and holds the brief');
select is(pg_temp.outcome_of(pg_temp.remember('again', pg_temp.save1(pg_temp.brief(1, 21, 'a'), pg_temp.fp('a')))) || '|'
  || (pg_temp.id_of(pg_temp.recalled('again')) = pg_temp.id_of(pg_temp.recalled('first')))::text
  || '|' || pg_catalog.split_part(pg_temp.recalled('again'), '|', 3),
  'existing|true|false', 'the same content again is existing, with the same id and no new row');
select is(pg_temp.brief_rows(1), 1, 'and still one row exists');
select is(pg_temp.outcome_of(pg_temp.save1(pg_temp.brief(1, 21, 'b'), pg_temp.fp('a'))), 'fingerprint_conflict',
  'the same fingerprint with other content is a conflict, and nothing is written');
select is(pg_temp.brief_rows(1), 1, 'so still one row exists');
select is(pg_temp.outcome_of(pg_temp.remember('second', pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101),
    pg_temp.tid(51), 1, pg_temp.brief(1, 21, 'b'), pg_temp.fp('b'), 3, 2, 1))), 'saved',
  'other content is another row');
select is(pg_temp.q(pg_catalog.format($q$select brief_row.protected_items_dropped::text || ':'
    || brief_row.career_stage_phrases_replaced::text || ':' || brief_row.items_over_limit::text
  from app.autonomous_sourcing_briefs as brief_row where brief_row.id = %L$q$,
  pg_temp.id_of(pg_temp.recalled('second'))::uuid)), '3:2:1', 'with the screening counts it was given');
select is(pg_temp.brief_rows(1), 2, 'and two rows exist');

-- Sources that moved.
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(9101), pg_temp.tid(51), 1,
  pg_temp.brief(1, 21, 'c'), pg_temp.fp('c'), 0, 0, 0)), 'sources_changed',
  'a Role Brain version that is not the Role''s current one is sources_changed');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(9051), 1,
  pg_temp.brief(1, 21, 'c'), pg_temp.fp('c'), 0, 0, 0)), 'sources_changed',
  'and so is a Company Brain version that is not current');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(53), 1,
  pg_temp.brief(1, 21, 'c'), pg_temp.fp('c'), 0, 0, 0)), 'sources_changed',
  'and the Company Brain of another Company');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 2,
  pg_temp.brief(1, 21, 'c'), pg_temp.fp('c'), 0, 0, 0)), 'sources_changed',
  'and a stage lock version the stage does not have');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(300), 'role_brain', pg_temp.tid(301), pg_temp.tid(51), 1,
  pg_temp.brief(3, 21, 'c'), pg_temp.fp('c3'), 0, 0, 0)), 'sources_changed',
  'a Role whose current version is not approved cannot save the approved one');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(300), 'role_brain', pg_temp.tid(302), pg_temp.tid(51), 1,
  pg_temp.brief(3, 21, 'c'), pg_temp.fp('c3'), 0, 0, 0)), 'sources_changed',
  'nor the unapproved current one');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(200), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(2, 21, 'c'), pg_temp.fp('c2'), 0, 0, 0)), 'sources_changed',
  'a Role with no Role Brain is sources_changed');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(500), 'role_brain', pg_temp.tid(501), pg_temp.tid(51), 1,
  pg_temp.brief(5, 22, 'c'), pg_temp.fp('c5'), 0, 0, 0)), 'sources_changed',
  'a Role whose Company has no Company Brain is sources_changed');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(600), 'role_brain', pg_temp.tid(601), pg_temp.tid(53), 1,
  pg_temp.brief(6, 23, 'c'), pg_temp.fp('c6'), 0, 0, 0)), 'sources_changed',
  'and a Role whose Company has no client stage');
select is(pg_temp.brief_rows(1) + pg_temp.brief_rows(2) + pg_temp.brief_rows(3) + pg_temp.brief_rows(5) + pg_temp.brief_rows(6), 2,
  'none of them wrote a row');

-- Requests the door refuses.
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(8, 21, 'd'), pg_temp.fp('d'), 0, 0, 0)), 'invalid_request', 'a brief of another Role is invalid_request');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(1, 22, 'd'), pg_temp.fp('d'), 0, 0, 0)), 'invalid_request', 'and so is a brief that names another Company');
select is(pg_temp.outcome_of(pg_temp.save1(pg_temp.brief(1, 21, 'd'), 'abcdef')), 'invalid_request',
  'a fingerprint that is not 64 lowercase hex characters');
select is(pg_temp.outcome_of(pg_temp.save1(pg_temp.brief(1, 21, 'd'), pg_catalog.upper(pg_temp.fp('d')))), 'invalid_request',
  'including upper case');
select is(pg_temp.outcome_of(pg_temp.save1(pg_catalog.jsonb_set(pg_temp.brief(1, 21, 'd'), '{schemaVersion}', '2'),
  pg_temp.fp('d'))), 'invalid_request', 'schema version 2');
select is(pg_temp.outcome_of(pg_temp.save1(pg_catalog.jsonb_set(pg_temp.brief(1, 21, 'd'), '{mustHaves}',
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', 'm' || series.n::text,
    'sourceKey', 'k' || series.n::text, 'text', 't' || series.n::text) order by series.n)
   from pg_catalog.generate_series(1, 21) as series (n))), pg_temp.fp('d'))), 'invalid_request', '21 must-haves');
select is(pg_temp.outcome_of(pg_temp.save1(pg_catalog.jsonb_set(pg_temp.brief(1, 21, 'd'), '{mustHaves,0,text}',
  pg_catalog.to_jsonb(pg_catalog.repeat('x', 1001))), pg_temp.fp('d'))), 'invalid_request', 'an item of 1,001 characters');
select is(pg_temp.outcome_of(pg_temp.save1(pg_temp.brief(1, 21, 'd') || '{"extra": 1}', pg_temp.fp('d'))),
  'invalid_request', 'an extra key');
select is(pg_temp.outcome_of(pg_temp.save1(pg_catalog.jsonb_set(pg_temp.brief(1, 21, 'd'), '{mustHaves,0,id}', '"m2"'),
  pg_temp.fp('d'))), 'invalid_request', 'a skipped id');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'context_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(1, 21, 'd'), pg_temp.fp('d'), 0, 0, 0)), 'invalid_request', 'a source kind the table does not know');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 0,
  pg_temp.brief(1, 21, 'd'), pg_temp.fp('d'), 0, 0, 0)), 'invalid_request', 'a stage lock version below 1');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(1, 21, 'd'), pg_temp.fp('d'), 32768, 0, 0)), 'invalid_request', 'a count above 32767');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(1, 21, 'd'), pg_temp.fp('d'), 0, -1, 0)), 'invalid_request', 'a negative count');
select is(pg_temp.outcome_of(pg_temp.save(null, 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(1, 21, 'd'), pg_temp.fp('d'), 0, 0, 0)), 'invalid_request', 'a null Role id');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', null, pg_temp.tid(51), 1,
  pg_temp.brief(1, 21, 'd'), pg_temp.fp('d'), 0, 0, 0)), 'invalid_request', 'a null Role Brain version');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  null, pg_temp.fp('d'), 0, 0, 0)), 'invalid_request', 'a null brief');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_temp.brief(1, 21, 'd'), null, 0, 0, 0)), 'invalid_request', 'a null fingerprint');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(9100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 1,
  pg_catalog.jsonb_set(pg_temp.brief(1, 21, 'd'), '{role,id}', pg_catalog.to_jsonb(pg_temp.tid(9100)::text)),
  pg_temp.fp('d'), 0, 0, 0)), 'role_not_found', 'a valid brief of a Role that does not exist is role_not_found');
select is(pg_temp.brief_rows(1), 2, 'no refusal wrote a row');

-- The read door.
select is(pg_temp.loaded(pg_temp.tid(100), pg_temp.id_of(pg_temp.recalled('first'))::uuid),
  'loaded|' || pg_temp.fp('a') || '|' || pg_catalog.jsonb_build_object('kind', 'role_brain',
    'roleBrainVersionId', pg_temp.tid(101), 'companyBrainVersionId', pg_temp.tid(51),
    'clientStageLockVersion', 1)::text || '|true',
  'a saved brief reads back with its fingerprint and its source pointers');
select is(pg_temp.loaded(pg_temp.tid(800), pg_temp.id_of(pg_temp.recalled('first'))::uuid), 'not_found|-|-|-',
  'another Role''s brief id is not_found');
select is(pg_temp.loaded(pg_temp.tid(100), pg_temp.tid(9999)), 'not_found|-|-|-', 'and so is an unknown id');
select is(pg_temp.loaded(null, pg_temp.id_of(pg_temp.recalled('first'))::uuid), 'invalid_request|-|-|-',
  'a null Role id is invalid_request');
select is(pg_temp.loaded(pg_temp.tid(100), null), 'invalid_request|-|-|-', 'and so is a null brief id');
reset role;

-- The stage is edited: the lock version read before is refused and the new one saves.
select pg_temp.x(pg_catalog.format($q$update app.client_company_stages set lock_version = 2 where company_id = %L$q$, pg_temp.tid(21)));
set local role provena_worker;
select is(pg_temp.outcome_of(pg_temp.save1(pg_temp.brief(1, 21, 'e'), pg_temp.fp('e'))), 'sources_changed',
  'after the stage is edited the lock version read before is sources_changed');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 2,
  pg_temp.brief(1, 21, 'e'), pg_temp.fp('e'), 0, 0, 0)), 'saved', 'and the new one saves');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 2,
  pg_temp.brief(1, 21, 'a'), pg_temp.fp('a'), 0, 0, 0)), 'existing',
  'content already saved is existing even when it was read from a newer stage');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select brief_row.client_stage_lock_version::text
  from app.autonomous_sourcing_briefs as brief_row where brief_row.id = %L$q$, pg_temp.id_of(pg_temp.recalled('first'))::uuid)),
  '1', 'and the first row keeps the pointers it was saved with');

-- A Role Brain re-approved with equal content: the old version is refused, the new one finds the same row.
select pg_temp.x(pg_catalog.format($q$insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  select %L, brain_row.id, 2, 'human_edit', 1, 'brief-v2-1', '{}'::jsonb, %L,
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
  from app.role_brains as brain_row where brain_row.role_id = %L$q$, pg_temp.tid(102), pg_temp.tid(11), pg_temp.tid(100)));
select pg_temp.x(pg_catalog.format($q$update app.role_brains set current_version_id = %L, latest_approved_version_id = %L
  where role_id = %L$q$, pg_temp.tid(102), pg_temp.tid(102), pg_temp.tid(100)));
set local role provena_worker;
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(101), pg_temp.tid(51), 2,
  pg_temp.brief(1, 21, 'a'), pg_temp.fp('a'), 0, 0, 0)), 'sources_changed',
  'after a re-approval the version read before is sources_changed');
select is(pg_temp.outcome_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(102), pg_temp.tid(51), 2,
  pg_temp.brief(1, 21, 'a'), pg_temp.fp('a'), 0, 0, 0)) || '|'
  || (pg_temp.id_of(pg_temp.save(pg_temp.tid(100), 'role_brain', pg_temp.tid(102), pg_temp.tid(51), 2,
  pg_temp.brief(1, 21, 'a'), pg_temp.fp('a'), 0, 0, 0)) = pg_temp.id_of(pg_temp.recalled('first')))::text,
  'existing|true', 'and the new one finds the same row, so a re-approval of equal content is not a new snapshot');
select is(pg_temp.brief_rows(1), 3, 'three rows exist for the Role after all of that');
reset role;

-- ---------------------------------------------------------------------------
-- Immutability
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_briefs set items_over_limit = 5 where id = %L$q$,
  pg_temp.id_of(pg_temp.recalled('second'))::uuid)), '55000', 'updating a brief raises 55000');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_briefs set brief_json = %L::jsonb where id = %L$q$,
  pg_temp.brief(1, 21, 'z')::text, pg_temp.id_of(pg_temp.recalled('second'))::uuid)), '55000',
  'whatever the column');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_briefs where id = %L$q$,
  pg_temp.id_of(pg_temp.recalled('second'))::uuid)), '55000', 'and so does deleting one');

-- ---------------------------------------------------------------------------
-- The cycle pin
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at, persona_mode)
  values (%L, true, %L, pg_catalog.now(), 'role_personas')$q$, pg_temp.tid(100), pg_temp.tid(11)));
select pg_temp.x(pg_catalog.format($q$select pg_temp.mk_brief(705, 5, 'cycle'), pg_temp.mk_brief(708, 8, 'cycle')$q$));
set local role provena_migrator;
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_mode text, p_brief uuid) returns void
language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id)
  values (pg_temp.tid(p_role * 100 + 50 + p_number), 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_temp.tid(p_role * 100 + 10 + p_number), 'pending', 1,
    'brief-cycle-' || p_role::text || '-' || p_number::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, persona_mode, brief_id)
  values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, 'completed',
    'manual', 'a5000000-0000-4000-8000-000000000001', pg_temp.tid(p_role * 100 + 1),
    pg_temp.tid(p_role * 100 + 50 + p_number), pg_catalog.now(), p_mode, p_brief);
end
$function$;
grant execute on function pg_temp.mk_cycle(integer, integer, text, uuid) to public;
reset role;

select is(pg_temp.trap(pg_catalog.format($q$select pg_temp.mk_cycle(1, 1, 'role_personas', null)$q$)),
  'autonomous_sourcing_cycles_brief_mode_check', 'a role_personas cycle without a brief is refused');
select is(pg_temp.trap(pg_catalog.format($q$select pg_temp.mk_cycle(5, 1, 'per_company', %L)$q$, pg_temp.tid(705))),
  'autonomous_sourcing_cycles_brief_mode_check', 'a per_company cycle with a brief is refused');
select is(pg_temp.trap(pg_catalog.format($q$select pg_temp.mk_cycle(1, 1, 'role_personas', %L)$q$, pg_temp.tid(708))),
  'autonomous_sourcing_cycles_brief_role_check', 'a cycle that points at another Role''s brief is refused by the trigger');
select is(pg_temp.trap(pg_catalog.format($q$select pg_temp.mk_cycle(1, 1, 'role_personas', %L)$q$,
  pg_temp.id_of(pg_temp.recalled('first')))), 'ok', 'a role_personas cycle with a brief of its own Role is accepted');
select is(pg_temp.trap(pg_catalog.format($q$select pg_temp.mk_cycle(5, 1, 'per_company', null)$q$)), 'ok',
  'and a per_company cycle with none');
select pg_temp.x(pg_catalog.format($q$select pg_temp.mk_cycle(1, 1, 'role_personas', %L)$q$,
  pg_temp.id_of(pg_temp.recalled('first'))));
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles set brief_id = %L where role_id = %L$q$,
  pg_temp.id_of(pg_temp.recalled('second'))::uuid, pg_temp.tid(100))), '55000',
  'a cycle''s brief cannot be changed to another brief of the Role');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles set brief_id = null where role_id = %L$q$,
  pg_temp.tid(100))), '55000', 'or removed');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_cycles set brief_id = brief_id, cost_micro_usd = 5 where role_id = %L$q$, pg_temp.tid(100))),
  'ok', 'and a cycle still updates every other column, naming its brief or not');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_briefs where id = %L$q$,
  pg_temp.id_of(pg_temp.recalled('first'))::uuid)), '55000', 'a brief a cycle points at cannot be deleted');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles
  where persona_mode = 'per_company' and brief_id is not null$q$), '0', 'no per_company cycle has a brief');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles
  where persona_mode = 'role_personas' and brief_id is null$q$), '0', 'and every role_personas cycle has one');

-- The web runtime cannot call the doors, as the role itself.
set local role provena_web;
select throws_ok($q$select * from private.load_autonomous_sourcing_brief_inputs(null)$q$, '42501', null,
  'the web runtime cannot call the inputs door');
select throws_ok($q$select * from private.save_autonomous_sourcing_brief(null, null, null, null, null, null, null, null, null, null)$q$,
  '42501', null, 'nor the save door');
select throws_ok($q$select * from private.load_autonomous_sourcing_brief(null, null)$q$, '42501', null,
  'nor the read door');
reset role;
set local role provena_worker;
select throws_ok($q$select * from app.autonomous_sourcing_briefs$q$, '42501', null,
  'the worker runtime cannot read the brief table directly');
reset role;

select * from finish();
rollback;
