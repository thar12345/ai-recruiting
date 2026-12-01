-- PRO-786. Before a role_personas round plans its searches, one worker door decides what the Role's
-- personas need: it counts each persona's results, verdicts and decisions once per person, retires a
-- persona the Members keep turning away (flagging a held one, keeping the best when every one would
-- go), marks a persona whose last round found nobody new as exhausted at its version, and decides
-- whether the persona writer must run again, asking for the run in the same transaction. The plan's
-- load door reports the exhaustion, a trigger refuses a planned search for it, and a web door returns
-- the numbers for each persona and version. Every scenario below runs in a subtransaction that is
-- undone unless it says it commits, so a few fixtures serve many attempts.
begin;
select plan(125);

create temporary table upkeep_objects (signature text primary key, runtime_role text) on commit drop;
insert into upkeep_objects (signature, runtime_role) values
  ('private.apply_autonomous_sourcing_role_persona_upkeep(uuid, uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_persona_run_feedback(uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_role_persona_stats(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)', 'provena_worker'),
  ('private.guard_autonomous_sourcing_role_persona_exhaustion()', null),
  ('private.refuse_exhausted_autonomous_sourcing_persona_search()', null),
  ('private.autonomous_sourcing_reject_reason_counts_are_valid(jsonb)', null),
  ('private.autonomous_sourcing_role_persona_version_stats(uuid)', null),
  ('private.autonomous_sourcing_role_persona_round_exhausted(text, integer, integer, integer, integer)', null),
  ('private.autonomous_sourcing_role_persona_cluster_is_new(boolean, integer, integer, integer)', null),
  ('private.autonomous_sourcing_role_persona_upkeep_trigger(text[])', null),
  ('private.autonomous_sourcing_role_persona_clusters(jsonb, integer, integer)', null),
  ('private.autonomous_sourcing_reject_reason_count_list(jsonb)', null),
  ('private.retire_low_approval_autonomous_sourcing_role_personas(uuid, jsonb, uuid)', null);
grant select on upkeep_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from upkeep_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  14, 'the three doors, the replaced load door, the two trigger functions and the nine helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129200342'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from upkeep_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the upkeep and feedback doors and the load door run only as the worker, the stats door only as the web, and every helper and trigger function as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join upkeep_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[]
      or (not proc_row.prosecdef and proc_row.provolatile <> 'i'))),
  0, 'every object is security definer with an empty search path, but the immutable checks of a value');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join upkeep_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'apply_autonomous_sourcing_role_persona_upkeep:v,autonomous_sourcing_reject_reason_count_list:i,'
  || 'autonomous_sourcing_reject_reason_counts_are_valid:i,autonomous_sourcing_role_persona_cluster_is_new:i,'
  || 'autonomous_sourcing_role_persona_clusters:i,autonomous_sourcing_role_persona_round_exhausted:i,'
  || 'autonomous_sourcing_role_persona_upkeep_trigger:i,autonomous_sourcing_role_persona_version_stats:s,'
  || 'guard_autonomous_sourcing_role_persona_exhaustion:v,load_autonomous_sourcing_persona_run_feedback:s,'
  || 'load_autonomous_sourcing_persona_search_plan_inputs:s,load_autonomous_sourcing_role_persona_stats:s,'
  || 'refuse_exhausted_autonomous_sourcing_persona_search:v,retire_low_approval_autonomous_sourcing_role_personas:v',
  'the upkeep door, the retirement and the two trigger functions are volatile, the readers stable and the rules immutable');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'apply_autonomous_sourcing_role_persona_upkeep'
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') <
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') <
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'p_cycle_id for share;')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'p_cycle_id for share;') <
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update;')),
  1, 'the upkeep door takes the Company for share, the Role for no key update, the cycle for share and then the personas for update');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('load_autonomous_sourcing_persona_run_feedback',
      'load_autonomous_sourcing_role_persona_stats', 'autonomous_sourcing_role_persona_version_stats')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') = 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update') = 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'note') = 0),
  3, 'the feedback door, the stats door and the stats helper lock nothing and never name a note');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'load_autonomous_sourcing_persona_search_plan_inputs'
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'exhausted_version_id') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') = 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update') = 0),
  1, 'the replaced load door reads the exhaustion and still locks nothing');

select has_table('app', 'autonomous_sourcing_persona_upkeeps', 'an upkeep keeps its decision');
select has_table('app', 'autonomous_sourcing_persona_upkeep_personas', 'and what became of each persona');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_upkeeps'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,role_id:uuid:true,cycle_id:uuid:true,brief_id:uuid:true,learnings_version_id:uuid:false,policy_version_id:uuid:true,decision:text:true,reasons:text[]:true,run_trigger:text:false,persona_run_id:uuid:false,run_outcome:text:false,active_before:smallint:true,active_after:smallint:true,retired_count:smallint:true,flagged_count:smallint:true,exhausted_count:smallint:true,new_uncovered_count:smallint:true,created_at:timestamp with time zone:true',
  'the upkeep table has the columns the door writes');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_persona_upkeep_personas'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'upkeep_id:uuid:true,role_id:uuid:true,persona_id:uuid:true,persona_version_id:uuid:true,action:text:true,held:boolean:true,found:integer:true,code_passed:integer:true,strong:integer:true,maybe:integer:true,no:integer:true,approved:integer:true,rejected:integer:true,sample_approved:integer:true,sample_rejected:integer:true,reject_reason_counts:jsonb:true,cluster_codes:text[]:true,cluster_total_rejects:integer:true,cluster_triggered:boolean:true,created_at:timestamp with time zone:true',
  'the persona table has the columns of the frozen feedback');
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
    and attribute_row.attname like 'exhausted%' and not attribute_row.attisdropped),
  'exhausted_version_id:uuid:false,exhausted_at:timestamp with time zone:false,exhausted_cycle_id:uuid:false',
  'a Role persona has the three exhaustion columns, all nullable');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_upkeeps'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_persona_upkeeps_brief_fkey:f,autonomous_sourcing_persona_upkeeps_counts_check:c,autonomous_sourcing_persona_upkeeps_cycle_fkey:f,autonomous_sourcing_persona_upkeeps_cycle_key:u,autonomous_sourcing_persona_upkeeps_decision_check:c,autonomous_sourcing_persona_upkeeps_id_role_key:u,autonomous_sourcing_persona_upkeeps_learnings_fkey:f,autonomous_sourcing_persona_upkeeps_link_check:c,autonomous_sourcing_persona_upkeeps_outcome_check:c,autonomous_sourcing_persona_upkeeps_pkey:p,autonomous_sourcing_persona_upkeeps_policy_fkey:f,autonomous_sourcing_persona_upkeeps_reasons_check:c,autonomous_sourcing_persona_upkeeps_role_fkey:f,autonomous_sourcing_persona_upkeeps_run_fkey:f,autonomous_sourcing_persona_upkeeps_run_key:u,autonomous_sourcing_persona_upkeeps_trigger_check:c',
  'the upkeep table has its named, validated constraints');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_persona_upkeep_personas'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_persona_upkeep_personas_action_check:c,autonomous_sourcing_persona_upkeep_personas_clusters_check:c,autonomous_sourcing_persona_upkeep_personas_counts_check:c,autonomous_sourcing_persona_upkeep_personas_held_check:c,autonomous_sourcing_persona_upkeep_personas_persona_fkey:f,autonomous_sourcing_persona_upkeep_personas_pkey:p,autonomous_sourcing_persona_upkeep_personas_reasons_check:c,autonomous_sourcing_persona_upkeep_personas_upkeep_fkey:f,autonomous_sourcing_persona_upkeep_personas_version_fkey:f',
  'the persona table has its named, validated constraints');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
    and constraint_row.conname like '%exhausted%'),
  'autonomous_sourcing_role_personas_exhausted_check:c,autonomous_sourcing_role_personas_exhausted_cycle_fkey:f,autonomous_sourcing_role_personas_exhausted_version_fkey:f',
  'the exhaustion columns have a pair check and a key to the version and the cycle, neither on the persona''s own key');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app'
    and index_row.tablename in ('autonomous_sourcing_persona_upkeeps', 'autonomous_sourcing_persona_upkeep_personas')),
  'autonomous_sourcing_persona_upkeep_personas_pkey,autonomous_sourcing_persona_upkeep_personas_version_idx,autonomous_sourcing_persona_upkeeps_cycle_key,autonomous_sourcing_persona_upkeeps_id_role_key,autonomous_sourcing_persona_upkeeps_pkey,autonomous_sourcing_persona_upkeeps_role_idx,autonomous_sourcing_persona_upkeeps_run_key',
  'the two tables have their indexes');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  where relation.oid in ('app.autonomous_sourcing_persona_upkeeps'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_upkeep_personas'::pg_catalog.regclass)
    and relation.relrowsecurity), 2, 'row-level security is on for both tables');
select is((select pg_catalog.string_agg(policy_row.polrelid::pg_catalog.regclass::text || ':' || policy_row.polname::text,
    ',' order by policy_row.polrelid::pg_catalog.regclass::text collate pg_catalog."C")
  from pg_catalog.pg_policy as policy_row
  where policy_row.polrelid in ('app.autonomous_sourcing_persona_upkeeps'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_upkeep_personas'::pg_catalog.regclass)),
  'app.autonomous_sourcing_persona_upkeep_personas:backup_select,app.autonomous_sourcing_persona_upkeeps:backup_select',
  'only the backup read policy exists on each');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid in ('app.autonomous_sourcing_persona_upkeeps'::pg_catalog.regclass,
      'app.autonomous_sourcing_persona_upkeep_personas'::pg_catalog.regclass)
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'the runtime roles hold no privilege on either table');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgname in ('autonomous_sourcing_persona_upkeeps_immutable',
      'autonomous_sourcing_persona_upkeep_personas_immutable',
      'autonomous_sourcing_role_personas_exhaustion_guard',
      'autonomous_sourcing_persona_searches_exhausted_persona')
    and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O'),
  4, 'both tables are immutable and the exhaustion guard and the persona search backstop are bound');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036801');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000368' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.pid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n)
$function$;
create function pg_temp.vid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2100 + p_n)
$function$;
create function pg_temp.sid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2200 + p_n)
$function$;
create function pg_temp.au() returns uuid language sql immutable as $function$
  select '00000000-0000-4000-8000-000000036801'::uuid
$function$;
create function pg_temp.fp(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.md5('fp' || p_n::text) || pg_catalog.md5('fq' || p_n::text)
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.pid(integer), pg_temp.vid(integer),
  pg_temp.sid(integer), pg_temp.au(), pg_temp.fp(integer) to public;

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
  (pg_temp.tid(11), pg_temp.au(), 'pu-active@example.test', 'Active Member', 'active');
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Upkeep Client', 'pu-client', 'https://www.upkeepclient.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'pu-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- A policy version with a retirement bar of 4 decisions and under 25 percent approved, so the doors'
-- own tests need a handful of decisions; the default bar of 15 and 5 percent is in the vectors.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin, cycle_cap_micro_usd,
  monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, searches_per_cycle_max,
  profiles_per_search, market_searches_per_persona, market_spend_share_max_percent,
  search_min_new_percent, search_cooldown_days, persona_retire_min_decisions,
  persona_retire_max_approval_percent) values
  (pg_temp.tid(901), 2, 'migration', 75000000, 500000000, 50, 40, 40, 50, 2, 25, 10, 30, 4, 25);

-- Role p_n of Company 21 with an approved Role Brain, a switch that is on and the brief A.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Upkeep Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'pu-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode) values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), p_mode);
  if p_mode = 'role_personas' then
    -- Brief A is 71 and brief B is 72: the same Role Brain, a different brief.
    insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
      company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
    select pg_temp.tid(p_n * 100 + 70 + variant.n), pg_temp.tid(p_n * 100), 'role_brain', approved_id,
      pg_temp.tid(51), 1, 1,
      pg_catalog.jsonb_build_object('schemaVersion', 1,
        'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(21),
          'title', 'Upkeep Role ' || p_n::text),
        'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems ' || variant.n::text)),
        'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
        'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
        'seniority', pg_catalog.jsonb_build_object(
          'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
          'texts', '[]'::jsonb),
        'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
          'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
          'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
            'fundingTotalUsd', null, 'growthBasisPoints', null))),
      pg_catalog.md5('pu-brief-' || p_n::text || variant.n::text) || pg_catalog.md5('pu-brief-x-' || p_n::text || variant.n::text)
    from (values (1), (2)) as variant (n);
  end if;
end
$function$;
-- A cycle written by hand: its job run first, then the cycle. p_policy is the number of the policy
-- version it pins, p_brief 1 or 2 the brief and p_learnings the learnings version or null.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_mode text, p_status text,
  p_policy integer default 1, p_brief integer default 1, p_learnings uuid default null)
returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id)
  values (pg_temp.tid(p_role * 100 + 50 + p_number), 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_temp.tid(p_role * 100 + 10 + p_number), 'pending', 1,
    'pu-cycle-' || p_role::text || '-' || p_number::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, learnings_version_id, role_brain_version_id, job_run_id, completed_at,
    persona_mode, brief_id)
  values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, p_status,
    'manual',
    case p_policy when 1 then 'a5000000-0000-4000-8000-000000000001'::uuid else pg_temp.tid(899 + p_policy) end,
    p_learnings, pg_temp.tid(p_role * 100 + 1), pg_temp.tid(p_role * 100 + 50 + p_number),
    case when p_status in ('completed', 'failed') then pg_catalog.now() end, p_mode,
    case when p_mode = 'role_personas' then pg_temp.tid(p_role * 100 + 70 + p_brief) end);
end
$function$;
-- A learnings version of Role p_role, numbered p_number.
create function pg_temp.mk_lessons(p_role integer, p_number integer) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
    policy_version_id, created_by_member_id, line_count)
  values (pg_temp.tid(p_role * 100 + 60 + p_number), pg_temp.tid(p_role * 100), p_number, 'human_edit',
    'a5000000-0000-4000-8000-000000000001', pg_temp.tid(11), 0);
end
$function$;
-- A completed persona run of Role p_role on its cycle 1, with the brief and lessons it read.
create function pg_temp.mk_run(p_role integer, p_brief integer, p_learnings uuid) returns void
language plpgsql as $function$
begin
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, completed_at)
  values (pg_temp.tid(p_role * 100 + 40), 'autonomous_sourcing_role_personas',
    'ac000000-0000-4000-8000-000000000001', 'openai', 'fixture-model', 'succeeded',
    'pu-ai-' || p_role::text, pg_catalog.jsonb_build_object('personaRunId', pg_temp.tid(p_role * 100 + 41)),
    pg_catalog.now());
  insert into app.autonomous_sourcing_persona_runs (id, role_id, request_key, trigger, status, cycle_id,
    brief_id, learnings_version_id, policy_version_id, result_ai_run_id, personas_written, completed_at,
    created_at)
  values (pg_temp.tid(p_role * 100 + 41), pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100 + 42),
    'first', 'completed', pg_temp.tid(p_role * 100 + 11), pg_temp.tid(p_role * 100 + 70 + p_brief),
    p_learnings, 'a5000000-0000-4000-8000-000000000001', pg_temp.tid(p_role * 100 + 40), 3,
    pg_catalog.now() - interval '1 day', pg_catalog.now() - interval '1 day');
end
$function$;
-- A persona of a Role: its row, one human_edit version naming the source companies, the source
-- rows and the pointer. p_age is how many days old it is.
create function pg_temp.mk_persona(p_n integer, p_role integer, p_sources integer[], p_age integer)
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_personas (id, role_id, created_at)
  values (pg_temp.pid(p_n), pg_temp.tid(p_role * 100), pg_catalog.now() - pg_catalog.make_interval(days => p_age));
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  values (pg_temp.vid(p_n), pg_temp.tid(p_role * 100), pg_temp.pid(p_n), 1, 'human_edit', 2,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 2,
      'titles', pg_catalog.jsonb_build_array('Payments Engineer'),
      'currentEmployers', (select pg_catalog.jsonb_agg(pg_temp.tid(listed.target) order by listed.ordinality)
        from pg_catalog.unnest(p_sources) with ordinality as listed (target, ordinality)),
      'employment', 'current',
      'pastEmployers', '[]'::jsonb,
      'locations', pg_catalog.jsonb_build_array('London'),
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
-- What the persona's version found in cycle 1 of its Role: one persisted search that returned
-- p_returned people and stored p_new of them, and the plan row that pins it.
create function pg_temp.mk_history(p_n integer, p_role integer, p_target integer, p_returned integer,
  p_new integer, p_plan_status text default 'planned') returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned)
  values (pg_temp.tid(p_role * 100 + 11), pg_temp.tid(p_role * 100), pg_temp.pid(p_n), pg_temp.vid(p_n),
    p_n - 1, p_plan_status, case when p_plan_status = 'planned' then 1 else 0 end);
  if p_plan_status = 'planned' then
    insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
      plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results,
      reserve_micro_usd, status, cost_micro_usd, cost_reported, dispatched_at, settled_at, returned_count,
      drop_counts_json, profiles_found)
    values (pg_temp.sid(p_n), pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100 + 11), pg_temp.pid(p_n),
      pg_temp.vid(p_n), p_n - 1, 'company', pg_temp.tid(p_target), 'all_titles', 0, pg_temp.fp(300 + p_n),
      'history query ' || p_n::text, 50, 47000, 'persisted', 47000, true, pg_catalog.now(), pg_catalog.now(),
      p_returned,
      '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb,
      p_new);
  end if;
end
$function$;
-- A person, its snapshot, a result of persona p_n's version found by that persona's search of cycle 1, and
-- the judgement of the judge (null for none), in the status given. A hidden result is on the reject sample.
create function pg_temp.mk_result(p_n integer, p_label text, p_verdict text default null,
  p_status text default 'queued') returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  role_ref uuid;
  cycle_ref uuid;
begin
  set local role provena_migrator;
  select version_row.role_id into role_ref from app.autonomous_sourcing_role_persona_versions as version_row
  where version_row.id = pg_temp.vid(p_n);
  select search_row.cycle_id into cycle_ref from app.autonomous_sourcing_persona_searches as search_row
  where search_row.id = pg_temp.sid(p_n);
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    profile_json, content_checksum, observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || p_label,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id, first_cycle_id,
    persona_search_id, role_persona_version_id, status, reject_sample)
  values (result_ref, role_ref, person_ref, snapshot_ref, cycle_ref, pg_temp.sid(p_n), pg_temp.vid(p_n),
    'awaiting_judgement', false);
  if p_verdict is not null then
    insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
      result_ids, attempt_count, settled_at)
    select batch_ref, role_ref, cycle_ref, coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1,
      'persisted', array[result_ref], 1, pg_catalog.now()
    from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = cycle_ref;
    perform pg_temp.mk_judgement(result_ref, batch_ref, role_ref, cycle_ref, snapshot_ref, p_verdict, 1);
  end if;
  update app.autonomous_sourcing_results as result_row set status = p_status,
    reject_sample = (p_status = 'hidden') where result_row.id = result_ref;
  execute pg_catalog.format('set local role %I', caller);
  return result_ref;
end
$function$;
-- The judge's row for a result: strong has every must-have met, no has one not met, maybe one it cannot tell.
create function pg_temp.mk_judgement(p_result uuid, p_batch uuid, p_role uuid, p_cycle uuid, p_snapshot uuid,
  p_verdict text, p_attempt integer) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id, attempt, status,
    verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason, prompt_version_id,
    role_brain_version_id, profile_snapshot_id, projection_version)
  select p_role, p_result, p_cycle, p_batch, p_attempt, 'judged', p_verdict, p_verdict,
    case p_verdict
      when 'strong' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Led card payment systems.'))
      when 'no' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
          'reading', 'not_met', 'evidence', 'Led card payment systems.'))
      else pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'cant_tell',
          'reading', 'cant_tell', 'evidence', null)) end,
    '[]'::jsonb, 'The profile fits the role as the Role Brain describes it.',
    (select prompt_row.id from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_judgement'),
    brain_row.latest_approved_version_id, p_snapshot, 1
  from app.role_brains as brain_row where brain_row.role_id = p_role;
end
$function$;
-- A Member's decision on a result through the review doors, as a Member makes it. p_supersedes is the
-- decision a changed mind replaces. The decision id comes back.
create function pg_temp.approve(p_result uuid, p_supersedes uuid default null) returns uuid
language plpgsql as $function$
declare caller text := current_user; role_ref uuid; answered record;
begin
  set local role provena_migrator;
  select result_row.role_id into role_ref from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result;
  set local role provena_web;
  select * into answered from private.approve_autonomous_sourcing_result(
    pg_temp.tid(11), pg_temp.au(), role_ref, p_result, p_supersedes, array[]::text[], null, 4200,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if answered.decision_id is null then
    raise exception 'the approval was refused: %', answered.outcome;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return answered.decision_id;
end
$function$;
create function pg_temp.reject(p_result uuid, p_picks text[], p_note text default null) returns uuid
language plpgsql as $function$
declare caller text := current_user; role_ref uuid; answered record;
begin
  set local role provena_migrator;
  select result_row.role_id into role_ref from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result;
  set local role provena_web;
  select * into answered from private.reject_autonomous_sourcing_result(
    pg_temp.tid(11), pg_temp.au(), role_ref, p_result, p_picks,
    case when pg_catalog.cardinality(p_picks) = 0 or 'other' = any (p_picks)
      then coalesce(p_note, 'A synthetic note about this person.') else p_note end,
    4200, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if answered.decision_id is null then
    raise exception 'the rejection was refused: %', answered.outcome;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return answered.decision_id;
end
$function$;
-- p_n results of persona n's version, decided: p_approved approvals then p_rejected rejections that
-- carry p_picks, each on a result the judge called strong. The sample decisions are sample rejects of
-- a hidden result the judge called no.
create function pg_temp.decide(p_n integer, p_approved integer, p_rejected integer,
  p_picks text[] default array['wrong_level']::text[], p_sample_rejected integer default 0)
returns void language plpgsql as $function$
declare step integer;
begin
  for step in 1 .. p_approved loop
    perform pg_temp.approve(pg_temp.mk_result(p_n, 'a' || step::text || pg_catalog.gen_random_uuid()::text, 'strong'));
  end loop;
  for step in 1 .. p_rejected loop
    perform pg_temp.reject(pg_temp.mk_result(p_n, 'r' || step::text || pg_catalog.gen_random_uuid()::text, 'strong'), p_picks);
  end loop;
  for step in 1 .. p_sample_rejected loop
    perform pg_temp.reject(pg_temp.mk_result(p_n, 's' || step::text || pg_catalog.gen_random_uuid()::text, 'no', 'hidden'), p_picks);
  end loop;
end
$function$;
grant execute on function pg_temp.mk_persona(integer, integer, integer[], integer),
  pg_temp.mk_history(integer, integer, integer, integer, integer, text),
  pg_temp.mk_result(integer, text, text, text),
  pg_temp.mk_judgement(uuid, uuid, uuid, uuid, uuid, text, integer),
  pg_temp.approve(uuid, uuid), pg_temp.reject(uuid, text[], text),
  pg_temp.decide(integer, integer, integer, text[], integer) to public;
-- A target company of a Role, listed with one source.
create function pg_temp.mk_target(p_id integer, p_role integer, p_name text, p_ordinal integer) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
    provider_company_id, excluded)
  values (pg_temp.tid(p_id), pg_temp.tid(p_role * 100), p_name, null, 'recommended', 'queued',
    'prov-' || p_id::text, false);
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id, source_group, reason, ordinal)
  values (pg_temp.tid(p_role * 100), pg_temp.tid(p_id), 'recommended', 'Strong payments team', p_ordinal);
end
$function$;
grant execute on function pg_temp.mk_target(integer, integer, text, integer) to public;

-- Role 1 is the Role under test: custom policy, brief A, lessons 1, a completed round (cycle 1) and an
-- open one (cycle 2), three personas that cover its four companies. Role 2 is per_company. Role 3 is
-- another role_personas Role. Role 4 has no persona and no run. Role 6 gets the committed write.
-- Roles 7 and 8 hold personas whose last round decides their exhaustion.
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');
select pg_temp.mk_role(3, 'role_personas');
select pg_temp.mk_role(4, 'role_personas');
select pg_temp.mk_role(6, 'role_personas');
select pg_temp.mk_role(7, 'role_personas');
select pg_temp.mk_role(8, 'role_personas');
select pg_temp.mk_lessons(1, 1);
select pg_temp.mk_lessons(1, 2);
select pg_temp.mk_cycle(1, 1, 'role_personas', 'completed', 2, 1, pg_temp.tid(161));
select pg_temp.mk_cycle(1, 2, 'role_personas', 'planning', 2, 1, pg_temp.tid(161));
select pg_temp.mk_cycle(2, 1, 'per_company', 'planning');
select pg_temp.mk_cycle(3, 1, 'role_personas', 'completed', 2);
select pg_temp.mk_cycle(3, 2, 'role_personas', 'planning', 2);
select pg_temp.mk_cycle(4, 1, 'role_personas', 'planning', 2);
select pg_temp.mk_cycle(6, 1, 'role_personas', 'completed', 2);
select pg_temp.mk_cycle(6, 2, 'role_personas', 'planning', 2);
select pg_temp.mk_cycle(7, 1, 'role_personas', 'completed', 2);
select pg_temp.mk_cycle(7, 2, 'role_personas', 'planning', 2);
select pg_temp.mk_cycle(8, 1, 'role_personas', 'completed', 2);
select pg_temp.mk_cycle(8, 2, 'role_personas', 'planning', 2);
select pg_temp.mk_run(1, 1, pg_temp.tid(161));
select pg_temp.mk_run(3, 1, null);
select pg_temp.mk_run(6, 1, null);
select pg_temp.mk_run(7, 1, null);
select pg_temp.mk_run(8, 1, null);

select pg_temp.mk_target(1101, 1, 'Aurora Pay', 1);
select pg_temp.mk_target(1102, 1, 'Brightwell', 2);
select pg_temp.mk_target(1103, 1, 'Cobalt Ledger', 3);
select pg_temp.mk_target(1104, 1, 'Delta Rails', 4);
select pg_temp.mk_target(3101, 3, 'Role Three Company', 1);
select pg_temp.mk_target(4101, 4, 'Role Four Company', 1);
select pg_temp.mk_target(6101, 6, 'Kilo Pay', 1);
select pg_temp.mk_target(6102, 6, 'Lima Pay', 2);
select pg_temp.mk_target(7101, 7, 'Mike Pay', 1);
select pg_temp.mk_target(8101, 8, 'November Pay', 1);

select pg_temp.mk_persona(1, 1, array[1101, 1102], 30);
select pg_temp.mk_persona(2, 1, array[1103], 20);
select pg_temp.mk_persona(3, 1, array[1104], 10);
select pg_temp.mk_history(1, 1, 1101, 20, 8);
select pg_temp.mk_history(2, 1, 1103, 10, 2);
select pg_temp.mk_history(3, 1, 1104, 5, 1);
select pg_temp.mk_persona(20, 3, array[3101], 5);
select pg_temp.mk_history(20, 3, 3101, 4, 1);
select pg_temp.mk_persona(30, 6, array[6101, 6102], 5);
select pg_temp.mk_history(30, 6, 6101, 12, 6);
reset role;
set local role provena_migrator;
-- A search of persona n's version in cycle 1 of Role p_role, in any state a closed round can leave one
-- in. p_id numbers it (its fingerprint too), p_ord is its place in the plan.
create function pg_temp.mk_search(p_id integer, p_n integer, p_role integer, p_ord integer, p_scope text,
  p_target integer, p_status text, p_returned integer default 0, p_new integer default 0) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results,
    reserve_micro_usd, status, failure_reason, cost_micro_usd, cost_reported, dispatched_at, settled_at,
    returned_count, drop_counts_json, profiles_found, claim_token, lease_expires_at)
  values (pg_temp.sid(p_id), pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100 + 11), pg_temp.pid(p_n),
    pg_temp.vid(p_n), p_ord, p_scope, case when p_scope = 'company' then pg_temp.tid(p_target) end,
    'all_titles', 0, pg_temp.fp(p_id), 'query ' || p_id::text, 50, 47000, p_status,
    case p_status when 'failed' then 'provider_timeout' end,
    case when p_status in ('persisted', 'failed') then 47000 else 0 end,
    case when p_status in ('persisted', 'failed') then p_status = 'persisted' end,
    case when p_status in ('persisted', 'failed') then pg_catalog.now() end,
    case when p_status in ('persisted', 'failed') then pg_catalog.now() end,
    case when p_status = 'persisted' then p_returned end,
    case when p_status = 'persisted' then
      '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb end,
    case when p_status = 'persisted' then p_new else 0 end, null, null);
