-- PRO-787. A role_personas cycle saves its search plan before any search is paid for. Two worker doors
-- load what the planner reads and save the plan all or nothing, once per cycle, over three new tables:
-- the personas a plan served, its searches and what each fingerprint last found. The save door
-- re-checks every safety rule in SQL (persona currency, company scope and skips, fingerprint
-- uniqueness and exhaustion, the search, market and spend limits) and refuses a plan that breaks one
-- with its code, writing nothing. Every refusal below runs in a subtransaction that is undone, and
-- reports the rows it left behind, so one cycle serves many attempts.
begin;
select plan(179);

create temporary table plan_objects (signature text primary key, runtime_role text) on commit drop;
insert into plan_objects (signature, runtime_role) values
  ('private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)', 'provena_worker'),
  ('private.plan_autonomous_sourcing_persona_searches(uuid, jsonb, uuid)', 'provena_worker'),
  ('private.guard_autonomous_sourcing_persona_search()', null),
  ('private.autonomous_sourcing_persona_search_company_skip(uuid, uuid)', null),
  ('private.autonomous_sourcing_exhausted_search_fingerprints(uuid, integer, integer)', null),
  ('private.autonomous_sourcing_persona_search_headroom(uuid)', null),
  ('private.not_send_autonomous_sourcing_persona_search(uuid, text)', null),
  ('private.autonomous_sourcing_role_inflight_micro_usd(uuid)', null),
  ('private.autonomous_sourcing_persona_search_keys_are(jsonb, text[])', null),
  ('private.autonomous_sourcing_persona_search_plan_is_valid(jsonb)', null),
  ('private.autonomous_sourcing_persona_search_plan_refusal(uuid, jsonb)', null),
  ('private.autonomous_sourcing_persona_search_plan_summary(uuid)', null);
grant select on plan_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from plan_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  12, 'the two doors, the guard and the nine helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129162814'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from plan_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two doors run only as the worker and every helper and the guard as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join plan_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[] or not proc_row.prosecdef
      or proc_row.proname = 'autonomous_sourcing_persona_search_keys_are' or proc_row.proname = 'autonomous_sourcing_persona_search_plan_is_valid')),
  2, 'every object is security definer with an empty search path, but the two pure checks of a shape');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join plan_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_exhausted_search_fingerprints:s,autonomous_sourcing_persona_search_company_skip:s,'
  || 'autonomous_sourcing_persona_search_headroom:s,autonomous_sourcing_persona_search_keys_are:i,'
  || 'autonomous_sourcing_persona_search_plan_is_valid:i,autonomous_sourcing_persona_search_plan_refusal:s,'
  || 'autonomous_sourcing_persona_search_plan_summary:s,autonomous_sourcing_role_inflight_micro_usd:s,'
  || 'guard_autonomous_sourcing_persona_search:v,load_autonomous_sourcing_persona_search_plan_inputs:s,'
  || 'not_send_autonomous_sourcing_persona_search:v,plan_autonomous_sourcing_persona_searches:v',
  'the load door and the readers are stable, the shape checks immutable, the save door, the settle helper and the guard volatile');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'plan_autonomous_sourcing_persona_searches'
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') <
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update')),
  1, 'the save door takes the Company and the Role for share and then the cycle for update');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('load_autonomous_sourcing_persona_search_plan_inputs')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') = 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update') = 0),
  1, 'the load door locks nothing');

select has_table('app', 'autonomous_sourcing_cycle_role_personas', 'the plan keeps the personas it served');
select has_table('app', 'autonomous_sourcing_persona_searches', 'and the searches it planned');
select has_table('app', 'autonomous_sourcing_search_yields', 'and what each fingerprint last found');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_cycle_role_personas'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'cycle_id:uuid:true,role_id:uuid:true,persona_id:uuid:true,persona_version_id:uuid:true,plan_rank:smallint:true,plan_status:text:true,company_searches_planned:smallint:true,market_searches_planned:smallint:true,queries_refused:smallint:true,companies_skipped:smallint:true,variants_skipped_low_yield:smallint:true,pairs_exhausted:smallint:true,duplicates_skipped:smallint:true,created_at:timestamp with time zone:true',
  'the persona table has the columns the door writes');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,role_id:uuid:true,cycle_id:uuid:true,persona_id:uuid:true,persona_version_id:uuid:true,plan_ordinal:smallint:true,scope:text:true,target_company_id:uuid:false,variant_kind:text:true,variant_index:smallint:true,fingerprint:text:true,query_text:text:false,num_results:smallint:true,reserve_micro_usd:bigint:true,status:text:true,failure_reason:text:false,cost_micro_usd:bigint:true,cost_reported:boolean:false,dispatched_at:timestamp with time zone:false,settled_at:timestamp with time zone:false,created_at:timestamp with time zone:true,lock_version:bigint:true,claim_token:uuid:false,lease_expires_at:timestamp with time zone:false,returned_count:integer:false,drop_counts_json:jsonb:false,profiles_found:integer:true',
  'the search table has the columns the door writes');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_search_yields'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'role_id:uuid:true,fingerprint:text:true,last_persona_search_id:uuid:true,last_sent_at:timestamp with time zone:true,last_returned_count:integer:true,last_new_count:integer:true,last_new_percent:smallint:true,updated_at:timestamp with time zone:true',
  'the yield table has the columns the dispatch will write');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_cycle_role_personas'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_cycle_role_personas_counts_check:c,autonomous_sourcing_cycle_role_personas_cycle_fkey:f,autonomous_sourcing_cycle_role_personas_persona_fkey:f,autonomous_sourcing_cycle_role_personas_pin_key:u,autonomous_sourcing_cycle_role_personas_pkey:p,autonomous_sourcing_cycle_role_personas_planned_check:c,autonomous_sourcing_cycle_role_personas_rank_key:u,autonomous_sourcing_cycle_role_personas_status_check:c,autonomous_sourcing_cycle_role_personas_version_fkey:f,autonomous_sourcing_cycle_role_personas_version_key:u',
  'the persona table has its named, validated constraints');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_persona_searches_claim_check:c,autonomous_sourcing_persona_searches_cost_reported_check:c,autonomous_sourcing_persona_searches_counts_check:c,autonomous_sourcing_persona_searches_cycle_fkey:f,autonomous_sourcing_persona_searches_dispatched_check:c,autonomous_sourcing_persona_searches_drop_counts_check:c,autonomous_sourcing_persona_searches_failure_reason_check:c,autonomous_sourcing_persona_searches_fingerprint_check:c,autonomous_sourcing_persona_searches_fingerprint_key:u,autonomous_sourcing_persona_searches_id_role_key:u,autonomous_sourcing_persona_searches_not_sent_check:c,autonomous_sourcing_persona_searches_num_results_check:c,autonomous_sourcing_persona_searches_ordinal_key:u,autonomous_sourcing_persona_searches_persisted_check:c,autonomous_sourcing_persona_searches_pin_fkey:f,autonomous_sourcing_persona_searches_pkey:p,autonomous_sourcing_persona_searches_planned_check:c,autonomous_sourcing_persona_searches_profiles_found_check:c,autonomous_sourcing_persona_searches_query_check:c,autonomous_sourcing_persona_searches_query_present_check:c,autonomous_sourcing_persona_searches_reason_status_check:c,autonomous_sourcing_persona_searches_returned_check:c,autonomous_sourcing_persona_searches_scope_check:c,autonomous_sourcing_persona_searches_sent_check:c,autonomous_sourcing_persona_searches_settled_check:c,autonomous_sourcing_persona_searches_status_check:c,autonomous_sourcing_persona_searches_target_fkey:f,autonomous_sourcing_persona_searches_variant_check:c,autonomous_sourcing_persona_searches_version_fkey:f',
  'the search table has its named, validated constraints');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_search_yields'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_search_yields_counts_check:c,autonomous_sourcing_search_yields_fingerprint_check:c,autonomous_sourcing_search_yields_percent_check:c,autonomous_sourcing_search_yields_pkey:p,autonomous_sourcing_search_yields_search_fkey:f',
  'the yield table has its named, validated constraints');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_persona_searches'),
  'autonomous_sourcing_persona_searches_cycle_status_idx,autonomous_sourcing_persona_searches_fingerprint_key,autonomous_sourcing_persona_searches_id_role_key,autonomous_sourcing_persona_searches_lease_idx,autonomous_sourcing_persona_searches_one_pair_key,autonomous_sourcing_persona_searches_ordinal_key,autonomous_sourcing_persona_searches_pkey,autonomous_sourcing_persona_searches_role_fingerprint_idx,autonomous_sourcing_persona_searches_target_idx',
  'the search table has its indexes');
select is((select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.autonomous_sourcing_persona_searches_one_pair_key'::pg_catalog.regclass),
  'CREATE UNIQUE INDEX autonomous_sourcing_persona_searches_one_pair_key ON app.autonomous_sourcing_persona_searches USING btree (cycle_id, persona_version_id, target_company_id) WHERE ((scope = ''company''::text) AND (status <> ''not_sent''::text))',
  'one sendable company search exists for each cycle, persona version and company');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in ('app.autonomous_sourcing_cycle_role_personas'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass,
      'app.autonomous_sourcing_search_yields'::pg_catalog.regclass)
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 8,
  'every foreign key of the three tables restricts deletes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  where relation.oid in ('app.autonomous_sourcing_cycle_role_personas'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass,
      'app.autonomous_sourcing_search_yields'::pg_catalog.regclass)
    and relation.relrowsecurity), 3, 'row-level security is enabled on the three tables');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  cross join (values ('app.autonomous_sourcing_cycle_role_personas'), ('app.autonomous_sourcing_persona_searches'),
    ('app.autonomous_sourcing_search_yields')) as table_row(table_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, table_row.table_name, privilege.privilege_name)),
  0, 'the runtime roles hold no privilege on the three tables');
