-- PRO-647. After a batch of Member decisions the learning agent reads them with
-- the Role's learnings and drafts the next version. A run is queued when a Role has
-- enough new decisions, or its last ended cycle is decided enough; it reads a
-- snapshot of the Role's own current decisions, the AI run is written before the
-- call, an invalid answer is retried once, and a version is written only when
-- every agent line cites three decisions that agree, never a Member's line, and
-- fits the limit. A Member's save that lands first wins and the cost is kept. A
-- new cycle pins the learnings in force, and the judge reads them through a new
-- worker door.
begin;
select plan(321);

-- Migration 20261123161238 activates the learning prompt (suite 348). The story below starts
-- from the lifecycle before it, so the prompt goes back to its seeded, inactive lifecycle
-- inside this suite's own rolled-back transaction, as suites 333, 336 and 344 do.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id = 'a9000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

create temporary table run_doors (signature text primary key, runtime_role text) on commit drop;
insert into run_doors (signature, runtime_role) values
  ('private.enqueue_due_autonomous_sourcing_learning_runs(integer, uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_learning_run(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_learning_attempt(uuid, uuid)', 'provena_worker'),
  ('private.record_autonomous_sourcing_learning_attempt(uuid, uuid, text, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_learning_run(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_learning_run(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_learning_run(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid)', 'provena_worker'),
  ('private.autonomous_sourcing_learning_reserve_micro_usd()', null),
  ('private.autonomous_sourcing_learning_example_kind(text, text)', null),
  ('private.autonomous_sourcing_current_learnings_version(uuid)', null),
  ('private.autonomous_sourcing_learning_new_decision_count(uuid)', null),
  ('private.autonomous_sourcing_cycle_decided_share(uuid)', null),
  ('private.interrupt_autonomous_sourcing_learning_run(uuid)', null),
  ('private.finish_autonomous_sourcing_learning_run(uuid, text, text, text)', null),
  ('private.autonomous_sourcing_learning_answer_is_valid(jsonb)', null),
  ('private.autonomous_sourcing_learning_counts_are_valid(jsonb)', null);
grant select on run_doors to public;

create temporary table run_tables (table_name text primary key, immutable boolean) on commit drop;
insert into run_tables (table_name, immutable) values
  ('autonomous_sourcing_learning_runs', false),
  ('autonomous_sourcing_learning_run_decisions', true);
grant select on run_tables to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer
  from run_tables as listed
  join pg_catalog.pg_class as class_row on class_row.relname = listed.table_name
    and class_row.relnamespace = 'app'::pg_catalog.regnamespace and class_row.relkind = 'r'),
  2, 'the two learning run tables exist');
select is((select pg_catalog.count(*)::integer
  from run_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  17, 'the eight doors and nine helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261121232130'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from run_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the eight doors run only as the worker runtime and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from run_tables as listed
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('anon'),
    ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'),
    ('references'), ('trigger')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.' || listed.table_name, privilege.privilege_name)),
  0, 'no application login reaches a learning run table');
select is((select pg_catalog.count(*)::integer
  from run_tables as listed
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || listed.table_name, 'select')
    and not pg_catalog.has_table_privilege('provena_backup', 'app.' || listed.table_name, 'insert')),
  2, 'the backup role reads both tables and writes neither');
select is((select pg_catalog.count(*)::integer
  from run_tables as listed
  join pg_catalog.pg_class as class_row on class_row.relname = listed.table_name
    and class_row.relnamespace = 'app'::pg_catalog.regnamespace
  where class_row.relrowsecurity),
  2, 'row level security is on for both tables');
select is((select pg_catalog.string_agg(policy_row.tablename || ':' || policy_row.policyname || ':'
    || policy_row.roles::text, ',' order by policy_row.tablename)
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app' and policy_row.tablename in (select table_name from run_tables)),
  'autonomous_sourcing_learning_run_decisions:backup_select:{provena_backup},'
  || 'autonomous_sourcing_learning_runs:backup_select:{provena_backup}',
  'the only policy on each table is the backup read policy');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_learning_run_decisions'::pg_catalog.regclass
    and trigger_row.tgname = 'autonomous_sourcing_learning_run_decisions_immutable'
    and not trigger_row.tgisinternal),
  1, 'the run decisions carry the immutability trigger');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_learning_runs'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  0, 'and the runs, which change as they run, carry none');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in ('app.autonomous_sourcing_learning_runs'::pg_catalog.regclass,
      'app.autonomous_sourcing_learning_run_decisions'::pg_catalog.regclass)
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of either table reaches the 63 character limit and risks truncation');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join run_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'and no function name reaches it either');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_run_decisions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'run_id,role_id,ref_number,decision_id,decision,judge_verdict,kind,decided_at',
  'a run decision holds ids, codes and a time, no text');
select is((select count(*)::integer from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_runs'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped
    and attribute_row.atttypid = 'text'::pg_catalog.regtype
    and attribute_row.attname not in ('trigger_kind', 'status', 'error_code')),
  0, 'a run holds no free text: its text columns are the trigger, the status and the closed error code');

-- Policy.
select is((select decision_batch_min || ':' || cycle_decided_percent || ':' || learning_decisions_max
  from app.autonomous_sourcing_policy_versions where version_number = 1),
  '10:80:150', 'policy version 1 reads 10 decisions, 80 percent and 150 decisions');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'and no policy row was added');
select is((select pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid)
  from pg_catalog.pg_attrdef as default_row
  join pg_catalog.pg_attribute as attribute_row on attribute_row.attrelid = default_row.adrelid
    and attribute_row.attnum = default_row.adnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname = 'decision_batch_min'), '10',
  'the policy columns are defaulted, so an older insert that lists its own columns still works');
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033401'),
  ('00000000-0000-4000-8000-000000033402'),
  ('00000000-0000-4000-8000-000000033403');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000334' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

-- Helpers read and write as the table owner role and hand the caller's role back.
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
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok
-- when it would have succeeded, else the violated constraint or the SQLSTATE.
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;-- ---------------------------------------------------------------------------
-- Fixtures: Companies, Members, Roles with an approved Role Brain.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000033401',
   'run-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000033402',
   'run-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000033403',
   'run-second@example.test', null, 'active', null);
-- A cycle needs the client's own stage and the stage rule reads the size of every company it plans, so each
-- Company gets a stage and each target company a smaller one, whichever way it is inserted.
create function pg_temp.seed_client_stage() returns trigger language plpgsql
as $function$
begin
  insert into app.client_company_stages (company_id, headcount, source)
  values (new.id, 50, 'provider')
  on conflict do nothing;
  return new;
end
$function$;
create trigger seed_client_stage after insert on app.companies
  for each row execute function pg_temp.seed_client_stage();
create function pg_temp.seed_target_stage() returns trigger language plpgsql
as $function$
begin
  if new.provider_company_id is not null then
    insert into app.autonomous_sourcing_company_stages (
      provider_company_id, lookup_status, headcount, facts_observed_at)
    values (new.provider_company_id, 'found', 10, pg_catalog.now())
    on conflict do nothing;
  end if;
  return new;
end
$function$;
create trigger seed_target_stage
  after insert or update of provider_company_id on app.autonomous_sourcing_target_companies
  for each row execute function pg_temp.seed_target_stage();
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Review Alpha', 'review-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Review Other', 'review-other', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'review-fixture', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'review-fixture-22', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);

-- A Role whose approved Role Brain (version 1) holds two must-haves and an
-- anti-pattern, beside a newer draft (version 2) with other text. Its weekly approval target is
-- the maximum: the decisions below land in the current week, and a Role at its target holds its
-- next round, which would make the cycles these tests request depend on the day they run.
create function pg_temp.mk_role(p_n integer, p_company integer default 21)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_catalog.gen_random_uuid();
  draft_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id, weekly_approval_target)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Review Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11), 50);
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'review-v1-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb),
    (draft_id, new_brain_id, 2, 'human_edit', 1, 'review-v2-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'must_have:2', 'must_have', 'Has led a team of engineers', 1, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'anti_pattern:1', 'anti_pattern', 'Hops jobs every year', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'must_have:1', 'must_have', 'NEWERDRAFT one', 0, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'must_have:2', 'must_have', 'NEWERDRAFT two', 1, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'anti_pattern:1', 'anti_pattern', 'NEWERDRAFT hop', 0, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id,
    latest_approved_version_id = approved_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer) to public;
select pg_temp.mk_role(n) from pg_catalog.generate_series(1, 4) as role_number(n);
reset role;

-- A valid persona for a target, the way the persona stage stores one.
create function pg_temp.pj(p_target uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
grant execute on function pg_temp.pj(uuid) to public;

-- A cycle the way production gets one up to its judge stage: the Member requests it,
-- the worker's target stage claims it, the first company is identified and has a
-- persona and a planned search, and the claim is released.
create function pg_temp.mk_cycle(p_role integer) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000033401', pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(requested.cycle_id);
  perform 1 from private.release_autonomous_sourcing_cycle(requested.cycle_id,
    claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_update set
    status = 'queued',
    provider_company_id = 'exa-' || p_role::text || '-' || target_update.rank::text,
    domain = 'company-' || target_update.rank::text || '.example.test'
  where target_update.role_id = pg_temp.tid(p_role * 100)
    and target_update.status = 'pending_lookup';
  select target_select.id into target_id
  from app.autonomous_sourcing_target_companies as target_select
  where target_select.role_id = pg_temp.tid(p_role * 100) and target_select.rank = 1;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id,
    coalesce((select pg_catalog.max(existing.version_number)
      from app.autonomous_sourcing_persona_versions as existing
      where existing.target_company_id = target_id), 0) + 1,
    'human_edit', 1, pg_temp.pj(target_id),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.autonomous_sourcing_searches (role_id, cycle_id, target_company_id,
    persona_version_id)
  values (pg_temp.tid(p_role * 100), requested.cycle_id, target_id, version_id);
  update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now(),
    searches_planned_at = pg_catalog.now(), status = 'searching'
  where id = requested.cycle_id;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
grant execute on function pg_temp.mk_cycle(integer) to public;

-- A person with a profile snapshot, a result a search found, and the judgement that
-- queued it. The verdict decides the readings the judge stored; the result ends in the
-- status the judge's verdict gives it unless p_status says otherwise. Each result is
-- judged p_age_minutes ago, so a test can order the queue.
create function pg_temp.judged(p_role integer, p_label text, p_verdict text default 'strong',
  p_age_minutes integer default 0, p_status text default null,
  p_title text default null, p_company text default null, p_headline text default null,
  p_profile jsonb default '{}'::jsonb, p_hits jsonb default '[]'::jsonb) returns uuid
language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid;
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  readings jsonb;
  search_row app.autonomous_sourcing_searches%rowtype;
begin
  cycle_ref := pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid;
  if cycle_ref is null then
    cycle_ref := pg_temp.mk_cycle(p_role);
  end if;
  readings := case p_verdict
    when 'strong' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Managed a team of eight engineers.'))
    when 'maybe' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
  end;
  set local role provena_migrator;
  select * into search_row from app.autonomous_sourcing_searches
  where autonomous_sourcing_searches.cycle_id = cycle_ref;
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum,
    observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || p_label, p_headline, p_title,
    p_company,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.')
      || p_profile,
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (result_ref, search_row.role_id, person_ref, snapshot_ref, cycle_ref, search_row.id,
    search_row.target_company_id, 'awaiting_judgement');
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  select batch_ref, search_row.role_id, cycle_ref,
    coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted',
    array[result_ref], 1, pg_catalog.now()
  from app.autonomous_sourcing_judgement_batches as batch_row
  where batch_row.cycle_id = cycle_ref;
  insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
    attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
    reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
    created_at)
  select search_row.role_id, result_ref, cycle_ref, batch_ref, 1, 'judged', p_verdict, p_verdict,
    readings, p_hits, 'The profile fits the role as the Role Brain describes it.',
    (select prompt_row.id from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_judgement'),
    brain_row.latest_approved_version_id, snapshot_ref, 1,
    pg_catalog.now() - pg_catalog.make_interval(mins => p_age_minutes)
  from app.role_brains as brain_row where brain_row.role_id = search_row.role_id;
  update app.autonomous_sourcing_results as result_update set
    status = coalesce(p_status, case p_verdict when 'no' then 'hidden' else 'queued' end)
  where result_update.id = result_ref;
  execute pg_catalog.format('set local role %I', caller);
  return result_ref;
end
$function$;
grant execute on function pg_temp.judged(integer, text, text, integer, text, text, text, text, jsonb, jsonb) to public;

-- What a result was found for, read back as the owner.
create function pg_temp.person_of(p_result uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format('select person_id::text from app.autonomous_sourcing_results where id = %L',
    p_result))::uuid
$function$;
create function pg_temp.rstate(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result_row.status || ':' || (result_row.shown_at is not null)::text
    from app.autonomous_sourcing_results as result_row where result_row.id = %L$q$, p_result))
$function$;
grant execute on function pg_temp.person_of(uuid), pg_temp.rstate(uuid) to public;

create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000334' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.auth(integer) to public;

-- Every call of a door is kept, so a test can read the ids it returned.
create temporary table calls (n serial primary key, door text, outcome text, decision_id uuid,
  candidacy_id uuid, was_replayed boolean) on commit drop;
grant all on calls to public;
grant usage on sequence calls_n_seq to public;

create function pg_temp.approve(p_role integer, p_result uuid, p_expected uuid default null,
  p_picks text[] default '{}', p_note text default null, p_dwell integer default 4200,
  p_key uuid default pg_catalog.gen_random_uuid(), p_member integer default 11,
  p_correlation uuid default pg_catalog.gen_random_uuid(), p_auth integer default null)
returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.approve_autonomous_sourcing_result(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100), p_result, p_expected, p_picks, p_note, p_dwell,
    p_key, p_correlation);
  execute pg_catalog.format('set local role %I', caller);
  insert into calls (door, outcome, decision_id, candidacy_id, was_replayed)
  values ('approve', r.outcome, r.decision_id, r.candidacy_id, r.was_replayed);
  return r.outcome;
end
$function$;
create function pg_temp.reject(p_role integer, p_result uuid, p_picks text[] default '{}',
  p_note text default null, p_dwell integer default 4200,
  p_key uuid default pg_catalog.gen_random_uuid(), p_member integer default 11,
  p_auth integer default null)
returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.reject_autonomous_sourcing_result(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100), p_result, p_picks, p_note, p_dwell, p_key,
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into calls (door, outcome, decision_id, candidacy_id, was_replayed)
  values ('reject', r.outcome, r.decision_id, null, r.was_replayed);
  return r.outcome;