end
$function$;
grant execute on function pg_temp.mk_search(integer, integer, integer, integer, text, integer, text, integer, integer) to public;

-- Role 7 holds seven personas whose newest round (cycle 1) ended in seven ways, Role 8 two that were
-- both found exhausted by the plan.
select pg_temp.mk_persona(40, 7, array[7101], 30);
select pg_temp.mk_persona(41, 7, array[7101], 29);
select pg_temp.mk_persona(42, 7, array[7101], 28);
select pg_temp.mk_persona(43, 7, array[7101], 27);
select pg_temp.mk_persona(44, 7, array[7101], 26);
select pg_temp.mk_persona(45, 7, array[7101], 25);
select pg_temp.mk_persona(46, 7, array[7101], 24);
select pg_temp.mk_persona(50, 8, array[8101], 30);
select pg_temp.mk_persona(51, 8, array[8101], 29);
-- 40: the plan found every pair exhausted. 46: a cap stopped the plan before it.
select pg_temp.mk_history(40, 7, 7101, 0, 0, 'exhausted');
select pg_temp.mk_history(46, 7, 7101, 0, 0, 'not_reached');
select pg_temp.mk_history(50, 8, 8101, 0, 0, 'exhausted');
select pg_temp.mk_history(51, 8, 8101, 0, 0, 'exhausted');
-- 41: two searches persisted and stored nobody new. 42: one stored three. 43: one failed. 44: one is
-- still planned. 45: one persisted and stored nobody, one is still planned.
insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
  plan_rank, plan_status, company_searches_planned, market_searches_planned) values
  (pg_temp.tid(711), pg_temp.tid(700), pg_temp.pid(41), pg_temp.vid(41), 1, 'planned', 1, 1),
  (pg_temp.tid(711), pg_temp.tid(700), pg_temp.pid(42), pg_temp.vid(42), 2, 'planned', 1, 0),
  (pg_temp.tid(711), pg_temp.tid(700), pg_temp.pid(43), pg_temp.vid(43), 3, 'planned', 1, 0),
  (pg_temp.tid(711), pg_temp.tid(700), pg_temp.pid(44), pg_temp.vid(44), 4, 'planned', 1, 0),
  (pg_temp.tid(711), pg_temp.tid(700), pg_temp.pid(45), pg_temp.vid(45), 5, 'planned', 1, 1);
select pg_temp.mk_search(141, 41, 7, 1, 'company', 7101, 'persisted', 10, 0);
select pg_temp.mk_search(142, 41, 7, 2, 'market', null, 'persisted', 8, 0);
select pg_temp.mk_search(143, 42, 7, 3, 'company', 7101, 'persisted', 10, 3);
select pg_temp.mk_search(144, 43, 7, 4, 'company', 7101, 'failed');
select pg_temp.mk_search(145, 44, 7, 5, 'company', 7101, 'planned');
select pg_temp.mk_search(146, 45, 7, 6, 'company', 7101, 'persisted', 6, 0);
select pg_temp.mk_search(147, 45, 7, 7, 'market', null, 'planned');
reset role;
-- Helpers of the test.
-- The upkeep door as outcome|decision|reasons|run outcome|retired:flagged:exhausted, then what the probe says,
-- after the setup. It is undone unless p_commit says otherwise.
create function pg_temp.upkeep(p_cycle uuid, p_setup text default null, p_probe text default null,
  p_commit boolean default false) returns text language plpgsql as $function$
declare answer text; probed text; caller text := current_user;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    set local role provena_worker;
    select door.outcome || '|' || coalesce(door.decision, '-') || '|'
      || coalesce(pg_catalog.array_to_string(door.reasons, ','), '-') || '|' || coalesce(door.run_outcome, '-')
      || '|' || coalesce(door.retired_count::text, '-') || ':' || coalesce(door.flagged_count::text, '-')
      || ':' || coalesce(door.exhausted_count::text, '-')
    into answer
    from private.apply_autonomous_sourcing_role_persona_upkeep(p_cycle, pg_catalog.gen_random_uuid()) as door;
    set local role provena_migrator;
    if p_probe is not null then
      execute p_probe into probed;
      answer := answer || '|' || coalesce(probed, '-');
    end if;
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
-- A probe: how many persona runs, job runs, outbox events, upkeeps and persona rows a Role holds, and
-- how many AI runs the writer capability has.
create function pg_temp.rows(p_role integer) returns text language sql as $function$
  select pg_catalog.format($q$select
    (select pg_catalog.count(*) from app.autonomous_sourcing_persona_runs as run_row where run_row.role_id = %1$L)::text
    || ':' || (select pg_catalog.count(*) from app.job_runs as job_row
      where job_row.job_type = 'write-autonomous-sourcing-personas-v1'
        and job_row.subject_id in (select run_row.id from app.autonomous_sourcing_persona_runs as run_row where run_row.role_id = %1$L))::text
    || ':' || (select pg_catalog.count(*) from app.outbox_events as event_row
      where event_row.aggregate_type = 'autonomous_sourcing_persona_run'
        and event_row.aggregate_id in (select run_row.id from app.autonomous_sourcing_persona_runs as run_row where run_row.role_id = %1$L))::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_persona_upkeeps as upkeep_row where upkeep_row.role_id = %1$L)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_persona_upkeep_personas as persona_row where persona_row.role_id = %1$L)::text
    || ':' || (select pg_catalog.count(*) from app.ai_runs as ai_row where ai_row.capability = 'autonomous_sourcing_role_personas')::text$q$,
    pg_temp.tid(p_role * 100))
$function$;
-- A probe: the upkeep's run trigger, the linked run's trigger, and whether the run's request key is the upkeep.
create function pg_temp.trig(p_role integer) returns text language sql as $function$
  select pg_catalog.format($q$select coalesce(upkeep_row.run_trigger, '-') || '/' || coalesce(run_row.trigger, '-') || '/'
    || (run_row.request_key = upkeep_row.id)::text
    from app.autonomous_sourcing_persona_upkeeps as upkeep_row
    left join app.autonomous_sourcing_persona_runs as run_row on run_row.id = upkeep_row.persona_run_id
    where upkeep_row.role_id = %L order by upkeep_row.created_at desc limit 1$q$, pg_temp.tid(p_role * 100))
$function$;
-- A probe: each persona of a Role as number=status/reason/held/exhausted, by number.
create function pg_temp.states(p_role integer) returns text language sql as $function$
  select pg_catalog.format($q$select pg_catalog.string_agg(
      (pg_catalog.right(persona_row.id::text, 4)::integer - 2000)::text || '=' || persona_row.status || '/'
      || coalesce(persona_row.retired_reason, '-') || '/' || case when persona_row.held_by_member_id is null then '-' else 'H' end
      || '/' || case when persona_row.exhausted_version_id is not distinct from persona_row.current_version_id
        and persona_row.exhausted_version_id is not null then 'X' else '-' end,
      ',' order by persona_row.id)
    from app.autonomous_sourcing_role_personas as persona_row where persona_row.role_id = %L$q$, pg_temp.tid(p_role * 100))
$function$;
-- A probe: each persona's action and cluster in the upkeep of the Role as number=action/triggered.
create function pg_temp.actions(p_role integer) returns text language sql as $function$
  select pg_catalog.format($q$select pg_catalog.string_agg(
      (pg_catalog.right(upkeep_persona.persona_id::text, 4)::integer - 2000)::text || '=' || upkeep_persona.action || '/'
      || case when upkeep_persona.cluster_triggered then 'C' else '-' end,
      ',' order by upkeep_persona.persona_id)
    from app.autonomous_sourcing_persona_upkeep_personas as upkeep_persona
    where upkeep_persona.role_id = %L and upkeep_persona.upkeep_id <> '00000000-0000-4000-8000-000003680190'$q$,
    pg_temp.tid(p_role * 100))
$function$;
grant execute on function pg_temp.upkeep(uuid, text, text, boolean), pg_temp.rows(integer), pg_temp.trig(integer),
  pg_temp.states(integer), pg_temp.actions(integer) to public;
-- Ends Role p_role's open cycle and opens its cycle 3 on brief p_brief (1 or 2) and lessons p_lessons
-- (1, 2 or null), the way a later round would.
create function pg_temp.swap_cycle(p_role integer, p_brief integer, p_lessons integer) returns void
language plpgsql as $function$
begin
  update app.autonomous_sourcing_cycles set status = 'completed', completed_at = pg_catalog.now()
  where role_id = pg_temp.tid(p_role * 100) and status not in ('completed', 'failed');
  perform pg_temp.mk_cycle(p_role, 3, 'role_personas', 'planning', 2, p_brief,
    case when p_lessons is null then null else pg_temp.tid(p_role * 100 + 60 + p_lessons) end);
end
$function$;
grant execute on function pg_temp.swap_cycle(integer, integer, integer) to public;
-- A second version of persona p_n, naming the same companies: the persona moves to it.
create function pg_temp.mk_version2(p_n integer) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  select pg_temp.vid(100 + p_n), old_version.role_id, old_version.persona_id, 2, 'human_edit', 2,
    old_version.spec_json, 'Persona ' || p_n::text || ' again', old_version.rationale, pg_temp.tid(11)
  from app.autonomous_sourcing_role_persona_versions as old_version where old_version.id = pg_temp.vid(p_n);
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  select pg_temp.vid(100 + p_n), company_row.role_id, company_row.kind, company_row.ordinal, company_row.target_company_id
  from app.autonomous_sourcing_role_persona_companies as company_row where company_row.persona_version_id = pg_temp.vid(p_n);
  update app.autonomous_sourcing_role_personas set current_version_id = pg_temp.vid(100 + p_n),
    lock_version = lock_version + 1 where id = pg_temp.pid(p_n);