select is((select pg_catalog.count(*)::integer
  from (values ('app.autonomous_sourcing_cycle_role_personas'), ('app.autonomous_sourcing_persona_searches'),
    ('app.autonomous_sourcing_search_yields')) as table_row(table_name)
  where pg_catalog.has_table_privilege('provena_backup', table_row.table_name, 'select')), 3,
  'the backup role can read the three tables');
select is((select pg_catalog.string_agg(policy.polrelid::pg_catalog.regclass::text || ':' || policy.polname, ','
    order by policy.polrelid::pg_catalog.regclass::text collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid in ('app.autonomous_sourcing_cycle_role_personas'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass,
      'app.autonomous_sourcing_search_yields'::pg_catalog.regclass)),
  'app.autonomous_sourcing_cycle_role_personas:backup_select,app.autonomous_sourcing_persona_searches:backup_select,app.autonomous_sourcing_search_yields:backup_select',
  'only the backup read policy exists on the three tables');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgfoid::pg_catalog.regproc::text,
    ',' order by trigger_row.tgname collate pg_catalog."C")
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid in ('app.autonomous_sourcing_cycle_role_personas'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass)
    and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O'),
  'autonomous_sourcing_cycle_role_personas_immutable:private.reject_immutable_product_row,'
  || 'autonomous_sourcing_persona_searches_exhausted_persona:private.refuse_exhausted_autonomous_sourcing_persona_search,'
  || 'autonomous_sourcing_persona_searches_guard:private.guard_autonomous_sourcing_persona_search',
  'a persona row is immutable and a search is guarded, and refused for a persona the upkeep found exhausted');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod), ',' order by attribute_row.attname collate pg_catalog."C")
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
    and attribute_row.attname in ('persona_searches_planned_at', 'persona_search_plan_stop')
    and not attribute_row.attisdropped),
  'persona_search_plan_stop:text,persona_searches_planned_at:timestamp with time zone',
  'the cycle records when its plan was saved and why it stopped');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036601');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000366' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The id and the current version of persona n, and a fingerprint.
create function pg_temp.pid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n)
$function$;
create function pg_temp.vid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2100 + p_n)
$function$;
create function pg_temp.fp(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.md5('fp' || p_n::text) || pg_catalog.md5('fq' || p_n::text)
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.pid(integer), pg_temp.vid(integer),
  pg_temp.fp(integer) to public;

-- Runs a statement as the owner and returns its first column.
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
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would
-- have succeeded, else the violated constraint or the SQLSTATE.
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
grant execute on function pg_temp.q(text), pg_temp.trap(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036601', 'sp-active@example.test', 'Active Member', 'active');
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Planning Client', 'sp-client', 'https://www.planclient.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'sp-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- Two more policy versions: 2 has a stricter yield rule, a short cool-down, a low search limit and a
-- market share of one hundred; 3 allows no market spend.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin, cycle_cap_micro_usd,
  monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, searches_per_cycle_max,
  profiles_per_search, market_searches_per_persona, market_spend_share_max_percent,
  search_min_new_percent, search_cooldown_days) values
  (pg_temp.tid(901), 2, 'migration', 75000000, 500000000, 50, 40, 3, 20, 2, 100, 50, 5),
  (pg_temp.tid(902), 3, 'migration', 75000000, 500000000, 50, 40, 40, 50, 2, 0, 10, 30);

-- Role p_n of Company 21 with an approved Role Brain, a switch that is on and a brief.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Plan Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'sp-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode) values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), p_mode);
  if p_mode = 'role_personas' then
    insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
      company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
    values (pg_temp.tid(p_n * 100 + 71), pg_temp.tid(p_n * 100), 'role_brain', approved_id, pg_temp.tid(51), 1, 1,
      pg_catalog.jsonb_build_object('schemaVersion', 1,
        'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(21),
          'title', 'Plan Role ' || p_n::text),
        'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems')),
        'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
        'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
        'seniority', pg_catalog.jsonb_build_object(
          'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
          'texts', '[]'::jsonb),
        'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
          'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
          'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
            'fundingTotalUsd', null, 'growthBasisPoints', null))),
      pg_catalog.md5('sp-brief-' || p_n::text) || pg_catalog.md5('sp-brief-x-' || p_n::text));
  end if;
end
$function$;
-- A cycle written by hand: its job run first, then the cycle. p_policy is the number of the policy
-- version it pins.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_mode text, p_status text, p_policy integer default 1)
returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id)
  values (pg_temp.tid(p_role * 100 + 50 + p_number), 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_temp.tid(p_role * 100 + 10 + p_number), 'pending', 1,
    'sp-cycle-' || p_role::text || '-' || p_number::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, persona_mode, brief_id)
  values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, p_status,
    'manual',
    case p_policy when 1 then 'a5000000-0000-4000-8000-000000000001'::uuid else pg_temp.tid(899 + p_policy) end,
    pg_temp.tid(p_role * 100 + 1), pg_temp.tid(p_role * 100 + 50 + p_number),
    case when p_status in ('completed', 'failed') then pg_catalog.now() end, p_mode,
    case when p_mode = 'role_personas' then pg_temp.tid(p_role * 100 + 71) end);
end
$function$;
-- Role 1 is the Role under test, Role 2 stays per_company, Role 3 is a second role_personas Role,
-- Role 5 pins the second policy and Role 6 the third.
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');
select pg_temp.mk_role(3, 'role_personas');
select pg_temp.mk_role(5, 'role_personas');
select pg_temp.mk_role(6, 'role_personas');
select pg_temp.mk_cycle(1, 1, 'role_personas', 'completed');
select pg_temp.mk_cycle(1, 2, 'role_personas', 'planning');
select pg_temp.mk_cycle(2, 1, 'per_company', 'planning');
select pg_temp.mk_cycle(3, 1, 'role_personas', 'planning');
select pg_temp.mk_cycle(5, 1, 'role_personas', 'completed', 2);
select pg_temp.mk_cycle(5, 2, 'role_personas', 'planning', 2);
select pg_temp.mk_cycle(6, 1, 'role_personas', 'planning', 3);

-- Target companies of Role 1. 1101 to 1104 can be searched; 1105 is not looked up yet, 1106 was
-- removed by a Member, 1107 is covered by an exclusion, 1108 is the client (its website is the
-- Company's), 1109 was dropped by the stage rule, 1110 by the approval rule and 1111 was not found.
insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  status_reason, provider_company_id, excluded, removed_at, removed_by_member_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay', 'aurora.example.test', 'recommended', 'queued', null, 'prov-1101', false, null, null),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell', 'brightwell.example.test', 'recommended', 'queued', null, 'prov-1102', false, null, null),
  (pg_temp.tid(1103), pg_temp.tid(100), 'Cobalt Ledger', null, 'recommended', 'searching', null, 'prov-1103', false, null, null),
  (pg_temp.tid(1104), pg_temp.tid(100), 'Delta Rails', null, 'recommended', 'exhausted', null, 'prov-1104', false, null, null),
  (pg_temp.tid(1105), pg_temp.tid(100), 'Echo Bank', null, 'recommended', 'pending_lookup', null, null, false, null, null),
  (pg_temp.tid(1106), pg_temp.tid(100), 'Foxtrot Removed', null, 'recommended', 'queued', null, 'prov-1106', true, pg_catalog.now(), pg_temp.tid(11)),
  (pg_temp.tid(1107), pg_temp.tid(100), 'Golf Excluded', null, 'recommended', 'queued', null, 'prov-1107', false, null, null),
  (pg_temp.tid(1108), pg_temp.tid(100), 'The Client Itself', 'planclient.example.test', 'recommended', 'queued', null, 'prov-1108', false, null, null),
  (pg_temp.tid(1109), pg_temp.tid(100), 'Hotel Giant', null, 'recommended', 'dropped', 'above_client', 'prov-1109', false, null, null),
  (pg_temp.tid(1110), pg_temp.tid(100), 'India Small', null, 'recommended', 'dropped', 'low_approval', 'prov-1110', false, null, null),
  (pg_temp.tid(1111), pg_temp.tid(100), 'Juliet Unknown', null, 'recommended', 'not_found', 'no_match', null, false, null, null),
  (pg_temp.tid(3201), pg_temp.tid(300), 'Role Three Company', null, 'recommended', 'queued', null, 'prov-3201', false, null, null),
  (pg_temp.tid(5101), pg_temp.tid(500), 'Kilo Pay', null, 'recommended', 'queued', null, 'prov-5101', false, null, null),
  (pg_temp.tid(5102), pg_temp.tid(500), 'Lima Pay', null, 'recommended', 'queued', null, 'prov-5102', false, null, null),
  (pg_temp.tid(5103), pg_temp.tid(500), 'Mike Pay', null, 'recommended', 'queued', null, 'prov-5103', false, null, null),
  (pg_temp.tid(5104), pg_temp.tid(500), 'November Pay', null, 'recommended', 'queued', null, 'prov-5104', false, null, null),
  (pg_temp.tid(6101), pg_temp.tid(600), 'Oscar Pay', null, 'recommended', 'queued', null, 'prov-6101', false, null, null);
insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id, source_group, reason, ordinal) values
  (pg_temp.tid(100), pg_temp.tid(1101), 'recommended', 'Strong payments team', 1),
  (pg_temp.tid(100), pg_temp.tid(1102), 'recommended', 'Fast growing payments team', 2),
  (pg_temp.tid(100), pg_temp.tid(1103), 'recommended', 'Ledger engineers', 3),
  (pg_temp.tid(100), pg_temp.tid(1104), 'recommended', 'Rails engineers', 4);
insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name, name_key, created_by_member_id)
values (pg_temp.tid(100), 'member_added', 'member', 'Golf Excluded',
  private.autonomous_sourcing_company_name_key('Golf Excluded'), pg_temp.tid(11));

-- A persona of a Role: its row, one human_edit version naming the source companies, the source
-- rows and the pointer. p_age is how many days old it is.
create function pg_temp.mk_persona(p_n integer, p_role integer, p_sources integer[], p_titles text[],
  p_locations text[], p_approved integer, p_rejected integer, p_age integer) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_personas (id, role_id, approved_count, rejected_count, created_at)
  values (pg_temp.pid(p_n), pg_temp.tid(p_role * 100), p_approved, p_rejected,
    pg_catalog.now() - pg_catalog.make_interval(days => p_age));
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  values (pg_temp.vid(p_n), pg_temp.tid(p_role * 100), pg_temp.pid(p_n), 1, 'human_edit', 2,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 2,
      'titles', pg_catalog.to_jsonb(p_titles),
      'currentEmployers', (select pg_catalog.jsonb_agg(pg_temp.tid(listed.target) order by listed.ordinality)
        from pg_catalog.unnest(p_sources) with ordinality as listed (target, ordinality)),
      'employment', 'current',
      'pastEmployers', '[]'::jsonb,
      'locations', pg_catalog.to_jsonb(p_locations),
      'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
      'minTenureMonths', 12,
      'educationLevel', 'none'),
    'Persona ' || p_n::text, 'Engineers at payment companies.', pg_temp.tid(11));
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  select pg_temp.vid(p_n), pg_temp.tid(p_role * 100), 'source', (listed.ordinality - 1)::smallint, pg_temp.tid(listed.target)
  from pg_catalog.unnest(p_sources) with ordinality as listed (target, ordinality);
  update app.autonomous_sourcing_role_personas
  set current_version_id = pg_temp.vid(p_n), lock_version = 1 where id = pg_temp.pid(p_n);
end
$function$;
-- Role 1: persona 1 is the oldest and unjudged, persona 2 is judged and approved, persona 3 names every
-- kind of company the plan must skip and persona 4 is retired. Role 5 holds personas 5 and 6, Role 3
-- persona 7.
select pg_temp.mk_persona(1, 1, array[1101, 1102, 1103], array['Payments Engineer', 'Platform Engineer'], array['London', 'Leeds'], 0, 0, 30);
select pg_temp.mk_persona(2, 1, array[1102, 1104], array['Staff Engineer'], array['London'], 3, 1, 20);
select pg_temp.mk_persona(3, 1, array[1101, 1105, 1106, 1107, 1108, 1109, 1110, 1111], array['Backend Engineer'], array[]::text[], 0, 0, 10);
select pg_temp.mk_persona(4, 1, array[1103], array['Retired Engineer'], array['London'], 0, 0, 40);
update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
  retired_at = pg_catalog.now(), retired_by_member_id = pg_temp.tid(11), lock_version = 2
  where id = pg_temp.pid(4);
select pg_temp.mk_persona(5, 5, array[5101, 5102, 5103], array['Payments Engineer'], array['London'], 0, 0, 10);
select pg_temp.mk_persona(6, 5, array[5104], array['Staff Engineer'], array[]::text[], 0, 0, 5);
select pg_temp.mk_persona(7, 3, array[3201], array['Platform Engineer'], array['Paris'], 0, 0, 5);
select pg_temp.mk_persona(8, 6, array[6101], array['Payments Engineer'], array['London'], 0, 0, 5);

-- History: closed cycles of Roles 1 and 5 each hold one search that was sent, which the yields name.
insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
  plan_rank, plan_status, company_searches_planned) values
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(1), pg_temp.vid(1), 0, 'planned', 1),
  (pg_temp.tid(511), pg_temp.tid(500), pg_temp.pid(5), pg_temp.vid(5), 0, 'planned', 1);
insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
  plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results,
  reserve_micro_usd, status, cost_micro_usd, cost_reported, dispatched_at, settled_at, returned_count,
  drop_counts_json) values
  (pg_temp.tid(8001), pg_temp.tid(100), pg_temp.tid(111), pg_temp.pid(1), pg_temp.vid(1), 0, 'company',
    pg_temp.tid(1101), 'all_titles', 0, pg_temp.fp(200), 'history query', 50, 47000, 'persisted', 47000,
    true, pg_catalog.now(), pg_catalog.now(), 0,
    '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb),
  (pg_temp.tid(8002), pg_temp.tid(500), pg_temp.tid(511), pg_temp.pid(5), pg_temp.vid(5), 0, 'company',
    pg_temp.tid(5101), 'all_titles', 0, pg_temp.fp(300), 'history query', 20, 17000, 'persisted', 17000,
    true, pg_catalog.now(), pg_catalog.now(), 0,
    '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb);
-- What the history found. Role 1 (9 percent in the cool-down, 10 percent, 9 percent after it, and
-- nothing returned a day ago), Role 5 (nine of ten in each, sent at different ages).
insert into app.autonomous_sourcing_search_yields (role_id, fingerprint, last_persona_search_id, last_sent_at,
  last_returned_count, last_new_count, last_new_percent) values
  (pg_temp.tid(100), pg_temp.fp(101), pg_temp.tid(8001), pg_catalog.now() - interval '29 days', 100, 9, 9),
  (pg_temp.tid(100), pg_temp.fp(102), pg_temp.tid(8001), pg_catalog.now() - interval '29 days', 100, 10, 10),
  (pg_temp.tid(100), pg_temp.fp(103), pg_temp.tid(8001), pg_catalog.now() - interval '31 days', 100, 9, 9),
  (pg_temp.tid(100), pg_temp.fp(104), pg_temp.tid(8001), pg_catalog.now() - interval '1 day', 0, 0, 0),
  (pg_temp.tid(100), pg_temp.fp(105), pg_temp.tid(8001), pg_catalog.now() - interval '2 days', 100, 40, 40),
  (pg_temp.tid(500), pg_temp.fp(105), pg_temp.tid(8002), pg_catalog.now() - interval '2 days', 100, 40, 40),
  (pg_temp.tid(500), pg_temp.fp(101), pg_temp.tid(8002), pg_catalog.now() - interval '29 days', 100, 9, 9);
reset role;

-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

-- A search row: ordinal, persona n, target code (null for the market), kind, index, fingerprint n.
create function pg_temp.sr(p_ord integer, p_persona integer, p_target integer, p_kind text, p_idx integer,
  p_fp integer, p_status text default 'planned') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('ordinal', p_ord, 'personaId', pg_temp.pid(p_persona),
    'versionId', pg_temp.vid(p_persona),
    'scope', case when p_target is null then 'market' else 'company' end,
    'targetCompanyId', case when p_target is null then null else pg_temp.tid(p_target) end,
    'variantKind', p_kind, 'variantIndex', p_idx, 'fingerprint', pg_temp.fp(p_fp), 'status', p_status,
    'queryText', case when p_status = 'planned' then 'query ' || p_fp::text end,
    'failureReason', case when p_status = 'planned' then null else 'query_refused' end)
$function$;
-- A plan of the given rows and personas (in search order). A persona with no planned row is
-- exhausted when listed in p_exhausted and not reached otherwise.
create function pg_temp.plan(p_rows jsonb, p_personas integer[], p_stop text default null,
  p_exhausted integer[] default array[]::integer[]) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('stopReason', p_stop,
    'personas', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'personaId', pg_temp.pid(listed.n), 'versionId', pg_temp.vid(listed.n),
        'rank', listed.ordinality - 1,
        'status', case when row_counts.company_planned + row_counts.market_planned > 0 then 'planned'
          when listed.n = any (p_exhausted) then 'exhausted' else 'not_reached' end,
        'counts', pg_catalog.jsonb_build_object(
          'companySearchesPlanned', row_counts.company_planned,
          'marketSearchesPlanned', row_counts.market_planned,
          'queriesRefused', row_counts.refused, 'companiesSkipped', 0,
          'variantsSkippedLowYield', 0, 'pairsExhausted', 0, 'duplicatesSkipped', 0))
        order by listed.ordinality)
      from pg_catalog.unnest(p_personas) with ordinality as listed (n, ordinality)
      cross join lateral (
        select pg_catalog.count(*) filter (where entry.row ->> 'status' = 'planned' and entry.row ->> 'scope' = 'company') as company_planned,
          pg_catalog.count(*) filter (where entry.row ->> 'status' = 'planned' and entry.row ->> 'scope' = 'market') as market_planned,
          pg_catalog.count(*) filter (where entry.row ->> 'status' = 'not_sent') as refused
        from pg_catalog.jsonb_array_elements(p_rows) as entry (row)
        where entry.row ->> 'personaId' = pg_temp.pid(listed.n)::text) as row_counts), '[]'::jsonb),
    'searches', p_rows)
$function$;
-- The plan of Role 1's three active personas.
create function pg_temp.plan1(p_rows jsonb, p_stop text default null, p_exhausted integer[] default array[]::integer[])
returns jsonb language sql as $function$
  select pg_temp.plan(p_rows, array[1, 2, 3], p_stop, p_exhausted)
