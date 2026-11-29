-- PRO-788. A role_personas cycle's planned persona searches are sent one call each and their
-- people stored. Four worker doors claim the next search, mark it dispatched (the one door between
-- the stored query and the provider, fenced by a claim token and a lease), persist what it returned
-- and settle a call that stored nothing. The persist door drops anybody the client or an exclusion
-- covers, whom the Company asked not to contact (failing closed), who is in the pipeline, has an
-- earlier result, a conflicting identity or a redacted profile, and stores the rest as results
-- linked to the persona search and its persona version, a market find with no target company.
-- Every scenario below runs in a subtransaction that is undone, so one fixture serves them all.
begin;
select plan(154);

create temporary table run_objects (signature text primary key, runtime_role text) on commit drop;
insert into run_objects (signature, runtime_role) values
  ('private.claim_autonomous_sourcing_persona_search(uuid)', 'provena_worker'),
  ('private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text)', 'provena_worker'),
  ('private.persist_autonomous_sourcing_persona_results(uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_persona_search(uuid, text, bigint, boolean, text)', 'provena_worker'),
  ('private.autonomous_sourcing_persona_search_blocker(uuid, bigint)', null),
  ('private.interrupt_autonomous_sourcing_persona_searches(uuid, boolean)', null),
  ('private.autonomous_sourcing_persona_search_skip_reason(uuid)', null),
  ('private.autonomous_sourcing_role_blocked_employers(uuid)', null),
  ('private.autonomous_sourcing_cycle_spend(uuid)', null);
grant select on run_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from run_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  9, 'the four doors, the four new helpers and the replaced spend helper exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129175350'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from run_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the four doors run only as the worker and every helper as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join run_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[] or not proc_row.prosecdef)),
  0, 'every object is security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join run_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_cycle_spend:s,autonomous_sourcing_persona_search_blocker:s,'
  || 'autonomous_sourcing_persona_search_skip_reason:s,autonomous_sourcing_role_blocked_employers:s,'
  || 'claim_autonomous_sourcing_persona_search:v,interrupt_autonomous_sourcing_persona_searches:v,'
  || 'mark_autonomous_sourcing_persona_search_dispatched:v,persist_autonomous_sourcing_persona_results:v,'
  || 'settle_autonomous_sourcing_persona_search:v',
  'the readers are stable and the four doors and the interrupt volatile');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('claim_autonomous_sourcing_persona_search',
      'mark_autonomous_sourcing_persona_search_dispatched',
      'persist_autonomous_sourcing_persona_results', 'settle_autonomous_sourcing_persona_search')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update')),
  4, 'every door takes the Company for share, the Role for no key update and then the cycle for update');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
    and attribute_row.attnum > 22 and not attribute_row.attisdropped),
  'claim_token:uuid:false,lease_expires_at:timestamp with time zone:false,returned_count:integer:false,drop_counts_json:jsonb:false,profiles_found:integer:true',
  'the persona search table gains the lease and the result columns');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
    and attribute_row.attname in ('search_id', 'target_company_id', 'persona_search_id', 'role_persona_version_id')
    and not attribute_row.attisdropped),
  'search_id:uuid:false,target_company_id:uuid:false,persona_search_id:uuid:false,role_persona_version_id:uuid:false',
  'a result links its search and target loosely and gains the persona search and version links');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_results_cycle_fkey:f,autonomous_sourcing_results_id_person_key:u,autonomous_sourcing_results_id_role_key:u,autonomous_sourcing_results_lock_version_check:c,autonomous_sourcing_results_old_search_target_check:c,autonomous_sourcing_results_person_fkey:f,autonomous_sourcing_results_persona_search_fkey:f,autonomous_sourcing_results_persona_version_check:c,autonomous_sourcing_results_persona_version_fkey:f,autonomous_sourcing_results_pkey:p,autonomous_sourcing_results_reject_sample_check:c,autonomous_sourcing_results_role_person_key:u,autonomous_sourcing_results_search_fkey:f,autonomous_sourcing_results_search_source_check:c,autonomous_sourcing_results_shown_check:c,autonomous_sourcing_results_snapshot_fkey:f,autonomous_sourcing_results_status_check:c,autonomous_sourcing_results_target_fkey:f',
  'the results table has its named, validated constraints');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63
    and constraint_row.conname in (
      'autonomous_sourcing_persona_searches_claim_check', 'autonomous_sourcing_persona_searches_returned_check',
      'autonomous_sourcing_persona_searches_drop_counts_check', 'autonomous_sourcing_persona_searches_persisted_check',
      'autonomous_sourcing_persona_searches_profiles_found_check', 'autonomous_sourcing_persona_searches_failure_reason_check')),
  'autonomous_sourcing_persona_searches_claim_check:c,autonomous_sourcing_persona_searches_drop_counts_check:c,autonomous_sourcing_persona_searches_failure_reason_check:c,autonomous_sourcing_persona_searches_persisted_check:c,autonomous_sourcing_persona_searches_profiles_found_check:c,autonomous_sourcing_persona_searches_returned_check:c',
  'the persona search table gains six named, validated checks');
select is((select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.autonomous_sourcing_persona_searches_lease_idx'::pg_catalog.regclass),
  'CREATE INDEX autonomous_sourcing_persona_searches_lease_idx ON app.autonomous_sourcing_persona_searches USING btree (cycle_id, lease_expires_at) WHERE (status = ''dispatched''::text)',
  'a dispatched search is found by its lease');
select is((select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.autonomous_sourcing_results_persona_search_idx'::pg_catalog.regclass),
  'CREATE INDEX autonomous_sourcing_results_persona_search_idx ON app.autonomous_sourcing_results USING btree (persona_search_id) WHERE (persona_search_id IS NOT NULL)',
  'a result is found by its persona search');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 7,
  'every foreign key of the results table restricts deletes');
select is((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.autonomous_sourcing_results'::pg_catalog.regclass), true,
  'the results table keeps row-level security');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  cross join (values ('app.autonomous_sourcing_results'), ('app.autonomous_sourcing_persona_searches')) as table_row(table_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, table_row.table_name, privilege.privilege_name)),
  0, 'the runtime roles still hold no privilege on the two tables');
select is((select pg_catalog.string_agg(policy.polrelid::pg_catalog.regclass::text || ':' || policy.polname, ','
    order by policy.polrelid::pg_catalog.regclass::text collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid in ('app.autonomous_sourcing_results'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_searches'::pg_catalog.regclass)),
  'app.autonomous_sourcing_persona_searches:backup_select,app.autonomous_sourcing_results:backup_select',
  'only the backup read policy exists on the two tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      'private.claim_autonomous_sourcing_persona_search(uuid)'::pg_catalog.regprocedure,
      'private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text)'::pg_catalog.regprocedure,
      'private.persist_autonomous_sourcing_persona_results(uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb)'::pg_catalog.regprocedure,
      'private.settle_autonomous_sourcing_persona_search(uuid, text, bigint, boolean, text)'::pg_catalog.regprocedure,
      'private.autonomous_sourcing_cycle_spend(uuid)'::pg_catalog.regprocedure)
    and description_row.description like '%PRO-788%'), 5,
  'every door and the replaced helper name this change in their comment');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036701');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000367' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The id and the current version of persona n, the search of ordinal n in Role 1's cycle, a
-- fingerprint and the claim token the fixture's dispatched searches hold.
create function pg_temp.pid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n) $function$;
create function pg_temp.vid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2100 + p_n) $function$;
create function pg_temp.sid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(8000 + p_n) $function$;
create function pg_temp.fp(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.md5('fp' || p_n::text) || pg_catalog.md5('fq' || p_n::text) $function$;
create function pg_temp.tk() returns uuid language sql immutable as $function$
  select pg_temp.tid(7777) $function$;
grant execute on function pg_temp.tid(integer), pg_temp.pid(integer), pg_temp.vid(integer),
  pg_temp.sid(integer), pg_temp.fp(integer), pg_temp.tk() to public;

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
-- One scenario: the setup runs as the owner, each call (a select returning text) as the worker, the
-- last statement as the owner; the answers are joined with a bar. Nothing is kept. A call that
-- raises ends the scenario with its SQLSTATE.
create function pg_temp.scene(p_setup text, p_calls text[], p_after text default null)
returns text language plpgsql
as $function$
declare
  caller text := current_user;
  answers text[] := array[]::text[];
  call_sql text;
  one_answer text;
  joined text;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    set local role provena_worker;
    foreach call_sql in array p_calls loop
      execute call_sql into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end loop;
    set local role provena_migrator;
    if p_after is not null then
      execute p_after into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end if;
    joined := pg_catalog.array_to_string(answers, ' | ');
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
    when others then
      joined := pg_catalog.array_to_string(answers, ' | ') || ' | raised ' || sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return joined;
end
$function$;
-- Runs a statement as the owner, which returns no data.
create function pg_temp.x(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text), pg_temp.scene(text, text[], text) to public;

set local role provena_migrator;
select private.ensure_global_provider_connection_id('exa') as exa_connection_id \gset
create temporary table run_consts (exa_connection_id uuid not null) on commit drop;
insert into run_consts values (:'exa_connection_id');
grant select on run_consts to public;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036701', 'run-active@example.test', 'Active Member', 'active');
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Run Client', 'run-client', 'https://www.runclient.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'run-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- Role p_n of Company 21 with an approved Role Brain, a switch that is on and, in the role_personas
-- mode, a brief.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Run Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'run-v1-' || p_n::text, '{}'::jsonb,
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
          'title', 'Run Role ' || p_n::text),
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
      pg_catalog.md5('run-brief-' || p_n::text) || pg_catalog.md5('run-brief-x-' || p_n::text));
  end if;
end
$function$;
-- A cycle written by hand: its job run first, then the cycle.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_mode text, p_status text, p_planned boolean)
returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id)
  values (pg_temp.tid(p_role * 100 + 50 + p_number), 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_temp.tid(p_role * 100 + 10 + p_number), 'pending', 1,
    'run-cycle-' || p_role::text || '-' || p_number::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, persona_mode, brief_id,
    persona_searches_planned_at)
  values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, p_status,
    'manual', 'a5000000-0000-4000-8000-000000000001'::uuid,
    pg_temp.tid(p_role * 100 + 1), pg_temp.tid(p_role * 100 + 50 + p_number),
    case when p_status in ('completed', 'failed') then pg_catalog.now() end, p_mode,
    case when p_mode = 'role_personas' then pg_temp.tid(p_role * 100 + 71) end,
    case when p_planned then pg_catalog.now() end);
end
$function$;
-- Role 1 is the Role under test, Role 2 stays per_company, Role 3 is a second role_personas Role,
-- Role 4's cycle was never planned and Role 5's has moved on to judging.
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');
select pg_temp.mk_role(3, 'role_personas');
select pg_temp.mk_role(4, 'role_personas');
select pg_temp.mk_role(5, 'role_personas');
select pg_temp.mk_cycle(1, 1, 'role_personas', 'searching', true);
select pg_temp.mk_cycle(2, 1, 'per_company', 'searching', false);
select pg_temp.mk_cycle(3, 1, 'role_personas', 'searching', true);
select pg_temp.mk_cycle(4, 1, 'role_personas', 'searching', false);
select pg_temp.mk_cycle(5, 1, 'role_personas', 'judging', true);