end
$function$;
-- p_count results of persona n whose rejection a later approval superseded.
create function pg_temp.flip(p_n integer, p_count integer) returns void language plpgsql as $function$
declare step integer; result_ref uuid; decision_ref uuid;
begin
  for step in 1 .. p_count loop
    result_ref := pg_temp.mk_result(p_n, 'f' || pg_catalog.gen_random_uuid()::text, 'strong');
    decision_ref := pg_temp.reject(result_ref, array['wrong_level']::text[]);
    perform pg_temp.approve(result_ref, decision_ref);
  end loop;
end
$function$;
-- The last completed run of Role 1 answered a cluster of persona 1's version over p_total rejects: the
-- cycle 1 upkeep that asked for that run says so.
create function pg_temp.answered(p_total integer) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_persona_upkeeps (id, role_id, cycle_id, brief_id, learnings_version_id,
    policy_version_id, decision, reasons, run_trigger, persona_run_id, run_outcome, active_before, active_after)
  values (pg_temp.tid(190), pg_temp.tid(100), pg_temp.tid(111), pg_temp.tid(171), pg_temp.tid(161),
    pg_temp.tid(901), 'write', array['feedback'], 'feedback', pg_temp.tid(141), 'queued', 3, 3);
  insert into app.autonomous_sourcing_persona_upkeep_personas (upkeep_id, role_id, persona_id, persona_version_id,
    action, held, reject_reason_counts, cluster_codes, cluster_total_rejects, cluster_triggered)
  values (pg_temp.tid(190), pg_temp.tid(100), pg_temp.pid(1), pg_temp.vid(1), 'kept', false,
    pg_catalog.jsonb_build_object('wrong_level', p_total), array['wrong_level'], p_total, true);
end
$function$;
create function pg_temp.hold(p_n integer) returns void language sql as $function$
  update app.autonomous_sourcing_role_personas set held_by_member_id = pg_temp.tid(11), held_at = pg_catalog.now()
  where id = pg_temp.pid(p_n)
$function$;
grant execute on function pg_temp.mk_version2(integer), pg_temp.flip(integer, integer), pg_temp.answered(integer),
  pg_temp.hold(integer) to public;
-- Runs the setup as the owner, then the query as the owner, undoes both and returns the query's first column.
create function pg_temp.undone(p_setup text, p_sql text) returns text language plpgsql as $function$
declare found_value text; caller text := current_user;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    execute p_sql into found_value;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
-- The nine numbers of persona n's current version as found:passed:strong:maybe:no:approved:rejected:sampleApproved:sampleRejected.
create function pg_temp.num(p_n integer) returns text language sql as $function$
  select pg_catalog.format($q$select stat_row.found::text || ':' || stat_row.code_passed::text || ':' || stat_row.strong::text
    || ':' || stat_row.maybe::text || ':' || stat_row.no::text || ':' || stat_row.approved::text || ':' || stat_row.rejected::text
    || ':' || stat_row.sample_approved::text || ':' || stat_row.sample_rejected::text
    from private.autonomous_sourcing_role_persona_version_stats(
      (select version_row.role_id from app.autonomous_sourcing_role_persona_versions as version_row where version_row.id = %1$L)) as stat_row
    where stat_row.persona_version_id = %1$L$q$, pg_temp.vid(p_n))
$function$;
-- The web door after the setup, as outcome and stats, called as the Member (or the given pair).
create function pg_temp.web(p_setup text, p_member uuid, p_auth uuid, p_role uuid) returns jsonb language plpgsql as $function$
declare answer jsonb; caller text := current_user;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    set local role provena_web;
    select pg_catalog.jsonb_build_object('outcome', door.outcome, 'stats', door.stats_json) into answer
    from private.load_autonomous_sourcing_role_persona_stats(p_member, p_auth, p_role) as door;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
-- The load door of the plan as the worker, after the setup.
create function pg_temp.load(p_cycle uuid, p_setup text default null) returns jsonb language plpgsql as $function$
declare answer jsonb; caller text := current_user;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    set local role provena_worker;
    select pg_catalog.jsonb_build_object('outcome', door.outcome, 'inputs', door.inputs_json) into answer
    from private.load_autonomous_sourcing_persona_search_plan_inputs(p_cycle) as door;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
-- The feedback door as the worker: outcome and its json.
create function pg_temp.feedback(p_run uuid) returns jsonb language plpgsql as $function$
declare answer jsonb; caller text := current_user;
begin
  set local role provena_worker;
  select pg_catalog.jsonb_build_object('outcome', door.outcome, 'feedback', door.feedback_json) into answer
  from private.load_autonomous_sourcing_persona_run_feedback(p_run) as door;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
-- A second judgement of a result: the judge answered again, with p_verdict.
create function pg_temp.rejudge(p_result uuid, p_verdict text) returns void language plpgsql as $function$
begin
  perform pg_temp.mk_judgement(judgement_row.result_id, judgement_row.batch_id, judgement_row.role_id,
    judgement_row.cycle_id, judgement_row.profile_snapshot_id, p_verdict, 2)
  from app.autonomous_sourcing_judgements as judgement_row
  where judgement_row.result_id = p_result and judgement_row.attempt = 1;
end
$function$;
grant execute on function pg_temp.undone(text, text), pg_temp.num(integer), pg_temp.web(text, uuid, uuid, uuid),
  pg_temp.load(uuid, text), pg_temp.feedback(uuid), pg_temp.rejudge(uuid, text) to public;
-- A persona of the stats door without the times of its versions, which are the fixture's own.
create function pg_temp.nocreated(p_persona jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_set(p_persona, '{versions}', (
    select pg_catalog.jsonb_agg(version_entry.value - 'createdAt' order by version_entry.ordinality)
    from pg_catalog.jsonb_array_elements(p_persona -> 'versions') with ordinality as version_entry (value, ordinality)))
$function$;
grant execute on function pg_temp.nocreated(jsonb) to public;
-- Runs a statement as the worker and returns its first column.
create function pg_temp.worker_call(p_sql text) returns text language plpgsql as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_worker;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.worker_call(text) to public;

-- ---------------------------------------------------------------------------
-- The numbers: every person counts once
-- ---------------------------------------------------------------------------

-- Persona 1 is found 20 times by one persisted search and has no result yet.
select is(pg_temp.undone(null, pg_temp.num(1)), '20:0:0:0:0:0:0:0:0',
  'a version with no result still reports what its search returned');
select is(pg_temp.undone($q$select pg_temp.decide(1, 3, 1, array['wrong_level']::text[], 1)$q$, pg_temp.num(1)),
  '20:5:4:0:1:3:1:0:1',
  'five people passed the code check, four were judged strong and one no, three were approved, one rejected and one sample reject is apart');
select is(pg_temp.undone($q$select pg_temp.rejudge(pg_temp.mk_result(1, 'twice', 'maybe'), 'strong')$q$, pg_temp.num(1)),
  '20:1:1:0:0:0:0:0:0',
  'a person the judge answered twice (maybe, then strong) counts once, as strong');
select is(pg_temp.undone($q$select pg_temp.flip(1, 2)$q$, pg_temp.num(1)), '20:2:2:0:0:2:0:0:0',
  'two rejections that an approval superseded count as two approvals and no rejection');
select is(pg_temp.undone($q$select pg_temp.decide(1, 0, 0, array['wrong_level']::text[], 2)$q$, pg_temp.num(1)),
  '20:2:0:0:2:0:0:0:2',
  'a sample reject is a sample reject only, never a rejection');
select is(pg_temp.undone($q$select pg_temp.approve(pg_temp.mk_result(1, 'sa', 'no', 'hidden'))$q$, pg_temp.num(1)),
  '20:1:0:0:1:0:0:1:0', 'and a sample approval is a sample approval only');
select is(pg_temp.undone($q$select pg_temp.mk_result(1, 'x', 'strong')$q$,
  'select (' || pg_temp.num(1) || ') || chr(47) || (' || pg_temp.num(2) || ')'),
  '20:1:1:0:0:0:0:0:0/10:0:0:0:0:0:0:0:0',
  'a person the first persona found counts for that persona''s version and not for the second''s');
select is(pg_temp.trap($q$select pg_temp.mk_result(1, 'dup', 'strong');
  insert into app.autonomous_sourcing_results (role_id, person_id, first_cycle_id, persona_search_id, role_persona_version_id)
  select role_id, person_id, first_cycle_id, '00000000-0000-4000-8000-000003682202', '00000000-0000-4000-8000-000003682102'
  from app.autonomous_sourcing_results where role_persona_version_id = '00000000-0000-4000-8000-000003682101'$q$),
  'autonomous_sourcing_results_role_person_key',
  'a second persona that finds the same person cannot make a second result, so no person is counted twice');
select is(pg_temp.undone($q$select pg_temp.mk_search(150, 1, 1, 10, 'market', null, 'persisted', 7, 2);
  select pg_temp.mk_search(151, 1, 1, 11, 'market', null, 'failed'); select pg_temp.mk_search(152, 1, 1, 12, 'market', null, 'planned')$q$,
  pg_temp.num(1)), '27:0:0:0:0:0:0:0:0',
  'found adds up the people returned by the persisted searches and leaves a failed and a planned one out');
select is(pg_temp.undone($q$select pg_temp.decide(1, 3, 2, array['wrong_level', 'location']::text[], 0);
  select pg_temp.decide(1, 0, 1, array['job_hopper']::text[], 0)$q$,
  $p$select stat_row.reject_reason_counts::text || ' ' || pg_catalog.jsonb_array_length(stat_row.reject_picks)::text
    from private.autonomous_sourcing_role_persona_version_stats('00000000-0000-4000-8000-000003680100') as stat_row
    where stat_row.persona_version_id = '00000000-0000-4000-8000-000003682101'$p$),
  '{"location": 2, "job_hopper": 1, "wrong_level": 2} 3',
  'the quick picks of the three current rejects are counted once for each reject');
select is(pg_temp.undone($q$select pg_temp.decide(20, 2, 2, array['wrong_level']::text[], 0)$q$,
  $p$select (select pg_catalog.count(*) from private.autonomous_sourcing_role_persona_version_stats('00000000-0000-4000-8000-000003680100'))::text
    || ':' || (select pg_catalog.count(*) from private.autonomous_sourcing_role_persona_version_stats('00000000-0000-4000-8000-000003680300'))::text$p$),
  '3:1', 'one row for each persona version of the Role asked for, and no row of another Role');
select is(pg_temp.undone($q$select pg_temp.decide(20, 2, 2, array['wrong_level']::text[], 0)$q$, pg_temp.num(1)),
  '20:0:0:0:0:0:0:0:0', 'the decisions of another Role''s persona never reach this Role''s numbers');

-- ---------------------------------------------------------------------------
-- The upkeep: when the writer runs
-- ---------------------------------------------------------------------------

select is(pg_temp.upkeep(pg_temp.tid(112), null, pg_temp.rows(1)), 'applied|reuse||-|0:0:0|1:0:0:1:3:5',
  'nothing changed since the last run: reuse, no run, no job run, no outbox row, no AI run, and one row for each persona');
select is(pg_temp.upkeep(pg_temp.tid(113), $q$select pg_temp.swap_cycle(1, 2, 1)$q$, pg_temp.trig(1)),
  'applied|write|brief_changed|queued|0:0:0|brief_changed/brief_changed/true',
  'a changed brief asks for a run whose trigger is brief_changed and whose request key is the upkeep');
select is(pg_temp.upkeep(pg_temp.tid(113), $q$select pg_temp.swap_cycle(1, 1, 2)$q$, pg_temp.trig(1)),
  'applied|write|lessons|queued|0:0:0|lessons/lessons/true',
  'a new lessons version since the last run asks for one with the trigger lessons');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 3, 3, array['wrong_level']::text[], 0)$q$, pg_temp.actions(1)),
  'applied|write|feedback|queued|0:0:0|1=kept/C,2=kept/-,3=kept/-',
  'three rejects, all wrong level, are a cluster of the first persona');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 3, 2, array['wrong_level']::text[], 0);
  select pg_temp.decide(1, 0, 1, array['wrong_company_type']::text[], 0)$q$, pg_temp.actions(1)),
  'applied|write|feedback|queued|0:0:0|1=kept/C,2=kept/-,3=kept/-',
  'two wrong level of three rejects are half or more, so a cluster, with a reject that carries no clusterable pick in the total');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 3, 1, array['wrong_level']::text[], 0);
  select pg_temp.decide(1, 0, 1, array['location']::text[], 0); select pg_temp.decide(1, 0, 1, array['job_hopper']::text[], 0)$q$,
  pg_temp.actions(1)), 'applied|reuse||-|0:0:0|1=kept/-,2=kept/-,3=kept/-',
  'three rejects that disagree are no cluster');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 4, 2, array['wrong_level']::text[], 0)$q$, pg_temp.actions(1)),
  'applied|reuse||-|0:0:0|1=kept/-,2=kept/-,3=kept/-', 'two rejects are fewer than the policy minimum of three');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.answered(3); select pg_temp.decide(1, 4, 3, array['wrong_level']::text[], 0)$q$,
  pg_temp.actions(1)), 'applied|reuse||-|0:0:0|1=kept/-,2=kept/-,3=kept/-',
  'a cluster over three rejects that a completed run answered at three does not ask again');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.answered(3); select pg_temp.decide(1, 4, 5, array['wrong_level']::text[], 0)$q$,
  pg_temp.actions(1)), 'applied|reuse||-|0:0:0|1=kept/-,2=kept/-,3=kept/-',
  'nor after two more rejects');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.answered(3); select pg_temp.decide(1, 4, 6, array['wrong_level']::text[], 0)$q$,
  pg_temp.actions(1)), 'applied|write|feedback|queued|0:0:0|1=kept/C,2=kept/-,3=kept/-',
  'but does after three more, the policy minimum');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.hold(1); select pg_temp.decide(1, 4, 3, array['wrong_level']::text[], 0)$q$,
  $p$select cluster_codes::text || cluster_total_rejects::text from app.autonomous_sourcing_persona_upkeep_personas
    where persona_id = '00000000-0000-4000-8000-000003682001'$p$),
  'applied|reuse||-|0:0:0|{wrong_level}3',
  'a held persona''s cluster is recorded and never asks for a run');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.mk_target(1105, 1, 'Echo Pay', 5)$q$, pg_temp.trig(1)),
  'applied|write|uncovered_companies|queued|0:0:0|feedback/feedback/true',
  'a company of the top of the target list that no persona names asks for a run, recorded as feedback');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.mk_target(1105, 1, 'Echo Pay', 5);
  insert into app.autonomous_sourcing_persona_run_uncovered_companies (run_id, role_id, target_company_id)
  values ('00000000-0000-4000-8000-000003680141', '00000000-0000-4000-8000-000003680100', '00000000-0000-4000-8000-000003681105')$q$,
  pg_temp.rows(1)), 'applied|reuse||-|0:0:0|1:0:0:1:3:5',
  'a company the last run already reported uncovered asks for nothing');