$function$;
-- The save door, as outcome:refusal:planned:notSent:stop:exhausted:rows:personas, where rows and
-- personas count what the cycle holds after the call. p_setup runs first, as the owner. Nothing the
-- call or the setup wrote stays unless p_commit.
create function pg_temp.save(p_cycle uuid, p_plan jsonb, p_setup text default null, p_commit boolean default false)
returns text language plpgsql as $function$
declare answer text; caller text := current_user;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    set local role provena_worker;
    select door.outcome || ':' || coalesce(door.refusal_code, '-') || ':' || coalesce(door.planned_count::text, '-')
      || ':' || coalesce(door.not_sent_count::text, '-') || ':' || coalesce(door.stop_reason, '-')
      || ':' || coalesce(pg_catalog.cardinality(door.exhausted_persona_ids)::text, '-')
    into answer
    from private.plan_autonomous_sourcing_persona_searches(p_cycle, p_plan, pg_catalog.gen_random_uuid()) as door;
    set local role provena_migrator;
    answer := answer || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_persona_searches as search_row
        where search_row.cycle_id = p_cycle)::text
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_cycle_role_personas as persona_row
        where persona_row.cycle_id = p_cycle)::text;
    if not p_commit then
      raise exception using errcode = 'PT999', message = 'undo';
    end if;
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
-- The load door, as outcome and the personas the inputs name, after the setup.
create function pg_temp.load(p_cycle uuid, p_setup text default null) returns jsonb language plpgsql as $function$
declare answer jsonb; caller text := current_user;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    set local role provena_worker;
    select pg_catalog.jsonb_build_object('outcome', door.outcome, 'inputs', door.inputs_json, 'summary', door.summary_json)
    into answer
    from private.load_autonomous_sourcing_persona_search_plan_inputs(p_cycle) as door;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
create function pg_temp.worker_call(p_sql text) returns text language plpgsql as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_worker;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.sr(integer, integer, integer, text, integer, integer, text),
  pg_temp.plan(jsonb, integer[], text, integer[]), pg_temp.plan1(jsonb, text, integer[]),
  pg_temp.save(uuid, jsonb, text, boolean), pg_temp.load(uuid, text), pg_temp.worker_call(text) to public;

-- A plan that is good: seven searches and one refused query, the market last.
create function pg_temp.good_rows() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 2),
    pg_temp.sr(2, 1, 1103, 'all_titles', 0, 3), pg_temp.sr(3, 2, 1102, 'all_titles', 0, 4),
    pg_temp.sr(4, 2, 1104, 'all_titles', 0, 5), pg_temp.sr(5, 3, 1101, 'all_titles', 0, 7, 'not_sent'),
    pg_temp.sr(6, 3, 1101, 'title', 0, 6), pg_temp.sr(7, 1, null, 'all_titles', 0, 8))
$function$;
grant execute on function pg_temp.good_rows() to public;

-- ---------------------------------------------------------------------------
-- The load door
-- ---------------------------------------------------------------------------

select is(pg_temp.worker_call($q$select door.outcome from private.load_autonomous_sourcing_persona_search_plan_inputs(null) as door$q$),
  'invalid_request', 'the load door refuses a null cycle');
select is(pg_temp.worker_call(pg_catalog.format($q$select door.outcome from private.load_autonomous_sourcing_persona_search_plan_inputs(%L::uuid) as door$q$, pg_temp.tid(9999))),
  'not_found', 'and an unknown cycle');
select is(pg_temp.load(pg_temp.tid(211)) ->> 'outcome', 'not_role_personas', 'a per_company cycle is not a persona cycle');
select is(pg_temp.load(pg_temp.tid(111)) ->> 'outcome', 'stale', 'a cycle that is no longer planning is stale');
select is(pg_temp.load(pg_temp.tid(112)) ->> 'outcome', 'loaded', 'a planning role_personas cycle loads');
select is((select pg_catalog.string_agg(entry.key, ',' order by entry.key collate pg_catalog."C")
  from pg_catalog.jsonb_each(pg_temp.load(pg_temp.tid(112)) -> 'inputs') as entry),
  'cycleId,exhaustedFingerprints,headroom,limits,numResults,personas,reserveMicroUsd,roleId',
  'the inputs have exactly the keys the planner reads');
select is(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'limits',
  '{"searchesMax": 40, "marketSearchesPerPersona": 1, "marketSpendShareMaxPercent": 25}'::jsonb,
  'the limits are the pinned policy''s');
select is(pg_temp.load(pg_temp.tid(512)) -> 'inputs' -> 'limits',
  '{"searchesMax": 3, "marketSearchesPerPersona": 2, "marketSpendShareMaxPercent": 100}'::jsonb,
  'and those of another policy version for another cycle');
select is((pg_temp.load(pg_temp.tid(112)) -> 'inputs' ->> 'numResults') || ':' || (pg_temp.load(pg_temp.tid(112)) -> 'inputs' ->> 'reserveMicroUsd')
    || ':' || (pg_temp.load(pg_temp.tid(512)) -> 'inputs' ->> 'numResults') || ':' || (pg_temp.load(pg_temp.tid(512)) -> 'inputs' ->> 'reserveMicroUsd'),
  '50:47000:20:17000', 'a search for fifty results reserves 47,000 micro-USD and one for twenty 17,000');
select is(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'headroom',
  '{"cycleMicroUsd": 75000000, "monthMicroUsd": 500000000}'::jsonb,
  'the headroom is the cycle cap and the month cap with nothing spent');
select is(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'headroom',
  pg_temp.load(pg_temp.tid(112), $q$update app.autonomous_sourcing_cycles set cost_micro_usd = 0 where id = '00000000-0000-4000-8000-000003660112'$q$) -> 'inputs' -> 'headroom',
  'and reads the same twice');
select is(pg_temp.load(pg_temp.tid(112), pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 1000000 where id = %L$q$, pg_temp.tid(112)))
  -> 'inputs' -> 'headroom',
  '{"cycleMicroUsd": 74000000, "monthMicroUsd": 499000000}'::jsonb,
  'the cycle''s cost lowers both headrooms');
select is(pg_temp.load(pg_temp.tid(112), pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 800000 where role_id = %L$q$, pg_temp.tid(100)))
  -> 'inputs' -> 'headroom' ->> 'monthMicroUsd', '800000', 'a Role''s own monthly cap replaces the policy''s');
select is((select pg_catalog.string_agg(entry.value ->> 'personaId', ',' order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'personas') with ordinality as entry (value, ordinality)),
  pg_catalog.format('%s,%s,%s', pg_temp.pid(1), pg_temp.pid(2), pg_temp.pid(3)),
  'the active personas are listed by age and the retired one is not');
select is((pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'personas' -> 0) - 'sourceCompanies',
  pg_catalog.jsonb_build_object('personaId', pg_temp.pid(1), 'versionId', pg_temp.vid(1), 'approvedCount', 0,
    'rejectedCount', 0, 'exhausted', false,
    'createdAt', pg_catalog.to_char(pg_catalog.timezone('UTC',
      (select persona_row.created_at from app.autonomous_sourcing_role_personas as persona_row where persona_row.id = pg_temp.pid(1))),
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'titles', '["Payments Engineer", "Platform Engineer"]'::jsonb, 'employment', 'current',
    'locations', '["London", "Leeds"]'::jsonb),
  'a persona carries its numbers, whether it is exhausted, its age as a fixed width UTC time and the fields of its current version');
select is(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'personas' -> 1 ->> 'approvedCount', '3', 'the counters of a judged persona are carried');
select is((select pg_catalog.string_agg((entry.value ->> 'listPosition') || ':' || (entry.value ->> 'name'), ',' order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'personas' -> 0 -> 'sourceCompanies') with ordinality as entry (value, ordinality)),
  pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(order_row.list_position::text || ':' || target_row.name, ',' order by company_row.ordinal)
    from app.autonomous_sourcing_role_persona_companies as company_row
    join app.autonomous_sourcing_target_companies as target_row on target_row.id = company_row.target_company_id
    join private.autonomous_sourcing_target_order(%L) as order_row on order_row.target_company_id = company_row.target_company_id
    where company_row.persona_version_id = %L and company_row.kind = 'source'$q$, pg_temp.tid(100), pg_temp.vid(1))),
  'a source company carries its name and its position in the target order');
select is((select pg_catalog.string_agg(coalesce(entry.value ->> 'skipReason', 'ok'), ',' order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'personas' -> 2 -> 'sourceCompanies') with ordinality as entry (value, ordinality)),
  'ok,not_searchable,removed,excluded,client,stage_dropped,dropped,not_searchable',
  'each kind of company the plan skips carries its reason, in the persona''s order');
select is(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'personas' -> 2 -> 'sourceCompanies' -> 4 ->> 'domain', 'planclient.example.test',
  'a company keeps the website it was listed with');
select is(pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'exhaustedFingerprints',
  (select pg_catalog.jsonb_agg(want.fingerprint order by want.fingerprint)
    from (values (pg_temp.fp(101)), (pg_temp.fp(104))) as want (fingerprint)),
  'the fingerprints to skip are the 9 percent one inside the cool-down and the empty one');

-- ---------------------------------------------------------------------------
-- The helpers
-- ---------------------------------------------------------------------------

select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(entry.fingerprint, ',' order by entry.fingerprint)
  from private.autonomous_sourcing_exhausted_search_fingerprints(%L, 10, 30) as entry$q$, pg_temp.tid(100))),
  (select pg_catalog.string_agg(want.fingerprint, ',' order by want.fingerprint)
    from (values (pg_temp.fp(101)), (pg_temp.fp(104))) as want (fingerprint)),
  'a yield below the minimum share inside the cool-down is exhausted, one at the minimum, one past the cool-down and one above it are not');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(entry.fingerprint, ',' order by entry.fingerprint)
  from private.autonomous_sourcing_exhausted_search_fingerprints(%L, 50, 5) as entry$q$, pg_temp.tid(100))),
  (select pg_catalog.string_agg(want.fingerprint, ',' order by want.fingerprint)
    from (values (pg_temp.fp(105)), (pg_temp.fp(104))) as want (fingerprint)),
  'the same yields read with a stricter share and a shorter cool-down exhaust others: the numbers are the caller''s');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_exhausted_search_fingerprints(%L, 10, 30) as entry$q$, pg_temp.tid(300))), '0',
  'another Role''s yields are not read');