-- Target companies of Role 1. 1101 to 1103 can be searched. 1104 was removed by a Member, 1105 is
-- covered by an exclusion, 1106 was dropped by the stage rule, 1107 is the client's own website and
-- 1108 is not looked up yet.
insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  status_reason, provider_company_id, excluded, removed_at, removed_by_member_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay', 'aurora.example.test', 'recommended', 'queued', null, 'prov-1101', false, null, null),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell', 'brightwell.example.test', 'recommended', 'queued', null, 'prov-1102', false, null, null),
  (pg_temp.tid(1103), pg_temp.tid(100), 'Cobalt Ledger', null, 'recommended', 'queued', null, 'prov-1103', false, null, null),
  (pg_temp.tid(1104), pg_temp.tid(100), 'Foxtrot Removed', null, 'recommended', 'queued', null, 'prov-1104', true, pg_catalog.now(), pg_temp.tid(11)),
  (pg_temp.tid(1105), pg_temp.tid(100), 'Echo Excluded', null, 'recommended', 'queued', null, 'prov-1105', false, null, null),
  (pg_temp.tid(1106), pg_temp.tid(100), 'Hotel Giant', null, 'recommended', 'dropped', 'above_client', 'prov-1106', false, null, null),
  (pg_temp.tid(1107), pg_temp.tid(100), 'Client Twin', 'runclient.example.test', 'recommended', 'queued', null, 'prov-1107', false, null, null),
  (pg_temp.tid(1108), pg_temp.tid(100), 'Juliet Unknown', null, 'recommended', 'pending_lookup', null, null, false, null, null),
  (pg_temp.tid(3101), pg_temp.tid(300), 'Role Three Company', null, 'recommended', 'queued', null, 'prov-3101', false, null, null),
  (pg_temp.tid(2101), pg_temp.tid(200), 'Per Company Target', null, 'recommended', 'queued', null, 'prov-2101', false, null, null);
insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id, source_group, reason, ordinal) values
  (pg_temp.tid(100), pg_temp.tid(1101), 'recommended', 'Strong payments team', 1),
  (pg_temp.tid(100), pg_temp.tid(1102), 'recommended', 'Fast growing payments team', 2),
  (pg_temp.tid(100), pg_temp.tid(1103), 'recommended', 'Ledger engineers', 3);
-- Two exclusions: Echo by a Member, and one a Member lifted, which no longer blocks anyone.
insert into app.autonomous_sourcing_exclusions (id, role_id, kind, origin, display_name, name_key, created_by_member_id)
values (pg_temp.tid(1501), pg_temp.tid(100), 'member_added', 'member', 'Echo Excluded',
  private.autonomous_sourcing_company_name_key('Echo Excluded'), pg_temp.tid(11));
insert into app.autonomous_sourcing_exclusions (id, role_id, kind, origin, display_name, name_key,
  created_by_member_id, lifted_at, lifted_by_member_id)
values (pg_temp.tid(1502), pg_temp.tid(100), 'member_added', 'member', 'Lifted Rivals',
  private.autonomous_sourcing_company_name_key('Lifted Rivals'), pg_temp.tid(11), pg_catalog.now(), pg_temp.tid(11));

-- A persona of a Role: its row, one human_edit version naming the source and past companies, the
-- company rows and the pointer.
create function pg_temp.mk_persona(p_n integer, p_role integer, p_sources integer[], p_past integer[])
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_personas (id, role_id)
  values (pg_temp.pid(p_n), pg_temp.tid(p_role * 100));
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  values (pg_temp.vid(p_n), pg_temp.tid(p_role * 100), pg_temp.pid(p_n), 1, 'human_edit', 2,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 2,
      'titles', pg_catalog.jsonb_build_array('Payments Engineer', 'Platform Engineer'),
      'currentEmployers', (select pg_catalog.jsonb_agg(pg_temp.tid(listed.target) order by listed.ordinality)
        from pg_catalog.unnest(p_sources) with ordinality as listed (target, ordinality)),
      'employment', 'current',
      'pastEmployers', coalesce((select pg_catalog.jsonb_agg(pg_temp.tid(listed.target) order by listed.ordinality)
        from pg_catalog.unnest(p_past) with ordinality as listed (target, ordinality)), '[]'::jsonb),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
      'minTenureMonths', 12,
      'educationLevel', 'bachelor'),
    'Persona ' || p_n::text, 'Engineers at payment companies.', pg_temp.tid(11));
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  select pg_temp.vid(p_n), pg_temp.tid(p_role * 100), 'source', (listed.ordinality - 1)::smallint, pg_temp.tid(listed.target)
  from pg_catalog.unnest(p_sources) with ordinality as listed (target, ordinality);
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  select pg_temp.vid(p_n), pg_temp.tid(p_role * 100), 'past', (listed.ordinality - 1)::smallint, pg_temp.tid(listed.target)
  from pg_catalog.unnest(p_past) with ordinality as listed (target, ordinality);
  update app.autonomous_sourcing_role_personas
  set current_version_id = pg_temp.vid(p_n), lock_version = 1 where id = pg_temp.pid(p_n);
end
$function$;
-- Persona 1 has two source companies and one past employer, persona 2 one source company, persona 3
-- is retired, and personas 4 to 8 each name a company the dispatch must refuse: removed, excluded,
-- dropped by the stage rule, the client's and not looked up. Persona 9 belongs to Role 3.
select pg_temp.mk_persona(1, 1, array[1101, 1102], array[1103]);
select pg_temp.mk_persona(2, 1, array[1101], array[]::integer[]);
select pg_temp.mk_persona(3, 1, array[1101], array[]::integer[]);
select pg_temp.mk_persona(4, 1, array[1104], array[]::integer[]);
select pg_temp.mk_persona(5, 1, array[1105], array[]::integer[]);
select pg_temp.mk_persona(6, 1, array[1106], array[]::integer[]);
select pg_temp.mk_persona(7, 1, array[1107], array[]::integer[]);
select pg_temp.mk_persona(8, 1, array[1108], array[]::integer[]);
select pg_temp.mk_persona(9, 3, array[3101], array[]::integer[]);
update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
  retired_at = pg_catalog.now(), retired_by_member_id = pg_temp.tid(11), lock_version = 2
  where id = pg_temp.pid(3);

-- The plan, written directly: the persona rows a plan serves and ten searches of Role 1's cycle in
-- plan order, each holding the reserve of a search for twenty results, and one of Role 3's.
insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
  plan_rank, plan_status, company_searches_planned, market_searches_planned) values
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(1), pg_temp.vid(1), 0, 'planned', 2, 1),
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(2), pg_temp.vid(2), 1, 'planned', 1, 0),
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(3), pg_temp.vid(3), 2, 'planned', 1, 0),
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(4), pg_temp.vid(4), 3, 'planned', 1, 0),
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(5), pg_temp.vid(5), 4, 'planned', 1, 0),
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(6), pg_temp.vid(6), 5, 'planned', 1, 0),
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(7), pg_temp.vid(7), 6, 'planned', 1, 0),
  (pg_temp.tid(111), pg_temp.tid(100), pg_temp.pid(8), pg_temp.vid(8), 7, 'planned', 1, 0),
  (pg_temp.tid(311), pg_temp.tid(300), pg_temp.pid(9), pg_temp.vid(9), 0, 'planned', 1, 0);
create function pg_temp.mk_search(p_ord integer, p_persona integer, p_target integer)
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
    num_results, reserve_micro_usd) values
    (pg_temp.sid(p_ord), pg_temp.tid(100), pg_temp.tid(111), pg_temp.pid(p_persona), pg_temp.vid(p_persona),
      p_ord, case when p_target is null then 'market' else 'company' end,
      case when p_target is null then null else pg_temp.tid(p_target) end,
      'all_titles', 0, pg_temp.fp(p_ord), 'query ' || p_ord::text, 20,
      private.autonomous_sourcing_search_reserve_micro_usd(20));
end
$function$;
select pg_temp.mk_search(0, 1, 1101);
select pg_temp.mk_search(1, 1, 1102);
select pg_temp.mk_search(2, 1, null);
select pg_temp.mk_search(3, 2, 1101);
select pg_temp.mk_search(4, 3, 1101);
select pg_temp.mk_search(5, 4, 1104);
select pg_temp.mk_search(6, 5, 1105);
select pg_temp.mk_search(7, 6, 1106);
select pg_temp.mk_search(8, 7, 1107);
select pg_temp.mk_search(9, 8, 1108);
insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
  plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
  num_results, reserve_micro_usd) values
  (pg_temp.sid(30), pg_temp.tid(300), pg_temp.tid(311), pg_temp.pid(9), pg_temp.vid(9), 0, 'company',
    pg_temp.tid(3101), 'all_titles', 0, pg_temp.fp(30), 'query 30', 20,
    private.autonomous_sourcing_search_reserve_micro_usd(20));

-- Role 2's per-company result: an old persona, an old search that persisted and the person it found.
insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id, version_number, origin,
  schema_version, persona_json, rationale, created_by_member_id, role_brain_version_id) values
  (pg_temp.tid(2301), pg_temp.tid(200), pg_temp.tid(2101), 1, 'human_edit', 1,
   pg_catalog.jsonb_build_object('schemaVersion', 1,
     'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(2101), 'providerCompanyId', 'prov-2101'),
     'employment', 'current', 'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
     'locations', pg_catalog.jsonb_build_array('London'),
     'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12), 'minTenureMonths', 12,
     'education', null, 'sourceGroup', 'mentioned', 'rationale', 'Senior engineers at payment companies.'),
   'Senior engineers at payment companies.', pg_temp.tid(11), pg_temp.tid(201));
insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id, persona_version_id,
  status, profiles_found, cost_micro_usd, dispatched_at, settled_at, query_text, num_results, cost_reported,
  returned_count, drop_counts_json) values
  (pg_temp.tid(2401), pg_temp.tid(200), pg_temp.tid(211), pg_temp.tid(2101), pg_temp.tid(2301), 'persisted', 1,
   9000, pg_catalog.now(), pg_catalog.now(), 'old query', 12, true, 1,
   '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb);
insert into app.people (id, full_name) values (pg_temp.tid(2501), 'Per Company Person');
insert into app.person_profile_snapshots (id, person_id, provider_connection_id, external_profile_id,
  profile_schema_version, full_name, evidence_scope, profile_json, content_checksum, observed_at, provider)
values (pg_temp.tid(2502), pg_temp.tid(2501), :'exa_connection_id', 'exa-per-company', 5, 'Per Company Person',
  'exa_search', '{"schemaVersion":5,"fullName":"Per Company Person"}'::jsonb, pg_catalog.repeat('a', 64),
  pg_catalog.now(), 'exa');
insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id, first_cycle_id,
  search_id, target_company_id) values
  (pg_temp.tid(2503), pg_temp.tid(200), pg_temp.tid(2501), pg_temp.tid(2502), pg_temp.tid(211),
   pg_temp.tid(2401), pg_temp.tid(2101));
reset role;

-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

-- What a search's state is: status:reason:cost:cost_reported:claimed.
create function pg_temp.sstate(p_ord integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select search_row.status || ':' || coalesce(search_row.failure_reason, '-')
    || ':' || search_row.cost_micro_usd::text || ':' || coalesce(search_row.cost_reported::text, '-')
    || ':' || (search_row.claim_token is not null)::text
    from app.autonomous_sourcing_persona_searches as search_row where search_row.id = %L$q$, pg_temp.sid(p_ord)))
$function$;
-- What the cycle holds: cost:searches:profiles.
create function pg_temp.cstate(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.cost_micro_usd::text || ':' || cycle_row.searches_count::text
    || ':' || cycle_row.profiles_found::text from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = %L$q$, p_cycle))
$function$;
-- Sets a search dispatched as the owner, holding the fixture's claim token for another ten minutes.
create function pg_temp.disp(p_ord integer, p_lease text default '10 minutes') returns text language sql as $function$
  select pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched',
    dispatched_at = pg_catalog.now() - interval '1 minute', claim_token = %L,
    lease_expires_at = pg_catalog.now() + interval %L where id = %L$q$, pg_temp.tk(), p_lease, pg_temp.sid(p_ord))
$function$;
-- Settles every planned search of Role 1's cycle but the given ordinals as not sent.
create function pg_temp.only(p_ords integer[]) returns text language sql as $function$
  select pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'not_sent',
    failure_reason = 'not_reached', settled_at = pg_catalog.now()
    where cycle_id = %L and status = 'planned' and plan_ordinal <> all (%L::integer[])$q$,
    pg_temp.tid(111), p_ords::text)