end
$function$;
create function pg_temp.last_decision() returns uuid language sql as $function$
  select decision_id from calls order by n desc limit 1
$function$;
create function pg_temp.last_candidacy() returns uuid language sql as $function$
  select candidacy_id from calls order by n desc limit 1
$function$;
grant execute on function pg_temp.approve(integer, uuid, uuid, text[], text, integer, uuid, integer, uuid, integer),
  pg_temp.reject(integer, uuid, text[], text, integer, uuid, integer, integer),
  pg_temp.last_decision(), pg_temp.last_candidacy() to public;


-- ---------------------------------------------------------------------------
-- Helpers for the learning run doors
-- ---------------------------------------------------------------------------

-- Every worker door answers one row, kept as json so a test reads any column of it.
create function pg_temp.wcall(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select to_jsonb(call_row) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.wrows(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select coalesce(jsonb_agg(to_jsonb(call_row)), ''[]''::jsonb) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
grant execute on function pg_temp.wcall(text), pg_temp.wrows(text) to public;

create function pg_temp.counts() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('droppedDismissed', 0, 'droppedDuplicate', 0,
    'droppedMixedOutcome', 0, 'droppedOverLimit', 0, 'droppedPersonalData', 0,
    'droppedProtected', 0, 'droppedUncited', 1, 'examplesFilled', 2)
$function$;
create function pg_temp.w_enqueue(p_batch integer default 25) returns jsonb language sql as $function$
  select pg_temp.wrows(pg_catalog.format(
    'select * from private.enqueue_due_autonomous_sourcing_learning_runs(%s, %L)', p_batch,
    '00000000-0000-4000-8000-000000334999'))
$function$;
create function pg_temp.w_claim(p_run uuid) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.claim_autonomous_sourcing_learning_run(%L)', p_run))
$function$;
create function pg_temp.w_begin(p_run uuid, p_token uuid) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_learning_attempt(%L, %L)', p_run, p_token))
$function$;
create function pg_temp.w_record(p_run uuid, p_ai uuid, p_outcome text, p_code text default null,
  p_cost bigint default 70000, p_status text default 'calculated') returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format(
    'select * from private.record_autonomous_sourcing_learning_attempt(%L, %L, %L, %L, 20000, 3000, %L, %L)',
    p_run, p_ai, p_outcome, p_code, p_cost, p_status))
$function$;
create function pg_temp.w_complete(p_run uuid, p_token uuid, p_ai uuid, p_answer jsonb,
  p_counts jsonb default null, p_cost bigint default 70000, p_status text default 'calculated')
returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format(
    'select * from private.complete_autonomous_sourcing_learning_run(%L, %L, %L, %L::jsonb, %L::jsonb, 20000, 3000, %L, %L)',
    p_run, p_token, p_ai, p_answer::text,
    coalesce(p_counts, pg_temp.counts())::text, p_cost, p_status))
$function$;
create function pg_temp.w_fail(p_run uuid, p_token uuid, p_code text) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.fail_autonomous_sourcing_learning_run(%L, %L, %L)', p_run, p_token, p_code))
$function$;
create function pg_temp.w_dead(p_run uuid) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.dead_letter_autonomous_sourcing_learning_run(%L)', p_run))
$function$;
grant execute on function pg_temp.w_enqueue(integer), pg_temp.w_claim(uuid), pg_temp.w_begin(uuid, uuid),
  pg_temp.w_record(uuid, uuid, text, text, bigint, text),
  pg_temp.w_complete(uuid, uuid, uuid, jsonb, jsonb, bigint, text),
  pg_temp.w_fail(uuid, uuid, text), pg_temp.w_dead(uuid), pg_temp.counts() to public;

-- An answer: lines are [basedOnLine, text, decision numbers]; examples are decision numbers.
create function pg_temp.line(p_based integer, p_text text, p_decisions integer[]) returns jsonb
language sql as $function$
  select pg_catalog.jsonb_build_object('basedOnLine', p_based, 'text', p_text,
    'decisions', pg_catalog.to_jsonb(p_decisions))
$function$;
create function pg_temp.ans(p_lines jsonb, p_examples integer[]) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('lines', p_lines, 'examples', pg_catalog.to_jsonb(p_examples))
$function$;
grant execute on function pg_temp.line(integer, text, integer[]), pg_temp.ans(jsonb, integer[]) to public;

-- Decisions, in the order Members made them. A decision is made on a fresh result the
-- judge gave p_verdict; a judge no is drawn into the reject sample so it can be approved.
-- decided_at is then rewritten (the immutability trigger lifted for one statement) so
-- the order of a test does not depend on a transaction's single timestamp.
create function pg_temp.set_decided(p_decision uuid, p_minutes integer) returns void
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.autonomous_sourcing_review_decisions disable trigger autonomous_sourcing_review_decisions_immutable;
  update app.autonomous_sourcing_review_decisions set decided_at = pg_catalog.now() - pg_catalog.make_interval(mins => p_minutes)
  where id = p_decision;
  alter table app.autonomous_sourcing_review_decisions enable trigger autonomous_sourcing_review_decisions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.decide(p_role integer, p_label text, p_decision text, p_verdict text,
  p_minutes integer, p_note text default null) returns uuid language plpgsql as $function$
declare result_ref uuid; decision_ref uuid;
begin
  result_ref := pg_temp.judged(p_role, p_label, p_verdict);
  if p_verdict = 'no' then
    perform pg_temp.x(pg_catalog.format(
      'update app.autonomous_sourcing_results set reject_sample = true where id = %L', result_ref));
  end if;
  if p_decision = 'approved' then
    perform pg_temp.approve(p_role, result_ref, null, '{}', p_note);
  else
    perform pg_temp.reject(p_role, result_ref, array['wrong_level'], p_note);
  end if;
  decision_ref := pg_temp.last_decision();
  perform pg_temp.set_decided(decision_ref, p_minutes);
  return decision_ref;
end
$function$;
grant execute on function pg_temp.set_decided(uuid, integer),
  pg_temp.decide(integer, text, text, text, integer, text) to public;

-- Switch the learning prompt on or off for a test, with the immutability trigger lifted for one statement.
create function pg_temp.prompt_active(p_active boolean) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions set activated_at = case when p_active then pg_catalog.now() end
  where capability = 'autonomous_sourcing_learning' and version_number = 1;
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.prompt_active(boolean) to public;

-- The latest run of a Role, as a row of columns read as the owner.
create function pg_temp.run_of(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_runs where role_id = %L order by created_at desc, id desc limit 1',
    pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.run_col(p_run uuid, p_column text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select %I::text from app.autonomous_sourcing_learning_runs where id = %L', p_column, p_run))
$function$;
create function pg_temp.job_of(p_run uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select job_row.status::text || '':'' || coalesce(job_row.error_code, ''-'') || '':'' || (job_row.claim_token is not null)::text from app.job_runs as job_row join app.autonomous_sourcing_learning_runs as run_row on run_row.job_run_id = job_row.id where run_row.id = %L', p_run))
$function$;
create function pg_temp.ai_of(p_ai uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select status::text || '':'' || coalesce(error_code, ''-'') || '':'' || coalesce(cost_calculation_status, ''-'') || '':'' || coalesce(cost_micro_usd::text, ''-'') from app.ai_runs where id = %L', p_ai))
$function$;
create function pg_temp.set_cap(p_role integer, p_cap bigint) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set monthly_cap_micro_usd = %L where role_id = %L', p_cap, pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.run_of(integer), pg_temp.run_col(uuid, text), pg_temp.job_of(uuid),
  pg_temp.ai_of(uuid), pg_temp.set_cap(integer, bigint) to public;

create temporary table st (k text primary key, v text) on commit drop;
grant all on st to public;
create function pg_temp.keep(p_key text, p_value text) returns void language sql as $function$
  insert into st values (p_key, p_value) on conflict (k) do update set v = excluded.v
$function$;
create function pg_temp.kept(p_key text) returns text language sql as $function$
  select v from st where k = p_key
$function$;
grant execute on function pg_temp.keep(text, text), pg_temp.kept(text) to public;

-- A Member saves the Role's learnings, as the web does.
create temporary table ed (n serial primary key, outcome text, version_id uuid,
  version_number integer, lock_version bigint) on commit drop;
grant all on ed to public;
grant usage on sequence ed_n_seq to public;
create function pg_temp.l(p_source uuid, p_text text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('sourceLineId', p_source, 'text', p_text)
$function$;
create function pg_temp.edit(p_role integer, p_version uuid, p_lock bigint, p_lines jsonb)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.edit_autonomous_sourcing_learnings(pg_temp.tid(11),
    pg_temp.auth(11), pg_temp.tid(p_role * 100), p_version, p_lock, p_lines,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into ed (outcome, version_id, version_number, lock_version)
  values (r.outcome, r.version_id, r.version_number, r.lock_version);
  return r.outcome;
end
$function$;
create function pg_temp.last_edit() returns ed language sql as $function$
  select * from ed order by n desc limit 1
$function$;
grant execute on function pg_temp.l(uuid, text), pg_temp.edit(integer, uuid, bigint, jsonb), pg_temp.last_edit() to public;
create function pg_temp.ptr(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pointer_row.current_version_id::text || ':'
    || pointer_row.lock_version::text from app.autonomous_sourcing_learnings as pointer_row
    where pointer_row.role_id = %L$q$, pg_temp.tid(p_role * 100))), 'none')
$function$;
create function pg_temp.vers(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select count(*)::text from app.autonomous_sourcing_learning_versions where role_id = %L', pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.ptr(integer), pg_temp.vers(integer) to public;

-- The next run of a Role: the Role's earlier failed or superseded runs are put past the
-- six hour wait, the cron queues, and the new run's id is kept.
create function pg_temp.next_run(p_role integer) returns uuid language plpgsql as $function$
declare queued jsonb;
begin
  perform pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs
    set completed_at = pg_catalog.now() - interval '7 hours'
    where role_id = %L and status = 'failed'$q$, pg_temp.tid(p_role * 100)));
  queued := pg_temp.w_enqueue();
  if pg_catalog.jsonb_array_length(queued) <> 1 or (queued -> 0 ->> 'role_id')::uuid <> pg_temp.tid(p_role * 100) then
    raise exception 'one run was not queued for role %: %', p_role, queued;
  end if;
  return (queued -> 0 ->> 'run_id')::uuid;
end
$function$;
-- Claim, begin: a run ready for its answer. Keeps run, token and AI run under a key.
create function pg_temp.start(p_role integer, p_key text) returns void language plpgsql as $function$
declare run_ref uuid := pg_temp.next_run(p_role); c jsonb; b jsonb;
begin
  c := pg_temp.w_claim(run_ref);
  b := pg_temp.w_begin(run_ref, (c ->> 'claim_token')::uuid);
  if b ->> 'outcome' <> 'admitted' then
    raise exception 'begin refused: %', b ->> 'outcome';
  end if;
  perform pg_temp.keep(p_key || '.run', run_ref::text);
  perform pg_temp.keep(p_key || '.token', c ->> 'claim_token');
  perform pg_temp.keep(p_key || '.ai', b ->> 'ai_run_id');
  perform pg_temp.keep(p_key || '.ctx', (b -> 'context_json')::text);
end
$function$;
create function pg_temp.finish(p_key text, p_answer jsonb, p_counts jsonb default null,
  p_cost bigint default 70000, p_status text default 'calculated') returns jsonb language sql as $function$
  select pg_temp.w_complete(pg_temp.kept(p_key || '.run')::uuid, pg_temp.kept(p_key || '.token')::uuid,
    pg_temp.kept(p_key || '.ai')::uuid, p_answer, p_counts, p_cost, p_status)
$function$;
create function pg_temp.krun(p_key text) returns uuid language sql as $function$ select pg_temp.kept(p_key || '.run')::uuid $function$;
create function pg_temp.kai(p_key text) returns uuid language sql as $function$ select pg_temp.kept(p_key || '.ai')::uuid $function$;
grant execute on function pg_temp.next_run(integer), pg_temp.start(integer, text),
  pg_temp.finish(text, jsonb, jsonb, bigint, text), pg_temp.krun(text), pg_temp.kai(text) to public;

-- ---------------------------------------------------------------------------
-- Enqueue
-- ---------------------------------------------------------------------------

-- Nine new decisions are not a batch, and a prompt that is not active queues nothing.
select pg_temp.decide(1, 'enq-' || n::text, 'rejected', 'maybe', 100 - n)
from pg_catalog.generate_series(1, 9) as decision_number(n);
select is(pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.autonomous_sourcing_review_decisions where role_id = %L', pg_temp.tid(100))),
  '9', 'Role 1 has made nine decisions');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_learning_new_decision_count(%L)::text', pg_temp.tid(100))), '9',
  'and all nine are new: it has no learnings');
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'an inactive learning prompt queues nothing');
select pg_temp.prompt_active(true);
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'nine new decisions are not a batch');
select is(pg_temp.q('select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_runs'), '0',
  'and no run was written');
select throws_ok($q$select * from private.enqueue_due_autonomous_sourcing_learning_runs(0, '00000000-0000-4000-8000-000000334999')$q$,
  '42501', null, 'the worker door is not callable by the test login');

set local role provena_worker;
select throws_ok($q$select * from private.enqueue_due_autonomous_sourcing_learning_runs(0, '00000000-0000-4000-8000-000000334999')$q$,
  '22023', 'The learning run batch is invalid.', 'a batch of zero is refused');
select throws_ok($q$select * from private.enqueue_due_autonomous_sourcing_learning_runs(101, '00000000-0000-4000-8000-000000334999')$q$,
  '22023', 'The learning run batch is invalid.', 'a batch over a hundred is refused');
select throws_ok($q$select * from private.enqueue_due_autonomous_sourcing_learning_runs(5, null)$q$,
  '22023', 'The learning run batch is invalid.', 'a missing correlation id is refused');
reset role;

-- The tenth decision makes the batch: one run, one event, one job run, one audit row.
select pg_temp.decide(1, 'enq-10', 'rejected', 'maybe', 90);
select is(pg_temp.q(pg_catalog.format('select decision_batch_min::text from private.current_autonomous_sourcing_policy()')), '10',
  'the batch is the policy''s ten');