select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.id::text || '=' || coalesce(private.autonomous_sourcing_persona_search_company_skip(%L, target_row.id), 'ok'),
    ',' order by target_row.id)
  from app.autonomous_sourcing_target_companies as target_row where target_row.role_id = %L$q$, pg_temp.tid(100), pg_temp.tid(100))),
  (select pg_catalog.string_agg(want.id::text || '=' || want.reason, ',' order by want.id)
    from (values (pg_temp.tid(1101), 'ok'), (pg_temp.tid(1102), 'ok'), (pg_temp.tid(1103), 'ok'), (pg_temp.tid(1104), 'ok'),
      (pg_temp.tid(1105), 'not_searchable'), (pg_temp.tid(1106), 'removed'), (pg_temp.tid(1107), 'excluded'),
      (pg_temp.tid(1108), 'client'), (pg_temp.tid(1109), 'stage_dropped'), (pg_temp.tid(1110), 'dropped'),
      (pg_temp.tid(1111), 'not_searchable')) as want (id, reason)),
  'the skip helper names each reason and leaves the four companies that can be searched');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_persona_search_company_skip(%L, %L)$q$, pg_temp.tid(300), pg_temp.tid(1101))), 'excluded',
  'a company of another Role is skipped');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_persona_search_company_skip(%L, %L)$q$, pg_temp.tid(100), pg_temp.tid(9999))), 'excluded',
  'and one that does not exist');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(headroom.cycle_micro_usd::text || ':' || headroom.month_micro_usd::text, ',')
  from private.autonomous_sourcing_persona_search_headroom(%L) as headroom$q$, pg_temp.tid(112))),
  '75000000:500000000', 'the headroom helper starts at the caps');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from private.autonomous_sourcing_persona_search_headroom(%L)$q$, pg_temp.tid(9999))), '0',
  'and answers nothing for an unknown cycle');

-- ---------------------------------------------------------------------------
-- The save door: shape
-- ---------------------------------------------------------------------------

select is(pg_temp.worker_call($q$select door.outcome from private.plan_autonomous_sourcing_persona_searches(null, '{}'::jsonb, gen_random_uuid()) as door$q$),
  'invalid_request', 'the save door refuses a null cycle');
select is(pg_temp.worker_call(pg_catalog.format($q$select door.outcome from private.plan_autonomous_sourcing_persona_searches(%L::uuid, null, gen_random_uuid()) as door$q$, pg_temp.tid(112))),
  'invalid_request', 'a null plan');
select is(pg_temp.worker_call(pg_catalog.format($q$select door.outcome from private.plan_autonomous_sourcing_persona_searches(%L::uuid, %L::jsonb, null) as door$q$, pg_temp.tid(112), pg_temp.plan1('[]'::jsonb))),
  'invalid_request', 'a null correlation id');
select is(pg_temp.save(pg_temp.tid(112), '"plan"'::jsonb), 'invalid_request:-:-:-:-:-:0:0', 'a plan that is no object');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_temp.good_rows()) || '{"extra": 1}'::jsonb), 'invalid_request:-:-:-:-:-:0:0', 'a plan with an extra key');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_temp.good_rows()) - 'stopReason'), 'invalid_request:-:-:-:-:-:0:0', 'a plan missing a key');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_temp.good_rows(), 'whenever')), 'invalid_request:-:-:-:-:-:0:0', 'a stop reason outside the list');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{0,fingerprint}', '"ABC"'))), 'invalid_request:-:-:-:-:-:0:0', 'a fingerprint that is no 64 digit hex');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{0,ordinal}', '3'))), 'invalid_request:-:-:-:-:-:0:0', 'rows that are not numbered from zero without a gap');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{0,queryText}', 'null'))), 'invalid_request:-:-:-:-:-:0:0', 'a planned row with no text');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{5,queryText}', '"kept"'))), 'invalid_request:-:-:-:-:-:0:0', 'a refused row that kept its text');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{0,queryText}', pg_catalog.to_jsonb(pg_catalog.repeat('x', 501))))), 'invalid_request:-:-:-:-:-:0:0', 'a text over 500 characters');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{0,queryText}', '"two\nlines"'))), 'invalid_request:-:-:-:-:-:0:0', 'a text of two lines');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{7,targetCompanyId}', pg_catalog.to_jsonb(pg_temp.tid(1101))))), 'invalid_request:-:-:-:-:-:0:0', 'a market row that names a company');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_set(pg_temp.good_rows(), '{0,personaId}', pg_catalog.to_jsonb(pg_temp.pid(2))))), 'invalid_request:-:-:-:-:-:0:0', 'a row whose persona names another version');
select is(pg_temp.save(pg_temp.tid(112), pg_catalog.jsonb_set(pg_temp.plan1(pg_temp.good_rows()), '{personas,0,status}', '"exhausted"')), 'invalid_request:-:-:-:-:-:0:0', 'a persona called exhausted that has searches');
select is(pg_temp.save(pg_temp.tid(112), pg_catalog.jsonb_set(pg_temp.plan1(pg_temp.good_rows()), '{personas,1,counts,companySearchesPlanned}', '5')), 'invalid_request:-:-:-:-:-:0:0', 'a persona whose counts disagree with its rows');
select is(pg_temp.save(pg_temp.tid(112), pg_catalog.jsonb_set(pg_temp.plan1(pg_temp.good_rows()), '{personas,1,rank}', '4')), 'invalid_request:-:-:-:-:-:0:0', 'a persona rank that is not its place');
select is(pg_temp.save(pg_temp.tid(112), pg_catalog.jsonb_set(pg_temp.plan1(pg_temp.good_rows()), '{personas,1,counts,pairsExhausted}', '"2"')), 'invalid_request:-:-:-:-:-:0:0', 'a count that is no number');
select is(pg_temp.save(pg_temp.tid(9999), pg_temp.plan1('[]'::jsonb)), 'not_found:-:-:-:-:-:0:0', 'an unknown cycle is not found');
select is(pg_temp.save(pg_temp.tid(211), pg_temp.plan1('[]'::jsonb)), 'not_role_personas:-:-:-:-:-:0:0', 'a per_company cycle is not a persona cycle');
select is(pg_temp.save(pg_temp.tid(111), pg_temp.plan1('[]'::jsonb)), 'stale:-:-:-:-:-:1:1', 'a cycle that is no longer planning is stale');

-- ---------------------------------------------------------------------------
-- The save door: every rule, each refusal writing nothing
-- ---------------------------------------------------------------------------

select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1)), array[1, 2])), 'refused:persona_not_current:-:-:-:-:0:0',
  'an active persona missing from the plan refuses it');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan(pg_temp.good_rows(), array[1, 2, 3, 4])), 'refused:persona_not_current:-:-:-:-:0:0',
  'a retired persona in the plan refuses it');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan(pg_temp.good_rows(), array[1, 2, 3, 7])), 'refused:persona_not_current:-:-:-:-:0:0',
  'a persona of another Role in the plan refuses it');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_temp.good_rows()),
  pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
      schema_version, spec_json, label, rationale, created_by_member_id)
    select %L, role_id, persona_id, 2, origin, schema_version, spec_json, 'Persona 1 again', rationale, created_by_member_id
    from app.autonomous_sourcing_role_persona_versions where id = %L;
    update app.autonomous_sourcing_role_personas set current_version_id = %L, lock_version = lock_version + 1 where id = %L$q$,
    pg_temp.tid(9101), pg_temp.vid(1), pg_temp.tid(9101), pg_temp.pid(1))),
  'refused:persona_not_current:-:-:-:-:0:0', 'a plan that names an older version of a persona is refused: the pointer moved after the load');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1)), array[1, 3]),
  pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
    retired_at = now(), retired_by_member_id = %L, lock_version = lock_version + 1 where id = %L$q$, pg_temp.tid(11), pg_temp.pid(2))),
  'planned:-:1:0:-:0:1:2', 'a persona a Member retired after the load is left out, and the plan without it is saved');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_temp.good_rows()),
  pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
    retired_at = now(), retired_by_member_id = %L, lock_version = lock_version + 1 where id = %L$q$, pg_temp.tid(11), pg_temp.pid(2))),
  'refused:persona_not_current:-:-:-:-:0:0', 'and the plan that still names it is refused');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1104, 'all_titles', 0, 1)))),
  'refused:company_not_in_persona:-:-:-:-:0:0', 'a company that is not a source company of the persona''s version refuses the plan');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 3201, 'all_titles', 0, 1)))),
  'refused:company_not_in_persona:-:-:-:-:0:0', 'a company of another Role does too');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1105, 'all_titles', 0, 1)))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a company whose lookup has not found it refuses the plan');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1106, 'all_titles', 0, 1)))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a company a Member removed does');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1107, 'all_titles', 0, 1)))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a company a Member excluded does');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1108, 'all_titles', 0, 1)))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'the client itself does');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1109, 'all_titles', 0, 1)))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a company the stage rule dropped does');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1110, 'all_titles', 0, 1)))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a company another rule dropped does');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1111, 'all_titles', 0, 1)))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a company that was not found does');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1109, 'all_titles', 0, 1, 'not_sent')))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a refused query that names such a company is refused as well: no row names it');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1101, 'all_titles', 0, 1)))),
  'planned:-:1:0:-:0:1:3', 'while a company that can be searched is accepted');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 3, 1101, 'all_titles', 0, 1)),
  null, array[]::integer[]), pg_catalog.format($q$update app.autonomous_sourcing_target_companies set excluded = true,
    removed_at = now(), removed_by_member_id = %L where id = %L$q$, pg_temp.tid(11), pg_temp.tid(1101))),
  'refused:company_not_plannable:-:-:-:-:0:0', 'a removal that lands between the load and the save refuses the plan');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 1)))),
  'refused:fingerprint_duplicate:-:-:-:-:0:0', 'a fingerprint twice in a plan refuses it');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 1, 'not_sent')))),
  'refused:fingerprint_duplicate:-:-:-:-:0:0', 'a refused query and a planned search of one fingerprint do too');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 101)))),
  'refused:fingerprint_exhausted:-:-:-:-:0:0', 'a fingerprint whose last send found 9 percent 29 days ago is refused');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 102)))),
  'planned:-:1:0:-:0:1:3', 'one that found 10 percent is accepted');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 103)))),
  'planned:-:1:0:-:0:1:3', 'and one that found 9 percent 31 days ago is');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 104)))),
  'refused:fingerprint_exhausted:-:-:-:-:0:0', 'one that returned nothing yesterday is refused');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 105)))),
  'planned:-:1:0:-:0:1:3', 'one at 40 percent two days ago is accepted by the first policy');