$function$;
-- The claim door as outcome:ordinal.
create function pg_temp.claim(p_cycle uuid) returns text language sql as $function$
  select claimed.outcome || ':' || coalesce(
    (pg_catalog.right(claimed.search_json ->> 'searchId', 4)::integer - 8000)::text, '-')
  from private.claim_autonomous_sourcing_persona_search(p_cycle) as claimed
$function$;
-- The mark door as outcome:token present:lease seconds:num_results.
create function pg_temp.mark(p_ord integer, p_text text default null) returns text language sql as $function$
  select marked.outcome || ':' || (marked.claim_token is not null)::text || ':'
    || coalesce(pg_catalog.round(extract(epoch from marked.lease_expires_at - pg_catalog.transaction_timestamp()))::text, '-')
    || ':' || coalesce(marked.num_results::text, '-')
  from private.mark_autonomous_sourcing_persona_search_dispatched(pg_temp.sid(p_ord),
    coalesce(p_text, 'query ' || p_ord::text)) as marked
$function$;
create function pg_temp.zero_filters() returns jsonb language sql as $function$
  select '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0}'::jsonb
$function$;
-- One normalised row of a profile whose current employer is the given provider company, matched to
-- the given target company (null for a market find).
create function pg_temp.prow(p_rank integer, p_person text, p_url text, p_employer_id text,
  p_employer_name text, p_target integer) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'providerRank', p_rank, 'providerPersonId', p_person, 'linkedinUrl', p_url,
    'firstName', null, 'lastName', null, 'fullName', 'Fixture ' || p_person, 'headline', null,
    'currentTitle', 'Payments Engineer', 'currentCompanyName', p_employer_name, 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', 'Fixture ' || p_person,
      'location', 'London',
      'currentEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'providerCompanyId', p_employer_id, 'employerName', p_employer_name, 'title', 'Payments Engineer',
        'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2022-01'),
        'endDate', null, 'location', 'London')),
      'pastEmployment', '[]'::jsonb, 'schools', '[]'::jsonb),
    'contentChecksum', pg_catalog.md5('chk' || p_person) || pg_catalog.md5('chx' || p_person),
    'matchedTargetCompanyId', case when p_target is null then null else pg_temp.tid(p_target) end)
$function$;
-- A company row: at Aurora Pay (1101) and matched to it.
create function pg_temp.crow(p_rank integer, p_person text) returns jsonb language sql as $function$
  select pg_temp.prow(p_rank, p_person, 'https://www.linkedin.com/in/' || p_person, 'prov-1101', 'Aurora Pay', 1101)
$function$;
-- A market row: at Foxtrot Payments (an employer none of the Role's targets names), matched to none.
create function pg_temp.mrow(p_rank integer, p_person text) returns jsonb language sql as $function$
  select pg_temp.prow(p_rank, p_person, 'https://www.linkedin.com/in/' || p_person, 'prov-9001', 'Foxtrot Payments', null)
$function$;
-- The persist door as outcome:persisted:suppressed:pipeline:duplicate:conflict:redacted:excluded.
create function pg_temp.persist(p_ord integer, p_rows jsonb, p_cost bigint default null,
  p_reported boolean default false, p_returned integer default null,
  p_filters jsonb default pg_temp.zero_filters(), p_token uuid default null) returns text
language sql as $function$
  select coalesce(persisted.outcome, '-') || ':' || coalesce(persisted.persisted_count::text, '-')
    || ':' || coalesce(persisted.suppressed_count::text, '-') || ':'
    || coalesce(persisted.pipeline_count::text, '-') || ':'
    || coalesce(persisted.duplicate_count::text, '-') || ':'
    || coalesce(persisted.identity_conflict_count::text, '-') || ':'
    || coalesce(persisted.redacted_profile_count::text, '-') || ':'
    || coalesce(persisted.excluded_employer_count::text, '-')
  from private.persist_autonomous_sourcing_persona_results(pg_temp.sid(p_ord), coalesce(p_token, pg_temp.tk()),
    (select consts.exa_connection_id from pg_temp.run_consts as consts), p_rows, p_cost, p_reported,
    coalesce(p_returned, pg_catalog.jsonb_array_length(p_rows)), p_filters) as persisted
$function$;
-- The settle door's outcome.
create function pg_temp.settle(p_ord integer, p_outcome text, p_cost bigint, p_reported boolean, p_reason text)
returns text language sql as $function$
  select settled.outcome from private.settle_autonomous_sourcing_persona_search(
    pg_temp.sid(p_ord), p_outcome, p_cost, p_reported, p_reason) as settled
$function$;
-- What the Role holds of people: people:identifiers:snapshots:results of Role 1 (people the doors made).
create function pg_temp.people_state() returns text language sql as $function$
  select (select pg_catalog.count(*) from app.people where full_name like 'Fixture exa-%')::text
    || ':' || (select pg_catalog.count(*) from app.person_identifiers as identifier_row
      join app.people as person_row on person_row.id = identifier_row.person_id
      where person_row.full_name like 'Fixture exa-%')::text
    || ':' || (select pg_catalog.count(*) from app.person_profile_snapshots where full_name like 'Fixture exa-%')::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_results
      where role_id = pg_temp.tid(100))::text
$function$;
grant execute on function pg_temp.sstate(integer), pg_temp.cstate(uuid), pg_temp.disp(integer, text),
  pg_temp.only(integer[]), pg_temp.claim(uuid), pg_temp.mark(integer, text), pg_temp.zero_filters(),
  pg_temp.prow(integer, text, text, text, text, integer), pg_temp.crow(integer, text),
  pg_temp.mrow(integer, text),
  pg_temp.persist(integer, jsonb, bigint, boolean, integer, jsonb, uuid),
  pg_temp.settle(integer, text, bigint, boolean, text), pg_temp.people_state() to public;

-- ---------------------------------------------------------------------------
-- Results: one search link, the version with the persona search, the target with the old search
-- ---------------------------------------------------------------------------

select pg_temp.x($q$insert into app.people (id, full_name) values
  (pg_temp.tid(2601), 'Fixture Check One'), (pg_temp.tid(2602), 'Fixture Check Two'),
  (pg_temp.tid(2603), 'Fixture Check Three'), (pg_temp.tid(2604), 'Fixture Check Four')$q$);
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, search_id, persona_search_id, role_persona_version_id, target_company_id)
  values (%L, %L, %L, %L, %L, %L, %L)$q$, pg_temp.tid(100), pg_temp.tid(2601), pg_temp.tid(111),
  pg_temp.tid(2401), pg_temp.sid(0), pg_temp.vid(1), pg_temp.tid(1101))),
  'autonomous_sourcing_results_search_source_check', 'a result linking both kinds of search is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, target_company_id) values (%L, %L, %L, %L)$q$, pg_temp.tid(100), pg_temp.tid(2601),
  pg_temp.tid(111), pg_temp.tid(1101))),
  'autonomous_sourcing_results_search_source_check', 'a result linking neither kind of search is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, search_id, target_company_id) values (%L, %L, %L, %L, null)$q$, pg_temp.tid(200),
  pg_temp.tid(2601), pg_temp.tid(211), pg_temp.tid(2401))),
  'autonomous_sourcing_results_old_search_target_check', 'a per-company result with no target company is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, persona_search_id, target_company_id) values (%L, %L, %L, %L, %L)$q$, pg_temp.tid(100),
  pg_temp.tid(2601), pg_temp.tid(111), pg_temp.sid(0), pg_temp.tid(1101))),
  'autonomous_sourcing_results_persona_version_check', 'a persona result with no persona version is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, search_id, role_persona_version_id, target_company_id) values (%L, %L, %L, %L, %L, %L)$q$,
  pg_temp.tid(200), pg_temp.tid(2601), pg_temp.tid(211), pg_temp.tid(2401), pg_temp.vid(1), pg_temp.tid(2101))),
  'autonomous_sourcing_results_persona_version_check', 'a per-company result with a persona version is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, persona_search_id, role_persona_version_id, target_company_id)
  values (%L, %L, %L, %L, %L, null)$q$, pg_temp.tid(100), pg_temp.tid(2601), pg_temp.tid(111),
  pg_temp.sid(2), pg_temp.vid(1))), 'ok', 'a market find with no target company is stored');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, persona_search_id, role_persona_version_id, target_company_id)
  values (%L, %L, %L, %L, %L, %L)$q$, pg_temp.tid(100), pg_temp.tid(2601), pg_temp.tid(111),
  pg_temp.sid(0), pg_temp.vid(1), pg_temp.tid(1101))), 'ok', 'a company find with its target is stored');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, persona_search_id, role_persona_version_id, target_company_id)
  values (%L, %L, %L, %L, %L, null)$q$, pg_temp.tid(300), pg_temp.tid(2601), pg_temp.tid(311),
  pg_temp.sid(0), pg_temp.vid(1))), 'autonomous_sourcing_results_persona_search_fkey',
  'a persona search of another Role cannot be linked');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    first_cycle_id, persona_search_id, role_persona_version_id, target_company_id)
  values (%L, %L, %L, %L, %L, null)$q$, pg_temp.tid(300), pg_temp.tid(2601), pg_temp.tid(311),
  pg_temp.sid(30), pg_temp.vid(1))), 'autonomous_sourcing_results_persona_version_fkey',
  'a persona version of another Role cannot be linked');

-- A persona search's lease columns.
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched',
  dispatched_at = pg_catalog.now() where id = %L$q$, pg_temp.sid(0))),
  'autonomous_sourcing_persona_searches_claim_check', 'a dispatched search must hold a claim token');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set
  claim_token = %L, lease_expires_at = pg_catalog.now() where id = %L$q$, pg_temp.tk(), pg_temp.sid(0))),
  'autonomous_sourcing_persona_searches_claim_check', 'a planned search cannot hold a claim token');
select is(pg_temp.trap(pg_temp.disp(0)), 'ok', 'a dispatched search with a token and a lease is stored');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched',
  dispatched_at = pg_catalog.now(), claim_token = %L where id = %L$q$, pg_temp.tk(), pg_temp.sid(0))),
  'autonomous_sourcing_persona_searches_claim_check', 'a token without a lease is refused');
select is(pg_temp.trap(pg_temp.disp(0) || $q$; update app.autonomous_sourcing_persona_searches set status = 'persisted',
  cost_reported = true, settled_at = pg_catalog.now(), claim_token = null, lease_expires_at = null
  where id = $q$ || pg_catalog.quote_literal(pg_temp.sid(0))),
  'autonomous_sourcing_persona_searches_persisted_check', 'a persisted search needs its counts');
select is(pg_temp.trap(pg_temp.disp(0) || $q$; update app.autonomous_sourcing_persona_searches set status = 'persisted',
  cost_reported = true, settled_at = pg_catalog.now(), claim_token = null, lease_expires_at = null,
  returned_count = 1, drop_counts_json = '{"quarantined":0}'::jsonb where id = $q$ || pg_catalog.quote_literal(pg_temp.sid(0))),
  'autonomous_sourcing_persona_searches_drop_counts_check', 'drop counts need every key');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set profiles_found = 1
  where id = %L$q$, pg_temp.sid(0))), 'autonomous_sourcing_persona_searches_profiles_found_check',
  'only a persisted search has found profiles');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'not_sent',
  failure_reason = 'company_dropped', settled_at = pg_catalog.now() where id = %L$q$, pg_temp.sid(0))),
  'ok', 'company_dropped is a failure reason');

-- The readers of a per-company Role return what they returned before a persona result exists.
create temporary table reader_before (name text primary key, value text) on commit drop;
grant select, insert on reader_before to public;
create function pg_temp.readers() returns text language sql as $function$
  select (select coalesce(pg_catalog.string_agg(stats.target_company_id::text || ':' || stats.decided_count::text
      || ':' || stats.approved_count::text, ',' order by stats.target_company_id), '-')
    from private.autonomous_sourcing_company_approval_stats(pg_temp.tid(200)) as stats)
  || '/' || (select coalesce(pg_catalog.string_agg(plan_row.result_id::text || ':' || plan_row.batch_index::text, ','
      order by plan_row.result_id), '-')
    from private.plan_autonomous_sourcing_judgement_batches(pg_temp.tid(211), 100000, 4) as plan_row)