select pg_temp.keep('enq1', pg_temp.w_enqueue()::text);
select is(pg_catalog.jsonb_array_length(pg_temp.kept('enq1')::jsonb), 1, 'ten new decisions queue one run');
select is((pg_temp.kept('enq1')::jsonb -> 0 ->> 'trigger_kind'), 'decision_batch', 'for the decision batch');
select is((pg_temp.kept('enq1')::jsonb -> 0 ->> 'role_id'), pg_temp.tid(100)::text, 'of Role 1');
select is(pg_temp.run_col(pg_temp.run_of(1), 'status'), 'queued', 'the run is queued');
select is(pg_temp.run_col(pg_temp.run_of(1), 'new_decision_count'), '10', 'with the count it was queued for');
select is(pg_temp.run_col(pg_temp.run_of(1), 'trigger_cycle_id') is null, true, 'and no trigger cycle');
select is(pg_temp.job_of(pg_temp.run_of(1)), 'pending:-:false', 'its job run is pending and unclaimed');
select is(pg_temp.q(pg_catalog.format($q$select job_row.job_type || ':' || job_row.workload_lane || ':' || job_row.subject_type || ':' || job_row.attempt_number::text || ':' || (job_row.workflow_outbox_event_id is not null)::text from app.job_runs as job_row join app.autonomous_sourcing_learning_runs as run_row on run_row.job_run_id = job_row.id where run_row.id = %L$q$, pg_temp.run_of(1))),
  'update-autonomous-sourcing-learnings-v1:bulk:autonomous_sourcing_learning_run:1:true', 'the job has the reviewed shape');
select is(pg_temp.q(pg_catalog.format($q$select (select array_agg(key order by key) from jsonb_object_keys(event_row.payload_json) as key)::text || ':' || event_row.event_type from app.outbox_events as event_row where event_row.aggregate_id = %L$q$, pg_temp.run_of(1))),
  '{candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion}:provena/autonomous-sourcing-learnings.update.requested.v1',
  'the event names the run by id and carries identifiers only');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.payload_json ->> 'recordId') = %L from app.outbox_events as event_row where event_row.aggregate_id = %L$q$, pg_temp.run_of(1), pg_temp.run_of(1))),
  'true', 'whose record is the run');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json -> 'triggerKind')::text || ':' || (select array_agg(key order by key) from jsonb_object_keys(audit_row.after_json) as key)::text from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.learning_run_requested' and audit_row.resource_id = %L$q$, pg_temp.run_of(1))),
  '"decision_batch":{jobRunId,newDecisionCount,roleId,runId,triggerCycleId,triggerKind}',
  'the audit row holds ids, the trigger and a count');
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a Role with a run in flight is not queued again');
select is(pg_temp.q('select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_runs'), '1',
  'and still has one run');

-- ---------------------------------------------------------------------------
-- Claim and begin: Role 1's run
-- ---------------------------------------------------------------------------

select is(pg_temp.w_claim(pg_catalog.gen_random_uuid()) ->> 'outcome', 'not_found', 'an unknown run is not found');
select pg_temp.keep('run1', pg_temp.run_of(1)::text);
select pg_temp.keep('c1', pg_temp.w_claim(pg_temp.kept('run1')::uuid)::text);
select is(pg_temp.kept('c1')::jsonb ->> 'outcome', 'claimed', 'a queued run is claimed');
select is((pg_temp.kept('c1')::jsonb ->> 'attempt_count'), '0', 'with no attempt made yet');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'status'), 'drafting', 'and it is drafting');
select is(pg_temp.job_of(pg_temp.kept('run1')::uuid), 'processing:-:true', 'its job is leased');
select is((pg_temp.kept('c1')::jsonb ->> 'lease_expires_at')::timestamptz = pg_catalog.now() + interval '660 seconds', true,
  'for 660 seconds');
select is(pg_temp.w_claim(pg_temp.kept('run1')::uuid) ->> 'outcome', 'busy', 'a live lease is busy');
select is(pg_temp.w_claim(pg_temp.kept('run1')::uuid) ->> 'claim_token' is null, true, 'and hands out no token');
select is(pg_temp.w_begin(pg_temp.kept('run1')::uuid, pg_catalog.gen_random_uuid()) ->> 'outcome', 'stale',
  'a begin with another token is stale');
select is(pg_temp.w_begin(null, null) ->> 'outcome', 'invalid_request', 'a begin with no run is invalid');
select is(pg_temp.w_begin(pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) ->> 'outcome', 'not_found',
  'a begin on an unknown run is not found');

-- Begin: the first attempt pins the base and saves the decisions.
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'base_lock_version') is null, true, 'nothing is pinned before the first begin');
select pg_temp.keep('b1', pg_temp.w_begin(pg_temp.kept('run1')::uuid, (pg_temp.kept('c1')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kept('b1')::jsonb ->> 'outcome', 'admitted', 'the first attempt is admitted');
select is(pg_temp.kept('b1')::jsonb ->> 'attempt_number', '1', 'as attempt 1');
select is(pg_temp.kept('b1')::jsonb ->> 'model' || ':' || (pg_temp.kept('b1')::jsonb ->> 'reasoning_effort'), 'gpt-6-sol:medium',
  'on the stored prompt''s model and effort');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'base_lock_version'), '0', 'the base is a Role with no learnings: lock version 0');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'base_version_id') is null, true, 'and no version');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'decisions_sent'), '10', 'ten decisions were saved');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'prompt_version_id'), 'a9000000-0000-4000-8000-000000000001',
  'with the prompt pinned');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'policy_version_id'), 'a5000000-0000-4000-8000-000000000001',
  'and the policy');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'role_brain_version_id'),
  pg_temp.q(pg_catalog.format('select latest_approved_version_id::text from app.role_brains where role_id = %L', pg_temp.tid(100))),
  'and the approved Role Brain');
select is(pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_run_decisions where run_id = %L and role_id = %L', pg_temp.kept('run1'), pg_temp.tid(100))),
  '10', 'the snapshot holds ten decisions of this Role');
select is(pg_temp.q(pg_catalog.format('select string_agg(ref_number::text, '','' order by ref_number) from app.autonomous_sourcing_learning_run_decisions where run_id = %L', pg_temp.kept('run1'))),
  '1,2,3,4,5,6,7,8,9,10', 'numbered from 1');
select is(pg_temp.q(pg_catalog.format($q$select (select decided_at from app.autonomous_sourcing_learning_run_decisions where run_id = %1$L and ref_number = 1) > (select decided_at from app.autonomous_sourcing_learning_run_decisions where run_id = %1$L and ref_number = 10)$q$, pg_temp.kept('run1'))),
  'true', 'the newest decision is number 1');
select is((pg_temp.kept('b1')::jsonb -> 'context_json' -> 'decisions' -> 0 ->> 'number') || ':' || (pg_temp.kept('b1')::jsonb -> 'context_json' -> 'decisions' -> 9 ->> 'number'),
  '1:10', 'the context lists them by number');
select is((select string_agg(key, ',' order by key) from jsonb_object_keys(pg_temp.kept('b1')::jsonb -> 'context_json') as key),
  'decisions,dismissedLines,limits,lines,roleBrain', 'the context holds only the decisions, lines, Role Brain and limits');
select is((select string_agg(key, ',' order by key) from jsonb_object_keys(pg_temp.kept('b1')::jsonb -> 'context_json' -> 'decisions' -> 0) as key),
  'decision,judgeVerdict,kind,note,number,quickPicks,targetCompany',
  'and a decision carries no profile, title, name, link or judge reason');
select is(pg_temp.kept('b1')::jsonb -> 'context_json' -> 'decisions' -> 0 -> 'targetCompany' ->> 'name', 'Aurora Pay',
  'but the target company''s name');
select is(pg_temp.kept('b1')::jsonb -> 'context_json' -> 'limits', '{"lines": 15, "examples": 10, "humanLines": 0}'::jsonb,
  'the limits are the policy''s');
select is(pg_temp.kept('b1')::jsonb -> 'context_json' -> 'roleBrain' -> 'mustHaves', '["Five years running payment systems", "Has led a team of engineers"]'::jsonb,
  'the Role Brain items are the approved version''s, in order');
select is(pg_temp.kept('b1')::jsonb -> 'context_json' -> 'roleBrain' -> 'targetBackgrounds', '[]'::jsonb,
  'and a section with no item is an empty list');
select is(pg_temp.ai_of((pg_temp.kept('b1')::jsonb ->> 'ai_run_id')::uuid), 'processing:-:-:-', 'the AI run is written as processing before the call');
select is(pg_temp.q(pg_catalog.format($q$select (select array_agg(key order by key) from jsonb_object_keys(input_manifest_json) as key)::text from app.ai_runs where id = %L$q$, pg_temp.kept('b1')::jsonb ->> 'ai_run_id')),
  '{attemptNumber,baseLearningsVersionId,decisionsSent,policyVersionId,promptVersionId,roleBrainVersionId,roleId,runId,schemaVersion}',
  'whose manifest holds ids and counts only');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'attempt_count'), '1', 'the run counts one attempt');
select is(pg_temp.w_begin(pg_temp.kept('run1')::uuid, (pg_temp.kept('c1')::jsonb ->> 'claim_token')::uuid) ->> 'outcome', 'stale',
  'an attempt still open under a live claim has not settled, so none begins');

-- A lapsed lease: the open attempt is interrupted and charged, and the second attempt reads the same decisions.
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
  where id = (select job_run_id from app.autonomous_sourcing_learning_runs where id = %L)$q$, pg_temp.kept('run1')));
select pg_temp.keep('c2', pg_temp.w_claim(pg_temp.kept('run1')::uuid)::text);
select is(pg_temp.kept('c2')::jsonb ->> 'outcome', 'claimed', 'a lapsed lease is claimed again');
select is((pg_temp.kept('c2')::jsonb ->> 'attempt_count'), '1', 'with the attempt it had made');
select is(pg_temp.ai_of((pg_temp.kept('b1')::jsonb ->> 'ai_run_id')::uuid), 'failed:workflow_interrupted:unknown:-',
  'the attempt a crash left is failed as interrupted with an unknown cost');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'ai_cost_micro_usd'), '250000', 'and the run is charged the reserve');
select pg_temp.keep('b2', pg_temp.w_begin(pg_temp.kept('run1')::uuid, (pg_temp.kept('c2')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kept('b2')::jsonb ->> 'outcome' || ':' || (pg_temp.kept('b2')::jsonb ->> 'attempt_number'), 'admitted:2',
  'the second attempt is admitted');
select is(pg_temp.kept('b2')::jsonb -> 'context_json' -> 'decisions', pg_temp.kept('b1')::jsonb -> 'context_json' -> 'decisions',
  'and reads exactly the decisions, with the same numbers, the first attempt read');
select is(pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_run_decisions where run_id = %L', pg_temp.kept('run1'))),
  '10', 'the snapshot was not taken again');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.ai_runs where capability = 'autonomous_sourcing_learning' and input_manifest_json ->> 'runId' = %L$q$, pg_temp.kept('run1'))),
  '2', 'the run has two AI runs');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
  where id = (select job_run_id from app.autonomous_sourcing_learning_runs where id = %L)$q$, pg_temp.kept('run1')));
select pg_temp.keep('c3', pg_temp.w_claim(pg_temp.kept('run1')::uuid)::text);
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'ai_cost_micro_usd'), '500000', 'a second lost attempt is charged the reserve again');
select is(pg_temp.w_begin(pg_temp.kept('run1')::uuid, (pg_temp.kept('c3')::jsonb ->> 'claim_token')::uuid) ->> 'outcome', 'attempts_exhausted',
  'a run that made two attempts makes no third');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.ai_runs where capability = 'autonomous_sourcing_learning' and input_manifest_json ->> 'runId' = %L$q$, pg_temp.kept('run1'))),
  '2', 'and still has two AI runs');

-- Fail: the door the worker uses when it cannot continue.
select is(pg_temp.w_fail(pg_temp.kept('run1')::uuid, pg_catalog.gen_random_uuid(), 'attempt_interrupted') ->> 'outcome', 'stale',
  'a fail with another token is stale');
select is(pg_temp.w_fail(pg_temp.kept('run1')::uuid, (pg_temp.kept('c3')::jsonb ->> 'claim_token')::uuid, 'made_up') ->> 'outcome', 'invalid_request',
  'a code outside the closed list is invalid');
select is(pg_temp.w_fail(pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'no_decisions') ->> 'outcome', 'not_found',
  'an unknown run is not found');
select is(pg_temp.w_fail(pg_temp.kept('run1')::uuid, (pg_temp.kept('c3')::jsonb ->> 'claim_token')::uuid, 'attempt_interrupted') ->> 'outcome', 'failed',
  'the claim holder ends the run');
select is(pg_temp.run_col(pg_temp.kept('run1')::uuid, 'status') || ':' || pg_temp.run_col(pg_temp.kept('run1')::uuid, 'error_code'), 'failed:attempt_interrupted',
  'as failed with the closed code');
select is(pg_temp.job_of(pg_temp.kept('run1')::uuid), 'failed:attempt_interrupted:false', 'and its job failed with it');
select is(pg_temp.w_fail(pg_temp.kept('run1')::uuid, (pg_temp.kept('c3')::jsonb ->> 'claim_token')::uuid, 'attempt_interrupted') ->> 'outcome', 'replayed',
  'a repeat is replayed');
select is(pg_temp.w_claim(pg_temp.kept('run1')::uuid) ->> 'outcome', 'stale', 'an ended run cannot be claimed');
select is(pg_temp.w_dead(pg_temp.kept('run1')::uuid) ->> 'outcome', 'replayed', 'nor dead-lettered');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'errorCode') || ':' || (select array_agg(key order by key) from jsonb_object_keys(audit_row.after_json) as key)::text from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.learning_run_failed' and audit_row.resource_id = %L$q$, pg_temp.kept('run1'))),
  'attempt_interrupted:{attemptCount,errorCode,jobRunId,roleId,runId,status}', 'the audit row holds ids, the closed code and a count');

-- ---------------------------------------------------------------------------
-- Role 3: twelve decisions of every kind, then the doors that settle a run
-- ---------------------------------------------------------------------------

-- Oldest first. Newest first they are d1..d12: d1 d2 reject, d3 approval, d4 overrule
-- (an approved judge no), d5 d6 d7 approval, d8 overrule (a rejected judge strong), d9 d10 d11 d12 reject.
select pg_temp.decide(3, 'r3-1', 'rejected', 'no', 120);
select pg_temp.decide(3, 'r3-2', 'rejected', 'no', 110);
select pg_temp.decide(3, 'r3-3', 'rejected', 'maybe', 100);
select pg_temp.decide(3, 'r3-4', 'rejected', 'maybe', 90);
select pg_temp.decide(3, 'r3-5', 'rejected', 'strong', 80);
select pg_temp.decide(3, 'r3-6', 'approved', 'strong', 70);
select pg_temp.decide(3, 'r3-7', 'approved', 'strong', 60);
select pg_temp.decide(3, 'r3-8', 'approved', 'maybe', 50);
select pg_temp.decide(3, 'r3-9', 'approved', 'no', 40);
select pg_temp.keep('d10', pg_temp.decide(3, 'r3-10', 'approved', 'strong', 30, 'Wrong stage, but a strong team.')::text);
select pg_temp.keep('d11', pg_temp.decide(3, 'r3-11', 'rejected', 'maybe', 20)::text);
select pg_temp.decide(3, 'r3-12', 'rejected', 'maybe', 10);