select is(pg_temp.save(pg_temp.tid(512), pg_temp.plan(pg_catalog.jsonb_build_array(pg_temp.sr(0, 5, 5101, 'all_titles', 0, 105)), array[5, 6])),
  'refused:fingerprint_exhausted:-:-:-:-:0:0', 'and refused by the second, which asks for 50 percent inside five days: the cycle''s pinned values decide');
select is(pg_temp.save(pg_temp.tid(512), pg_temp.plan(pg_catalog.jsonb_build_array(pg_temp.sr(0, 5, 5101, 'all_titles', 0, 101)), array[5, 6])),
  'planned:-:1:0:-:0:1:2', 'a 9 percent send 29 days ago is accepted by the second policy, whose cool-down is five days');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1101, 'title', 0, 2)))),
  'refused:pair_duplicate:-:-:-:-:0:0', 'two searches of one persona version and company refuse the plan');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1, 'not_sent'), pg_temp.sr(1, 1, 1101, 'title', 0, 2)))),
  'planned:-:1:1:-:0:2:3', 'while a refused query and a search of one pair are two rows and one search');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 2, 1102, 'all_titles', 0, 2)))),
  'planned:-:2:0:-:0:2:3', 'and two personas may search one company');

-- The search limit of 40: 41 distinct pairs, of which the persona names 44.
select is(pg_temp.save(pg_temp.tid(112),
  pg_temp.plan1((select pg_catalog.jsonb_agg(pg_temp.sr(listed.n - 1, 1, 1200 + listed.n, 'all_titles', 0, 1000 + listed.n) order by listed.n)
    from pg_catalog.generate_series(1, 41) as listed (n))),
  $q$insert into app.autonomous_sourcing_target_companies (id, role_id, name, source_group, status, provider_company_id)
      select ('00000000-0000-4000-8000-00000366' || lpad((1200 + n)::text, 4, '0'))::uuid,
        '00000000-0000-4000-8000-000003660100', 'Extra ' || n, 'recommended', 'queued', 'prov-x' || n
      from generate_series(1, 41) as n;
    insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
      select '00000000-0000-4000-8000-000003662101', '00000000-0000-4000-8000-000003660100', 'source', (3 + n)::smallint,
        ('00000000-0000-4000-8000-00000366' || lpad((1200 + n)::text, 4, '0'))::uuid
      from generate_series(1, 41) as n$q$),
  'refused:search_limit:-:-:-:-:0:0', 'forty-one searches with a limit of forty refuse the plan');
select is(pg_temp.save(pg_temp.tid(112),
  pg_temp.plan1((select pg_catalog.jsonb_agg(pg_temp.sr(listed.n - 1, 1, 1200 + listed.n, 'all_titles', 0, 1000 + listed.n) order by listed.n)
    from pg_catalog.generate_series(1, 40) as listed (n)), 'search_limit'),
  $q$insert into app.autonomous_sourcing_target_companies (id, role_id, name, source_group, status, provider_company_id)
      select ('00000000-0000-4000-8000-00000366' || lpad((1200 + n)::text, 4, '0'))::uuid,
        '00000000-0000-4000-8000-000003660100', 'Extra ' || n, 'recommended', 'queued', 'prov-x' || n
      from generate_series(1, 41) as n;
    insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
      select '00000000-0000-4000-8000-000003662101', '00000000-0000-4000-8000-000003660100', 'source', (3 + n)::smallint,
        ('00000000-0000-4000-8000-00000366' || lpad((1200 + n)::text, 4, '0'))::uuid
      from generate_series(1, 41) as n$q$),
  'planned:-:40:0:search_limit:0:40:3', 'and forty are saved with the stop that ended the plan');
select is(pg_temp.save(pg_temp.tid(512), pg_temp.plan(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 5, 5101, 'all_titles', 0, 1), pg_temp.sr(1, 5, 5102, 'all_titles', 0, 2),
    pg_temp.sr(2, 5, 5103, 'all_titles', 0, 3), pg_temp.sr(3, 6, 5104, 'all_titles', 0, 4)), array[5, 6])),
  'refused:search_limit:-:-:-:-:0:0', 'the limit is the cycle''s pinned one: three for the second policy');

-- The market: one a persona, a quarter of the plan, after the company searches.
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 2),
    pg_temp.sr(2, 1, 1103, 'all_titles', 0, 3), pg_temp.sr(3, 2, 1102, 'all_titles', 0, 4),
    pg_temp.sr(4, 1, null, 'all_titles', 0, 5), pg_temp.sr(5, 1, null, 'title', 0, 6)))),
  'refused:market_per_persona:-:-:-:-:0:0', 'two market searches of one persona with a limit of one refuse the plan');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 2),
    pg_temp.sr(2, 1, 1103, 'all_titles', 0, 3), pg_temp.sr(3, 1, null, 'all_titles', 0, 4)))),
  'planned:-:4:0:-:0:4:3', 'one market search of four is a quarter and accepted');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 2),
    pg_temp.sr(2, 1, 1103, 'all_titles', 0, 3), pg_temp.sr(3, 1, null, 'all_titles', 0, 4),
    pg_temp.sr(4, 2, null, 'all_titles', 0, 5)))),
  'refused:market_share:-:-:-:-:0:0', 'two of five is above a quarter and refused');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, null, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1101, 'all_titles', 0, 2),
    pg_temp.sr(2, 1, 1102, 'all_titles', 0, 3), pg_temp.sr(3, 1, 1103, 'all_titles', 0, 4)))),
  'refused:market_before_company:-:-:-:-:0:0', 'a market search before a company search refuses the plan');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, null, 'all_titles', 0, 2, 'not_sent'),
    pg_temp.sr(2, 1, 1102, 'all_titles', 0, 3), pg_temp.sr(3, 1, 1103, 'all_titles', 0, 4)))),
  'planned:-:3:1:-:0:4:3', 'a refused market query counts toward no limit and no order');
select is(pg_temp.save(pg_temp.tid(512), pg_temp.plan(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 5, 5101, 'all_titles', 0, 1), pg_temp.sr(1, 5, null, 'all_titles', 0, 2),
    pg_temp.sr(2, 6, null, 'all_titles', 0, 3)), array[5, 6])),
  'planned:-:3:0:-:0:3:2', 'a market share of one hundred accepts two market searches beside one company search');
select is(pg_temp.save(pg_temp.tid(611), pg_temp.plan(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 8, 6101, 'all_titles', 0, 1)), array[8])),
  'planned:-:1:0:-:0:1:1', 'a market share of zero accepts a plan with no market search');
select is(pg_temp.save(pg_temp.tid(611), pg_temp.plan(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 8, 6101, 'all_titles', 0, 1), pg_temp.sr(1, 8, null, 'all_titles', 0, 2)), array[8])),
  'refused:market_share:-:-:-:-:0:0', 'and refuses any market search');

-- The spend caps. A cycle that has spent all but 50,000 can plan one search of 47,000, not two; a
-- dispatched search of the cycle counts against it, and the Role's monthly cap decides the month.
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1))),
  pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 74950000 where id = %L$q$, pg_temp.tid(112))),
  'planned:-:1:0:-:0:1:3', 'a search that fits the cycle''s cap by a little is saved');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 2))),
  pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 74950000 where id = %L$q$, pg_temp.tid(112))),
  'refused:cycle_cap:-:-:-:-:0:0', 'two do not');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1))),
  pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 74950000 where id = %L;
    insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id, plan_rank, plan_status, company_searches_planned)
    values (%L, %L, %L, %L, 9, 'planned', 1);
    insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope,
      target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd, status, dispatched_at,
      claim_token, lease_expires_at)
    values (%L, %L, %L, %L, 90, 'company', %L, 'all_titles', 0, %L, 'in the air', 50, 47000, 'dispatched', now(),
      pg_catalog.gen_random_uuid(), now() + interval '10 minutes')$q$,
    pg_temp.tid(112), pg_temp.tid(112), pg_temp.tid(100), pg_temp.pid(1), pg_temp.vid(1),
    pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(1103), pg_temp.fp(900))),
  'refused:cycle_cap:-:-:-:-:1:1', 'a search the cycle has dispatched holds its reserve against the cap');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1))),
  pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 90000 where role_id = %L$q$, pg_temp.tid(100))),
  'planned:-:1:0:-:0:1:3', 'the Role''s own monthly cap of 90,000 holds one search');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 1, 1102, 'all_titles', 0, 2))),
  pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 90000 where role_id = %L$q$, pg_temp.tid(100))),
  'refused:monthly_cap:-:-:-:-:0:0', 'and not two');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1))),
  pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 90000 where role_id = %L;
    insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope,
      target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd, status, dispatched_at,
      claim_token, lease_expires_at)
    values (%L, %L, %L, %L, 90, 'company', %L, 'all_titles', 0, %L, 'in the air', 50, 47000, 'dispatched', now(),
      pg_catalog.gen_random_uuid(), now() + interval '10 minutes')$q$,
    pg_temp.tid(100),
    pg_temp.tid(100), pg_temp.tid(111), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(1103), pg_temp.fp(900))),
  'refused:monthly_cap:-:-:-:-:0:0', 'a search in flight in any cycle of the Role holds its reserve against the month');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1('[]'::jsonb, 'cycle_cap_reached'),
  pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 where id = %L$q$, pg_temp.tid(112))),
  'planned:-:0:0:cycle_cap_reached:0:0:3', 'a plan with no search is saved however little room is left, with its stop reason');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1, 'not_sent')), 'monthly_cap_reached'),
  pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 where id = %L$q$, pg_temp.tid(112))),
  'planned:-:0:1:monthly_cap_reached:0:1:3', 'a refused query costs and reserves nothing and is saved as not sent');