$function$;
grant execute on function pg_temp.readers() to public;
insert into reader_before values ('readers', pg_temp.q('select pg_temp.readers()'));
select is((select value from reader_before where name = 'readers'), '-/' || pg_temp.tid(2503)::text || ':0',
  'Role 2''s judgement planner finds its one result and nothing else');
select is(pg_temp.scene($q$insert into app.autonomous_sourcing_results (role_id, person_id, first_cycle_id,
    persona_search_id, role_persona_version_id, target_company_id)
  values (pg_temp.tid(100), pg_temp.tid(2602), pg_temp.tid(111), pg_temp.sid(2), pg_temp.vid(1), null)$q$,
  array[]::text[], 'select pg_temp.readers()'), (select value from reader_before where name = 'readers'),
  'a market result of another Role changes nothing a per-company Role reads');

-- ---------------------------------------------------------------------------
-- Claim
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(null, array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))]),
  'claimed:0', 'the claim returns the first planned search in plan order');
select is(pg_temp.scene(null, array['select pg_temp.claim(null)']), 'invalid_request:-', 'a missing cycle id is invalid');
select is(pg_temp.scene(null, array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(9999))]),
  'not_found:-', 'an unknown cycle is not found');
select is(pg_temp.scene(null, array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(211))]),
  'not_role_personas:-', 'a per-company cycle is not for this door');
select is(pg_temp.scene(null, array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(411))]),
  'not_planned:-', 'a cycle whose plan was never saved has nothing to claim');
select is(pg_temp.scene(null, array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(511))]),
  'stale:-', 'a cycle that is not searching is stale');
select is(pg_temp.scene(pg_temp.only(array[]::integer[]), array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))]),
  'done:-', 'a cycle with no planned search left is done');

-- The payload has exactly its keys, and the criteria are the persona version's with the provider ids.
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (select pg_catalog.string_agg(key_name, ',' order by key_name collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(claimed.search_json) as key_name)
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  'criteria,numResults,queryText,reserveMicroUsd,scope,searchId,targetCompanyId', 'the claimed search has exactly its keys');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (select pg_catalog.string_agg(key_name, ',' order by key_name collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(claimed.search_json -> 'criteria') as key_name)
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  'blockedEmployers,educationLevel,employment,experienceYears,locations,minTenureMonths,pastEmployerProviderIds,pastEmployersNamed,sourceCompanies,titles',
  'and the criteria have exactly theirs');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (claimed.search_json ->> 'scope') || ':'
    || ((claimed.search_json ->> 'targetCompanyId')::uuid = %L)::text || ':' || (claimed.search_json ->> 'queryText')
    || ':' || (claimed.search_json ->> 'numResults') || ':' || (claimed.search_json ->> 'reserveMicroUsd')
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(1101), pg_temp.tid(111))]),
  'company:true:query 0:20:' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text'),
  'a company search carries its scope, target, stored text, result count and reserve');
select is(pg_temp.scene(pg_temp.only(array[2]), array[pg_catalog.format($q$select (claimed.search_json ->> 'scope') || ':'
    || coalesce(claimed.search_json ->> 'targetCompanyId', 'none')
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  'market:none', 'a market search names no company');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select claimed.search_json -> 'criteria' -> 'sourceCompanies'
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1101), 'providerCompanyId', 'prov-1101'),
    pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1102), 'providerCompanyId', 'prov-1102'))::text,
  'the source companies are the version''s, in order, with their provider ids');
select is(pg_temp.scene('update app.autonomous_sourcing_target_companies set excluded = true, removed_at = pg_catalog.now(), removed_by_member_id = pg_temp.tid(11) where id = pg_temp.tid(1102)',
  array[pg_catalog.format($q$select claimed.search_json -> 'criteria' -> 'sourceCompanies' -> 1 is null
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  'true', 'a source company a Member removed since the plan is left out of the match');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (claimed.search_json -> 'criteria' -> 'pastEmployerProviderIds')::text
    || ':' || (claimed.search_json -> 'criteria' ->> 'pastEmployersNamed')
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  '["prov-1103"]:true', 'the past employers are resolved and named');
select is(pg_temp.scene(pg_temp.only(array[3]), array[pg_catalog.format($q$select (claimed.search_json -> 'criteria' -> 'pastEmployerProviderIds')::text
    || ':' || (claimed.search_json -> 'criteria' ->> 'pastEmployersNamed')
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  '[]:false', 'a persona that names no past employer says so');
select is(pg_temp.scene('update app.autonomous_sourcing_target_companies set provider_company_id = null, status = ''pending_lookup'' where id = pg_temp.tid(1103)',
  array[pg_catalog.format($q$select (claimed.search_json -> 'criteria' -> 'pastEmployerProviderIds')::text
    || ':' || (claimed.search_json -> 'criteria' ->> 'pastEmployersNamed')
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  '[]:true', 'a past employer with no provider id is still named, so the check cannot be skipped');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (claimed.search_json -> 'criteria' -> 'blockedEmployers')::text
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('targetCompanyId', null, 'providerCompanyId', null,
      'domain', 'runclient.example.test', 'name', 'Run Client'),
    pg_catalog.jsonb_build_object('targetCompanyId', null, 'providerCompanyId', null,
      'domain', null, 'name', 'Echo Excluded'))::text,
  'the blocked employers are the client, then each active exclusion, and not a lifted one');
select is(pg_temp.scene(pg_temp.only(array[3]), array[pg_catalog.format($q$select claimed.search_json -> 'criteria' ->> 'educationLevel'
    || ':' || (claimed.search_json -> 'criteria' ->> 'minTenureMonths') || ':' || (claimed.search_json -> 'criteria' ->> 'employment')
    || ':' || (claimed.search_json -> 'criteria' -> 'experienceYears')::text
  from private.claim_autonomous_sourcing_persona_search(%L) as claimed$q$, pg_temp.tid(111))]),
  'bachelor:12:current:{"max": 8, "min": 3}', 'the spec''s own fields come through');

-- A search whose persona or company is no longer searchable is settled as not sent and passed over.
select is(pg_temp.scene(pg_temp.only(array[4, 5, 6, 7, 8, 9]), array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))],
  $q$select pg_catalog.string_agg(search_row.plan_ordinal::text || '=' || search_row.status || '/' || search_row.failure_reason
      || '/' || search_row.cost_micro_usd::text, ',' order by search_row.plan_ordinal)
    from app.autonomous_sourcing_persona_searches as search_row
    where search_row.cycle_id = pg_temp.tid(111) and search_row.plan_ordinal between 4 and 9$q$),
  'done:- | 4=not_sent/persona_retired/0,5=not_sent/target_removed/0,6=not_sent/company_excluded/0,7=not_sent/company_dropped/0,8=not_sent/company_excluded/0,9=not_sent/company_dropped/0',
  'a retired persona, a removed, an excluded, a dropped, the client''s and an unsearched company each settle at no cost with their reason');
select is(pg_temp.scene(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'not_sent',
    failure_reason = 'not_reached', settled_at = pg_catalog.now()
    where cycle_id = %L and plan_ordinal in (0, 1, 2, 3)$q$, pg_temp.tid(111)),
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))]), 'done:-',
  'the walk passes over every refused search to the end');

-- A lapsed lease: the dispatched search is settled ambiguous and charged its reserve before the claim answers.
select is(pg_temp.scene(pg_temp.disp(0, '-1 minute'), array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))],
  pg_catalog.format($q$select pg_temp.sstate(0) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111))),
  'claimed:1 | ambiguous:search_interrupted:' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text')
    || ':false:false ' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text') || ':1:0',
  'a search past its lease is settled ambiguous, charged its reserve and counted, and the next search is claimed');
select is(pg_temp.scene(pg_temp.disp(0, '5 minutes'), array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))],
  pg_catalog.format($q$select pg_temp.sstate(0) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111))),
  'claimed:1 | dispatched:-:0:-:true 0:0:0', 'a search whose lease is still live is left alone');

-- Stops: the first refused search is settled with its reason and the outcome is that reason.
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 where id = pg_temp.tid(111)$q$,
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))], 'select pg_temp.sstate(0)'),
  'cycle_cap_reached:- | not_sent:cycle_cap_reached:0:-:false', 'a reserve past the cycle cap settles the search not sent and stops');
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 - (select reserve_micro_usd from app.autonomous_sourcing_persona_searches where id = pg_temp.sid(0)) where id = pg_temp.tid(111)$q$,
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))]), 'claimed:0',
  'a reserve that brings the cycle exactly to its cap is claimed');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 1000 where role_id = pg_temp.tid(100)$q$,
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))], 'select pg_temp.sstate(0)'),
  'monthly_cap_reached:- | not_sent:monthly_cap_reached:0:-:false', 'a reserve past the monthly cap settles the search not sent and stops');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set enabled = false where role_id = pg_temp.tid(100)$q$,
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))], 'select pg_temp.sstate(0)'),
  'not_enabled:- | not_sent:not_enabled:0:-:false', 'a switch that is off stops the step');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set pause_reason = 'member_paused', paused_at = pg_catalog.now() where role_id = pg_temp.tid(100)$q$,
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))]), 'not_enabled:-', 'a paused Role stops the step');
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set persona_mode = persona_mode where id = pg_temp.tid(111)$q$,
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))]), 'claimed:0', 'a cycle that was not touched claims as before');
select is(pg_temp.scene($q$update app.roles set status = 'paused' where id = pg_temp.tid(100)$q$,
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))], 'select pg_temp.sstate(0)'),
  'role_inactive:- | not_sent:role_inactive:0:-:false', 'a Role that is not active stops the step');

-- A normal sourcing search active on the Role: the engine waits and nothing is written for the row.
create function pg_temp.mk_run() returns void language plpgsql as $function$
begin
  insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
  values (pg_temp.tid(2001), pg_temp.tid(100), 'Search strategy', pg_temp.tid(2002), pg_temp.tid(2002));
  insert into app.strategy_versions (id, strategy_id, version_number, source,
    role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
    change_reason, created_by_member_id) values (pg_temp.tid(2002),
    pg_temp.tid(2001), 1, 'human_edit', pg_temp.tid(101),
    '{"filters":[],"ranking":[],"sort":"stable"}', 'No filters', 'No ranking criteria',
    'PRO-788 synthetic', pg_temp.tid(11));
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id) values
    (pg_temp.tid(2003), 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
     pg_temp.tid(2004), 'pending', 1, 'run-wait-job', '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
    strategy_version_id, role_brain_version_id, requested_batch_size, status,
    requested_by_member_id, job_run_id, correlation_id, cost_cap_micro_usd,
    query_variant_cap) values (pg_temp.tid(2004), pg_temp.tid(100),
    pg_temp.tid(2001), 1, 'exa_search', pg_temp.tid(2002), pg_temp.tid(101),
    100, 'queued', pg_temp.tid(11), pg_temp.tid(2003), pg_catalog.gen_random_uuid(),
    1000000, 5);
end
$function$;
grant execute on function pg_temp.mk_run() to public;
select is(pg_temp.scene('select pg_temp.mk_run()',
  array[pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111))], 'select pg_temp.sstate(0)'),
  'waiting:- | planned:-:0:-:false', 'a normal sourcing search in the way makes the claim wait and writes nothing');

-- The interrupt helper settles every dispatched search when the round ends, and only the lapsed ones for a claim.
select is(pg_temp.scene(pg_temp.disp(0, '5 minutes') || ';' || pg_temp.disp(1, '-1 minute'), array[]::text[],
  pg_catalog.format($q$select private.interrupt_autonomous_sourcing_persona_searches(%L, true)::text || ' ' || pg_temp.sstate(0)
    || ' ' || pg_temp.sstate(1) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111), pg_temp.tid(111))),
  '1 dispatched:-:0:-:true ambiguous:search_interrupted:17000:false:false 17000:1:0',
  'with the lapsed-only flag the interrupt settles only the search whose lease has lapsed');