select is(pg_temp.upkeep(pg_temp.tid(113), $q$select pg_temp.swap_cycle(1, 2, 2); select pg_temp.mk_target(1105, 1, 'Echo Pay', 5);
  select pg_temp.decide(1, 4, 3, array['wrong_level']::text[], 0)$q$, pg_temp.trig(1)),
  'applied|write|brief_changed,feedback,lessons,uncovered_companies|queued|0:0:0|brief_changed/brief_changed/true',
  'every reason is recorded in order and the first one names the run''s trigger');
select is(pg_temp.upkeep(pg_temp.tid(411), null, pg_temp.trig(4)), 'applied|write|first|queued|0:0:0|first/first/true',
  'a Role with no persona and no run starts with the first trigger');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 0, 0, array['wrong_level']::text[], 6)$q$,
  $p$select sample_rejected::text || chr(58) || rejected::text || chr(58) || cluster_triggered::text
    from app.autonomous_sourcing_persona_upkeep_personas where persona_id = '00000000-0000-4000-8000-000003682001'$p$),
  'applied|reuse||-|0:0:0|6:0:false',
  'six sample rejects are neither a cluster nor a reason to retire');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.flip(1, 4)$q$,
  $p$select approved::text || chr(58) || rejected::text from app.autonomous_sourcing_persona_upkeep_personas
    where persona_id = '00000000-0000-4000-8000-000003682001'$p$), 'applied|reuse||-|0:0:0|4:0',
  'four rejections changed to approvals leave four approvals and no rejection, so nothing is retired');

-- ---------------------------------------------------------------------------
-- The upkeep: retirement, flagging and the floor, under a bar of 4 decisions and 25 percent
-- ---------------------------------------------------------------------------

select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 0, 4, array['wrong_company_type']::text[], 0)$q$, pg_temp.states(1)),
  'applied|write|uncovered_companies|queued|1:0:0|1=retired/low_approval/-/-,2=active/-/-/-,3=active/-/-/-',
  'none of four decisions approved retires the persona as low_approval, and its companies are then uncovered');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 0, 4, array['wrong_company_type']::text[], 0)$q$,
  $p$select (select pg_catalog.count(*) from app.audit_events as audit_row
      where audit_row.action = 'autonomous_sourcing.role_persona_retired' and audit_row.resource_id = '00000000-0000-4000-8000-000003682001')::text
    || chr(58) || (select persona_row.lock_version::text from app.autonomous_sourcing_role_personas as persona_row
      where persona_row.id = '00000000-0000-4000-8000-000003682001')
    || chr(58) || (select (persona_row.retired_at is not null)::text from app.autonomous_sourcing_role_personas as persona_row
      where persona_row.id = '00000000-0000-4000-8000-000003682001')$p$),
  'applied|write|uncovered_companies|queued|1:0:0|1:2:true',
  'the retirement writes one audit row, raises the lock version and stamps the time');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 1, 3, array['wrong_company_type']::text[], 0)$q$, pg_temp.states(1)),
  'applied|reuse||-|0:0:0|1=active/-/-/-,2=active/-/-/-,3=active/-/-/-',
  'one approval in four is exactly 25 percent and the bar is strict, so the persona stays');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 1, 4, array['wrong_company_type']::text[], 0)$q$, pg_temp.states(1)),
  'applied|write|uncovered_companies|queued|1:0:0|1=retired/low_approval/-/-,2=active/-/-/-,3=active/-/-/-',
  'one in five is 20 percent and is retired');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 0, 3, array['wrong_company_type']::text[], 0)$q$, pg_temp.states(1)),
  'applied|reuse||-|0:0:0|1=active/-/-/-,2=active/-/-/-,3=active/-/-/-', 'three decisions are fewer than the minimum');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 0, 4, array['wrong_company_type']::text[], 0); select pg_temp.mk_version2(1)$q$,
  pg_temp.states(1)), 'applied|reuse||-|0:0:0|1=active/-/-/-,2=active/-/-/-,3=active/-/-/-',
  'the numbers of an older version are ignored once the persona has a newer one');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.hold(1); select pg_temp.decide(1, 0, 4, array['wrong_company_type']::text[], 0)$q$,
  pg_temp.states(1) || ' '), 'applied|reuse||-|0:1:0|1=active/-/H/-,2=active/-/-/-,3=active/-/-/-',
  'a held persona below the bar is flagged and stays active and held');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.hold(1); select pg_temp.decide(1, 0, 4, array['wrong_company_type']::text[], 0)$q$,
  pg_temp.actions(1)), 'applied|reuse||-|0:1:0|1=flagged/-,2=kept/-,3=kept/-', 'and its action is flagged');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 1, 5, array['wrong_company_type']::text[], 0);
  select pg_temp.decide(2, 0, 4, array['wrong_company_type']::text[], 0); select pg_temp.decide(3, 0, 5, array['wrong_company_type']::text[], 0)$q$,
  pg_temp.states(1)),
  'applied|write|retire_floor,uncovered_companies|queued|2:0:0|1=active/-/-/-,2=retired/low_approval/-/-,3=retired/low_approval/-/-',
  'when every persona is below the bar the best by approval rate stays and the rest retire, and a run is forced with the floor as its reason');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 1, 5, array['wrong_company_type']::text[], 0);
  select pg_temp.decide(2, 0, 4, array['wrong_company_type']::text[], 0); select pg_temp.decide(3, 0, 5, array['wrong_company_type']::text[], 0)$q$,
  pg_temp.actions(1)), 'applied|write|retire_floor,uncovered_companies|queued|2:0:0|1=floor_kept/-,2=retired/-,3=retired/-',
  'the persona kept by the floor says so');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.hold(1); select pg_temp.decide(1, 0, 4, array['wrong_company_type']::text[], 0);
  select pg_temp.decide(2, 0, 4, array['wrong_company_type']::text[], 0); select pg_temp.decide(3, 0, 4, array['wrong_company_type']::text[], 0)$q$,
  pg_temp.states(1)),
  'applied|write|uncovered_companies|queued|2:1:0|1=active/-/H/-,2=retired/low_approval/-/-,3=retired/low_approval/-/-',
  'with a held persona still active no floor is needed and none is forced');

-- ---------------------------------------------------------------------------
-- The upkeep: exhaustion
-- ---------------------------------------------------------------------------

select is(pg_temp.upkeep(pg_temp.tid(712), null, pg_temp.states(7)),
  'applied|reuse||-|0:0:2|40=active/-/-/X,41=active/-/-/X,42=active/-/-/-,43=active/-/-/-,44=active/-/-/-,45=active/-/-/-,46=active/-/-/-',
  'a persona whose plan found every pair exhausted, and one whose two searches persisted and stored nobody new, are exhausted; one that found someone, one that failed, one still planned, one with a search still planned and one the plan never reached are not');
select is(pg_temp.upkeep(pg_temp.tid(812), null, pg_temp.trig(8)), 'applied|write|all_exhausted|queued|0:0:2|feedback/feedback/true',
  'when every active persona is exhausted a run is forced, recorded as feedback');
select is(pg_temp.upkeep(pg_temp.tid(812), null,
  $p$select (select pg_catalog.count(*) from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.role_persona_exhausted'
    and audit_row.resource_id in ('00000000-0000-4000-8000-000003682050', '00000000-0000-4000-8000-000003682051'))::text
    || chr(58) || (select pg_catalog.count(*) from app.autonomous_sourcing_role_personas as persona_row
      where persona_row.role_id = '00000000-0000-4000-8000-000003680800' and persona_row.exhausted_cycle_id = '00000000-0000-4000-8000-000003680812'
        and persona_row.exhausted_at is not null and persona_row.lock_version = 2)::text$p$),
  'applied|write|all_exhausted|queued|0:0:2|2:2',
  'the marking is audited and records its cycle, and raises the lock version');

-- ---------------------------------------------------------------------------
-- The upkeep: the run it asks for, replay and the feedback it freezes
-- ---------------------------------------------------------------------------

select is(pg_temp.upkeep(pg_temp.tid(612), $q$select pg_temp.decide(30, 4, 3, array['wrong_level']::text[], 0)$q$, pg_temp.trig(6), true),
  'applied|write|feedback|queued|0:0:0|feedback/feedback/true',
  'a cluster over a Role''s only persona asks for a run (committed)');
select is(pg_temp.upkeep(pg_temp.tid(612), null, pg_temp.rows(6)), 'replayed|write|feedback|queued|0:0:0|2:1:1:1:1:5',
  'the same cycle again returns the stored row and writes nothing: two persona runs, one job run, one outbox event, one upkeep');
select is(pg_temp.q($q$select (run_row.status = 'writing' and run_row.cycle_id = upkeep_row.cycle_id and run_row.brief_id = upkeep_row.brief_id
    and run_row.learnings_version_id is not distinct from upkeep_row.learnings_version_id
    and run_row.policy_version_id = upkeep_row.policy_version_id)::text
  from app.autonomous_sourcing_persona_upkeeps as upkeep_row
  join app.autonomous_sourcing_persona_runs as run_row on run_row.id = upkeep_row.persona_run_id
  where upkeep_row.role_id = '00000000-0000-4000-8000-000003680600'$q$), 'true',
  'the run it asked for is writing and pins the cycle, the brief, the lessons and the policy of the upkeep');
select is(pg_temp.q($q$select (outbox_row.event_type = 'provena/autonomous-sourcing-role-personas.write.requested.v1')::text
  from app.autonomous_sourcing_persona_upkeeps as upkeep_row
  join app.outbox_events as outbox_row on outbox_row.aggregate_id = upkeep_row.persona_run_id
  where upkeep_row.role_id = '00000000-0000-4000-8000-000003680600'$q$), 'true',
  'and the writer''s own event is the one outbox row');
select is((pg_temp.feedback((select run_row.id from app.autonomous_sourcing_persona_runs as run_row
    where run_row.role_id = pg_temp.tid(600) and run_row.trigger = 'feedback')) -> 'feedback') - 'upkeepId',
  pg_catalog.jsonb_build_object('reasons', pg_catalog.jsonb_build_array('feedback'),
    'personas', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'personaId', pg_temp.pid(30), 'versionId', pg_temp.vid(30), 'action', 'kept', 'held', false,
      'numbers', pg_catalog.jsonb_build_object('found', 12, 'codePassed', 7, 'strong', 7, 'maybe', 0, 'no', 0,
        'approved', 4, 'rejected', 3, 'sampleApproved', 0, 'sampleRejected', 0),
      'rejectReasons', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'wrong_level', 'count', 3)),
      'clusters', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'wrong_level', 'rejects', 3, 'ofRejects', 3))))),
  'the feedback door returns the frozen reasons, numbers, reject reasons and clusters of the run''s upkeep');