-- Another Role's decisions never appear in this Role's snapshot.
select pg_temp.decide(4, 'r4-1', 'rejected', 'maybe', 5);

-- The kind a decision belongs to, in SQL and in the domain, for every combination.
select is(pg_temp.q($q$select pg_catalog.string_agg(combo.decision || ':' || coalesce(combo.verdict, 'null') || '=' ||
    private.autonomous_sourcing_learning_example_kind(combo.decision, combo.verdict), ',' order by combo.decision, combo.verdict nulls last)
  from (values ('approved', 'strong'), ('approved', 'maybe'), ('approved', 'no'), ('approved', null),
    ('rejected', 'strong'), ('rejected', 'maybe'), ('rejected', 'no'), ('rejected', null)) as combo(decision, verdict)$q$),
  'approved:maybe=approval,approved:no=overrule,approved:strong=approval,approved:null=approval,rejected:maybe=reject,rejected:no=reject,rejected:strong=overrule,rejected:null=reject',
  'an approval of a judge no and a rejection of a judge strong are overrules, the rest agree');
select is(pg_temp.q('select private.autonomous_sourcing_learning_example_kind(''maybe'', ''no'') is null'), 'true',
  'and a decision outside the closed set has no kind');

-- A. Two invalid answers: charged each time, the second ends the run.
select pg_temp.start(3, 'a');
select is(pg_temp.ai_of(pg_temp.kai('a')), 'processing:-:-:-', 'the first attempt''s AI run is processing');
select is(pg_temp.w_record(pg_temp.krun('a'), pg_temp.kai('a'), 'output_invalid') ->> 'outcome', 'retry',
  'a first invalid answer asks for another attempt');
select is(pg_temp.ai_of(pg_temp.kai('a')), 'failed:learning_output_invalid:calculated:70000',
  'the attempt is settled with its priced cost');
select is(pg_temp.run_col(pg_temp.krun('a'), 'status') || ':' || pg_temp.run_col(pg_temp.krun('a'), 'ai_cost_micro_usd')
  || ':' || pg_temp.run_col(pg_temp.krun('a'), 'attempt_count'), 'drafting:70000:1', 'and charged to the run');
select is(pg_temp.job_of(pg_temp.krun('a')), 'pending:-:false', 'the job is pending again, with no claim');
select is(pg_temp.w_record(pg_temp.krun('a'), pg_temp.kai('a'), 'output_invalid') ->> 'outcome', 'replayed',
  'a repeat of the record is replayed and charges nothing');
select is(pg_temp.run_col(pg_temp.krun('a'), 'ai_cost_micro_usd'), '70000', 'the cost is unchanged');
select pg_temp.keep('a.c2', pg_temp.w_claim(pg_temp.krun('a'))::text);
select pg_temp.keep('a.b2', pg_temp.w_begin(pg_temp.krun('a'), (pg_temp.kept('a.c2')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kept('a.b2')::jsonb ->> 'attempt_number', '2', 'the second attempt begins');
select is(pg_temp.w_record(pg_temp.krun('a'), (pg_temp.kept('a.b2')::jsonb ->> 'ai_run_id')::uuid, 'output_invalid') ->> 'outcome', 'failed',
  'a second invalid answer ends the run');
select is(pg_temp.run_col(pg_temp.krun('a'), 'status') || ':' || pg_temp.run_col(pg_temp.krun('a'), 'error_code') || ':'
  || pg_temp.run_col(pg_temp.krun('a'), 'ai_cost_micro_usd'), 'failed:output_invalid:140000',
  'failed with output_invalid, both attempts charged');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.ai_runs where capability = 'autonomous_sourcing_learning' and input_manifest_json ->> 'runId' = %L$q$, pg_temp.krun('a'))),
  '2', 'and exactly two AI runs exist');
select is(pg_temp.job_of(pg_temp.krun('a')), 'failed:output_invalid:false', 'its job failed');
select is(pg_temp.vers(3), '0', 'no version was written');

-- Arguments the record door refuses.
select is(pg_temp.w_record(pg_temp.krun('a'), pg_temp.kai('a'), 'made_up') ->> 'outcome', 'invalid_request', 'an outcome outside the closed set is invalid');
select is(pg_temp.w_record(pg_temp.krun('a'), pg_temp.kai('a'), 'provider_failed') ->> 'outcome', 'invalid_request', 'a provider failure with no code is invalid');
select is(pg_temp.w_record(pg_temp.krun('a'), pg_temp.kai('a'), 'output_invalid', 'provider_timeout') ->> 'outcome', 'invalid_request', 'an invalid answer with a code is invalid');
select is(pg_temp.w_record(pg_temp.krun('a'), pg_temp.kai('a'), 'agent_unavailable', 'provider_timeout') ->> 'outcome', 'invalid_request', 'an agent that is unavailable gives one of four codes');
select is(pg_temp.w_record(pg_temp.krun('a'), pg_catalog.gen_random_uuid(), 'output_invalid') ->> 'outcome', 'not_found', 'an AI run that is not the run''s current one is not found');
set local role provena_worker;
select throws_ok($q$select * from private.record_autonomous_sourcing_learning_attempt(
  gen_random_uuid(), gen_random_uuid(), 'output_invalid', null, 1, 1, null, 'calculated')$q$,
  '22023', 'AI run cost is invalid.', 'a calculated status with no amount is refused');
reset role;

-- B. A call with no usable cost is charged the reserve.
select pg_temp.start(3, 'b');
select is(pg_temp.w_record(pg_temp.krun('b'), pg_temp.kai('b'), 'provider_failed', 'provider_timeout', null, 'unknown') ->> 'outcome', 'failed',
  'a provider failure ends the run, with no second attempt');
select is(pg_temp.run_col(pg_temp.krun('b'), 'status') || ':' || pg_temp.run_col(pg_temp.krun('b'), 'error_code') || ':'
  || pg_temp.run_col(pg_temp.krun('b'), 'ai_cost_micro_usd'), 'failed:provider_timeout:250000',
  'with the provider''s code and the reserve charged for an unknown cost');
select is(pg_temp.ai_of(pg_temp.kai('b')), 'failed:provider_timeout:unknown:-', 'the AI run keeps the unknown cost');
select pg_temp.start(3, 'b2');
select is(pg_temp.w_record(pg_temp.krun('b2'), pg_temp.kai('b2'), 'provider_failed', 'provider_rate_limited', null, 'unpriced') ->> 'outcome', 'failed',
  'a model with no price is a failure too');
select is(pg_temp.run_col(pg_temp.krun('b2'), 'ai_cost_micro_usd') || ':' || pg_temp.ai_of(pg_temp.kai('b2')), '250000:failed:provider_rate_limited:unpriced:-',
  'charged the reserve, and the AI run records that it was never priced');
select pg_temp.start(3, 'c');
select is(pg_temp.w_record(pg_temp.krun('c'), pg_temp.kai('c'), 'agent_unavailable', 'configuration_unavailable', null, 'unknown') ->> 'outcome', 'failed',
  'an agent that is not configured ends the run');
select is(pg_temp.run_col(pg_temp.krun('c'), 'error_code') || ':' || pg_temp.run_col(pg_temp.krun('c'), 'ai_cost_micro_usd'), 'configuration_unavailable:0',
  'at no cost: nothing was sent');

-- A Member writes two lines of their own.
select is(pg_temp.edit(3, null, 0, pg_catalog.jsonb_build_array(pg_temp.l(null, 'Prefer leaders who ran a team'),
  pg_temp.l(null, 'Avoid pure agency backgrounds'))), 'edited', 'a Member saves two lines');
select pg_temp.keep('v1', (pg_temp.last_edit()).version_id::text);
select is(pg_temp.ptr(3), pg_temp.kept('v1') || ':1', 'the pointer names that version at lock version 1');

-- D. Answers the database refuses, each on a run of its own. The run ends, the cost is
-- kept, and nothing is written.
create function pg_temp.refuse(p_key text, p_answer jsonb) returns text language plpgsql as $function$
declare r jsonb;
begin
  perform pg_temp.start(3, p_key);
  r := pg_temp.finish(p_key, p_answer);
  return (r ->> 'outcome') || '|' || pg_temp.run_col(pg_temp.krun(p_key), 'status') || ':'
    || coalesce(pg_temp.run_col(pg_temp.krun(p_key), 'error_code'), '-') || '|' || pg_temp.ai_of(pg_temp.kai(p_key))
    || '|' || pg_temp.run_col(pg_temp.krun(p_key), 'ai_cost_micro_usd') || '|' || pg_temp.vers(3) || '|'
    || pg_temp.job_of(pg_temp.krun(p_key));
end
$function$;
grant execute on function pg_temp.refuse(text, jsonb) to public;
select is(pg_temp.refuse('d1', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'Two decisions are not a pattern.', array[1, 2])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'a line that cites two decisions is refused, the run fails and its cost is kept');
select is(pg_temp.refuse('d2', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'Some are approved, some rejected.', array[1, 2, 3])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'a line whose decisions have mixed outcomes is refused');
select is(pg_temp.refuse('d3', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'A decision the run never read.', array[1, 2, 99])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'a line that cites a number the run never read is refused');
select is(pg_temp.refuse('d4', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'One decision cited twice.', array[1, 1, 2])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'a line that cites one decision twice cites fewer than three');
select is(pg_temp.refuse('d5', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(1, 'A rewrite of the Member''s line.', array[1, 2, 9])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'a line that rewrites a Member''s line is refused');
select is(pg_temp.refuse('d6', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(7, 'A rewrite of a line that is not there.', array[1, 2, 9])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'a line that rewrites a line the base version does not have is refused');
select is(pg_temp.refuse('d7', pg_temp.ans((select pg_catalog.jsonb_agg(pg_temp.line(null, 'Pattern number ' || n::text || '.', array[1, 2, 9]))
    from pg_catalog.generate_series(1, 14) as line_number(n)), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'fourteen agent lines beside the Member''s two do not fit fifteen');
select is(pg_temp.refuse('d8', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'A good line.', array[1, 2, 9])), array[1])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'examples that miss a kind the run read are refused');
select is(pg_temp.refuse('d9', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'avoid PURE agency backgrounds', array[1, 2, 9])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'a line that repeats a Member''s line in other case is refused');
select is(pg_temp.refuse('d10', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'A good line.', array[1, 2, 9])), array[1, 1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'an example named twice is refused');
select is(pg_temp.refuse('d11', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'A good line.', array[1, 2, 9])), array[1, 3, 4, 2, 5, 6, 7, 8, 9, 10, 11])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'eleven examples are over the limit of ten');
select is(pg_temp.refuse('d12', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'The same line.', array[1, 2, 9]), pg_temp.line(null, 'the SAME line.', array[3, 5, 6])), array[1, 3, 4])),
  'completion_refused|failed:completion_refused|failed:completion_refused:calculated:70000|70000|1|failed:completion_refused:false',
  'two agent lines with the same text are refused');
-- The one run of D that is refused on its shape writes nothing: the run stays open.
select pg_temp.start(3, 'e');
select is(pg_temp.finish('e', '{"lines": []}'::jsonb) ->> 'outcome', 'invalid_request', 'an answer missing its examples is invalid');
select is(pg_temp.finish('e', pg_catalog.jsonb_build_object('lines', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('text', 'x')), 'examples', '[]'::jsonb)) ->> 'outcome', 'invalid_request',
  'a line missing its keys is invalid');
select is(pg_temp.finish('e', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, ' padded ', array[1, 2, 9])), array[1])) ->> 'outcome', 'invalid_request',
  'a line that is not trimmed is invalid');
select is(pg_temp.finish('e', pg_temp.ans('[]'::jsonb, array[1]), pg_catalog.jsonb_build_object('droppedUncited', 1)) ->> 'outcome', 'invalid_request',
  'counts with a missing key are invalid');
select is(pg_temp.finish('e', pg_temp.ans('[]'::jsonb, array[1]), pg_catalog.jsonb_set(pg_temp.counts(), '{droppedUncited}', '-1')) ->> 'outcome', 'invalid_request',
  'and a negative count is invalid');
select is(pg_temp.w_complete(pg_temp.krun('e'), null, pg_temp.kai('e'), pg_temp.ans('[]'::jsonb, array[1])) ->> 'outcome', 'invalid_request',
  'a missing claim token is invalid');
select is(pg_temp.run_col(pg_temp.krun('e'), 'status') || ':' || pg_temp.ai_of(pg_temp.kai('e')), 'drafting:processing:-:-:-',
  'none of them changed the run or its AI run');
select is(pg_temp.w_complete(pg_catalog.gen_random_uuid(), pg_temp.kept('e.token')::uuid, pg_temp.kai('e'), pg_temp.ans('[]'::jsonb, array[1])) ->> 'outcome', 'not_found',
  'an unknown run is not found');
select is(pg_temp.w_complete(pg_temp.krun('e'), pg_temp.kept('e.token')::uuid, pg_catalog.gen_random_uuid(), pg_temp.ans('[]'::jsonb, array[1])) ->> 'outcome', 'not_found',
  'an AI run that is not the run''s current one is not found');
-- A claim lost: the paid call is settled and charged, nothing is kept, the run stays open for its claim.
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
  where id = (select job_run_id from app.autonomous_sourcing_learning_runs where id = %L)$q$, pg_temp.krun('e')));
select is(pg_temp.finish('e', pg_temp.ans('[]'::jsonb, array[1, 3, 4])) ->> 'outcome', 'stale',
  'an answer that arrives after the lease lapsed is stale');
select is(pg_temp.ai_of(pg_temp.kai('e')) || '|' || pg_temp.run_col(pg_temp.krun('e'), 'ai_cost_micro_usd') || '|' || pg_temp.vers(3),
  'cancelled:claim_lost:calculated:70000|70000|1', 'its cost is settled and charged, and no version was written');