select is(pg_temp.scene(pg_temp.disp(0, '5 minutes') || ';' || pg_temp.disp(1, '-1 minute'), array[]::text[],
  pg_catalog.format($q$select private.interrupt_autonomous_sourcing_persona_searches(%L, false)::text || ' ' || pg_temp.sstate(0)
    || ' ' || pg_temp.sstate(1) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111), pg_temp.tid(111))),
  '2 ambiguous:search_interrupted:17000:false:false ambiguous:search_interrupted:17000:false:false 34000:2:0',
  'without it every dispatched search of the cycle is settled ambiguous, charged its reserve and counted');

-- ---------------------------------------------------------------------------
-- Dispatch: the fence and the caps
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(null, array['select pg_temp.mark(0)'],
  $q$select pg_temp.sstate(0) || ' ' || (select (search_row.claim_token is not null and search_row.dispatched_at is not null
      and search_row.lease_expires_at > pg_catalog.now() + interval '659 seconds')::text
    from app.autonomous_sourcing_persona_searches as search_row where search_row.id = pg_temp.sid(0))$q$),
  'dispatched:true:660:20 | dispatched:-:0:-:true true',
  'the first mark moves the search to dispatched with a token that is returned, a lease of 660 seconds and its result count');
select is(pg_temp.scene(null, array['select pg_temp.mark(0)', 'select pg_temp.mark(0)']),
  'dispatched:true:660:20 | already_dispatched:false:-:-', 'a second mark answers already_dispatched and returns no token');
select is(pg_temp.scene(null, array['select pg_temp.mark(0)'],
  $q$select (select search_row.claim_token::text from app.autonomous_sourcing_persona_searches as search_row
    where search_row.id = pg_temp.sid(0)) <> pg_temp.tk()::text$q$), 'dispatched:true:660:20 | true',
  'the token is the door''s own and not one a caller chose');
select is(pg_temp.scene(null, array['select pg_temp.mark(0, ''another query'')'], 'select pg_temp.sstate(0)'),
  'invalid_request:false:-:- | planned:-:0:-:false', 'a text that is not the stored query is refused and nothing is written');