select is(pg_temp.feedback(pg_temp.tid(641)) ->> 'outcome', 'none', 'a run no upkeep asked for has no feedback');
select is(pg_temp.feedback(pg_temp.tid(999)) ->> 'outcome', 'not_found', 'an unknown run is not found');
select is(pg_temp.feedback(null) ->> 'outcome', 'invalid_request', 'and a null run is invalid');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 4, 3, array['wrong_level']::text[], 0);
  select pg_catalog.count(*) from private.begin_autonomous_sourcing_persona_run('00000000-0000-4000-8000-000003680100',
    '00000000-0000-4000-8000-000003680199', 'member_request', null, '00000000-0000-4000-8000-000003680171',
    '00000000-0000-4000-8000-000003680011', pg_catalog.gen_random_uuid())$q$,
  $p$select (select persona_run_id is null from app.autonomous_sourcing_persona_upkeeps
      where role_id = '00000000-0000-4000-8000-000003680100')::text || chr(124)
    || (select outcome from private.load_autonomous_sourcing_persona_run_feedback((select id from app.autonomous_sourcing_persona_runs
      where request_key = '00000000-0000-4000-8000-000003680199')))$p$),
  'applied|write|feedback|run_open|0:0:0|true|none',
  'a Member''s run that is already writing is not linked, the reasons are recorded, and that run has no feedback');
select is(pg_temp.upkeep(pg_temp.tid(712), null, pg_temp.states(7), true),
  'applied|reuse||-|0:0:2|40=active/-/-/X,41=active/-/-/X,42=active/-/-/-,43=active/-/-/-,44=active/-/-/-,45=active/-/-/-,46=active/-/-/-',
  'Role 7''s upkeep is kept for the plan door tests below (committed)');

-- ---------------------------------------------------------------------------
-- The upkeep: refusals write nothing
-- ---------------------------------------------------------------------------

select is(pg_temp.upkeep(pg_temp.tid(211), null, pg_temp.rows(2)), 'not_role_personas|-|-|-|-:-:-|0:0:0:0:0:5',
  'a per_company cycle is refused');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$update app.roles set status = 'paused' where id = '00000000-0000-4000-8000-000003680100'$q$, pg_temp.rows(1)),
  'role_inactive|-|-|-|-:-:-|1:0:0:0:0:5', 'a paused Role is refused');
select is(pg_temp.upkeep(pg_temp.tid(111), null, pg_temp.rows(1)), 'cycle_ended|-|-|-|-:-:-|1:0:0:0:0:5', 'an ended cycle is refused');
select is(pg_temp.upkeep(pg_temp.tid(112), $q$update app.autonomous_sourcing_cycles set persona_searches_planned_at = pg_catalog.now()
  where id = '00000000-0000-4000-8000-000003680112'$q$, pg_temp.rows(1)),
  'already_planned|-|-|-|-:-:-|1:0:0:0:0:5', 'a cycle whose plan is saved is refused');
select is(pg_temp.upkeep(pg_temp.tid(999)), 'not_found|-|-|-|-:-:-', 'an unknown cycle is not found');
select is(pg_temp.worker_call($q$select door.outcome from private.apply_autonomous_sourcing_role_persona_upkeep(null,
  pg_catalog.gen_random_uuid()) as door$q$), 'invalid_request', 'a null cycle is invalid');
select is(pg_temp.worker_call($q$select door.outcome from private.apply_autonomous_sourcing_role_persona_upkeep(
  '00000000-0000-4000-8000-000003680112', null) as door$q$), 'invalid_request', 'and so is a null correlation id');

-- ---------------------------------------------------------------------------
-- The plan: the load door and the backstop (Role 7's upkeep is committed)
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(entry_key.key, ',' order by entry_key.key collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.load(pg_temp.tid(712)) -> 'inputs' -> 'personas' -> 0) as entry_key (key)),
  'approvedCount,createdAt,employment,exhausted,locations,personaId,rejectedCount,sourceCompanies,titles,versionId',
  'the load door gives each persona its old keys and one more, exhausted');
select is((select pg_catalog.string_agg(entry.value ->> 'exhausted', ',' order by entry.value ->> 'personaId')
  from pg_catalog.jsonb_array_elements(pg_temp.load(pg_temp.tid(712)) -> 'inputs' -> 'personas') as entry (value)),
  'true,true,false,false,false,false,false', 'it says true for the two personas marked exhausted at their current version');
select is((select pg_catalog.string_agg(entry.value ->> 'exhausted', ',' order by entry.value ->> 'personaId')
  from pg_catalog.jsonb_array_elements(pg_temp.load(pg_temp.tid(712), $q$select pg_temp.mk_version2(40)$q$) -> 'inputs' -> 'personas') as entry (value)),
  'false,true,false,false,false,false,false', 'and false again for a persona that has a newer version');
select is((pg_temp.load(pg_temp.tid(112)) -> 'inputs' -> 'personas' -> 0 ->> 'exhausted'), 'false',
  'a persona that was never marked is not exhausted');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned)
  values ('00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003682040',
    '00000000-0000-4000-8000-000003682140', 0, 'planned', 1);
  insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope,
    target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values ('00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003682040',
    '00000000-0000-4000-8000-000003682140', 0, 'company', '00000000-0000-4000-8000-000003687101', 'all_titles', 0,
    pg_catalog.repeat('a', 64), 'a query', 20, 1)$q$),
  '55000', 'a planned search for an exhausted version is refused with 55000');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned)
  values ('00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003682040',
    '00000000-0000-4000-8000-000003682140', 0, 'exhausted', 0);
  insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope,
    target_company_id, variant_kind, variant_index, fingerprint, query_text, status, failure_reason, num_results,
    reserve_micro_usd, settled_at)
  values ('00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003682040',
    '00000000-0000-4000-8000-000003682140', 0, 'company', '00000000-0000-4000-8000-000003687101', 'all_titles', 0,
    pg_catalog.repeat('a', 64), null, 'not_sent', 'query_refused', 20, 0, pg_catalog.now())$q$),
  'ok', 'a refused query stored as not sent is allowed for it');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned)
  values ('00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003682042',
    '00000000-0000-4000-8000-000003682142', 0, 'planned', 1);
  insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope,
    target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values ('00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003682042',
    '00000000-0000-4000-8000-000003682142', 0, 'company', '00000000-0000-4000-8000-000003687101', 'all_titles', 0,
    pg_catalog.repeat('a', 64), 'a query', 20, 1)$q$),
  'ok', 'and a planned search for a persona that is not exhausted is allowed');
select is(pg_temp.trap($q$select pg_temp.mk_version2(40);
  insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned)
  values ('00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003682040',
    '00000000-0000-4000-8000-000003682240', 0, 'planned', 1);
  insert into app.autonomous_sourcing_persona_searches (role_id, cycle_id, persona_id, persona_version_id, plan_ordinal, scope,
    target_company_id, variant_kind, variant_index, fingerprint, query_text, num_results, reserve_micro_usd)
  values ('00000000-0000-4000-8000-000003680700', '00000000-0000-4000-8000-000003680712', '00000000-0000-4000-8000-000003682040',
    '00000000-0000-4000-8000-000003682240', 0, 'company', '00000000-0000-4000-8000-000003687101', 'all_titles', 0,
    pg_catalog.repeat('a', 64), 'a query', 20, 1)$q$),
  'ok', 'and a planned search for the same persona''s new version is allowed: a new version ends the exhaustion');

-- ---------------------------------------------------------------------------
-- The exhaustion columns
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set exhausted_version_id = '00000000-0000-4000-8000-000003682141',
  exhausted_at = pg_catalog.now(), exhausted_cycle_id = '00000000-0000-4000-8000-000003680712'
  where id = '00000000-0000-4000-8000-000003682042'$q$), '55000',
  'a persona cannot be marked exhausted at a version that is not its current one');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set exhausted_version_id = '00000000-0000-4000-8000-000003682142',
  exhausted_at = pg_catalog.now(), exhausted_cycle_id = '00000000-0000-4000-8000-000003680712'
  where id = '00000000-0000-4000-8000-000003682042'$q$), 'ok', 'but can at its current one');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set exhausted_version_id = null, exhausted_at = null,
  exhausted_cycle_id = null where id = '00000000-0000-4000-8000-000003682040'$q$), '55000',
  'and the marking is never cleared');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'low_approval',
  retired_at = pg_catalog.now(), exhausted_version_id = '00000000-0000-4000-8000-000003682143', exhausted_at = pg_catalog.now(),
  exhausted_cycle_id = '00000000-0000-4000-8000-000003680712' where id = '00000000-0000-4000-8000-000003682043'$q$), '55000',
  'a persona is not marked exhausted as it retires');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set exhausted_version_id = '00000000-0000-4000-8000-000003682142'
  where id = '00000000-0000-4000-8000-000003682042'$q$), 'autonomous_sourcing_role_personas_exhausted_check',
  'the version, the time and the cycle come together');

-- ---------------------------------------------------------------------------
-- The tables: checks and immutability (an upkeep of Role 6 is committed)
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($q$update app.autonomous_sourcing_persona_upkeeps set decision = 'reuse'$q$), '55000',
  'an upkeep is never updated');
select is(pg_temp.trap($q$delete from app.autonomous_sourcing_persona_upkeeps$q$), '55000', 'nor deleted');
select is(pg_temp.trap($q$update app.autonomous_sourcing_persona_upkeep_personas set held = true$q$), '55000',
  'a persona''s frozen feedback is never updated');
select is(pg_temp.trap($q$delete from app.autonomous_sourcing_persona_upkeep_personas$q$), '55000', 'nor deleted');
-- Role 3's cycle 1 has no upkeep, so these rows are free to try.
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (role_id, cycle_id, brief_id, policy_version_id,
  decision, reasons, active_before, active_after) values ('00000000-0000-4000-8000-000003680300',
  '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
  'reuse', array[]::text[], 1, 1)$q$), 'ok', 'a reuse upkeep with no reason, no run and no trigger is a valid row');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (role_id, cycle_id, brief_id, policy_version_id,
  decision, reasons, active_before, active_after) values ('00000000-0000-4000-8000-000003680300',
  '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
  'reuse', array['first'], 1, 1)$q$), 'autonomous_sourcing_persona_upkeeps_reasons_check', 'a reuse upkeep with a reason is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (role_id, cycle_id, brief_id, policy_version_id,
  decision, reasons, run_trigger, run_outcome, active_before, active_after) values ('00000000-0000-4000-8000-000003680300',
  '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
  'write', array['first', 'made_up'], 'first', 'run_open', 1, 1)$q$), 'autonomous_sourcing_persona_upkeeps_reasons_check',
  'an unknown reason is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (role_id, cycle_id, brief_id, policy_version_id,
  decision, reasons, run_trigger, run_outcome, active_before, active_after) values ('00000000-0000-4000-8000-000003680300',
  '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
  'write', array['first'], 'member_request', 'run_open', 1, 1)$q$), 'autonomous_sourcing_persona_upkeeps_trigger_check',
  'a Member''s request is not a trigger an upkeep may use');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (role_id, cycle_id, brief_id, policy_version_id,
  decision, reasons, run_trigger, run_outcome, active_before, active_after) values ('00000000-0000-4000-8000-000003680300',
  '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
  'write', array['first'], 'first', 'queued', 1, 1)$q$), 'autonomous_sourcing_persona_upkeeps_link_check',
  'a queued run is linked to the run it asked for');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (role_id, cycle_id, brief_id, policy_version_id,
  decision, reasons, run_trigger, run_outcome, active_before, active_after) values ('00000000-0000-4000-8000-000003680300',
  '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
  'write', array['first'], 'first', 'run_open', 2, 0)$q$), 'autonomous_sourcing_persona_upkeeps_counts_check',
  'an upkeep never leaves a Role with no persona it had');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (id, role_id, cycle_id, brief_id, policy_version_id,
    decision, reasons, active_before, active_after) values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300',
    '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
    'reuse', array[]::text[], 1, 1);
  insert into app.autonomous_sourcing_persona_upkeep_personas (upkeep_id, role_id, persona_id, persona_version_id, action, held)
  values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300', '00000000-0000-4000-8000-000003682020',
    '00000000-0000-4000-8000-000003682120', 'retired', true)$q$), 'autonomous_sourcing_persona_upkeep_personas_held_check',
  'a held persona is never retired or kept by the floor');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (id, role_id, cycle_id, brief_id, policy_version_id,
    decision, reasons, active_before, active_after) values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300',
    '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
    'reuse', array[]::text[], 1, 1);
  insert into app.autonomous_sourcing_persona_upkeep_personas (upkeep_id, role_id, persona_id, persona_version_id, action, held,
    reject_reason_counts)
  values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300', '00000000-0000-4000-8000-000003682020',
    '00000000-0000-4000-8000-000003682120', 'kept', false, '{"a note about a person": 1}'::jsonb)$q$),
  'autonomous_sourcing_persona_upkeep_personas_reasons_check', 'the reject reasons are counts of the closed quick picks, never free text');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (id, role_id, cycle_id, brief_id, policy_version_id,
    decision, reasons, active_before, active_after) values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300',
    '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
    'reuse', array[]::text[], 1, 1);
  insert into app.autonomous_sourcing_persona_upkeep_personas (upkeep_id, role_id, persona_id, persona_version_id, action, held,
    cluster_triggered)
  values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300', '00000000-0000-4000-8000-000003682020',
    '00000000-0000-4000-8000-000003682120', 'kept', false, true)$q$),
  'autonomous_sourcing_persona_upkeep_personas_clusters_check', 'a triggered cluster names its codes');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (id, role_id, cycle_id, brief_id, policy_version_id,
    decision, reasons, active_before, active_after) values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300',
    '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
    'reuse', array[]::text[], 1, 1);
  insert into app.autonomous_sourcing_persona_upkeep_personas (upkeep_id, role_id, persona_id, persona_version_id, action, held)
  values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300', '00000000-0000-4000-8000-000003682020',
    '00000000-0000-4000-8000-000003682120', 'kept', false)$q$), 'ok', 'a persona row of the Role''s own persona is valid');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_persona_upkeeps (id, role_id, cycle_id, brief_id, policy_version_id,
    decision, reasons, active_before, active_after) values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300',
    '00000000-0000-4000-8000-000003680311', '00000000-0000-4000-8000-000003680371', '00000000-0000-4000-8000-000003680901',
    'reuse', array[]::text[], 1, 1);
  insert into app.autonomous_sourcing_persona_upkeep_personas (upkeep_id, role_id, persona_id, persona_version_id, action, held)
  values ('00000000-0000-4000-8000-000003680391', '00000000-0000-4000-8000-000003680300', '00000000-0000-4000-8000-000003682020',
    '00000000-0000-4000-8000-000003682101', 'kept', false)$q$), 'autonomous_sourcing_persona_upkeep_personas_version_fkey',
  'a persona row names a version of its own persona');