select is(pg_temp.run_col(pg_temp.krun('e'), 'status'), 'drafting', 'the run is left for the claim that holds it');
select is(pg_temp.finish('e', pg_temp.ans('[]'::jsonb, array[1, 3, 4])) ->> 'outcome', 'replayed', 'and a repeat finds the AI run closed');
select is(pg_temp.run_col(pg_temp.krun('e'), 'ai_cost_micro_usd'), '70000', 'without a second charge');
-- That run goes on to end as failed, so the Role can be queued again.
select pg_temp.keep('e.c2', pg_temp.w_claim(pg_temp.krun('e'))::text);
select is(pg_temp.w_fail(pg_temp.krun('e'), (pg_temp.kept('e.c2')::jsonb ->> 'claim_token')::uuid, 'no_decisions') ->> 'outcome', 'failed',
  'the worker ends it with a closed reason');

-- F. A Member saves while the agent drafts: the Member's version stands.
select pg_temp.start(3, 'f');
select pg_temp.keep('f.line1', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id = %L and ordinal = 0', pg_temp.kept('v1'))));
select pg_temp.keep('f.line2', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id = %L and ordinal = 1', pg_temp.kept('v1'))));
select is(pg_temp.edit(3, pg_temp.kept('v1')::uuid, 1, pg_catalog.jsonb_build_array(pg_temp.l(pg_temp.kept('f.line1')::uuid, 'Prefer leaders who ran a team'),
  pg_temp.l(pg_temp.kept('f.line2')::uuid, 'Avoid pure agency backgrounds'), pg_temp.l(null, 'Mention the team size'))), 'edited',
  'a Member adds a third line after the agent began');
select pg_temp.keep('v2', (pg_temp.last_edit()).version_id::text);
select is(pg_temp.finish('f', pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'Agency backgrounds keep being rejected.', array[1, 2, 9])), array[1, 3, 4])) ->> 'outcome', 'superseded',
  'the agent''s answer is discarded as superseded');
select is(pg_temp.vers(3) || ':' || pg_temp.ptr(3), '2:' || pg_temp.kept('v2') || ':2', 'no version was written and the Member''s stands');
select is(pg_temp.run_col(pg_temp.krun('f'), 'status') || ':' || coalesce(pg_temp.run_col(pg_temp.krun('f'), 'error_code'), '-') || ':' || pg_temp.run_col(pg_temp.krun('f'), 'ai_cost_micro_usd'),
  'superseded:-:70000', 'the run is superseded and its cost is kept');
select is(pg_temp.run_col(pg_temp.krun('f'), 'completed_at')::timestamptz = pg_catalog.now() and pg_temp.run_col(pg_temp.krun('f'), 'result_version_id') is null, true,
  'it has ended and holds no version');
select is(pg_temp.ai_of(pg_temp.kai('f')), 'cancelled:stale_superseded:calculated:70000', 'the AI run is cancelled as stale superseded, with its priced cost');
select is(pg_temp.job_of(pg_temp.krun('f')), 'cancelled:stale_superseded:false', 'and its job is cancelled');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'status') || ':' || (select array_agg(key order by key) from jsonb_object_keys(audit_row.after_json) as key)::text from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.learning_run_superseded' and audit_row.resource_id = %L$q$, pg_temp.krun('f'))),
  'superseded:{attemptCount,errorCode,jobRunId,roleId,runId,status}', 'one audit row says so, with ids and counts only');

-- G. A valid answer: a version of the Member's lines, then the agent's.
select pg_temp.start(3, 'g');
select is(pg_temp.kept('g.ctx')::jsonb -> 'lines', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('number', 1, 'origin', 'human', 'text', 'Prefer leaders who ran a team'),
    pg_catalog.jsonb_build_object('number', 2, 'origin', 'human', 'text', 'Avoid pure agency backgrounds'),
    pg_catalog.jsonb_build_object('number', 3, 'origin', 'human', 'text', 'Mention the team size')),
  'the agent is given the base version''s lines with their numbers and origins');
select is(pg_temp.kept('g.ctx')::jsonb -> 'limits', '{"lines": 15, "examples": 10, "humanLines": 3}'::jsonb, 'and how many of them are the Member''s');
select is(pg_catalog.jsonb_array_length(pg_temp.kept('g.ctx')::jsonb -> 'decisions'), 12, 'the snapshot holds this Role''s twelve decisions and not Role 4''s');
select is((select string_agg(entry ->> 'kind', ',' order by (entry ->> 'number')::integer)
  from jsonb_array_elements(pg_temp.kept('g.ctx')::jsonb -> 'decisions') as entry),
  'reject,reject,approval,overrule,approval,approval,approval,overrule,reject,reject,reject,reject',
  'with the kind of each, newest first');
select is(pg_temp.kept('g.ctx')::jsonb -> 'decisions' -> 2 ->> 'note', 'Wrong stage, but a strong team.', 'a decision''s note is handed over whole');
select is(pg_temp.kept('g.ctx')::jsonb -> 'decisions' -> 0 ->> 'note', null, 'and a decision with none has none');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_learning_run_decisions as snapshot_row
  join app.autonomous_sourcing_review_decisions as decision_row on decision_row.id = snapshot_row.decision_id
  where snapshot_row.run_id = %L and decision_row.role_id <> %L$q$, pg_temp.krun('g'), pg_temp.tid(300))), '0',
  'every decision in the snapshot belongs to the run''s Role');
select pg_temp.keep('g.counts', pg_catalog.jsonb_build_object('droppedDismissed', 1, 'droppedDuplicate', 2, 'droppedMixedOutcome', 3,
  'droppedOverLimit', 4, 'droppedPersonalData', 5, 'droppedProtected', 6, 'droppedUncited', 7, 'examplesFilled', 1)::text);
select pg_temp.keep('g.r', pg_temp.finish('g', pg_temp.ans(pg_catalog.jsonb_build_array(
    pg_temp.line(null, 'Candidates from agencies keep being rejected as the wrong company type.', array[1, 2, 9]),
    pg_temp.line(null, 'Candidates who led a payments team keep being approved.', array[3, 5, 6])), array[1, 3, 4]),
  pg_temp.kept('g.counts')::jsonb)::text);
select is(pg_temp.kept('g.r')::jsonb ->> 'outcome', 'completed', 'the answer is kept');
select is((pg_temp.kept('g.r')::jsonb ->> 'human_lines_kept') || ':' || (pg_temp.kept('g.r')::jsonb ->> 'lines_written') || ':' || (pg_temp.kept('g.r')::jsonb ->> 'examples_written'), '3:2:3',
  'three Member lines kept, two agent lines and three examples written');
select pg_temp.keep('v3', pg_temp.kept('g.r')::jsonb ->> 'version_id');
select is(pg_temp.q(pg_catalog.format($q$select source || ':' || (parent_version_id = %L)::text || ':' || (ai_run_id = %L)::text || ':' || (created_by_member_id is null)::text || ':' || line_count::text || ':' || version_number::text || ':' || (policy_version_id = 'a5000000-0000-4000-8000-000000000001')::text || ':' || (role_brain_version_id is not null)::text from app.autonomous_sourcing_learning_versions where id = %L$q$, pg_temp.kept('v2'), pg_temp.kai('g'), pg_temp.kept('v3'))),
  'agent:true:true:true:5:3:true:true', 'the version is an agent version of the Member''s, from the run''s AI run, of five lines');
select is(pg_temp.q(pg_catalog.format($q$select (version_row.decisions_through_id = (select decision_row.id from app.autonomous_sourcing_review_decisions as decision_row where decision_row.role_id = %2$L order by decision_row.decided_at desc, decision_row.id desc limit 1))::text from app.autonomous_sourcing_learning_versions as version_row where version_row.id = %1$L$q$, pg_temp.kept('v3'), pg_temp.tid(300))),
  'true', 'its watermark is the newest decision the agent read');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(line_row.ordinal::text || '|' || line_row.origin_kind || '|' || (line_row.created_by_member_id is not null)::text || '|' || (line_row.stable_key like 'agent:%%')::text, ';' order by line_row.ordinal) from app.autonomous_sourcing_learning_lines as line_row where line_row.learnings_version_id = %L$q$, pg_temp.kept('v3'))),
  '0|human|true|false;1|human|true|false;2|human|true|false;3|agent|false|true;4|agent|false|true',
  'the Member''s lines come first, then the agent''s in its order');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(new_line.display_text || '=' || old_line.display_text || ':' || (new_line.stable_key = old_line.stable_key)::text || ':' || (new_line.created_by_member_id is not distinct from old_line.created_by_member_id)::text || ':' || (new_line.edited_from_line_id is not distinct from old_line.edited_from_line_id)::text, ';' order by new_line.ordinal) from app.autonomous_sourcing_learning_lines as new_line join app.autonomous_sourcing_learning_lines as old_line on old_line.learnings_version_id = %L and old_line.ordinal = new_line.ordinal where new_line.learnings_version_id = %L and new_line.origin_kind = 'human'$q$, pg_temp.kept('v2'), pg_temp.kept('v3'))),
  'Prefer leaders who ran a team=Prefer leaders who ran a team:true:true:true;Avoid pure agency backgrounds=Avoid pure agency backgrounds:true:true:true;Mention the team size=Mention the team size:true:true:true',
  'each Member line is byte for byte the base''s, with its key, author and lineage');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(line_row.ordinal::text || ':' || (select count(*) from app.autonomous_sourcing_learning_line_decisions as link_row where link_row.line_id = line_row.id)::text, ',' order by line_row.ordinal) from app.autonomous_sourcing_learning_lines as line_row where line_row.learnings_version_id = %L$q$, pg_temp.kept('v3'))),
  '0:0,1:0,2:0,3:3,4:3', 'each agent line cites three decisions');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(snapshot_row.ref_number::text, ',' order by snapshot_row.ref_number) from app.autonomous_sourcing_learning_line_decisions as link_row join app.autonomous_sourcing_learning_lines as line_row on line_row.id = link_row.line_id join app.autonomous_sourcing_learning_run_decisions as snapshot_row on snapshot_row.decision_id = link_row.decision_id and snapshot_row.run_id = %L where line_row.learnings_version_id = %L and line_row.ordinal = 3$q$, pg_temp.krun('g'), pg_temp.kept('v3'))),
  '1,2,9', 'and the ones the answer named');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(example_row.ordinal::text || ':' || example_row.kind || ':' || snapshot_row.ref_number::text, ',' order by example_row.ordinal) from app.autonomous_sourcing_learning_examples as example_row join app.autonomous_sourcing_learning_run_decisions as snapshot_row on snapshot_row.decision_id = example_row.decision_id and snapshot_row.run_id = %L where example_row.learnings_version_id = %L$q$, pg_temp.krun('g'), pg_temp.kept('v3'))),
  '0:reject:1,1:approval:3,2:overrule:4', 'the examples are the decisions named, each with the kind the database derived');
select is(pg_temp.ptr(3), pg_temp.kept('v3') || ':3', 'the pointer moved to the new version, one lock version on');
select is(pg_temp.run_col(pg_temp.krun('g'), 'status') || ':' || (pg_temp.run_col(pg_temp.krun('g'), 'result_version_id') = pg_temp.kept('v3')) || ':' || pg_temp.run_col(pg_temp.krun('g'), 'ai_cost_micro_usd'),
  'completed:true:70000', 'the run is completed with its version and its cost');
select is(pg_temp.q(pg_catalog.format($q$select human_lines_kept::text || lines_written::text || examples_written::text || ':' || dropped_uncited::text || dropped_mixed_outcome::text || dropped_protected::text || dropped_personal_data::text || dropped_duplicate::text || dropped_dismissed::text || dropped_over_limit::text || ':' || examples_filled::text || ':' || decisions_sent::text from app.autonomous_sourcing_learning_runs where id = %L$q$, pg_temp.krun('g'))),
  '323:7365214:1:12', 'the counts the application reported are stored beside what was written');
select is(pg_temp.ai_of(pg_temp.kai('g')) || ':' || pg_temp.q(pg_catalog.format('select (output_json = %L::jsonb)::text from app.ai_runs where id = %L', pg_temp.ans(pg_catalog.jsonb_build_array(
    pg_temp.line(null, 'Candidates from agencies keep being rejected as the wrong company type.', array[1, 2, 9]),
    pg_temp.line(null, 'Candidates who led a payments team keep being approved.', array[3, 5, 6])), array[1, 3, 4])::text, pg_temp.kai('g'))),
  'succeeded:-:calculated:70000:true', 'the AI run succeeded with its priced cost and its answer');
select is(pg_temp.job_of(pg_temp.krun('g')), 'succeeded:-:false', 'and its job succeeded');
select is(pg_temp.q(pg_catalog.format($q$select (select array_agg(key order by key) from jsonb_object_keys(audit_row.after_json) as key)::text from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.learnings_updated' and audit_row.resource_id = %L$q$, pg_temp.kept('v3'))),
  '{counts,decisionsSent,examplesWritten,humanLinesKept,linesWritten,lockVersion,parentVersionId,roleId,runId,versionId,versionNumber}',
  'the audit row holds ids and counts only');
select is(pg_temp.finish('g', pg_temp.ans('[]'::jsonb, array[1])) ->> 'outcome', 'replayed', 'a repeat of the completion is replayed');
select is(pg_temp.vers(3) || ':' || pg_temp.run_col(pg_temp.krun('g'), 'ai_cost_micro_usd'), '3:70000', 'with no second version and no second charge');
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'the Role has no new decision past the watermark, so it is not queued again');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_learning_new_decision_count(%L)::text', pg_temp.tid(300))), '0', 'the count of new decisions is zero');

-- ---------------------------------------------------------------------------
-- A second pass: a deleted line is not brought back, a changed mind replaces a
-- decision, the policy caps what a run reads, and an agent line keeps its key.
-- ---------------------------------------------------------------------------

-- A Member deletes the third of their lines: the line is recorded as dismissed.
select pg_temp.keep('v3l0', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id = %L and ordinal = 0', pg_temp.kept('v3'))));
select pg_temp.keep('v3l1', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id = %L and ordinal = 1', pg_temp.kept('v3'))));
select pg_temp.keep('v3l3', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id = %L and ordinal = 3', pg_temp.kept('v3'))));
select pg_temp.keep('v3l4', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id = %L and ordinal = 4', pg_temp.kept('v3'))));
select is(pg_temp.edit(3, pg_temp.kept('v3')::uuid, 3, pg_catalog.jsonb_build_array(
    pg_temp.l(pg_temp.kept('v3l0')::uuid, 'Prefer leaders who ran a team'), pg_temp.l(pg_temp.kept('v3l1')::uuid, 'Avoid pure agency backgrounds'),
    pg_temp.l(pg_temp.kept('v3l3')::uuid, 'Candidates from agencies keep being rejected as the wrong company type.'),
    pg_temp.l(pg_temp.kept('v3l4')::uuid, 'Candidates who led a payments team keep being approved.'))), 'edited',
  'a Member deletes one of their lines');
select pg_temp.keep('v4', (pg_temp.last_edit()).version_id::text);

-- A Member changes their mind about the rejection d11 of the first twelve, and nine more decisions follow.
select pg_temp.approve(3, pg_temp.q(pg_catalog.format('select result_id::text from app.autonomous_sourcing_review_decisions where id = %L', pg_temp.kept('d11')))::uuid,
  pg_temp.kept('d11')::uuid);
select pg_temp.keep('d11b', pg_temp.last_decision()::text);
select pg_temp.set_decided(pg_temp.kept('d11b')::uuid, 0);
select pg_temp.decide(3, 'r3-n' || n::text, 'rejected', 'maybe', n) from pg_catalog.generate_series(1, 9) as n(n);
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_learning_new_decision_count(%L)::text', pg_temp.tid(300))), '10',
  'nine new decisions and a changed mind are ten: the superseded decision does not count');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_review_decisions as decision_row where decision_row.role_id = %L and exists (select 1 from app.autonomous_sourcing_review_decisions as later_row where later_row.supersedes_decision_id = decision_row.id)$q$, pg_temp.tid(300))),
  '1', 'one decision of the Role is superseded');

-- The policy now reads at most fourteen decisions.
select pg_temp.x($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
  learning_decisions_max) values ('a5000000-0000-4000-8000-000000000002', 2, 'migration', 75000000,
  500000000, 50, 15, 14)$q$);