-- A persona with nothing left to search is reported.
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(
    pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1), pg_temp.sr(1, 2, 1102, 'all_titles', 0, 2)), null, array[3])),
  'planned:-:2:0:-:1:2:3', 'a persona with every pair exhausted is saved as exhausted and reported to the caller');

-- ---------------------------------------------------------------------------
-- The save door: the plan is saved once
-- ---------------------------------------------------------------------------

select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_temp.good_rows(), null, array[]::integer[]),
  null, true), 'planned:-:7:1:-:0:8:3', 'the good plan is saved: seven searches, one refused query, three personas');
select is(pg_temp.q(pg_catalog.format($q$select (cycle_row.persona_searches_planned_at is not null)::text || ':' || coalesce(cycle_row.persona_search_plan_stop, '-')
    || ':' || cycle_row.status || ':' || cycle_row.lock_version::text || ':' || cycle_row.persona_mode
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.tid(112))),
  'true:-:planning:1:role_personas', 'the cycle records the plan and stays in planning');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(persona_row.plan_rank::text || ':' || persona_row.persona_id::text || ':' || persona_row.persona_version_id::text
    || ':' || persona_row.plan_status || ':' || persona_row.company_searches_planned || ':' || persona_row.market_searches_planned
    || ':' || persona_row.queries_refused, ',' order by persona_row.plan_rank)
  from app.autonomous_sourcing_cycle_role_personas as persona_row where persona_row.cycle_id = %L$q$, pg_temp.tid(112))),
  pg_catalog.format('0:%s:%s:planned:3:1:0,1:%s:%s:planned:2:0:0,2:%s:%s:planned:1:0:1', pg_temp.pid(1), pg_temp.vid(1),
    pg_temp.pid(2), pg_temp.vid(2), pg_temp.pid(3), pg_temp.vid(3)),
  'each persona is saved with its version, its place and its counts');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(search_row.plan_ordinal::text || ':' || search_row.scope || ':' || search_row.status
    || ':' || search_row.num_results::text || ':' || search_row.reserve_micro_usd::text || ':' || coalesce(search_row.failure_reason, '-')
    || ':' || (search_row.query_text is null)::text, ',' order by search_row.plan_ordinal)
  from app.autonomous_sourcing_persona_searches as search_row where search_row.cycle_id = %L$q$, pg_temp.tid(112))),
  '0:company:planned:50:47000:-:false,1:company:planned:50:47000:-:false,2:company:planned:50:47000:-:false,3:company:planned:50:47000:-:false,'
  || '4:company:planned:50:47000:-:false,5:company:not_sent:50:0:query_refused:true,6:company:planned:50:47000:-:false,7:market:planned:50:47000:-:false',
  'each search is saved in order with the result count and reserve of the pinned policy, a refused query with no text and no reserve');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and (search_row.cost_micro_usd <> 0 or search_row.dispatched_at is not null
    or search_row.cost_reported is not null or search_row.lock_version <> 0 or search_row.role_id <> %L)$q$, pg_temp.tid(112), pg_temp.tid(100))),
  '0', 'a saved search has no cost, no dispatch time and the Role of its cycle');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1102, 'all_titles', 0, 400)))),
  'replayed:-:7:1:-:0:8:3', 'a second save of the cycle replays the stored summary and writes nothing');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan1('[]'::jsonb, 'search_limit')), 'replayed:-:7:1:-:0:8:3',
  'whatever plan it brings');
select is(pg_temp.worker_call(pg_catalog.format($q$select door.outcome from private.load_autonomous_sourcing_persona_search_plan_inputs(%L::uuid) as door$q$, pg_temp.tid(112))),
  'already_planned', 'the load door says the cycle is already planned');
select is(pg_temp.load(pg_temp.tid(112)) -> 'summary',
  '{"plannedCount": 7, "notSentCount": 1, "stopReason": null, "exhaustedPersonaIds": []}'::jsonb,
  'with the summary of what was saved');
select is(pg_temp.load(pg_temp.tid(112), pg_catalog.format($q$update app.autonomous_sourcing_cycle_role_personas set plan_status = plan_status where cycle_id = %L$q$, pg_temp.tid(999))) ->> 'outcome',
  'already_planned', 'a cycle once planned is always answered as planned');

-- ---------------------------------------------------------------------------
-- The rows after the save
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set query_text = 'changed'
  where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.tid(112))), '55000', 'the text of a saved search cannot change');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set reserve_micro_usd = 1
  where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.tid(112))), '55000', 'nor its reserve');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set fingerprint = %L
  where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.fp(999), pg_temp.tid(112))), '55000', 'nor its fingerprint');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_persona_searches
  where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.tid(112))), '55000', 'a search cannot be deleted');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'persisted', cost_reported = true,
  dispatched_at = now(), settled_at = now() where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.tid(112))), '55000',
  'a planned search cannot jump to persisted');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'planned', failure_reason = null,
  settled_at = null where cycle_id = %L and plan_ordinal = 5$q$, pg_temp.tid(112))), '55000', 'a search that was not sent never goes back to planned');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched', dispatched_at = now(), claim_token = pg_catalog.gen_random_uuid(), lease_expires_at = now() + interval '10 minutes'
  where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.tid(112))), 'ok', 'a planned search can be dispatched');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched', dispatched_at = now(), claim_token = pg_catalog.gen_random_uuid(), lease_expires_at = now() + interval '10 minutes';
  update app.autonomous_sourcing_persona_searches set status = 'planned', dispatched_at = null
  where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.tid(112))), '55000', 'and a dispatched one never goes back');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched', dispatched_at = now(), claim_token = pg_catalog.gen_random_uuid(), lease_expires_at = now() + interval '10 minutes'
  where cycle_id = %L and plan_ordinal = 0;
  update app.autonomous_sourcing_persona_searches set status = 'ambiguous', failure_reason = 'search_outcome_unknown', cost_reported = false,
    cost_micro_usd = 47000, settled_at = now(), claim_token = null, lease_expires_at = null where cycle_id = %L and plan_ordinal = 0$q$, pg_temp.tid(112), pg_temp.tid(112))), 'ok',
  'and can end ambiguous');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycle_role_personas set plan_status = 'not_reached'
  where cycle_id = %L$q$, pg_temp.tid(112))), '55000', 'a persona row of a plan cannot change');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_cycle_role_personas where cycle_id = %L$q$, pg_temp.tid(112))),
  '55000', 'nor be deleted');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'company', %L, 'title', 0, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(1104), pg_temp.fp(1))),
  'autonomous_sourcing_persona_searches_fingerprint_key', 'a fingerprint cannot appear twice in a cycle');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'company', %L, 'title', 0, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(1104), pg_temp.fp(200))),
  'ok', 'while a fingerprint of another cycle can');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'company', %L, 'title', 0, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(1101), pg_temp.fp(201))),
  'autonomous_sourcing_persona_searches_one_pair_key', 'a second sendable search of one persona version and company is refused by the key');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'company', %L, 'title', 0, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(3201), pg_temp.fp(202))),
  'autonomous_sourcing_persona_searches_target_fkey', 'a company of another Role is refused by the composite key');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'company', %L, 'title', 0, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(7), pg_temp.vid(7), pg_temp.tid(1104), pg_temp.fp(203))),
  'autonomous_sourcing_persona_searches_pin_fkey', 'a persona the cycle did not pin is refused by the composite key');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'company', %L, 'title', 0, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(300), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(1104), pg_temp.fp(204))),
  'autonomous_sourcing_persona_searches_cycle_fkey', 'and a cycle of another Role by the cycle key');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd, status, failure_reason, settled_at)
  values (%L, %L, %L, %L, 50, 'market', null, 'all_titles', 0, %L, null, 50, 0, 'not_sent', 'cycle_cap_reached', now())$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.fp(205))),
  'autonomous_sourcing_persona_searches_query_present_check', 'only a refused query has no text');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'market', %L, 'all_titles', 0, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.tid(1104), pg_temp.fp(206))),
  'autonomous_sourcing_persona_searches_scope_check', 'a market search names no company');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values (%L, %L, %L, %L, 50, 'market', null, 'all_titles', 3, %L, 'again', 50, 47000)$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.fp(207))),
  'autonomous_sourcing_persona_searches_variant_check', 'the all titles variant is index zero');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd, status, failure_reason, settled_at)
  values (%L, %L, %L, %L, 50, 'market', null, 'all_titles', 0, %L, 'again', 50, 0, 'not_sent', 'persona_gone', now())$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.fp(208))),
  'autonomous_sourcing_persona_searches_failure_reason_check', 'a reason outside the closed list is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd, status, failure_reason, settled_at)
  values (%L, %L, %L, %L, 50, 'market', null, 'all_titles', 0, %L, 'again', 50, 0, 'not_sent', 'persona_retired', now())$q$,
  pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), pg_temp.fp(209))),
  'ok', 'and persona_retired is in it');