-- ---------------------------------------------------------------------------
-- The web door
-- ---------------------------------------------------------------------------

select is(pg_temp.web(null, pg_temp.tid(11), pg_catalog.gen_random_uuid(), pg_temp.tid(100)) ->> 'outcome', 'actor_forbidden',
  'a Member with another auth user is forbidden');
select is(pg_temp.web(null, null, pg_temp.au(), pg_temp.tid(100)) ->> 'outcome', 'actor_forbidden', 'and so is no Member');
select is(pg_temp.web(null, pg_temp.tid(11), pg_temp.au(), pg_temp.tid(999)) ->> 'outcome', 'role_not_found', 'an unknown Role is not found');
select is(pg_temp.web(null, pg_temp.tid(11), pg_temp.au(), pg_temp.tid(200)) ->> 'outcome', 'not_role_personas',
  'a per_company Role has no persona numbers');
select is(pg_temp.nocreated((pg_temp.web($q$select pg_temp.decide(1, 3, 1, array['wrong_level']::text[], 1); select pg_temp.mk_version2(1)$q$,
    pg_temp.tid(11), pg_temp.au(), pg_temp.tid(100)) -> 'stats') -> 0),
  pg_catalog.jsonb_build_object('personaId', pg_temp.pid(1), 'status', 'active', 'retiredReason', null, 'held', false,
    'exhausted', false, 'lowApproval', false, 'flagged', false,
    'totals', pg_catalog.jsonb_build_object('found', 20, 'codePassed', 5, 'strong', 4, 'maybe', 0, 'no', 1, 'approved', 3,
      'rejected', 1, 'sampleApproved', 0, 'sampleRejected', 1),
    'versions', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('versionId', pg_temp.vid(1), 'versionNumber', 1, 'origin', 'human_edit',
        'numbers', pg_catalog.jsonb_build_object('found', 20, 'codePassed', 5, 'strong', 4, 'maybe', 0, 'no', 1, 'approved', 3,
          'rejected', 1, 'sampleApproved', 0, 'sampleRejected', 1),
        'rejectReasons', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'wrong_level', 'count', 1)),
        'clusters', '[]'::jsonb),
      pg_catalog.jsonb_build_object('versionId', pg_temp.vid(101), 'versionNumber', 2, 'origin', 'human_edit',
        'numbers', pg_catalog.jsonb_build_object('found', 0, 'codePassed', 0, 'strong', 0, 'maybe', 0, 'no', 0, 'approved', 0,
          'rejected', 0, 'sampleApproved', 0, 'sampleRejected', 0),
        'rejectReasons', '[]'::jsonb, 'clusters', '[]'::jsonb))),
  'the web door returns each persona with its totals over the versions and each version''s own numbers, reject reasons and clusters');
select is((select pg_catalog.string_agg((entry.value ->> 'lowApproval') || '/' || (entry.value ->> 'flagged') || '/'
    || (entry.value ->> 'held'), ',' order by entry.value ->> 'personaId')
  from pg_catalog.jsonb_array_elements(pg_temp.web($q$select pg_temp.hold(1);
    select pg_temp.decide(1, 0, 4, array['wrong_company_type']::text[], 0); select pg_temp.decide(2, 0, 4, array['wrong_company_type']::text[], 0)$q$,
    pg_temp.tid(11), pg_temp.au(), pg_temp.tid(100)) -> 'stats') as entry (value)),
  'true/true/true,true/false/false,false/false/false',
  'a held persona below the current policy''s bar is flagged, a free one is only below it, and the rest are not');
select is((select pg_catalog.string_agg(entry.value ->> 'exhausted', ',' order by entry.value ->> 'personaId')
  from pg_catalog.jsonb_array_elements(pg_temp.web(null, pg_temp.tid(11), pg_temp.au(), pg_temp.tid(700)) -> 'stats') as entry (value)),
  'true,true,false,false,false,false,false', 'the personas marked exhausted say so');
select is((select pg_catalog.string_agg((entry.value ->> 'status') || '/' || coalesce(entry.value ->> 'retiredReason', '-'), ',' order by entry.value ->> 'personaId')
  from pg_catalog.jsonb_array_elements(pg_temp.web($q$update app.autonomous_sourcing_role_personas set status = 'retired',
    retired_reason = 'low_approval', retired_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000003682003'$q$,
    pg_temp.tid(11), pg_temp.au(), pg_temp.tid(100)) -> 'stats') as entry (value)),
  'active/-,active/-,retired/low_approval', 'a retired persona is listed with its reason');
select is((select pg_catalog.string_agg(entry.value -> 'versions' -> 0 -> 'clusters' ->> 0, ',')
  from pg_catalog.jsonb_array_elements(pg_temp.web($q$select pg_temp.decide(1, 4, 3, array['wrong_level']::text[], 0)$q$,
    pg_temp.tid(11), pg_temp.au(), pg_temp.tid(100)) -> 'stats') as entry (value)),
  '{"code": "wrong_level", "rejects": 3, "ofRejects": 3}', 'a version''s clusters are shown under the current policy');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    pg_temp.web(null, pg_temp.tid(11), pg_temp.au(), pg_temp.tid(100)) -> 'stats') as entry (value)
  where pg_catalog.strpos(entry.value::text, pg_temp.tid(2020)::text) > 0
    or pg_catalog.strpos(entry.value::text, 'SECRET') > 0),
  0, 'another Role''s persona never appears');

-- ---------------------------------------------------------------------------
-- No note, profile text or person reaches an upkeep
-- ---------------------------------------------------------------------------

select is(pg_temp.upkeep(pg_temp.tid(112), $q$select pg_temp.decide(1, 4, 2, array['wrong_level']::text[], 0);
  select pg_temp.reject(pg_temp.mk_result(1, 'n', 'strong'), array['wrong_level']::text[], 'SECRETNOTE Zed Quillfeather')$q$,
  $p$select (select pg_catalog.count(*) from private.autonomous_sourcing_role_persona_version_stats('00000000-0000-4000-8000-000003680100') as stat_row
      where stat_row::text like '%SECRETNOTE%' or stat_row::text like '%Quillfeather%')::text
    || (select pg_catalog.count(*) from app.autonomous_sourcing_persona_upkeep_personas as upkeep_row
      where upkeep_row::text like '%SECRETNOTE%' or upkeep_row::text like '%Quillfeather%')::text
    || (select pg_catalog.count(*) from app.audit_events as audit_row
      where audit_row.after_json::text like '%SECRETNOTE%' or audit_row.after_json::text like '%Quillfeather%')::text
    || (select pg_catalog.count(*) from private.load_autonomous_sourcing_persona_run_feedback(
        (select upkeep_row.persona_run_id from app.autonomous_sourcing_persona_upkeeps as upkeep_row
          where upkeep_row.role_id = '00000000-0000-4000-8000-000003680100')) as feedback_row
      where feedback_row::text like '%SECRETNOTE%' or feedback_row::text like '%Quillfeather%')::text$p$),
  'applied|write|feedback|queued|0:0:0|0000',
  'a rejection''s note and the person''s name are in no number, no persona row, no audit row and no feedback');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action in ('autonomous_sourcing.persona_upkeep_applied', 'autonomous_sourcing.role_persona_exhausted')
    and audit_row.actor_kind = 'system'::app.actor_kind and audit_row.member_id is null
    and audit_row.after_json::text !~ 'personName|fullName|email'),
  (select pg_catalog.count(*)::integer from app.audit_events as audit_row
    where audit_row.action in ('autonomous_sourcing.persona_upkeep_applied', 'autonomous_sourcing.role_persona_exhausted')),
  'the upkeep''s audit rows are written by the system and hold no person');

-- ---------------------------------------------------------------------------
-- The shared vectors: the bar, the exhaustion rule, the new-cluster rule and the trigger map run in
-- SQL exactly as the domain package's JSON runs them in TypeScript. A catalogue test in
-- scripts/database fails when this literal differs from its file.
-- ---------------------------------------------------------------------------