select pg_temp.start(3, 'h');
select is(pg_temp.run_col(pg_temp.krun('h'), 'trigger_kind'), 'decision_batch', 'ten new decisions queue the next run');
select is(pg_temp.run_col(pg_temp.krun('h'), 'policy_version_id'), 'a5000000-0000-4000-8000-000000000002', 'it pins the policy now in force');
select is(pg_temp.run_col(pg_temp.krun('h'), 'decisions_sent'), '14', 'it reads fourteen decisions, the policy''s limit');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_learning_run_decisions where run_id = %L and decision_id = %L$q$, pg_temp.krun('h'), pg_temp.kept('d11'))),
  '0', 'the decision a Member changed their mind about is not read');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_learning_run_decisions where run_id = %L and decision_id = %L and ref_number = 1$q$, pg_temp.krun('h'), pg_temp.kept('d11b'))),
  '1', 'its replacement is the newest decision');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(kind, ',' order by ref_number) from app.autonomous_sourcing_learning_run_decisions where run_id = %L$q$, pg_temp.krun('h'))),
  'approval,reject,reject,reject,reject,reject,reject,reject,reject,reject,reject,approval,overrule,approval',
  'the replacement is the newest, and the kinds follow the outcomes and the judge');
select is(pg_temp.kept('h.ctx')::jsonb -> 'dismissedLines', '["Mention the team size"]'::jsonb, 'the agent is told the line a Member deleted');
select is(pg_temp.kept('h.ctx')::jsonb -> 'lines', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('number', 1, 'origin', 'human', 'text', 'Prefer leaders who ran a team'),
    pg_catalog.jsonb_build_object('number', 2, 'origin', 'human', 'text', 'Avoid pure agency backgrounds'),
    pg_catalog.jsonb_build_object('number', 3, 'origin', 'agent', 'text', 'Candidates from agencies keep being rejected as the wrong company type.'),
    pg_catalog.jsonb_build_object('number', 4, 'origin', 'agent', 'text', 'Candidates who led a payments team keep being approved.')),
  'and the lines of the version a Member left, with their origins');
select is(pg_temp.run_col(pg_temp.krun('h'), 'base_version_id'), pg_temp.kept('v4'), 'the run starts from the Member''s version');
select pg_temp.keep('h.r', pg_temp.finish('h', pg_temp.ans(pg_catalog.jsonb_build_array(
    pg_temp.line(3, 'Agency candidates are rejected as the wrong company type.', array[2, 3, 4]),
    pg_temp.line(4, 'Candidates who led a payments team keep being approved.', array[8, 9, 10]),
    pg_temp.line(null, 'Staffing agencies supply candidates managers rarely approve.', array[5, 6, 7])), array[2, 14, 13]))::text);
select is(pg_temp.kept('h.r')::jsonb ->> 'outcome', 'completed', 'the second agent version is written');
select pg_temp.keep('v5', pg_temp.kept('h.r')::jsonb ->> 'version_id');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(line_row.ordinal::text || ':' || line_row.origin_kind || ':' || (line_row.stable_key = old_row.stable_key)::text || ':' || (line_row.edited_from_line_id is not distinct from case when line_row.display_text = old_row.display_text then old_row.edited_from_line_id else old_row.id end)::text, ';' order by line_row.ordinal)
  from app.autonomous_sourcing_learning_lines as line_row
  join app.autonomous_sourcing_learning_lines as old_row on old_row.learnings_version_id = %L and old_row.ordinal = line_row.ordinal + case when line_row.ordinal >= 2 then 0 else 0 end
  where line_row.learnings_version_id = %L and line_row.ordinal < 4$q$, pg_temp.kept('v4'), pg_temp.kept('v5'))),
  '0:human:true:true;1:human:true:true;2:agent:true:true;3:agent:true:true',
  'a Member''s lines and the agent lines it writes again keep their stable key, and one it rewrote is edited from the line it replaced');
select is(pg_temp.q(pg_catalog.format($q$select (select edited_from_line_id from app.autonomous_sourcing_learning_lines where learnings_version_id = %1$L and ordinal = 2) is not null
  and (select edited_from_line_id from app.autonomous_sourcing_learning_lines where learnings_version_id = %1$L and ordinal = 3) is null
  and (select stable_key from app.autonomous_sourcing_learning_lines where learnings_version_id = %1$L and ordinal = 4) like 'agent:%%'$q$, pg_temp.kept('v5'))),
  'true', 'a rewritten line has a lineage, an unchanged one keeps none, and a new line has its own key');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_learning_lines where learnings_version_id = %L$q$, pg_temp.kept('v5'))),
  '5', 'the version holds the two Member lines and three agent lines');
select is(pg_temp.ptr(3), pg_temp.kept('v5') || ':5', 'and the pointer is at lock version 5');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(example_row.kind || ':' || snapshot_row.ref_number::text, ',' order by example_row.ordinal) from app.autonomous_sourcing_learning_examples as example_row join app.autonomous_sourcing_learning_run_decisions as snapshot_row on snapshot_row.decision_id = example_row.decision_id and snapshot_row.run_id = %L where example_row.learnings_version_id = %L$q$, pg_temp.krun('h'), pg_temp.kept('v5'))),
  'reject:2,approval:14,overrule:13', 'its examples are the three decisions named');

-- ---------------------------------------------------------------------------
-- A new cycle pins the learnings in force, and the judge reads them
-- ---------------------------------------------------------------------------

-- A person with a profile and an awaiting result for a cycle.
create function pg_temp.mk_result(p_cycle uuid, p_label text) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  person_id uuid := pg_catalog.gen_random_uuid();
  snapshot_id uuid := pg_catalog.gen_random_uuid();
  result_id uuid := pg_catalog.gen_random_uuid();
  cycle_row app.autonomous_sourcing_cycles%rowtype;
  search_row app.autonomous_sourcing_searches%rowtype;
begin
  set local role provena_migrator;
  select * into cycle_row from app.autonomous_sourcing_cycles where id = p_cycle;
  select * into search_row from app.autonomous_sourcing_searches where cycle_id = p_cycle;
  insert into app.people (id, full_name) values (person_id, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    profile_json, content_checksum, observed_at)
  values (snapshot_id, person_id, 5, 'Zed Quillfeather ' || p_label,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'currentTitle', 'Staff Engineer',
      'currentCompanyName', 'Acme Payments', 'location', 'London',
      'profileText', 'Led card payment systems.'),
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (result_id, cycle_row.role_id, person_id, snapshot_id, p_cycle, search_row.id,
    search_row.target_company_id, 'awaiting_judgement');
  execute pg_catalog.format('set local role %I', caller);
  return result_id;
end
$function$;
grant execute on function pg_temp.mk_result(uuid, text) to public;

-- Ends every open cycle of a Role.
create function pg_temp.end_cycles(p_role integer) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'completed',
    completed_at = pg_catalog.now() where role_id = %L and status not in ('completed', 'failed')$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.cycle_pin(p_cycle uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format('select learnings_version_id::text from app.autonomous_sourcing_cycles where id = %L', p_cycle)), 'null')
$function$;
-- A cycle one result away from its judge: the prompt is pinned and the stage claimed.
create function pg_temp.judge_ready(p_cycle uuid) returns jsonb language plpgsql as $function$
declare claimed jsonb;
begin
  perform pg_temp.mk_result(p_cycle, 'judge-' || pg_catalog.gen_random_uuid()::text);
  perform pg_temp.wcall(pg_catalog.format('select * from private.pin_autonomous_sourcing_judgement_prompt(%L)', p_cycle));
  claimed := pg_temp.wcall(pg_catalog.format('select * from private.claim_autonomous_sourcing_judgement_stage(%L)', p_cycle));
  return claimed;
end
$function$;
create function pg_temp.batch_of(p_cycle uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_judgement_batches where cycle_id = %L order by batch_index limit 1', p_cycle))::uuid
$function$;
create function pg_temp.settle_row(p_result uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('resultId', p_result, 'status', 'judged', 'modelVerdict', 'strong', 'verdict', 'strong',
    'mustHaveReadings', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met', 'reading', 'met', 'evidence', 'Staff Engineer'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met', 'reading', 'met', 'evidence', 'Staff Engineer')),
    'antiPatternHits', '[]'::jsonb, 'reason', 'Leads payments engineering.', 'invalidReason', null)
$function$;
grant execute on function pg_temp.end_cycles(integer), pg_temp.cycle_pin(uuid), pg_temp.judge_ready(uuid),
  pg_temp.batch_of(uuid), pg_temp.settle_row(uuid) to public;

-- Role 3 holds the agent version v5. The first cycle it opened before any learnings ended
-- with no version; a cycle the web requests now pins v5.
select is(pg_temp.cycle_pin(pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_cycles where role_id = %L order by cycle_number limit 1', pg_temp.tid(300)))::uuid),
  'null', 'a cycle opened before the Role had learnings pins none');
select pg_temp.end_cycles(3);
select pg_temp.keep('cycA', pg_temp.mk_cycle(3)::text);
select is(pg_temp.cycle_pin(pg_temp.kept('cycA')::uuid), pg_temp.kept('v5'), 'a cycle the web requests pins the version in force');
select is(pg_temp.q(pg_catalog.format('select (private.autonomous_sourcing_current_learnings_version(%L)) = %L', pg_temp.tid(300), pg_temp.kept('v5'))), 'true',
  'which is the pointer''s version');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_current_learnings_version(%L) is null', pg_temp.tid(100))), 'true',
  'and a Role with no learnings has none to pin');

-- The judge's door: the learnings the cycle pinned, in order, and the examples without a note.
select pg_temp.keep('jA', pg_temp.judge_ready(pg_temp.kept('cycA')::uuid)::text);
select is(pg_temp.kept('jA')::jsonb ->> 'outcome', 'claimed', 'the judge stage is claimed');
select pg_temp.keep('jA.b', pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_judgement_batch_v2(%L, %L, %L)',
  pg_temp.kept('cycA'), pg_temp.kept('jA')::jsonb ->> 'claim_token', pg_temp.batch_of(pg_temp.kept('cycA')::uuid)))::text);
select is(pg_temp.kept('jA.b')::jsonb ->> 'outcome', 'admitted', 'the second door admits the batch');
select is(pg_temp.kept('jA.b')::jsonb ->> 'learnings_version_id', pg_temp.kept('v5'), 'and names the version the cycle pinned');
select is(pg_temp.kept('jA.b')::jsonb -> 'learnings_json', pg_catalog.jsonb_build_array(
    'Prefer leaders who ran a team', 'Avoid pure agency backgrounds',
    'Agency candidates are rejected as the wrong company type.',
    'Candidates who led a payments team keep being approved.',
    'Staffing agencies supply candidates managers rarely approve.'),
  'with its lines in order');
select is(pg_catalog.jsonb_array_length(pg_temp.kept('jA.b')::jsonb -> 'examples_json'), 3, 'and its three examples');
select is((select string_agg(entry ->> 'kind' || ':' || (entry ->> 'outcome') || ':' || coalesce(entry ->> 'judgeVerdict', '-'), ',' order by ordinality)
  from jsonb_array_elements(pg_temp.kept('jA.b')::jsonb -> 'examples_json') with ordinality as example(entry, ordinality)),
  'reject:rejected:maybe,approval:approved:maybe,overrule:approved:no', 'each as the decision, what the judge had said and the outcome');
select is((select string_agg(distinct key, ',' order by key) from jsonb_array_elements(pg_temp.kept('jA.b')::jsonb -> 'examples_json') as entry,
    jsonb_object_keys(entry) as key),
  'judgeVerdict,kind,outcome,quickPicks', 'an example holds no note, no profile and no person');
select is(pg_temp.q(pg_catalog.format($q$select (input_manifest_json ->> 'learningsVersionId') || ':' || (input_manifest_json ->> 'batchId') from app.ai_runs where id = %L$q$, pg_temp.kept('jA.b')::jsonb ->> 'ai_run_id')),
  pg_temp.kept('v5') || ':' || pg_temp.batch_of(pg_temp.kept('cycA')::uuid)::text, 'the AI run''s manifest records the version beside what it already held');
select is(pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_judgement_batch_v2(%L, %L, %L)',
    pg_temp.kept('cycA'), pg_catalog.gen_random_uuid(), pg_temp.batch_of(pg_temp.kept('cycA')::uuid))) ->> 'outcome',
  'stale', 'any other outcome is the first door''s');
select is(pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_judgement_batch_v2(%L, %L, %L)',
    pg_temp.kept('cycA'), pg_catalog.gen_random_uuid(), pg_temp.batch_of(pg_temp.kept('cycA')::uuid)))::text,
  (select pg_catalog.jsonb_build_object('outcome', 'stale', 'batch_claim_token', null, 'ai_run_id', null, 'attempt_number', null,
    'prompt_version_id', null, 'model', null, 'prompt_template', null, 'output_schema_json', null, 'reasoning_effort', null,
    'projection_version', null, 'role_brain_json', null, 'rows_json', null, 'learnings_version_id', null, 'learnings_json', null,
    'examples_json', null)::text),
  'with nulls for the three new columns');