select is(pg_temp.scene(null, array['select pg_temp.mark(0, '''')'], 'select pg_temp.sstate(0)'),
  'invalid_request:false:-:- | planned:-:0:-:false', 'an empty text is refused');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (marked.outcome)
    from private.mark_autonomous_sourcing_persona_search_dispatched(%L, null) as marked$q$, pg_temp.sid(0))]),
  'invalid_request', 'a missing text is refused');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (marked.outcome)
    from private.mark_autonomous_sourcing_persona_search_dispatched(%L, pg_catalog.repeat('x', 501)) as marked$q$, pg_temp.sid(0))]),
  'invalid_request', 'a text of more than 500 characters is refused');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (marked.outcome)
    from private.mark_autonomous_sourcing_persona_search_dispatched(%L, E'query 0\nsecond line') as marked$q$, pg_temp.sid(0))]),
  'invalid_request', 'a text with a line break is refused');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (marked.outcome)
    from private.mark_autonomous_sourcing_persona_search_dispatched(null, 'query 0') as marked$q$)]),
  'invalid_request', 'a missing search id is refused');
select is(pg_temp.scene(null, array[pg_catalog.format($q$select (marked.outcome)
    from private.mark_autonomous_sourcing_persona_search_dispatched(%L, 'query 0') as marked$q$, pg_temp.tid(9999))]),
  'not_found', 'an unknown search is not found');
select is(pg_temp.scene(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'not_sent',
  failure_reason = 'not_reached', settled_at = pg_catalog.now() where id = %L$q$, pg_temp.sid(0)),
  array['select pg_temp.mark(0)']), 'already_settled:false:-:-', 'a settled search is never sent');
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set status = 'judging' where id = pg_temp.tid(111)$q$,
  array['select pg_temp.mark(0)'], 'select pg_temp.sstate(0)'),
  'stale:false:-:- | planned:-:0:-:false', 'a cycle that is no longer searching sends nothing');

-- Both caps are checked again at dispatch, under the Role's lock.
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 where id = pg_temp.tid(111)$q$,
  array['select pg_temp.mark(0)'], 'select pg_temp.sstate(0)'),
  'cycle_cap_reached:false:-:- | not_sent:cycle_cap_reached:0:-:false', 'a reserve past the cycle cap is not sent and costs nothing');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 1000 where role_id = pg_temp.tid(100)$q$,
  array['select pg_temp.mark(0)'], 'select pg_temp.sstate(0)'),
  'monthly_cap_reached:false:-:- | not_sent:monthly_cap_reached:0:-:false', 'a reserve past the monthly cap is not sent and costs nothing');
select is(pg_temp.scene(pg_temp.disp(0) || $q$; update app.autonomous_sourcing_settings set monthly_cap_micro_usd =
    2 * (select reserve_micro_usd from app.autonomous_sourcing_persona_searches where id = pg_temp.sid(1))
    where role_id = pg_temp.tid(100)$q$,
  array['select pg_temp.mark(1)']), 'dispatched:true:660:20',
  'a dispatched search holds its reserve and the next fits the monthly cap exactly');
select is(pg_temp.scene(pg_temp.disp(0) || $q$; update app.autonomous_sourcing_settings set monthly_cap_micro_usd =
    2 * (select reserve_micro_usd from app.autonomous_sourcing_persona_searches where id = pg_temp.sid(1)) - 1
    where role_id = pg_temp.tid(100)$q$,
  array['select pg_temp.mark(1)'], 'select pg_temp.sstate(1)'),
  'monthly_cap_reached:false:-:- | not_sent:monthly_cap_reached:0:-:false',
  'the reserve of a dispatched search counts against the monthly cap at the next dispatch');
select is(pg_temp.scene(pg_temp.disp(0) || $q$; update app.autonomous_sourcing_cycles set cost_micro_usd =
    75000000 - 2 * (select reserve_micro_usd from app.autonomous_sourcing_persona_searches where id = pg_temp.sid(1)) + 1
    where id = pg_temp.tid(111)$q$,
  array['select pg_temp.mark(1)']), 'cycle_cap_reached:false:-:-',
  'the reserve of a dispatched search counts against the cycle cap at the next dispatch');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set enabled = false where role_id = pg_temp.tid(100)$q$,
  array['select pg_temp.mark(0)'], 'select pg_temp.sstate(0)'),
  'not_enabled:false:-:- | not_sent:not_enabled:0:-:false', 'a switch that is off sends nothing');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set pause_reason = 'member_paused', paused_at = pg_catalog.now() where role_id = pg_temp.tid(100)$q$,
  array['select pg_temp.mark(0)']), 'not_enabled:false:-:-', 'a paused Role sends nothing');
select is(pg_temp.scene($q$update app.roles set status = 'paused' where id = pg_temp.tid(100)$q$,
  array['select pg_temp.mark(0)']), 'role_inactive:false:-:-', 'an inactive Role sends nothing');
select is(pg_temp.scene('select pg_temp.mk_run()', array['select pg_temp.mark(0)'], 'select pg_temp.sstate(0)'),
  'waiting:false:-:- | planned:-:0:-:false', 'a normal sourcing search in the way makes the dispatch wait and writes nothing');

-- The persona and the company are read again.
select is(pg_temp.scene($q$update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
    retired_at = pg_catalog.now(), retired_by_member_id = pg_temp.tid(11), lock_version = lock_version + 1
    where id = pg_temp.pid(1)$q$, array['select pg_temp.mark(0)'], 'select pg_temp.sstate(0)'),
  'persona_retired:false:-:- | not_sent:persona_retired:0:-:false', 'a persona retired since the plan is not sent');
select is(pg_temp.scene(null, array['select pg_temp.mark(5)', 'select pg_temp.mark(6)', 'select pg_temp.mark(7)',
  'select pg_temp.mark(8)', 'select pg_temp.mark(9)', 'select pg_temp.mark(4)']),
  'company_skipped:false:-:- | company_skipped:false:-:- | company_skipped:false:-:- | company_skipped:false:-:- | company_skipped:false:-:- | persona_retired:false:-:-',
  'a removed, excluded, dropped, client and unsearched company and a retired persona are each refused');
select is(pg_temp.scene(null, array['select pg_temp.mark(5)', 'select pg_temp.mark(6)', 'select pg_temp.mark(7)', 'select pg_temp.mark(8)', 'select pg_temp.mark(9)'],
  $q$select pg_catalog.string_agg(pg_temp.sstate(ordinal), ',' order by ordinal) from pg_catalog.generate_series(5, 9) as listed(ordinal)$q$),
  'company_skipped:false:-:- | company_skipped:false:-:- | company_skipped:false:-:- | company_skipped:false:-:- | company_skipped:false:-:- | not_sent:target_removed:0:-:false,not_sent:company_excluded:0:-:false,not_sent:company_dropped:0:-:false,not_sent:company_excluded:0:-:false,not_sent:company_dropped:0:-:false',
  'each refusal settles the search with its own reason at no cost');
select is(pg_temp.scene(null, array['select pg_temp.mark(2)'], 'select pg_temp.sstate(2)'),
  'dispatched:true:660:20 | dispatched:-:0:-:true', 'a market search is dispatched without a company check');
select is(pg_temp.scene(null, array['select pg_temp.mark(0)'],
  pg_catalog.format($q$select (select pg_catalog.count(*) from private.autonomous_sourcing_cycle_spend(%L))::text
    || ':' || (select calls_in_flight from private.autonomous_sourcing_cycle_spend(%L))::text$q$, pg_temp.tid(111), pg_temp.tid(111))),
  'dispatched:true:660:20 | 1:1', 'a dispatched persona search is a call in flight');

-- The doors are called by their own roles.
select is(pg_temp.scene(null, array[]::text[], $q$select pg_catalog.has_function_privilege('provena_web',
  'private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text)', 'EXECUTE')::text$q$), 'false',
  'the web runtime cannot dispatch a persona search');

-- ---------------------------------------------------------------------------
-- Persist
-- ---------------------------------------------------------------------------

-- People the matrix needs, seeded as the owner: one known person for each way the Company can have
-- asked not to contact them, and the pipeline, the conflict and the redacted profile.
create function pg_temp.seed_person(p_person integer, p_name text, p_provider_id text, p_url text)
returns void language plpgsql as $function$
begin
  insert into app.people (id, full_name) values (pg_temp.tid(p_person), p_name);
  insert into app.person_identifiers (person_id, kind, provider_connection_id, raw_value,
    normalized_value, is_primary, first_seen_at, last_seen_at) values
    (pg_temp.tid(p_person), 'provider_person_id',
      (select consts.exa_connection_id from pg_temp.run_consts as consts), p_provider_id, p_provider_id, true,
      pg_catalog.now(), pg_catalog.now()),
    (pg_temp.tid(p_person), 'linkedin_url', null, p_url, p_url, true, pg_catalog.now(), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.seed_person(integer, text, text, text) to public;
set local role provena_migrator;
select pg_temp.seed_person(2701, 'Fixture Suppressed Person', 'exa-supp-person', 'https://www.linkedin.com/in/supp-person');
select pg_temp.seed_person(2702, 'Fixture Suppressed Email', 'exa-supp-email', 'https://www.linkedin.com/in/supp-email');
select pg_temp.seed_person(2703, 'Fixture In Pipeline', 'exa-pipe', 'https://www.linkedin.com/in/in-pipeline');
select pg_temp.seed_person(2704, 'Fixture Conflict A', 'exa-conflict-a', 'https://www.linkedin.com/in/conflict-a');
select pg_temp.seed_person(2705, 'Fixture Conflict B', 'exa-conflict-b', 'https://www.linkedin.com/in/conflict-b');
select pg_temp.seed_person(2706, 'Fixture Redacted Profile', 'exa-redacted', 'https://www.linkedin.com/in/redacted-one');
insert into app.contact_methods (person_id, classification, value, normalized_value, first_seen_at, last_seen_at)
values (pg_temp.tid(2702), 'personal', 'Supp.Email+tag@Example.test', 'supp.email+tag@example.test',
  pg_catalog.now(), pg_catalog.now());
insert into app.company_suppressions (id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id) values
  (pg_temp.tid(2711), pg_temp.tid(21), pg_temp.tid(2701), 'client_dnc', 'cpl_manual', true, 'member', pg_temp.tid(11)),
  (pg_temp.tid(2712), pg_temp.tid(21), null, 'client_dnc', 'cpl_manual', true, 'member', pg_temp.tid(11)),
  (pg_temp.tid(2713), pg_temp.tid(21), null, 'client_dnc', 'cpl_manual', true, 'member', pg_temp.tid(11));
insert into app.company_suppression_identifiers (suppression_id, company_id, kind, raw_value, normalized_value) values
  (pg_temp.tid(2712), pg_temp.tid(21), 'linkedin_url', 'https://www.linkedin.com/in/url-only', 'linkedin.com/in/url-only'),
  (pg_temp.tid(2713), pg_temp.tid(21), 'email', 'supp.email@example.test', private.normalize_email('supp.email@example.test'));
insert into app.candidacies (id, role_id, person_id, current_state_event_id, surfaced_at)
values (pg_temp.tid(2721), pg_temp.tid(100), pg_temp.tid(2703), pg_temp.tid(2722), pg_catalog.now());
insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id, company_id,
  to_state, actor_kind, source_type, occurred_at)
values (pg_temp.tid(2722), pg_temp.tid(2721), 1, pg_temp.tid(100), pg_temp.tid(21), 'surfaced', 'system',
  'pgtap-persona-run', pg_catalog.now());
-- A snapshot of the redacted person that the search's identical row will find redacted.
insert into app.person_profile_snapshots (person_id, provider_connection_id, external_profile_id,
  profile_schema_version, full_name, evidence_scope, profile_json, content_checksum, observed_at,
  provider, profile_redacted_at)
values (pg_temp.tid(2706), (select consts.exa_connection_id from pg_temp.run_consts as consts),
  'exa-redacted', 5, 'Fixture Redacted Profile', 'exa_search', '{"redacted":true}'::jsonb,
  pg_catalog.md5('chk' || 'exa-redacted') || pg_catalog.md5('chx' || 'exa-redacted'), pg_catalog.now(), 'exa',
  pg_catalog.now());
reset role;

-- A company search stores its survivors as results linked to the search, the persona version and the target.
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-a1'), pg_temp.crow(2, 'exa-a2')), null, false, 5)$q$],
  $q$select pg_temp.people_state() || ' ' || pg_temp.sstate(0) || ' ' || pg_temp.cstate(pg_temp.tid(111))$q$),
  'persisted:2:0:0:0:0:0:0 | 2:4:2:2 persisted:-:' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text')
    || ':false:false ' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text') || ':1:2',
  'two survivors are stored with their people, identifiers and snapshots, and the search and cycle are settled at the reserve');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-a1')), null, false, 5)$q$],
  pg_catalog.format($q$select (select pg_catalog.string_agg(result_row.status || '/' || (result_row.search_id is null)::text
      || '/' || (result_row.persona_search_id = %L)::text || '/' || (result_row.role_persona_version_id = %L)::text
      || '/' || (result_row.target_company_id = %L)::text || '/' || (result_row.profile_snapshot_id is not null)::text
      || '/' || (result_row.first_cycle_id = %L)::text, ',')
    from app.autonomous_sourcing_results as result_row
    join app.people as person_row on person_row.id = result_row.person_id
    where person_row.full_name = 'Fixture exa-a1')$q$, pg_temp.sid(0), pg_temp.vid(1), pg_temp.tid(1101), pg_temp.tid(111))),
  'persisted:1:0:0:0:0:0:0 | awaiting_judgement/true/true/true/true/true/true',
  'a survivor is a result awaiting judgement linked to its persona search, its version, its target and a snapshot');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-a1'), pg_temp.crow(2, 'exa-a2'), pg_temp.crow(3, 'exa-a3')), 4200, true, 40,
      '{"quarantined":3,"employer":10,"excludedEmployer":1,"title":4,"location":5,"experience":6,"tenure":7,"pastEmployer":8,"education":9}'::jsonb)$q$],
  $q$select (select pg_catalog.jsonb_build_object('status', search_row.status, 'cost', search_row.cost_micro_usd,
      'reported', search_row.cost_reported, 'returned', search_row.returned_count, 'found', search_row.profiles_found,
      'counts', search_row.drop_counts_json, 'settled', search_row.settled_at is not null,
      'claim', search_row.claim_token is null and search_row.lease_expires_at is null, 'lock', search_row.lock_version)::text
    from app.autonomous_sourcing_persona_searches as search_row where search_row.id = pg_temp.sid(0))$q$),
  'persisted:3:0:0:0:0:0:1 | ' || pg_catalog.jsonb_build_object('lock', 1, 'cost', 4200, 'found', 3, 'claim', true,
    'counts', pg_catalog.jsonb_build_object('tenure', 7, 'title', 4, 'duplicate', 0, 'pipeline', 0, 'employer', 10,
      'location', 5, 'education', 9, 'suppressed', 0, 'quarantined', 3, 'experience', 6, 'pastEmployer', 8,
      'excludedEmployer', 1, 'identityConflict', 0, 'redactedProfile', 0),
    'status', 'persisted', 'settled', true, 'reported', true, 'returned', 40)::text,
  'the search keeps every count, the reported cost, how many were returned and stored, and gives up its claim');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-a1')), 4200, true, 1)$q$],
  pg_catalog.format($q$select pg_temp.cstate(%L) || ' ' || (select persona_row.found_count::text || ':' || persona_row.code_passed_count::text
    || ':' || persona_row.lock_version::text from app.autonomous_sourcing_role_personas as persona_row
    where persona_row.id = pg_temp.pid(1))$q$, pg_temp.tid(111))),
  'persisted:1:0:0:0:0:0:0 | 4200:1:1 1:1:1', 'the reported cost is charged to the cycle and the persona counts what it found without a new lock version');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-a1'), pg_temp.crow(2, 'exa-a2')), null, false, 50)$q$],
  $q$select (select persona_row.found_count::text || ':' || persona_row.code_passed_count::text
    from app.autonomous_sourcing_role_personas as persona_row where persona_row.id = pg_temp.pid(1))$q$),
  'persisted:2:0:0:0:0:0:0 | 50:2', 'the persona''s found count is what was returned and its code-passed count what was stored');

-- Market finds.
select is(pg_temp.scene(pg_temp.disp(2), array[
    $q$select pg_temp.persist(2, pg_catalog.jsonb_build_array(pg_temp.mrow(1, 'exa-m1'), pg_temp.mrow(2, 'exa-m2')))$q$],
  $q$select (select pg_catalog.string_agg((result_row.target_company_id is null)::text || '/' || (result_row.persona_search_id = pg_temp.sid(2))::text
      || '/' || (result_row.role_persona_version_id = pg_temp.vid(1))::text, ',')
    from app.autonomous_sourcing_results as result_row where result_row.persona_search_id = pg_temp.sid(2))$q$),
  'persisted:2:0:0:0:0:0:0 | true/true/true,true/true/true', 'market finds are stored with no target company');
select is(pg_temp.scene(pg_temp.disp(2), array[
    $q$select pg_temp.persist(2, pg_catalog.jsonb_build_array(pg_temp.prow(1, 'exa-m1', 'https://www.linkedin.com/in/exa-m1', 'prov-9001', 'Foxtrot Payments', 1101)))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a market row naming a target company is refused and nothing is written');
select is(pg_temp.scene(pg_temp.disp(2), array[
    $q$select pg_temp.persist(2, pg_catalog.jsonb_build_array(pg_temp.prow(1, 'exa-m1', 'https://www.linkedin.com/in/exa-m1', null, 'Foxtrot Payments', null)))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a market row whose current employer has no company id is refused and nothing is written');
select is(pg_temp.scene(pg_temp.disp(2), array[
    $q$select pg_temp.persist(2, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-m1') - 'matchedTargetCompanyId'))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a row with no matched target key is refused');

-- Company rows must name a source company of the persona version that the profile has a job at.
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.mrow(1, 'exa-c1')))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a company row naming no target company is refused and nothing is written');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-c1'),
      pg_temp.prow(2, 'exa-c2', 'https://www.linkedin.com/in/exa-c2', 'prov-1103', 'Cobalt Ledger', 1103)))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a row naming a company that is only a past employer of the version is refused, and the good row beside it is not stored');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.prow(1, 'exa-c1', 'https://www.linkedin.com/in/exa-c1', 'prov-1102', 'Brightwell', 1101)))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a row whose profile has no job at the named company is refused');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.prow(1, 'exa-c1', 'https://www.linkedin.com/in/exa-c1', 'prov-3101', 'Role Three Company', 1102)))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a row whose company is a source of the version but whose job is elsewhere is refused');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.prow(1, 'exa-c1', 'https://www.linkedin.com/in/exa-c1', 'prov-1102', 'Brightwell', 1102)))$q$],
  'select pg_temp.people_state()'), 'persisted:1:0:0:0:0:0:0 | 1:2:1:1',
  'a profile matched to another source company of the version than the one searched is stored for it');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.prow(1, 'exa-c1', 'https://www.linkedin.com/in/exa-c1', 'prov-1101', 'Aurora Pay', 1101)
      || '{"matchedTargetCompanyId":"not-a-uuid"}'::jsonb))$q$],
  'select pg_temp.people_state()'), 'invalid_request:-:-:-:-:-:-:- | 0:0:0:0', 'a matched target that is not a uuid is refused');

-- A call that may raise: the door's writes are undone with it and the answer is the SQLSTATE.
create function pg_temp.try(p_sql text) returns text language plpgsql as $function$
declare answer text;
begin
  begin
    execute p_sql into answer;
    return answer;
  exception when others then
    return 'raised ' || sqlstate;
  end;
end
$function$;
-- A company row matched to Aurora Pay (1101) whose current employer is another company.
create function pg_temp.erow(p_rank integer, p_person text, p_employer_id text, p_employer_name text)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_set(
    pg_temp.prow(p_rank, p_person, 'https://www.linkedin.com/in/' || p_person, p_employer_id, p_employer_name, 1101),
    '{profileJson,pastEmployment}',
    '[{"providerCompanyId":"prov-1101","employerName":"Aurora Pay","title":"Payments Engineer","startDate":{"precision":"month","value":"2019-01"},"endDate":{"precision":"month","value":"2021-12"}}]'::jsonb)
$function$;
grant execute on function pg_temp.try(text), pg_temp.erow(integer, text, text, text) to public;

-- Every filter drops its people and writes nothing for them.
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.prow(1, 'exa-supp-person', 'https://www.linkedin.com/in/supp-person', 'prov-1101', 'Aurora Pay', 1101)))$q$],
  'select pg_temp.people_state()'), 'persisted:0:1:0:0:0:0:0 | 0:0:0:0',
  'a person the Company suppressed by person is counted and nothing is written for them');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.prow(1, 'exa-url', 'https://www.linkedin.com/in/url-only', 'prov-1101', 'Aurora Pay', 1101)))$q$],
  'select pg_temp.people_state()'), 'persisted:0:1:0:0:0:0:0 | 0:0:0:0',
  'a profile link the Company suppressed is counted and nothing is written for it');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.prow(1, 'exa-supp-email', 'https://www.linkedin.com/in/supp-email', 'prov-1101', 'Aurora Pay', 1101)))$q$],
  'select pg_temp.people_state()'), 'persisted:0:1:0:0:0:0:0 | 0:0:0:0',
  'a person whose email the Company suppressed is counted and nothing is written for them');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.prow(1, 'exa-pipe', 'https://www.linkedin.com/in/in-pipeline', 'prov-1101', 'Aurora Pay', 1101)))$q$],
  'select pg_temp.people_state()'), 'persisted:0:0:1:0:0:0:0 | 0:0:0:0',
  'a person with a candidacy on the Role is counted as pipeline and nothing is written');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.prow(1, 'exa-conflict-a', 'https://www.linkedin.com/in/conflict-b', 'prov-1101', 'Aurora Pay', 1101)))$q$],
  'select pg_temp.people_state()'), 'persisted:0:0:0:0:1:0:0 | 0:0:0:0',
  'a provider id and a link that belong to two people are an identity conflict, counted and skipped');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.prow(1, 'exa-redacted', 'https://www.linkedin.com/in/redacted-one', 'prov-1101', 'Aurora Pay', 1101)))$q$],
  'select pg_temp.people_state()'), 'persisted:0:0:0:0:0:1:0 | 0:0:0:0',
  'a profile that was redacted is counted and gets no result');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.prow(1, 'exa-fresh-1', 'https://www.linkedin.com/in/fresh-1', 'prov-1101', 'Aurora Pay', 1101),
      pg_temp.prow(2, 'exa-supp-person', 'https://www.linkedin.com/in/supp-person', 'prov-1101', 'Aurora Pay', 1101),
      pg_temp.prow(3, 'exa-pipe', 'https://www.linkedin.com/in/in-pipeline', 'prov-1101', 'Aurora Pay', 1101),
      pg_temp.prow(4, 'exa-fresh-2', 'https://www.linkedin.com/in/fresh-2', 'prov-1101', 'Aurora Pay', 1101)), null, false, 9)$q$],
  $q$select pg_temp.people_state() || ' ' || (search_row.drop_counts_json ->> 'suppressed') || (search_row.drop_counts_json ->> 'pipeline')
    from app.autonomous_sourcing_persona_searches as search_row where search_row.id = pg_temp.sid(0)$q$),
  'persisted:2:1:1:0:0:0:0 | 2:4:2:2 11', 'a mixed chunk stores its two clear people and counts the rest');

-- A person whose current employer the client or an exclusion covers is never stored.
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.erow(1, 'exa-ex1', 'prov-1105', 'Echo Excluded')))$q$],
  'select pg_temp.people_state()'), 'persisted:0:0:0:0:0:0:1 | 0:0:0:0',
  'a person now at a company a Member excluded, found by its name, is counted and nothing is written');
select is(pg_temp.scene(
  $q$insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name, name_key, provider, provider_company_id, created_by_member_id)
    values (pg_temp.tid(100), 'member_added', 'member', 'Some Rival', private.autonomous_sourcing_company_name_key('Some Rival'), 'exa', 'prov-7777', pg_temp.tid(11));
    $q$ || pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.erow(1, 'exa-ex2', 'prov-7777', 'Renamed Rival')))$q$],
  'select pg_temp.people_state()'), 'persisted:0:0:0:0:0:0:1 | 0:0:0:0',
  'a person now at an excluded company is dropped by its provider id even under another name');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.erow(1, 'exa-ex3', 'prov-8888', 'Run Client Inc')))$q$],
  'select pg_temp.people_state()'), 'persisted:0:0:0:0:0:0:1 | 0:0:0:0',
  'a person now at the client, found by the Company''s name, is counted and nothing is written');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.erow(1, 'exa-ex4', 'prov-8889', 'Careers at Run Client Labs')))$q$],
  'select pg_temp.people_state()'), 'persisted:1:0:0:0:0:0:0 | 1:2:1:1',
  'a company whose name only contains the client''s is not the client');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.erow(1, 'exa-ex5', 'prov-8890', 'Lifted Rivals')))$q$],
  'select pg_temp.people_state()'), 'persisted:1:0:0:0:0:0:0 | 1:2:1:1',
  'an exclusion a Member lifted blocks nobody');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.erow(1, 'exa-ex6', 'prov-1105', 'Echo Excluded')), null, false, 1,
      '{"quarantined":0,"employer":0,"excludedEmployer":2,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0}'::jsonb)$q$],
  $q$select (search_row.drop_counts_json ->> 'excludedEmployer') from app.autonomous_sourcing_persona_searches as search_row
    where search_row.id = pg_temp.sid(0)$q$), 'persisted:0:0:0:0:0:0:3 | 3',
  'the step''s own excluded-employer count and the door''s are added');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.erow(1, 'exa-ex7', 'prov-8891', 'Fine Employer')))$q$],
  $q$select pg_catalog.count(*)::text from app.autonomous_sourcing_results as result_row
    join app.people as person_row on person_row.id = result_row.person_id where person_row.full_name = 'Fixture exa-ex7'$q$),
  'persisted:1:0:0:0:0:0:0 | 1', 'a person at an employer nobody excluded is stored, whichever company the search named');

-- Suppression fails closed: a row whose link cannot be read refuses the whole call.
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.try($t$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.crow(1, 'exa-ok-1'),
      pg_temp.prow(2, 'exa-bad-url', 'https://example.test/not-linkedin', 'prov-1101', 'Aurora Pay', 1101)))$t$)$q$,
    $q$select pg_temp.try($t$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.crow(1, 'exa-ok-1'),
      pg_temp.prow(2, 'exa-bad-url', 'https://www.linkedin.com/pub/legacy-path', 'prov-1101', 'Aurora Pay', 1101)))$t$)$q$],
  $q$select pg_temp.people_state() || ' ' || (select search_row.status from app.autonomous_sourcing_persona_searches as search_row where search_row.id = pg_temp.sid(0))$q$),
  'raised 22023 | raised 22023 | 0:0:0:0 dispatched',
  'a row with a link the normaliser cannot read raises, and the whole call, its good rows included, writes nothing');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.try($t$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.crow(1, 'exa-ok-1') - 'fullName'))$t$)$q$,
    $q$select pg_temp.try($t$select pg_temp.persist(0, pg_catalog.jsonb_build_array(
      pg_temp.crow(1, 'exa-ok-1') || '{"profileJson":{"schemaVersion":4}}'::jsonb))$t$)$q$],
  'select pg_temp.people_state()'), 'raised 22023 | invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'a row missing a field raises and a profile of another schema version cannot link its employer');

-- Duplicates across personas: the later search counts the person as a duplicate, the first keeps the result.
select is(pg_temp.scene(pg_temp.disp(0) || ';' || pg_temp.disp(3), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-d1')))$q$,
    $q$select pg_temp.persist(3, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-d1'), pg_temp.crow(2, 'exa-d2')))$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_results as result_row
      join app.people as person_row on person_row.id = result_row.person_id where person_row.full_name = 'Fixture exa-d1')::text
    || ':' || (select (result_row.persona_search_id = pg_temp.sid(0))::text from app.autonomous_sourcing_results as result_row
      join app.people as person_row on person_row.id = result_row.person_id where person_row.full_name = 'Fixture exa-d1')
    || ':' || pg_temp.people_state() || ' ' || pg_temp.sstate(3)$q$),
  'persisted:1:0:0:0:0:0:0 | persisted:1:0:0:1:0:0:0 | 1:true:2:4:2:2 persisted:-:' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text') || ':false:false',
  'a person found again by another persona is a duplicate on the later search and keeps one result linked to the first');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-d1'), pg_temp.crow(2, 'exa-d1')))$q$],
  'select pg_temp.people_state()'), 'persisted:1:0:0:1:0:0:0 | 1:2:1:1',
  'the same person twice in one call is stored once');

-- The fence.
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')), null, false, 1, pg_temp.zero_filters(), pg_temp.tid(9998))$q$],
  'select pg_temp.people_state() || pg_temp.sstate(0)'), 'stale:-:-:-:-:-:-:- | 0:0:0:0dispatched:-:0:-:true',
  'a persist with another token writes nothing');
select is(pg_temp.scene(pg_temp.disp(0, '-1 minute'), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')))$q$],
  'select pg_temp.people_state()'), 'lease_expired:-:-:-:-:-:-:- | 0:0:0:0', 'a persist after the lease lapsed writes nothing');
select is(pg_temp.scene(null, array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')))$q$],
  'select pg_temp.people_state()'), 'stale:-:-:-:-:-:-:- | 0:0:0:0', 'a search that was never dispatched cannot persist');
select is(pg_temp.scene(pg_temp.disp(0) || $q$; update app.autonomous_sourcing_cycles set status = 'judging' where id = pg_temp.tid(111)$q$, array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')))$q$],
  'select pg_temp.people_state()'), 'stale:-:-:-:-:-:-:- | 0:0:0:0', 'a cycle that moved on stores nothing');
select is(pg_temp.scene(null, array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')))$q$,
    $q$select pg_temp.persist(9999, '[]'::jsonb)$q$], 'select pg_temp.people_state()'),
  'stale:-:-:-:-:-:-:- | not_found:-:-:-:-:-:-:- | 0:0:0:0', 'an unknown search is not found');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-r1'), pg_temp.crow(2, 'exa-r2')), 7000, true, 2)$q$,
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-r1'), pg_temp.crow(2, 'exa-r2')), 7000, true, 2)$q$,
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(3, 'exa-r3')), 7000, true, 1, pg_temp.zero_filters(), pg_temp.tid(9998))$q$],
  'select pg_temp.people_state() || pg_temp.cstate(pg_temp.tid(111))'),
  'persisted:2:0:0:0:0:0:0 | replayed:2:0:0:0:0:0:0 | replayed:2:0:0:0:0:0:0 | 2:4:2:27000:1:2',
  'a second persist replays the stored answer, with any token, and writes and charges nothing more');
select is(pg_temp.scene(pg_temp.disp(0, '-1 minute'), array[
    pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111)),
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')))$q$],
  'select pg_temp.people_state() || pg_temp.sstate(0)'),
  'claimed:1 | already_settled:-:-:-:-:-:-:- | 0:0:0:0ambiguous:search_interrupted:'
    || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text') || ':false:false',
  'a persist after the next claim interrupted the search writes nothing');
select is(pg_temp.scene(pg_temp.disp(0), array[
    'select pg_temp.settle(0, ''failed'', null, false, ''provider_timeout'')',
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')))$q$],
  'select pg_temp.people_state()'), 'settled | already_settled:-:-:-:-:-:-:- | 0:0:0:0',
  'a persist after the search was settled as failed writes nothing');
select is(pg_temp.scene(pg_temp.disp(0) || $q$; update app.provider_connections set status = 'revoked', revoked_at = pg_catalog.now()
    where id = (select exa_connection_id from pg_temp.run_consts)$q$, array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')))$q$],
  'select pg_temp.people_state()'), 'connection_unavailable:-:-:-:-:-:-:- | 0:0:0:0', 'a revoked connection stores nothing');
select is(pg_temp.scene(pg_temp.disp(0), array[
    pg_catalog.format($q$select persisted.outcome from private.persist_autonomous_sourcing_persona_results(%L, %L, %L,
      pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-f1')), null, false, 1, pg_temp.zero_filters()) as persisted$q$,
      pg_temp.sid(0), pg_temp.tk(), pg_temp.tid(9997))],
  'select pg_temp.people_state()'), 'connection_unavailable | 0:0:0:0', 'an unknown connection stores nothing');

-- Shapes the door refuses.
select is(pg_temp.scene(pg_temp.disp(0), array[
    pg_catalog.format($q$select pg_temp.persist(0, (select pg_catalog.jsonb_agg(pg_temp.crow(n, 'exa-cap-' || n::text))
      from pg_catalog.generate_series(1, 21) as listed(n)), null, false, 21)$q$),
    $q$select pg_temp.persist(0, '[]'::jsonb, -1, true, 0)$q$,
    $q$select pg_temp.persist(0, '[]'::jsonb, 1000000001, true, 0)$q$,
    $q$select pg_temp.persist(0, '[]'::jsonb, null, true, 0)$q$,
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-r1')), null, false, 0)$q$,
    $q$select pg_temp.persist(0, '[]'::jsonb, null, false, 1001)$q$,
    $q$select pg_temp.persist(0, '[]'::jsonb, null, false, 0, '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0}'::jsonb)$q$,
    $q$select pg_temp.persist(0, '[]'::jsonb, null, false, 0, '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":0}'::jsonb)$q$,
    $q$select pg_temp.persist(0, '[]'::jsonb, null, false, 0, '{"quarantined":-1,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0}'::jsonb)$q$,
    $q$select pg_temp.persist(0, '{"not":"an array"}'::jsonb, null, false, 0)$q$],
  'select pg_temp.people_state()'),
  'invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | invalid_request:-:-:-:-:-:-:- | 0:0:0:0',
  'more rows than the search asked for, a bad cost, fewer returned than stored and bad filter counts are invalid');

-- What a persisted search leaves for the next plan: the share of the people it returned that were stored.
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-y1'), pg_temp.crow(2, 'exa-y2'), pg_temp.crow(3, 'exa-y3')), null, false, 40)$q$],
  $q$select yield_row.last_new_count::text || '/' || yield_row.last_returned_count::text || '/' || yield_row.last_new_percent::text
    || '/' || (yield_row.last_persona_search_id = pg_temp.sid(0))::text || '/' || (yield_row.fingerprint = pg_temp.fp(0))::text
    || '/' || (yield_row.last_sent_at = (select search_row.dispatched_at from app.autonomous_sourcing_persona_searches as search_row
        where search_row.id = pg_temp.sid(0)))::text
    from app.autonomous_sourcing_search_yields as yield_row where yield_row.role_id = pg_temp.tid(100)$q$),
  'persisted:3:0:0:0:0:0:0 | 3/40/7/true/true/true', 'the yield is the stored count over the returned count, rounded down, for the search''s fingerprint');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, '[]'::jsonb, null, false, 0)$q$],
  $q$select yield_row.last_new_count::text || '/' || yield_row.last_returned_count::text || '/' || yield_row.last_new_percent::text
    from app.autonomous_sourcing_search_yields as yield_row where yield_row.role_id = pg_temp.tid(100)$q$),
  'persisted:0:0:0:0:0:0:0 | 0/0/0', 'a search that returned nobody writes a yield of zero percent');
select is(pg_temp.scene(pg_temp.disp(0), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-y1'), pg_temp.crow(2, 'exa-y2'), pg_temp.crow(3, 'exa-y3')), null, false, 40)$q$,
    $q$select pg_temp.x('update app.autonomous_sourcing_cycles set status = ''completed'', completed_at = pg_catalog.now() where id = pg_temp.tid(111);
      select pg_temp.mk_cycle(1, 2, ''role_personas'', ''searching'', true)')$q$,
    $q$select pg_temp.x('insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
        plan_rank, plan_status, company_searches_planned) values (pg_temp.tid(112), pg_temp.tid(100), pg_temp.pid(1), pg_temp.vid(1), 0, ''planned'', 1);
      insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope,
        target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd, status, dispatched_at,
        claim_token, lease_expires_at) values (pg_temp.sid(40), pg_temp.tid(100), pg_temp.tid(112), pg_temp.pid(1), pg_temp.vid(1), 0,
        ''company'', pg_temp.tid(1101), ''all_titles'', 0, pg_temp.fp(0), ''query 0'', 20, 17000, ''dispatched'', pg_catalog.now(),
        pg_temp.tk(), pg_catalog.now() + interval ''10 minutes'')')$q$,
    $q$select pg_catalog.format('%s', (select persisted.outcome || ':' || persisted.persisted_count::text
      from private.persist_autonomous_sourcing_persona_results(pg_temp.sid(40), pg_temp.tk(),
        (select consts.exa_connection_id from pg_temp.run_consts as consts),
        pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-y4')), null, false, 4, pg_temp.zero_filters()) as persisted))$q$],
  $q$select yield_row.last_new_count::text || '/' || yield_row.last_returned_count::text || '/' || yield_row.last_new_percent::text
    || '/' || (yield_row.last_persona_search_id = pg_temp.sid(40))::text || '/' ||
    (select pg_catalog.count(*) from app.autonomous_sourcing_search_yields as other_row where other_row.role_id = pg_temp.tid(100))::text
    from app.autonomous_sourcing_search_yields as yield_row where yield_row.role_id = pg_temp.tid(100)$q$),
  'persisted:3:0:0:0:0:0:0 | done | done | persisted:1 | 1/4/25/true/1',
  'a later send of the same fingerprint replaces its yield, one row for each fingerprint');

-- Settle: a call that stored nothing.
select is(pg_temp.scene(pg_temp.disp(0), array[
    'select pg_temp.settle(null, ''failed'', null, false, ''provider_timeout'')',
    'select pg_temp.settle(0, ''not_sent'', null, false, ''provider_rate_limited'')',
    'select pg_temp.settle(0, ''persisted'', null, false, ''provider_timeout'')',
    'select pg_temp.settle(0, null, null, false, ''provider_timeout'')',
    'select pg_temp.settle(0, ''failed'', null, false, ''search_outcome_unknown'')',
    'select pg_temp.settle(0, ''failed'', null, false, ''search_interrupted'')',
    'select pg_temp.settle(0, ''failed'', null, false, ''query_refused'')',
    'select pg_temp.settle(0, ''failed'', null, false, null)',
    'select pg_temp.settle(0, ''ambiguous'', null, false, ''provider_timeout'')',
    'select pg_temp.settle(0, ''failed'', -1, true, ''provider_timeout'')',
    'select pg_temp.settle(0, ''failed'', 1000000001, true, ''provider_timeout'')',
    'select pg_temp.settle(0, ''failed'', null, true, ''provider_timeout'')',
    'select pg_temp.settle(0, ''failed'', 5, null, ''provider_timeout'')'],
  'select pg_temp.sstate(0)'),
  'invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | dispatched:-:0:-:true',
  'every settle refusal is invalid and leaves the search dispatched');
select is(pg_temp.scene(null, array['select pg_temp.settle(9999, ''failed'', null, false, ''provider_timeout'')']), 'not_found',
  'an unknown search is not found');
select is(pg_temp.scene(null, array['select pg_temp.settle(0, ''failed'', null, false, ''provider_timeout'')'], 'select pg_temp.sstate(0)'),
  'unchanged | planned:-:0:-:false', 'a search that was never dispatched is not settled');
select is(pg_temp.scene(pg_temp.disp(0), array['select pg_temp.settle(0, ''failed'', null, false, ''provider_timeout'')'],
  pg_catalog.format($q$select pg_temp.sstate(0) || ' ' || pg_temp.cstate(%L) || ' ' || (select pg_catalog.count(*)
    from app.autonomous_sourcing_search_yields as yield_row where yield_row.role_id = pg_temp.tid(100))::text$q$, pg_temp.tid(111))),
  'settled | failed:provider_timeout:0:false:false 0:1:0 0', 'a failed call costs nothing unless the provider reported a cost, is counted and writes no yield');
select is(pg_temp.scene(pg_temp.disp(0), array['select pg_temp.settle(0, ''failed'', 3300, true, ''provider_response_malformed'')'],
  pg_catalog.format($q$select pg_temp.sstate(0) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111))),
  'settled | failed:provider_response_malformed:3300:true:false 3300:1:0', 'a failed call that reported a cost is charged it');
select is(pg_temp.scene(pg_temp.disp(0), array['select pg_temp.settle(0, ''failed'', null, false, ''results_not_stored'')',
  'select pg_temp.settle(0, ''failed'', null, false, ''provider_timeout'')'],
  'select pg_temp.sstate(0)'),
  'settled | unchanged | failed:results_not_stored:0:false:false', 'a settled search is never settled again');
select is(pg_temp.scene(pg_temp.disp(0), array['select pg_temp.settle(0, ''ambiguous'', null, false, ''search_outcome_unknown'')'],
  pg_catalog.format($q$select pg_temp.sstate(0) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111))),
  'settled | ambiguous:search_outcome_unknown:' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text')
    || ':false:false ' || pg_temp.q('select private.autonomous_sourcing_search_reserve_micro_usd(20)::text') || ':1:0',
  'an ambiguous call is charged its reserve and counted');
select is(pg_temp.scene(pg_temp.disp(0), array['select pg_temp.settle(0, ''ambiguous'', 2500, true, ''search_outcome_unknown'')'],
  pg_catalog.format($q$select pg_temp.sstate(0) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111))),
  'settled | ambiguous:search_outcome_unknown:2500:true:false 2500:1:0', 'an ambiguous call that reported a cost is charged it');
select is(pg_temp.scene(pg_temp.disp(0, '-1 minute'), array[
    pg_catalog.format('select pg_temp.claim(%L)', pg_temp.tid(111)),
    'select pg_temp.settle(0, ''ambiguous'', null, false, ''search_outcome_unknown'')',
    'select pg_temp.settle(0, ''ambiguous'', 2500, true, ''search_outcome_unknown'')',
    'select pg_temp.settle(0, ''ambiguous'', 2500, true, ''search_outcome_unknown'')'],
  pg_catalog.format($q$select pg_temp.sstate(0) || ' ' || pg_temp.cstate(%L)$q$, pg_temp.tid(111))),
  'claimed:1 | unchanged | late_cost_recorded | unchanged | ambiguous:search_interrupted:2500:true:false 2500:1:0',
  'a cost reported late replaces the reserve of an interrupted search once, and the cycle follows');

-- The cycle's spend adds up to its cost.
select is(pg_temp.scene(pg_temp.disp(0) || ';' || pg_temp.disp(1) || ';' || pg_temp.disp(2) || ';' || pg_temp.disp(3), array[
    $q$select pg_temp.persist(0, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-s1')), null, false, 1)$q$,
    'select pg_temp.settle(1, ''failed'', null, false, ''provider_timeout'')',
    'select pg_temp.settle(2, ''ambiguous'', null, false, ''search_outcome_unknown'')',
    $q$select pg_temp.persist(3, pg_catalog.jsonb_build_array(pg_temp.crow(1, 'exa-s2')), 4000, true, 1)$q$],
  pg_catalog.format($q$select (spend_row.exa_charged = (select cycle_row.cost_micro_usd from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L))::text
      || ':' || spend_row.exa_known::text || ':' || spend_row.exa_unknown::text || ':' || spend_row.ai_charged::text
      || ':' || spend_row.calls_in_flight::text
    from private.autonomous_sourcing_cycle_spend(%L) as spend_row$q$, pg_temp.tid(111), pg_temp.tid(111))),
  'persisted:1:0:0:0:0:0:0 | settled | settled | persisted:1:0:0:0:0:0:0 | true:4000:3:0:0',
  'the two charged amounts add up to the cycle''s cost with every kind of search settled, and the unknown costs are counted');
select is(pg_temp.scene(pg_temp.disp(0) || ';' || pg_temp.disp(1), array['select pg_temp.settle(1, ''failed'', 100, true, ''provider_timeout'')'],
  pg_catalog.format($q$select spend_row.exa_charged::text || ':' || spend_row.exa_known::text || ':' || spend_row.exa_unknown::text
      || ':' || spend_row.calls_in_flight::text
    from private.autonomous_sourcing_cycle_spend(%L) as spend_row$q$, pg_temp.tid(111))),
  'settled | 100:100:0:1', 'a dispatched search is a call in flight and has no cost yet');
select is(pg_temp.scene(null, array[]::text[], pg_catalog.format($q$select (spend_row.exa_charged + spend_row.ai_charged)::text
    from private.autonomous_sourcing_cycle_spend(%L) as spend_row$q$, pg_temp.tid(211))), '9000',
  'a per-company cycle''s spend is what it was');

select * from finish();
rollback;