create temporary table upkeep_vectors (v jsonb not null) on commit drop;
grant select on upkeep_vectors to public;
insert into upkeep_vectors (v) values ($upkeep_vectors$
{
  "schemaVersion": 1,
  "lowApproval": [
    {
      "name": "retires at 15 decisions with no approval",
      "approved": 0,
      "rejected": 15,
      "min": 15,
      "percent": 5,
      "expected": true
    },
    {
      "name": "keeps 14 decisions with no approval",
      "approved": 0,
      "rejected": 14,
      "min": 15,
      "percent": 5,
      "expected": false
    },
    {
      "name": "keeps 1 approval in 20 decisions, exactly 5 percent",
      "approved": 1,
      "rejected": 19,
      "min": 15,
      "percent": 5,
      "expected": false
    },
    {
      "name": "retires 1 approval in 21 decisions",
      "approved": 1,
      "rejected": 20,
      "min": 15,
      "percent": 5,
      "expected": true
    },
    {
      "name": "never retires at a percent of 0",
      "approved": 0,
      "rejected": 40,
      "min": 15,
      "percent": 0,
      "expected": false
    },
    {
      "name": "keeps 15 approvals in 15 decisions at a percent of 100",
      "approved": 15,
      "rejected": 0,
      "min": 15,
      "percent": 100,
      "expected": false
    },
    {
      "name": "retires 14 approvals in 15 decisions at a percent of 100",
      "approved": 14,
      "rejected": 1,
      "min": 15,
      "percent": 100,
      "expected": true
    },
    {
      "name": "retires 1 of 15 approved at 100 percent bar",
      "approved": 1,
      "rejected": 14,
      "min": 15,
      "percent": 100,
      "expected": true
    },
    {
      "name": "keeps a persona with no decision",
      "approved": 0,
      "rejected": 0,
      "min": 1,
      "percent": 5,
      "expected": false
    },
    {
      "name": "retires a first rejection at a minimum of 1",
      "approved": 0,
      "rejected": 1,
      "min": 1,
      "percent": 5,
      "expected": true
    }
  ],
  "retirements": [
    {
      "name": "retires the bad one and keeps the good one",
      "min": 15,
      "percent": 5,
      "personas": [
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        },
        {
          "id": "b",
          "held": false,
          "t": "2026-01-02T00:00:00.000000Z",
          "a": 10,
          "r": 10
        }
      ],
      "expected": {
        "actions": {
          "a": "retired",
          "b": "kept"
        },
        "retireFloor": false
      }
    },
    {
      "name": "keeps the best by approval rate when every persona is bad and none is held",
      "min": 15,
      "percent": 10,
      "personas": [
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 20
        },
        {
          "id": "b",
          "held": false,
          "t": "2026-01-02T00:00:00.000000Z",
          "a": 1,
          "r": 19
        },
        {
          "id": "c",
          "held": false,
          "t": "2026-01-03T00:00:00.000000Z",
          "a": 0,
          "r": 16
        }
      ],
      "expected": {
        "actions": {
          "a": "retired",
          "b": "floor_kept",
          "c": "retired"
        },
        "retireFloor": true
      }
    },
    {
      "name": "breaks a rate tie by more decisions",
      "min": 15,
      "percent": 10,
      "personas": [
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        },
        {
          "id": "b",
          "held": false,
          "t": "2026-01-02T00:00:00.000000Z",
          "a": 0,
          "r": 20
        }
      ],
      "expected": {
        "actions": {
          "a": "retired",
          "b": "floor_kept"
        },
        "retireFloor": true
      }
    },
    {
      "name": "breaks a tie of decisions by the newest persona",
      "min": 15,
      "percent": 10,
      "personas": [
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        },
        {
          "id": "b",
          "held": false,
          "t": "2026-01-02T00:00:00.000000Z",
          "a": 0,
          "r": 15
        }
      ],
      "expected": {
        "actions": {
          "a": "retired",
          "b": "floor_kept"
        },
        "retireFloor": true
      }
    },
    {
      "name": "breaks a full tie by the smallest id",
      "min": 15,
      "percent": 10,
      "personas": [
        {
          "id": "b",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        },
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        }
      ],
      "expected": {
        "actions": {
          "a": "floor_kept",
          "b": "retired"
        },
        "retireFloor": true
      }
    },
    {
      "name": "prefers the higher rate over more decisions",
      "min": 15,
      "percent": 20,
      "personas": [
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 3,
          "r": 17
        },
        {
          "id": "b",
          "held": false,
          "t": "2026-01-02T00:00:00.000000Z",
          "a": 4,
          "r": 26
        }
      ],
      "expected": {
        "actions": {
          "a": "floor_kept",
          "b": "retired"
        },
        "retireFloor": true
      }
    },
    {
      "name": "flags a held persona below the bar and retires the other",
      "min": 15,
      "percent": 5,
      "personas": [
        {
          "id": "a",
          "held": true,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        },
        {
          "id": "b",
          "held": false,
          "t": "2026-01-02T00:00:00.000000Z",
          "a": 0,
          "r": 15
        }
      ],
      "expected": {
        "actions": {
          "a": "flagged",
          "b": "retired"
        },
        "retireFloor": false
      }
    },
    {
      "name": "needs no floor when a held persona stays active",
      "min": 15,
      "percent": 5,
      "personas": [
        {
          "id": "a",
          "held": true,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        }
      ],
      "expected": {
        "actions": {
          "a": "flagged"
        },
        "retireFloor": false
      }
    },
    {
      "name": "retires nothing below the minimum",
      "min": 15,
      "percent": 5,
      "personas": [
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 14
        },
        {
          "id": "b",
          "held": false,
          "t": "2026-01-02T00:00:00.000000Z",
          "a": 0,
          "r": 3
        }
      ],
      "expected": {
        "actions": {
          "a": "kept",
          "b": "kept"
        },
        "retireFloor": false
      }
    },
    {
      "name": "keeps a single persona that is bad as the floor",
      "min": 15,
      "percent": 5,
      "personas": [
        {
          "id": "a",
          "held": false,
          "t": "2026-01-01T00:00:00.000000Z",
          "a": 0,
          "r": 15
        }
      ],
      "expected": {
        "actions": {
          "a": "floor_kept"
        },
        "retireFloor": true
      }
    },
    {
      "name": "decides nothing for no persona",
      "min": 15,
      "percent": 5,
      "personas": [],
      "expected": {
        "actions": {},
        "retireFloor": false
      }
    }
  ],
  "exhausted": [
    {
      "name": "plan found every pair exhausted",
      "planStatus": "exhausted",
      "sent": 0,
      "persisted": 0,
      "newPeople": 0,
      "unsettled": 0,
      "expected": true
    },
    {
      "name": "planned, every send persisted and found nobody new",
      "planStatus": "planned",
      "sent": 3,
      "persisted": 3,
      "newPeople": 0,
      "unsettled": 0,
      "expected": true
    },
    {
      "name": "planned, one send found someone new",
      "planStatus": "planned",
      "sent": 3,
      "persisted": 3,
      "newPeople": 1,
      "unsettled": 0,
      "expected": false
    },
    {
      "name": "planned, one send failed",
      "planStatus": "planned",
      "sent": 3,
      "persisted": 2,
      "newPeople": 0,
      "unsettled": 0,
      "expected": false
    },
    {
      "name": "planned, one search still unsettled",
      "planStatus": "planned",
      "sent": 3,
      "persisted": 3,
      "newPeople": 0,
      "unsettled": 1,
      "expected": false
    },
    {
      "name": "planned but nothing sent",
      "planStatus": "planned",
      "sent": 0,
      "persisted": 0,
      "newPeople": 0,
      "unsettled": 0,
      "expected": false
    },
    {
      "name": "not reached by the plan",
      "planStatus": "not_reached",
      "sent": 0,
      "persisted": 0,
      "newPeople": 0,
      "unsettled": 0,
      "expected": false
    },
    {
      "name": "exhausted even with unsettled searches",
      "planStatus": "exhausted",
      "sent": 0,
      "persisted": 0,
      "newPeople": 0,
      "unsettled": 2,
      "expected": true
    }
  ],
  "clusterNew": [
    {
      "name": "first time a cluster exists",
      "clusters": 1,
      "totalRejects": 3,
      "answeredTotalRejects": null,
      "minRejects": 3,
      "expected": true
    },
    {
      "name": "answered at 3, 4 now",
      "clusters": 1,
      "totalRejects": 4,
      "answeredTotalRejects": 3,
      "minRejects": 3,
      "expected": false
    },
    {
      "name": "answered at 3, 5 now",
      "clusters": 1,
      "totalRejects": 5,
      "answeredTotalRejects": 3,
      "minRejects": 3,
      "expected": false
    },
    {
      "name": "answered at 3, 6 now",
      "clusters": 1,
      "totalRejects": 6,
      "answeredTotalRejects": 3,
      "minRejects": 3,
      "expected": true
    },
    {
      "name": "no clusters",
      "clusters": 0,
      "totalRejects": 9,
      "answeredTotalRejects": null,
      "minRejects": 3,
      "expected": false
    },
    {
      "name": "no clusters, answered",
      "clusters": 0,
      "totalRejects": 9,
      "answeredTotalRejects": 3,
      "minRejects": 3,
      "expected": false
    },
    {
      "name": "a minimum of 1 asks again on the next reject",
      "clusters": 1,
      "totalRejects": 4,
      "answeredTotalRejects": 3,
      "minRejects": 1,
      "expected": true
    }
  ],
  "reasons": [
    {
      "name": "reuses when nothing changed",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": false,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "reuse",
        "reasons": [],
        "trigger": null
      }
    },
    {
      "name": "starts with no active persona",
      "input": {
        "activePersonaCount": 0,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": false,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["first"],
        "trigger": "first"
      }
    },
    {
      "name": "starts when no run ever completed",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": false,
        "briefChanged": false,
        "lessonsChanged": false,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["first"],
        "trigger": "first"
      }
    },
    {
      "name": "rewrites after a brief change",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": true,
        "lessonsChanged": false,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["brief_changed"],
        "trigger": "brief_changed"
      }
    },
    {
      "name": "rewrites when the floor kept a persona",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": false,
        "retireFloor": true,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["retire_floor"],
        "trigger": "feedback"
      }
    },
    {
      "name": "rewrites when every persona is exhausted",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": false,
        "retireFloor": false,
        "allExhausted": true,
        "newClusterCount": 0,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["all_exhausted"],
        "trigger": "feedback"
      }
    },
    {
      "name": "rewrites after a new cluster",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": false,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 1,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["feedback"],
        "trigger": "feedback"
      }
    },
    {
      "name": "rewrites after a new lessons version",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": true,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["lessons"],
        "trigger": "lessons"
      }
    },
    {
      "name": "rewrites when a top company is uncovered",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": false,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 2
      },
      "expected": {
        "decision": "write",
        "reasons": ["uncovered_companies"],
        "trigger": "feedback"
      }
    },
    {
      "name": "names every reason in order and starts with the first",
      "input": {
        "activePersonaCount": 0,
        "hasCompletedRun": true,
        "briefChanged": true,
        "lessonsChanged": true,
        "retireFloor": true,
        "allExhausted": true,
        "newClusterCount": 1,
        "newUncoveredCount": 1
      },
      "expected": {
        "decision": "write",
        "reasons": [
          "first",
          "brief_changed",
          "retire_floor",
          "all_exhausted",
          "feedback",
          "lessons",
          "uncovered_companies"
        ],
        "trigger": "first"
      }
    },
    {
      "name": "records a brief change before the rest",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": true,
        "lessonsChanged": true,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 2,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["brief_changed", "feedback", "lessons"],
        "trigger": "brief_changed"
      }
    },
    {
      "name": "maps lessons before uncovered companies",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": true,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 0,
        "newUncoveredCount": 1
      },
      "expected": {
        "decision": "write",
        "reasons": ["lessons", "uncovered_companies"],
        "trigger": "lessons"
      }
    },
    {
      "name": "maps a cluster before lessons",
      "input": {
        "activePersonaCount": 2,
        "hasCompletedRun": true,
        "briefChanged": false,
        "lessonsChanged": true,
        "retireFloor": false,
        "allExhausted": false,
        "newClusterCount": 1,
        "newUncoveredCount": 0
      },
      "expected": {
        "decision": "write",
        "reasons": ["feedback", "lessons"],
        "trigger": "feedback"
      }
    }
  ]
}
$upkeep_vectors$);

select is(pg_temp.q($q$select pg_catalog.count(*) filter (where private.autonomous_sourcing_company_low_approval(
      (vector.value ->> 'approved')::integer + (vector.value ->> 'rejected')::integer,
      (vector.value ->> 'approved')::integer, (vector.value ->> 'min')::integer, (vector.value ->> 'percent')::integer)
    is distinct from (vector.value ->> 'expected')::boolean)::text || chr(58) || pg_catalog.count(*)::text
  from upkeep_vectors, pg_catalog.jsonb_array_elements(upkeep_vectors.v -> 'lowApproval') as vector (value)$q$),
  '0:10', '10 approval bar vectors agree with the company rule the persona bar reuses');
select is(pg_temp.q($q$select pg_catalog.count(*) filter (where private.autonomous_sourcing_role_persona_round_exhausted(
      vector.value ->> 'planStatus', (vector.value ->> 'sent')::integer, (vector.value ->> 'persisted')::integer,
      (vector.value ->> 'newPeople')::integer, (vector.value ->> 'unsettled')::integer)
    is distinct from (vector.value ->> 'expected')::boolean)::text || chr(58) || pg_catalog.count(*)::text
  from upkeep_vectors, pg_catalog.jsonb_array_elements(upkeep_vectors.v -> 'exhausted') as vector (value)$q$),
  '0:8', '8 exhaustion vectors agree');
select is(pg_temp.q($q$select pg_catalog.count(*) filter (where private.autonomous_sourcing_role_persona_cluster_is_new(
      (vector.value ->> 'clusters')::integer > 0, (vector.value ->> 'totalRejects')::integer,
      (vector.value ->> 'answeredTotalRejects')::integer, (vector.value ->> 'minRejects')::integer)
    is distinct from (vector.value ->> 'expected')::boolean)::text || chr(58) || pg_catalog.count(*)::text
  from upkeep_vectors, pg_catalog.jsonb_array_elements(upkeep_vectors.v -> 'clusterNew') as vector (value)$q$),
  '0:7', '7 new-cluster vectors agree');
select is(pg_temp.q($q$select pg_catalog.count(*) filter (where private.autonomous_sourcing_role_persona_upkeep_trigger(
      array(select pg_catalog.jsonb_array_elements_text(vector.value -> 'expected' -> 'reasons')))
    is distinct from (vector.value -> 'expected' ->> 'trigger'))::text || chr(58) || pg_catalog.count(*)::text
  from upkeep_vectors, pg_catalog.jsonb_array_elements(upkeep_vectors.v -> 'reasons') as vector (value)$q$),
  '0:13', '13 reason vectors agree with the run trigger map');
select * from finish();
rollback;