-- The settle door records the version on every judgement.
select pg_temp.keep('jA.result', pg_temp.q(pg_catalog.format('select batch_row.result_ids[1]::text from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L', pg_temp.batch_of(pg_temp.kept('cycA')::uuid))));
select is(pg_temp.wcall(pg_catalog.format('select * from private.settle_autonomous_sourcing_judgement_batch(%L, %L, %L, ''answered'', %L::jsonb, null, 1000, 2000, 50000, ''calculated'')',
    pg_temp.batch_of(pg_temp.kept('cycA')::uuid), pg_temp.kept('jA.b')::jsonb ->> 'batch_claim_token', pg_temp.kept('jA.b')::jsonb ->> 'ai_run_id',
    pg_catalog.jsonb_build_array(pg_temp.settle_row(pg_temp.kept('jA.result')::uuid))::text)) ->> 'outcome', 'settled', 'the batch is settled');
select is(pg_temp.q(pg_catalog.format('select coalesce(learnings_version_id::text, ''null'') from app.autonomous_sourcing_judgements where result_id = %L', pg_temp.kept('jA.result'))),
  pg_temp.kept('v5'), 'and the judgement records the learnings version the judge read');

-- The first door writes none, as every judgement did before.
select pg_temp.end_cycles(3);
select pg_temp.keep('cycB', pg_temp.mk_cycle(3)::text);
select is(pg_temp.cycle_pin(pg_temp.kept('cycB')::uuid), pg_temp.kept('v5'), 'the next cycle pins it too');
select pg_temp.keep('jB', pg_temp.judge_ready(pg_temp.kept('cycB')::uuid)::text);
select pg_temp.keep('jB.b', pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_judgement_batch(%L, %L, %L)',
  pg_temp.kept('cycB'), pg_temp.kept('jB')::jsonb ->> 'claim_token', pg_temp.batch_of(pg_temp.kept('cycB')::uuid)))::text);
select is(pg_temp.kept('jB.b')::jsonb ->> 'outcome', 'admitted', 'the first door still admits a batch');
select is(pg_temp.q(pg_catalog.format($q$select coalesce(input_manifest_json ->> 'learningsVersionId', 'null') from app.ai_runs where id = %L$q$, pg_temp.kept('jB.b')::jsonb ->> 'ai_run_id')),
  'null', 'with no learnings version in the AI run''s manifest');
select pg_temp.keep('jB.result', pg_temp.q(pg_catalog.format('select batch_row.result_ids[1]::text from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L', pg_temp.batch_of(pg_temp.kept('cycB')::uuid))));
select is(pg_temp.wcall(pg_catalog.format('select * from private.settle_autonomous_sourcing_judgement_batch(%L, %L, %L, ''answered'', %L::jsonb, null, 1000, 2000, 50000, ''calculated'')',
    pg_temp.batch_of(pg_temp.kept('cycB')::uuid), pg_temp.kept('jB.b')::jsonb ->> 'batch_claim_token', pg_temp.kept('jB.b')::jsonb ->> 'ai_run_id',
    pg_catalog.jsonb_build_array(pg_temp.settle_row(pg_temp.kept('jB.result')::uuid))::text)) ->> 'outcome', 'settled', 'the batch is settled');
select is(pg_temp.q(pg_catalog.format('select coalesce(learnings_version_id::text, ''null'') from app.autonomous_sourcing_judgements where result_id = %L', pg_temp.kept('jB.result'))),
  'null', 'and its judgement records no version');

-- The internal door that opens a cycle pins the version in force too.
select pg_temp.end_cycles(3);
select is(pg_temp.q(pg_catalog.format($q$select outcome from private.open_autonomous_sourcing_cycle(%L, %L, 'switch_on')$q$, pg_temp.tid(300), pg_catalog.gen_random_uuid())),
  'opened', 'the internal door opens a cycle');
select is(pg_temp.cycle_pin(pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_cycles where role_id = %L order by cycle_number desc limit 1', pg_temp.tid(300)))::uuid),
  pg_temp.kept('v5'), 'and pins the version in force');

-- ---------------------------------------------------------------------------
-- Which Roles are due, and why a Role is skipped
-- ---------------------------------------------------------------------------

create function pg_temp.new_role(p_n integer) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  perform pg_temp.mk_role(p_n);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.new_role(integer) to public;
select pg_temp.new_role(5);
select pg_temp.new_role(6);

-- Role 6 has ten new decisions and every reason to be skipped is tried alone.
select pg_temp.decide(6, 'r6-' || n::text, 'rejected', 'maybe', 100 - n) from pg_catalog.generate_series(1, 10) as n(n);
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set enabled = false where role_id = %L', pg_temp.tid(600)));
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a Role whose switch is off is skipped');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set enabled = true where role_id = %L', pg_temp.tid(600)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = %L$q$, pg_temp.tid(600)));
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a paused Role is skipped');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set pause_reason = null, paused_at = null where role_id = %L', pg_temp.tid(600)));
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(600)));
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'an archived Role is skipped');
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'active', archived_at = null where id = %L$q$, pg_temp.tid(600)));
select pg_temp.x(pg_catalog.format($q$update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(21)));
select is(pg_temp.w_enqueue() -> 0 ->> 'role_id' is distinct from pg_temp.tid(600)::text, true, 'a Role of an archived Company is skipped');
select pg_temp.x(pg_catalog.format($q$update app.companies set status = 'active', archived_at = null where id = %L$q$, pg_temp.tid(21)));
select pg_temp.x(pg_catalog.format('update app.role_brains set current_version_id = (select id from app.role_brain_versions where role_brain_id = role_brains.id and version_number = 2) where role_id = %L', pg_temp.tid(600)));
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a Role whose Role Brain is not approved and current is skipped');
select pg_temp.x(pg_catalog.format('update app.role_brains set current_version_id = latest_approved_version_id where role_id = %L', pg_temp.tid(600)));
select pg_temp.set_cap(6, 100000);
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a Role with no room under its monthly cap for one attempt is skipped');
select pg_temp.set_cap(6, 250000);
select pg_temp.keep('enq6a', pg_temp.w_enqueue()::text);
select is(pg_catalog.jsonb_array_length(pg_temp.kept('enq6a')::jsonb), 1, 'and a Role with room for exactly one reserve is not');
select pg_temp.set_cap(6, null);
select pg_temp.keep('r6a', pg_temp.kept('enq6a')::jsonb -> 0 ->> 'run_id');
select is(pg_temp.run_col(pg_temp.kept('r6a')::uuid, 'status') || ':' || pg_temp.run_col(pg_temp.kept('r6a')::uuid, 'trigger_kind'), 'queued:decision_batch', 'it was queued for its decisions');

-- A run that fails keeps the Role waiting six hours.
select pg_temp.keep('r6a.c', pg_temp.w_claim(pg_temp.kept('r6a')::uuid)::text);
select is(pg_temp.w_fail(pg_temp.kept('r6a')::uuid, (pg_temp.kept('r6a.c')::jsonb ->> 'claim_token')::uuid, 'monthly_cap_reached') ->> 'outcome', 'failed',
  'a run that finds no room fails');
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'the Role is not queued again straight away');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set completed_at = pg_catalog.now() - interval '5 hours 59 minutes' where id = %L$q$, pg_temp.kept('r6a')));
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'nor five hours and fifty-nine minutes on');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set completed_at = pg_catalog.now() - interval '6 hours 1 minute' where id = %L$q$, pg_temp.kept('r6a')));
select pg_temp.keep('enq6b', pg_temp.w_enqueue()::text);
select is(pg_catalog.jsonb_array_length(pg_temp.kept('enq6b')::jsonb), 1, 'but it is six hours and a minute on');

-- A queued run nothing claimed in an hour ends as dispatch_lost, even with the prompt off.
select pg_temp.keep('r6b', pg_temp.kept('enq6b')::jsonb -> 0 ->> 'run_id');
select pg_temp.prompt_active(false);
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'with the prompt inactive nothing is queued');
select is(pg_temp.run_col(pg_temp.kept('r6b')::uuid, 'status'), 'queued', 'and a run queued a moment ago is left alone');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set created_at = pg_catalog.now() - interval '61 minutes' where id = %L$q$, pg_temp.kept('r6b')));
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a run queued over an hour ago makes the cron queue nothing');
select is(pg_temp.run_col(pg_temp.kept('r6b')::uuid, 'status') || ':' || pg_temp.run_col(pg_temp.kept('r6b')::uuid, 'error_code'), 'failed:dispatch_lost',
  'but it ends as failed, with dispatch_lost');
select is(pg_temp.job_of(pg_temp.kept('r6b')::uuid), 'failed:dispatch_lost:false', 'and its job fails with it');
select is(pg_temp.w_claim(pg_temp.kept('r6b')::uuid) ->> 'outcome', 'stale', 'a late event finds a run that ended');
select pg_temp.prompt_active(true);

-- A run that dies mid-attempt: a live lease is waited out, the attempt is charged, the pointer is untouched.
select pg_temp.keep('r6c', pg_temp.next_run(6)::text);
select pg_temp.keep('r6c.c', pg_temp.w_claim(pg_temp.kept('r6c')::uuid)::text);
select is(pg_temp.w_dead(pg_temp.kept('r6c')::uuid) ->> 'outcome', 'busy', 'a live lease is waited out');
select is((pg_temp.w_dead(pg_temp.kept('r6c')::uuid) ->> 'retry_at')::timestamptz = pg_catalog.now() + interval '660 seconds', true, 'with the time the lease ends to try again');
select is(pg_temp.run_col(pg_temp.kept('r6c')::uuid, 'status'), 'drafting', 'and the run is left as it is');
select pg_temp.keep('r6c.b', pg_temp.w_begin(pg_temp.kept('r6c')::uuid, (pg_temp.kept('r6c.c')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(600))), '250000',
  'an attempt in flight holds one reserve against the Role''s cap');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(600))), '0',
  'and nothing has been spent yet');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
  where id = (select job_run_id from app.autonomous_sourcing_learning_runs where id = %L)$q$, pg_temp.kept('r6c')));
select is(pg_temp.w_dead(pg_temp.kept('r6c')::uuid) ->> 'outcome', 'dead_lettered', 'once the lease has lapsed the run is dead-lettered');
select is(pg_temp.run_col(pg_temp.kept('r6c')::uuid, 'status') || ':' || pg_temp.run_col(pg_temp.kept('r6c')::uuid, 'error_code') || ':' || pg_temp.run_col(pg_temp.kept('r6c')::uuid, 'ai_cost_micro_usd'),
  'failed:workflow_retries_exhausted:250000', 'it fails with retries exhausted and the attempt the crash left is charged the reserve');
select is(pg_temp.ai_of((pg_temp.kept('r6c.b')::jsonb ->> 'ai_run_id')::uuid), 'failed:workflow_interrupted:unknown:-', 'the attempt is failed as interrupted');
select is(pg_temp.job_of(pg_temp.kept('r6c')::uuid), 'dead_lettered:workflow_retries_exhausted:false', 'the job is dead-lettered');
select is(pg_temp.ptr(6), 'none', 'the learnings pointer was never touched');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_current_learnings_version(%L) is null', pg_temp.tid(600))), 'true',
  'so the next cycle pins no newer version than it would have');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(600))), '0', 'nothing is in flight now');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(600))), '250000',
  'and the Role has spent the reserve this month');
select is(pg_temp.w_dead(pg_temp.kept('r6c')::uuid) ->> 'outcome', 'replayed', 'a repeat is replayed');
select is(pg_temp.w_dead(pg_catalog.gen_random_uuid()) ->> 'outcome', 'not_found', 'an unknown run is not found');
select is(pg_temp.w_dead(null) ->> 'outcome', 'not_found', 'and so is a missing one');
select is(pg_temp.w_complete(pg_temp.kept('r6c')::uuid, (pg_temp.kept('r6c.c')::jsonb ->> 'claim_token')::uuid, (pg_temp.kept('r6c.b')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.ans('[]'::jsonb, array[1])) ->> 'outcome', 'replayed', 'an answer that arrives after the dead-letter finds the AI run closed');
select is(pg_temp.vers(6) || ':' || pg_temp.run_col(pg_temp.kept('r6c')::uuid, 'ai_cost_micro_usd'), '0:250000', 'and wrote no version and charged nothing more');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(100))), '500000',
  'a Role''s month spend includes what its failed run cost');

-- Role 2: a nearly decided cycle starts a run with fewer new decisions than a batch.
select pg_temp.keep('s1', pg_temp.judged(2, 'c2-s1', 'maybe')::text);
select pg_temp.keep('s2', pg_temp.judged(2, 'c2-s2', 'maybe')::text);
select pg_temp.keep('s3', pg_temp.judged(2, 'c2-s3', 'maybe')::text);
select pg_temp.keep('n1', pg_temp.judged(2, 'c2-n1', 'no')::text);
select pg_temp.keep('n2', pg_temp.judged(2, 'c2-n2', 'no')::text);
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_results set reject_sample = true where id = %L', pg_temp.kept('n1')));
select pg_temp.end_cycles(2);
select pg_temp.keep('cyc2', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_cycles where role_id = %L order by cycle_number desc limit 1', pg_temp.tid(200))));
select is(pg_temp.q(pg_catalog.format($q$select shown_count::text || ':' || decided_count::text from private.autonomous_sourcing_cycle_decided_share(%L)$q$, pg_temp.kept('cyc2'))),
  '4:0', 'a cycle shows its judged strong and maybe results and the judge no it drew into the sample, and not the other no');
select pg_temp.reject(2, pg_temp.kept('s1')::uuid, array['wrong_level']);
select pg_temp.reject(2, pg_temp.kept('s2')::uuid, array['wrong_level']);
select pg_temp.reject(2, pg_temp.kept('s3')::uuid, array['wrong_level']);
select is(pg_temp.q(pg_catalog.format($q$select shown_count::text || ':' || decided_count::text from private.autonomous_sourcing_cycle_decided_share(%L)$q$, pg_temp.kept('cyc2'))),
  '4:3', 'three of the four shown results are decided');
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'seventy-five percent of a sample that counts as shown is below the policy''s eighty');
select pg_temp.reject(2, pg_temp.kept('n1')::uuid, array['wrong_level']);
select is(pg_temp.q(pg_catalog.format($q$select shown_count::text || ':' || decided_count::text from private.autonomous_sourcing_cycle_decided_share(%L)$q$, pg_temp.kept('cyc2'))),
  '4:4', 'with the sampled result decided every shown result is');