-- ---------------------------------------------------------------------------
-- Yields, cycle columns and scope
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_search_yields (role_id, fingerprint, last_persona_search_id,
    last_sent_at, last_returned_count, last_new_count, last_new_percent) values (%L, %L, %L, now(), 100, 10, 11)$q$,
  pg_temp.tid(100), pg_temp.fp(300), pg_temp.tid(8001))), 'autonomous_sourcing_search_yields_percent_check',
  'a yield whose percent is not its counts is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_search_yields (role_id, fingerprint, last_persona_search_id,
    last_sent_at, last_returned_count, last_new_count, last_new_percent) values (%L, %L, %L, now(), 10, 11, 100)$q$,
  pg_temp.tid(100), pg_temp.fp(300), pg_temp.tid(8001))), 'autonomous_sourcing_search_yields_counts_check',
  'and more new people than returned ones');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_search_yields (role_id, fingerprint, last_persona_search_id,
    last_sent_at, last_returned_count, last_new_count, last_new_percent) values (%L, %L, %L, now(), 100, 10, 10)$q$,
  pg_temp.tid(100), pg_temp.fp(300), pg_temp.tid(8002))), 'autonomous_sourcing_search_yields_search_fkey',
  'a yield names a search of its own Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_search_yields (role_id, fingerprint, last_persona_search_id,
    last_sent_at, last_returned_count, last_new_count, last_new_percent) values (%L, %L, %L, now(), 100, 10, 10)$q$,
  pg_temp.tid(100), 'not a fingerprint', pg_temp.tid(8001))), 'autonomous_sourcing_search_yields_fingerprint_check',
  'and a fingerprint of the right form');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_search_yields (role_id, fingerprint, last_persona_search_id,
    last_sent_at, last_returned_count, last_new_count, last_new_percent) values (%L, %L, %L, now(), 200, 25, 12)$q$,
  pg_temp.tid(100), pg_temp.fp(300), pg_temp.tid(8001))), 'ok', 'a share is rounded down');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles set persona_searches_planned_at = now() where id = %L$q$, pg_temp.tid(211))),
  'autonomous_sourcing_cycles_persona_plan_mode_check', 'a per_company cycle cannot hold a persona plan');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles set persona_search_plan_stop = 'search_limit' where id = %L$q$, pg_temp.tid(611))),
  'autonomous_sourcing_cycles_persona_plan_stop_check', 'a stop reason needs a plan');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles set persona_searches_planned_at = now(), persona_search_plan_stop = 'never' where id = %L$q$, pg_temp.tid(611))),
  'autonomous_sourcing_cycles_persona_plan_stop_check', 'and one from the list');
select is(pg_temp.save(pg_temp.tid(311), pg_temp.plan(pg_catalog.jsonb_build_array(pg_temp.sr(0, 7, 3201, 'all_titles', 0, 1)), array[7])),
  'planned:-:1:0:-:0:1:1', 'another Role''s cycle is planned from its own personas and companies');
select is(pg_temp.save(pg_temp.tid(311), pg_temp.plan(pg_catalog.jsonb_build_array(pg_temp.sr(0, 1, 1101, 'all_titles', 0, 1)), array[1, 7])),
  'refused:persona_not_current:-:-:-:-:0:0', 'and refuses a persona of the first Role');
select is(pg_temp.save(pg_temp.tid(112), pg_temp.plan(pg_catalog.jsonb_build_array(pg_temp.sr(0, 7, 3201, 'all_titles', 0, 1)), array[7])),
  'replayed:-:7:1:-:0:8:3', 'a persona of another Role in the plan of a planned cycle changes nothing');

-- ---------------------------------------------------------------------------
-- What PRO-785 leaves behind: a retired persona, a later Member edit, the settle helper
-- ---------------------------------------------------------------------------

select is(pg_temp.q(pg_catalog.format($q$update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
    retired_at = now(), retired_by_member_id = %L, lock_version = lock_version + 1 where id = %L;
  select pg_catalog.count(*)::text from app.autonomous_sourcing_persona_searches where cycle_id = %L and persona_id = %L and status = 'planned'$q$,
  pg_temp.tid(11), pg_temp.pid(3), pg_temp.tid(112), pg_temp.pid(3))), '1',
  'a persona retired after the plan keeps its planned search: the plan does not change');
select is(pg_temp.q(pg_catalog.format($q$select private.not_send_autonomous_sourcing_persona_search(search_row.id, 'persona_retired')
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and search_row.persona_id = %L and search_row.status = 'planned';
  select pg_catalog.string_agg(search_row.status || ':' || coalesce(search_row.failure_reason, '-') || ':' || search_row.cost_micro_usd::text
    || ':' || (search_row.settled_at is not null)::text || ':' || search_row.lock_version::text || ':' || search_row.reserve_micro_usd::text, ',' order by search_row.plan_ordinal)
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and search_row.persona_id = %L$q$, pg_temp.tid(112), pg_temp.pid(3), pg_temp.tid(112), pg_temp.pid(3))),
  'not_sent:query_refused:0:true:0:0,not_sent:persona_retired:0:true:1:47000',
  'the settle helper puts a planned search of a retired persona on record as not sent for persona_retired at no cost, beside its refused query');
select is(pg_temp.q(pg_catalog.format($q$select private.not_send_autonomous_sourcing_persona_search(search_row.id, 'persona_retired')
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and search_row.plan_ordinal = 0;
  select search_row.status || ':' || search_row.lock_version::text from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and search_row.plan_ordinal = 0$q$, pg_temp.tid(112), pg_temp.tid(112))),
  'not_sent:1', 'and so does any planned search of a persona a Member retired');
select is(pg_temp.q(pg_catalog.format($q$select private.not_send_autonomous_sourcing_persona_search(search_row.id, 'persona_retired')
  from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and search_row.plan_ordinal = 0;
  select search_row.status || ':' || search_row.lock_version::text from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and search_row.plan_ordinal = 0$q$, pg_temp.tid(112), pg_temp.tid(112))),
  'not_sent:1', 'a search already settled is left as it is');
select is(pg_temp.q(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched', dispatched_at = now(), claim_token = pg_catalog.gen_random_uuid(), lease_expires_at = now() + interval '10 minutes'
  where cycle_id = %L and plan_ordinal = 1;
  select private.not_send_autonomous_sourcing_persona_search(search_row.id, 'persona_retired')
  from app.autonomous_sourcing_persona_searches as search_row where search_row.cycle_id = %L and search_row.plan_ordinal = 1;
  select search_row.status || ':' || coalesce(search_row.failure_reason, '-') from app.autonomous_sourcing_persona_searches as search_row
  where search_row.cycle_id = %L and search_row.plan_ordinal = 1$q$, pg_temp.tid(112), pg_temp.tid(112), pg_temp.tid(112))),
  'dispatched:-', 'and a dispatched search is not touched');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(search_row.persona_version_id::text || '@' || persona_row.persona_version_id::text, ',' order by search_row.plan_ordinal)
  from app.autonomous_sourcing_persona_searches as search_row
  join app.autonomous_sourcing_cycle_role_personas as persona_row on persona_row.cycle_id = search_row.cycle_id and persona_row.persona_id = search_row.persona_id
  where search_row.cycle_id = %L and search_row.persona_id = %L$q$, pg_temp.tid(112), pg_temp.pid(2))),
  pg_catalog.format('%s@%s,%s@%s', pg_temp.vid(2), pg_temp.vid(2), pg_temp.vid(2), pg_temp.vid(2)),
  'a search and its persona row name the version the cycle pinned');
select is(pg_temp.q(pg_catalog.format($q$insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
      schema_version, spec_json, label, rationale, created_by_member_id)
    select %L, role_id, persona_id, 2, origin, schema_version, spec_json, 'Persona 2 edited', rationale, created_by_member_id
    from app.autonomous_sourcing_role_persona_versions where id = %L;
  update app.autonomous_sourcing_role_personas set current_version_id = %L, lock_version = lock_version + 1 where id = %L;
  select (select pg_catalog.count(*) from app.autonomous_sourcing_persona_searches where cycle_id = %L and persona_version_id = %L)::text
    || ':' || (select persona_version_id::text from app.autonomous_sourcing_cycle_role_personas where cycle_id = %L and persona_id = %L)$q$,
  pg_temp.tid(9102), pg_temp.vid(2), pg_temp.tid(9102), pg_temp.pid(2), pg_temp.tid(112), pg_temp.vid(2), pg_temp.tid(112), pg_temp.pid(2))),
  '2:' || pg_temp.vid(2)::text, 'a Member''s edit of a persona after the plan leaves the cycle''s pinned version and its planned rows as they were');

-- The in-flight reserve counts a dispatched persona search and keeps what it counted before.
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$, pg_temp.tid(100))),
  '47000', 'a Role''s in-flight reserve is that of its one dispatched persona search');
select is(pg_temp.q(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'persisted', cost_reported = true, cost_micro_usd = 47000,
    settled_at = now(), claim_token = null, lease_expires_at = null, returned_count = 0,
    drop_counts_json = '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb where cycle_id = %L and plan_ordinal = 1;
  select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$, pg_temp.tid(112), pg_temp.tid(100))),
  '0', 'a persisted search holds nothing, and a planned or refused one never did');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$, pg_temp.tid(300))),
  '0', 'another Role holds nothing');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from (values ('autonomous_sourcing_company_lookups'), ('autonomous_sourcing_stage_lookups'), ('autonomous_sourcing_searches'),
    ('autonomous_sourcing_persona_searches'), ('autonomous_sourcing_cycle_personas'), ('autonomous_sourcing_judgement_batches'),
    ('autonomous_sourcing_target_list_builds'), ('autonomous_sourcing_learning_runs'), ('autonomous_sourcing_persona_runs')) as term (name)
  where pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.autonomous_sourcing_role_inflight_micro_usd(uuid)'::pg_catalog.regprocedure), term.name) > 0$q$),
  '9', 'the replaced helper keeps the eight terms it had and adds the persona searches''');
select * from finish();
rollback;