select pg_temp.keep('r2', pg_temp.w_enqueue()::text);
select is(pg_catalog.jsonb_array_length(pg_temp.kept('r2')::jsonb), 1, 'a Role with four new decisions and a fully decided cycle is queued');
select is(pg_temp.kept('r2')::jsonb -> 0 ->> 'trigger_kind', 'cycle_decided', 'for the cycle');
select is(pg_temp.run_col((pg_temp.kept('r2')::jsonb -> 0 ->> 'run_id')::uuid, 'trigger_cycle_id'), pg_temp.kept('cyc2'), 'the run names the cycle');
select is(pg_temp.run_col((pg_temp.kept('r2')::jsonb -> 0 ->> 'run_id')::uuid, 'new_decision_count'), '4', 'and the four new decisions');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'triggerCycleId') from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.learning_run_requested' and audit_row.resource_id = %L$q$, pg_temp.kept('r2')::jsonb -> 0 ->> 'run_id')),
  pg_temp.kept('cyc2'), 'and so does the audit row');

-- Role 5: eighty percent, and a superseded run does not count for its cycle.
select pg_temp.keep('t' || n::text, pg_temp.judged(5, 'c5-' || n::text, 'maybe')::text) from pg_catalog.generate_series(1, 5) as n(n);
select pg_temp.end_cycles(5);
select pg_temp.keep('cyc5', pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_cycles where role_id = %L order by cycle_number desc limit 1', pg_temp.tid(500))));
select pg_temp.reject(5, pg_temp.kept('t' || n::text)::uuid, array['wrong_level']), pg_temp.set_decided(pg_temp.last_decision(), 10 - n) from pg_catalog.generate_series(1, 3) as n(n);
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'three of five results decided is sixty percent: no run');
select pg_temp.reject(5, pg_temp.kept('t4')::uuid, array['wrong_level']);
select pg_temp.set_decided(pg_temp.last_decision(), 6);
select pg_temp.keep('r5a', pg_temp.next_run(5)::text);
select is(pg_temp.run_col(pg_temp.kept('r5a')::uuid, 'trigger_kind') || ':' || (pg_temp.run_col(pg_temp.kept('r5a')::uuid, 'trigger_cycle_id') = pg_temp.kept('cyc5')), 'cycle_decided:true',
  'four of five is eighty percent: a run for the cycle');
select pg_temp.keep('r5a.c', pg_temp.w_claim(pg_temp.kept('r5a')::uuid)::text);
select pg_temp.keep('r5a.b', pg_temp.w_begin(pg_temp.kept('r5a')::uuid, (pg_temp.kept('r5a.c')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.edit(5, null, 0, pg_catalog.jsonb_build_array(pg_temp.l(null, 'A Member line'))), 'edited', 'a Member saves a line while the agent drafts');
select is(pg_temp.w_complete(pg_temp.kept('r5a')::uuid, (pg_temp.kept('r5a.c')::jsonb ->> 'claim_token')::uuid, (pg_temp.kept('r5a.b')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'Rejections keep their reason.', array[1, 2, 3])), array[1])) ->> 'outcome', 'superseded', 'the run is superseded');
select pg_temp.keep('r5b', pg_temp.next_run(5)::text);
select is(pg_temp.run_col(pg_temp.kept('r5b')::uuid, 'trigger_cycle_id'), pg_temp.kept('cyc5'), 'a superseded run does not count: the cycle is queued again');
select pg_temp.keep('r5b.c', pg_temp.w_claim(pg_temp.kept('r5b')::uuid)::text);
select pg_temp.keep('r5b.b', pg_temp.w_begin(pg_temp.kept('r5b')::uuid, (pg_temp.kept('r5b.c')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.w_complete(pg_temp.kept('r5b')::uuid, (pg_temp.kept('r5b.c')::jsonb ->> 'claim_token')::uuid, (pg_temp.kept('r5b.b')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.ans(pg_catalog.jsonb_build_array(pg_temp.line(null, 'Rejections keep their reason.', array[1, 2, 3])), array[1])) ->> 'outcome', 'completed',
  'and completes');
select pg_temp.reject(5, pg_temp.kept('t5')::uuid, array['wrong_level']);
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_learning_new_decision_count(%L)::text', pg_temp.tid(500))), '1', 'one decision follows the completion');
select is(pg_temp.q(pg_catalog.format($q$select shown_count::text || ':' || decided_count::text from private.autonomous_sourcing_cycle_decided_share(%L)$q$, pg_temp.kept('cyc5'))), '5:5', 'and the cycle is fully decided');
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a cycle starts a run once: a completed run carries it');

-- Rows the checks refuse, and keys that keep a Role's decisions its own.
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_run_decisions (run_id, role_id, ref_number, decision_id, decision, judge_verdict, kind, decided_at)
  values (%L, %L, 99, (select id from app.autonomous_sourcing_review_decisions where role_id = %L limit 1), 'rejected', 'maybe', 'reject', pg_catalog.now())$q$,
  pg_temp.krun('h'), pg_temp.tid(300), pg_temp.tid(400))), 'autonomous_sourcing_learning_run_decisions_decision_fkey',
  'a run cannot read a decision of another Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_run_decisions (run_id, role_id, ref_number, decision_id, decision, judge_verdict, kind, decided_at)
  values (%L, %L, 99, (select id from app.autonomous_sourcing_review_decisions where role_id = %L limit 1), 'rejected', 'maybe', 'reject', pg_catalog.now())$q$,
  pg_temp.krun('h'), pg_temp.tid(400), pg_temp.tid(400))), 'autonomous_sourcing_learning_run_decisions_run_fkey',
  'nor name a run of another Role');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set trigger_kind = 'cycle_decided',
  trigger_cycle_id = (select id from app.autonomous_sourcing_cycles where role_id = %L limit 1) where id = %L$q$, pg_temp.tid(400), pg_temp.krun('h'))),
  'autonomous_sourcing_learning_runs_cycle_fkey', 'a run cannot name a cycle of another Role');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set base_version_id = (select id from app.autonomous_sourcing_learning_versions where role_id = %L limit 1)
  where id = %L$q$, pg_temp.tid(500), pg_temp.krun('h'))), 'autonomous_sourcing_learning_runs_base_version_fkey',
  'nor start from a version of another Role');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set result_version_id = (select id from app.autonomous_sourcing_learning_versions where role_id = %L limit 1)
  where id = %L$q$, pg_temp.tid(500), pg_temp.krun('h'))), 'autonomous_sourcing_learning_runs_result_version_fkey',
  'nor end with one');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_run_decisions set kind = 'reject' where run_id = %L and ref_number = 1$q$, pg_temp.krun('h'))),
  '55000', 'a run decision cannot be changed');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_learning_run_decisions where run_id = %L$q$, pg_temp.krun('h'))),
  '55000', 'or deleted');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set result_version_id = null where id = %L$q$, pg_temp.kept('r5b'))),
  'autonomous_sourcing_learning_runs_result_check', 'a completed run holds a version');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set error_code = null where id = %L$q$, pg_temp.kept('r6a'))),
  'autonomous_sourcing_learning_runs_failed_check', 'a failed run holds its code');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set error_code = 'made_up' where id = %L$q$, pg_temp.kept('r6a'))),
  'autonomous_sourcing_learning_runs_error_check', 'and the code is from the closed list');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set attempt_count = 3 where id = %L$q$, pg_temp.kept('r6a'))),
  'autonomous_sourcing_learning_runs_attempts_check', 'a run makes at most two attempts');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set ai_cost_micro_usd = -1 where id = %L$q$, pg_temp.kept('r6a'))),
  'autonomous_sourcing_learning_runs_cost_check', 'a cost is not negative');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set trigger_cycle_id = null, trigger_kind = 'cycle_decided' where id = %L$q$, pg_temp.kept('r6a'))),
  'autonomous_sourcing_learning_runs_trigger_cycle_check', 'a cycle trigger names its cycle');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learning_runs set status = 'queued', completed_at = null, error_code = null where id = %L$q$, pg_temp.kept('r5a'))),
  'ok', 'a run can go back to queued only through a door, and the table alone does not stop a migrator');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_runs (role_id, job_run_id, trigger_kind)
  select %L, job_row.id, 'decision_batch' from app.job_runs as job_row where job_row.job_type = 'update-autonomous-sourcing-learnings-v1' limit 1$q$, pg_temp.tid(600))),
  'autonomous_sourcing_learning_runs_job_run_key', 'a job run belongs to one run');
select is(pg_temp.trap($q$insert into app.job_runs (job_type, workload_lane, subject_type, subject_id, status, attempt_number, idempotency_key, input_json, correlation_id)
  values ('update-autonomous-sourcing-learnings-v1', 'interactive', 'autonomous_sourcing_learning_run', gen_random_uuid(), 'pending', 1, 'shape-' || gen_random_uuid()::text, '{}'::jsonb, gen_random_uuid())$q$),
  'job_runs_autonomous_sourcing_learning_shape_check', 'a learning job runs on the bulk lane and names an event');

-- ---------------------------------------------------------------------------
-- Limits, the web runtime and the judge's reserve
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, decision_batch_min)
  values (gen_random_uuid(), 90, 'migration', 1, 1, 1, 1, 0)$q$),
  'autonomous_sourcing_policy_versions_learning_trigger_check', 'a batch of zero decisions is refused by the policy');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, cycle_decided_percent)
  values (gen_random_uuid(), 90, 'migration', 1, 1, 1, 1, 101)$q$),
  'autonomous_sourcing_policy_versions_learning_trigger_check', 'more than a hundred percent is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, learning_decisions_max)
  values (gen_random_uuid(), 90, 'migration', 1, 1, 1, 1, 501)$q$),
  'autonomous_sourcing_policy_versions_learning_trigger_check', 'more than five hundred decisions is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, learning_decisions_max)
  values (gen_random_uuid(), 90, 'migration', 1, 1, 1, 1, 9)$q$),
  'autonomous_sourcing_policy_versions_learning_trigger_check', 'and fewer than ten');

set local role provena_web;
select throws_ok($q$select * from private.enqueue_due_autonomous_sourcing_learning_runs(5, gen_random_uuid())$q$,
  '42501', null, 'the web runtime cannot queue a run');
select throws_ok($q$select * from private.claim_autonomous_sourcing_learning_run(gen_random_uuid())$q$,
  '42501', null, 'claim one');
select throws_ok($q$select * from private.begin_autonomous_sourcing_judgement_batch_v2(gen_random_uuid(), gen_random_uuid(), gen_random_uuid())$q$,
  '42501', null, 'or read the judge''s learnings');
reset role;

-- The judge reserve is unchanged and covers the larger input: twelve thousand input
-- tokens, two thousand more for the learnings and examples, and sixteen thousand
-- output tokens at gpt-6-sol's rates of 2,000 and 10,000 nano-USD a token.
select is(pg_temp.q('select private.autonomous_sourcing_judgement_reserve_micro_usd()::text'), '200000', 'the judge reserve is still twenty cents');
select ok((14000 * 2000 + 16000 * 10000) / 1000 <= 200000, 'and still covers its attempt with learnings and examples in the input');
select is(pg_temp.q('select private.autonomous_sourcing_learning_reserve_micro_usd()::text'), '250000', 'a learning attempt holds twenty-five cents');
select ok((25000 * 2000 + 16000 * 10000) / 1000 <= 250000, 'which covers 25,000 input tokens and 16,000 output tokens');

-- Whole numbers only reach the door.
select is(pg_temp.q($q$select private.autonomous_sourcing_learning_answer_is_valid('{"lines": [], "examples": [1.5]}'::jsonb)::text$q$), 'false', 'an example that is not a whole number is not an answer');
select is(pg_temp.q($q$select private.autonomous_sourcing_learning_answer_is_valid('{"lines": [], "examples": [1000]}'::jsonb)::text$q$), 'false', 'nor one with four digits');
select is(pg_temp.q($q$select private.autonomous_sourcing_learning_answer_is_valid('{"lines": [], "examples": [], "extra": 1}'::jsonb)::text$q$), 'false', 'nor an answer with another key');
select is(pg_temp.q($q$select private.autonomous_sourcing_learning_answer_is_valid('{"lines": [], "examples": []}'::jsonb)::text$q$), 'true', 'an answer with no lines and no examples is an answer');
select is(pg_temp.q($q$select private.autonomous_sourcing_learning_answer_is_valid('{"lines": [{"basedOnLine": 100, "decisions": [1,2,3], "text": "x"}], "examples": []}'::jsonb)::text$q$), 'false', 'a line that rewrites line 100 is not a line');
select is(pg_temp.q($q$select private.autonomous_sourcing_learning_counts_are_valid(
  '{"droppedDismissed":0,"droppedDuplicate":0,"droppedMixedOutcome":0,"droppedOverLimit":0,"droppedPersonalData":0,"droppedProtected":0,"droppedUncited":100001,"examplesFilled":0}'::jsonb)::text$q$),
  'false', 'a count over a hundred thousand is not a count');
select is(pg_temp.q($q$select private.autonomous_sourcing_learning_counts_are_valid(
  '{"droppedDismissed":0,"droppedDuplicate":0,"droppedMixedOutcome":0,"droppedOverLimit":0,"droppedPersonalData":0,"droppedProtected":0,"droppedUncited":1.5,"examplesFilled":0}'::jsonb)::text$q$),
  'false', 'nor is a fraction');

-- The audit trail holds ids, codes and counts and no text of a decision, a note or a line.
select is(pg_temp.q($q$select count(*)::text from app.audit_events as audit_row
  where audit_row.action in ('autonomous_sourcing.learning_run_requested', 'autonomous_sourcing.learnings_updated',
    'autonomous_sourcing.learning_run_superseded', 'autonomous_sourcing.learning_run_failed')
    and (audit_row.after_json::text like '%Wrong stage%' or audit_row.after_json::text like '%agencies%'
      or audit_row.after_json::text like '%Prefer leaders%' or audit_row.after_json::text like '%Quillfeather%')$q$),
  '0', 'no audit row of a learning run holds a note, a line or a person''s name');
select is(pg_temp.q($q$select count(*)::text from app.outbox_events as event_row
  where event_row.event_type = 'provena/autonomous-sourcing-learnings.update.requested.v1'
    and (event_row.payload_json::text like '%Wrong stage%' or event_row.payload_json::text like '%agencies%')$q$),
  '0', 'and no event does');
select is(pg_temp.q($q$select count(*)::text from app.job_runs as job_row
  where job_row.job_type = 'update-autonomous-sourcing-learnings-v1'
    and (job_row.input_json::text like '%Wrong stage%' or job_row.output_summary_json::text like '%agencies%')$q$),
  '0', 'nor does a job run');
select is(pg_temp.q($q$select count(*)::text from app.ai_runs as ai_row
  where ai_row.capability = 'autonomous_sourcing_learning'
    and ai_row.input_manifest_json::text like '%Wrong stage%'$q$),
  '0', 'nor does an AI run manifest');

select * from finish();
rollback;
