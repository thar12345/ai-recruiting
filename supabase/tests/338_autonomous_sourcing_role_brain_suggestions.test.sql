-- PRO-650. When the Members keep disagreeing with the judge in the same way, a sweep
-- raises a Role Brain suggestion: five current decisions that approved people the
-- judge read not_met on one must-have, or rejected strong or maybe people with every
-- must-have met for the same quick pick. A Member dismisses it or marks it done after
-- editing the Role Brain on the Overview; the engine never writes the Role Brain. A
-- suggestion becomes out of date when the approved version changes, and a decision is
-- cited at most once per kind and subject, so a dismissal is final for its decisions.
begin;
select plan(264);

-- Migration 20261123161238 activates the learning prompt (suite 348). The story below starts
-- from the lifecycle before it, so the prompt goes back to its seeded, inactive lifecycle
-- inside this suite's own rolled-back transaction, as the earlier rewinds of this suite do.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id = 'a9000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

create temporary table sg_objects (signature text primary key, runtime_role text) on commit drop;
insert into sg_objects (signature, runtime_role) values
  ('private.raise_autonomous_sourcing_role_brain_suggestions(integer, uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid)', 'provena_web'),
  ('private.resolve_autonomous_sourcing_role_brain_suggestion(uuid, uuid, uuid, uuid, text, bigint, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_role_brain_disagreements(uuid, uuid)', null),
  ('private.protect_autonomous_sourcing_role_brain_suggestion()', null);
grant select on sg_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants and structure
-- ---------------------------------------------------------------------------

select has_function('private', 'raise_autonomous_sourcing_role_brain_suggestions',
  array['integer', 'uuid'], 'the sweep door exists');
select has_function('private', 'load_autonomous_sourcing_role_brain_suggestions',
  array['uuid', 'uuid', 'uuid'], 'the read door exists');
select has_function('private', 'resolve_autonomous_sourcing_role_brain_suggestion',
  array['uuid', 'uuid', 'uuid', 'uuid', 'text', 'bigint', 'uuid', 'uuid'],
  'the resolve door exists');
select has_function('private', 'autonomous_sourcing_role_brain_disagreements',
  array['uuid', 'uuid'], 'the rule helper exists');
select has_function('private', 'protect_autonomous_sourcing_role_brain_suggestion',
  array[]::text[], 'the guard trigger function exists');
select is((select pg_catalog.count(*)::integer
  from sg_objects as object
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object.signature, 'EXECUTE')
    is distinct from (object.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the sweep runs only as the worker, the read and resolve only as the web, and the helper and the guard as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('raise_autonomous_sourcing_role_brain_suggestions',
      'load_autonomous_sourcing_role_brain_suggestions',
      'resolve_autonomous_sourcing_role_brain_suggestion',
      'autonomous_sourcing_role_brain_disagreements',
      'protect_autonomous_sourcing_role_brain_suggestion')
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.oid in (
      'private.raise_autonomous_sourcing_role_brain_suggestions(integer,uuid)'::pg_catalog.regprocedure,
      'private.load_autonomous_sourcing_role_brain_suggestions(uuid,uuid,uuid)'::pg_catalog.regprocedure,
      'private.resolve_autonomous_sourcing_role_brain_suggestion(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'::pg_catalog.regprocedure)
    and proc_row.prosecdef
    and proc_row.proowner = 'provena_migrator'::pg_catalog.regrole
    and proc_row.proconfig = array['search_path=""']::text[]),
  3, 'the three doors are empty-path security definers owned by the migrator');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as class_row
  where class_row.oid in (
      'app.autonomous_sourcing_role_brain_suggestions'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_evidence'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_checks'::pg_catalog.regclass)
    and class_row.relrowsecurity),
  3, 'row level security is on for the three tables');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('autonomous_sourcing_role_brain_suggestions',
      'autonomous_sourcing_role_brain_suggestion_evidence',
      'autonomous_sourcing_role_brain_suggestion_checks')
    and policy_row.policyname = 'backup_select'
    and policy_row.roles = array['provena_backup']::name[]
    and policy_row.cmd = 'SELECT'),
  3, 'each table has only the backup read policy');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('autonomous_sourcing_role_brain_suggestions',
      'autonomous_sourcing_role_brain_suggestion_evidence',
      'autonomous_sourcing_role_brain_suggestion_checks')),
  3, 'and no other policy');
select is((select pg_catalog.count(*)::integer
  from (values ('app.autonomous_sourcing_role_brain_suggestions'),
      ('app.autonomous_sourcing_role_brain_suggestion_evidence'),
      ('app.autonomous_sourcing_role_brain_suggestion_checks')) as tables(name)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'),
    ('references'), ('trigger')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, tables.name,
    privilege.privilege_name)),
  0, 'no runtime role holds a table privilege');
select is((select pg_catalog.count(*)::integer
  from (values ('app.autonomous_sourcing_role_brain_suggestions'),
      ('app.autonomous_sourcing_role_brain_suggestion_evidence'),
      ('app.autonomous_sourcing_role_brain_suggestion_checks')) as tables(name)
  where pg_catalog.has_table_privilege('provena_backup', tables.name, 'select')),
  3, 'the backup role reads the three tables');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261122093950'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261122060829'
    and revision.revision <= '20261122093950'), 1,
  'and it is the only revision after the advance up to its own');
select is((select pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod)
    || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname = 'role_brain_suggestion_min_disagreements'
    and attribute_row.attnotnull),
  'smallint:5', 'the threshold is a not null smallint column defaulting to 5');
select is((select policy_row.role_brain_suggestion_min_disagreements::text
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.version_number = 1), '5', 'policy version 1 reads 5 with no update');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'and the migration added no policy version');
select is((select pg_catalog.max(pg_catalog.char_length(constraint_row.conname))::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (
      'app.autonomous_sourcing_role_brain_suggestions'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_evidence'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_checks'::pg_catalog.regclass)
    or constraint_row.conname = 'autonomous_sourcing_policy_versions_suggestion_threshold_check'),
  62, 'the longest constraint name is 62 characters, under the 63 character cut');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (
      'app.autonomous_sourcing_role_brain_suggestions'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_evidence'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_checks'::pg_catalog.regclass)
    and constraint_row.contype in ('p', 'u', 'f', 'c')
    and constraint_row.convalidated),
  20, 'the three tables carry twenty validated constraints');
select is((select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid =
    'app.autonomous_sourcing_role_brain_suggestions_one_open_key'::pg_catalog.regclass),
  'CREATE UNIQUE INDEX autonomous_sourcing_role_brain_suggestions_one_open_key ON app.autonomous_sourcing_role_brain_suggestions USING btree (role_id, kind, subject_key) WHERE (status = ''open''::text)',
  'a subject has one open suggestion, by a partial unique index');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where not trigger_row.tgisinternal
    and trigger_row.tgrelid in (
      'app.autonomous_sourcing_role_brain_suggestions'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_evidence'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_brain_suggestion_checks'::pg_catalog.regclass)),
  2, 'the suggestions have a guard and the evidence is immutable, and the checks table has neither');
select is((select pg_catalog.pg_get_functiondef(
    'private.raise_autonomous_sourcing_role_brain_suggestions(integer,uuid)'::pg_catalog.regprocedure)
    ~ '(ai_prompt_versions|ai_runs|role_brain_versions\s+set|update app\.role_brain)'),
  false, 'the sweep reads no prompt, starts no AI run and updates no Role Brain table');
select is((select pg_catalog.count(*)::integer
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_learning'
    and prompt_row.activated_at is not null and prompt_row.retired_at is null),
  0, 'and the learning prompt is inactive while everything below raises suggestions');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 338xxxx. Auth users 01-03, Members 11-13, Companies 21-22, Company
-- Brains 41-42, and a Role n has id 338(n*100), its older version 338(n*100+1), its
-- approved version 338(n*100+2) and its Role Brain 338(n*100+3).
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033801'),
  ('00000000-0000-4000-8000-000000033802'),
  ('00000000-0000-4000-8000-000000033803');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000338' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000338' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer) to public;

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
-- The SQLSTATE a statement run as a runtime role raises, or ok.
create function pg_temp.trap_as(p_role text, p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text;
begin
  execute pg_catalog.format('set local role %I', p_role);
  begin
    execute p_sql;
    outcome := 'ok';
  exception when others then
    outcome := sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.trap_as(text, text) to public;

create temporary table sg_names (role_n integer not null, name text not null, id uuid not null,
  primary key (role_n, name)) on commit drop;
create temporary table sg_pre_evidence (suggestion_id uuid not null, decision_id uuid not null,
  primary key (suggestion_id, decision_id)) on commit drop;
create temporary table sg_state (k text primary key, v text) on commit drop;
grant all on sg_names, sg_pre_evidence, sg_state to public;
create function pg_temp.keep(p_key text, p_value text) returns void language sql as $function$
  insert into sg_state values (p_key, p_value) on conflict (k) do update set v = excluded.v
$function$;
create function pg_temp.kept(p_key text) returns text language sql as $function$
  select v from sg_state where k = p_key
$function$;
grant execute on function pg_temp.keep(text, text), pg_temp.kept(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'suggest-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'suggest-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'suggest-second@example.test', null, 'active', null);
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
  (pg_temp.tid(21), 'Suggest Alpha', 'suggest-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Suggest Other', 'suggest-other', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'suggest-fixture', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'suggest-fixture-22', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);

-- A Role whose approved Role Brain (version 2, child of the older version 1) holds two
-- must-haves, an anti-pattern and a target company, with its switch on and no cycle. A
-- Role with p_settings false has no switch row, and one with p_brain false has no Role
-- Brain.
create function pg_temp.mk_role(p_n integer, p_settings boolean default true,
  p_brain boolean default true, p_company integer default 21)
returns void language plpgsql as $function$
declare
  role_ref uuid := pg_temp.tid(p_n * 100);
  older_ref uuid := pg_temp.tid(p_n * 100 + 1);
  approved_ref uuid := pg_temp.tid(p_n * 100 + 2);
  brain_ref uuid := pg_temp.tid(p_n * 100 + 3);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (role_ref, pg_temp.tid(p_company), 'Suggest Role ' || p_n::text, 'active',
    'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  if p_brain then
    insert into app.role_brains (id, role_id) values (brain_ref, role_ref);
    insert into app.role_brain_versions (id, role_brain_id, version_number, parent_version_id,
      source, schema_version, content_checksum, section_coverage_json, created_by_member_id,
      seniority_band_json)
    values (older_ref, brain_ref, 1, null, 'human_edit', 1, 'suggest-v1-' || p_n::text,
      '{}'::jsonb, pg_temp.tid(11),
      '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb),
      (approved_ref, brain_ref, 2, older_ref, 'human_edit', 1, 'suggest-v2-' || p_n::text,
      '{}'::jsonb, pg_temp.tid(11),
      '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
    insert into app.role_brain_items (role_brain_version_id, stable_key, section,
      display_text, ordinal, origin_kind, created_by_member_id)
    select version_ref, item.stable_key, item.section, item.display_text, item.ordinal,
      'human_authored', pg_temp.tid(11)
    from (values (older_ref), (approved_ref)) as version(version_ref)
    cross join (values
      ('must_have:1', 'must_have', 'Five years running payment systems', 0),
      ('must_have:2', 'must_have', 'Has led a team of engineers', 1),
      ('anti_pattern:1', 'anti_pattern', 'Hops jobs every year', 0),
      ('target:1', 'target_company', 'Aurora Pay', 0))
      as item(stable_key, section, display_text, ordinal);
    update app.role_brains set current_version_id = approved_ref,
      latest_approved_version_id = approved_ref where id = brain_ref;
  end if;
  if p_settings then
    insert into app.autonomous_sourcing_settings (role_id, enabled,
      enabled_changed_by_member_id, enabled_changed_at)
    values (role_ref, true, pg_temp.tid(11), pg_catalog.now());
  end if;
end
$function$;
grant execute on function pg_temp.mk_role(integer, boolean, boolean, integer) to public;
reset role;

create function pg_temp.new_role(p_n integer, p_settings boolean default true,
  p_brain boolean default true) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  perform pg_temp.mk_role(p_n, p_settings, p_brain);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.new_role(integer, boolean, boolean) to public;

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

-- A Role's first cycle, requested as a Member does and taken up to its judge stage: the
-- worker's target stage claims it, the first company is identified and has a persona and
-- a planned search, and the claim is released. The search is where the decisions of the
-- Role below hang.
create function pg_temp.scaffold(p_role integer) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(requested.cycle_id);
  if claimed.outcome <> 'claimed' then
    raise exception 'cycle not claimed: %', claimed.outcome;
  end if;
  perform 1 from private.release_autonomous_sourcing_cycle(requested.cycle_id,
    claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_update set
    status = 'queued',
    provider_company_id = 'exa-' || p_role::text || '-' || target_update.rank::text,
    domain = 'company-' || p_role::text || '-' || target_update.rank::text || '.example.test'
  where target_update.role_id = pg_temp.tid(p_role * 100)
    and target_update.status = 'pending_lookup';
  select target_select.id into target_id
  from app.autonomous_sourcing_target_companies as target_select
  where target_select.role_id = pg_temp.tid(p_role * 100) and target_select.rank = 1;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id, 1, 'human_edit', 1, pg_temp.pj(target_id),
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
grant execute on function pg_temp.scaffold(integer) to public;

-- One person the judge read and a Member decided on: the person, the profile snapshot,
-- the result the search found, the judgement under the Role's older or approved Role
-- Brain version, and the decision made through the review door. A judge verdict of no is a
-- result drawn into the reject sample, the only kind of no a Member can decide. Returns the
-- decision id and keeps it under the name.
create function pg_temp.decide1(p_role integer, p_name text, p_decision text, p_verdict text,
  p_readings jsonb, p_picks text[] default '{}'::text[], p_older boolean default false,
  p_note text default null, p_version uuid default null) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid;
  search_row app.autonomous_sourcing_searches%rowtype;
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  label text := pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
  sample boolean := p_verdict = 'no';
  answered record;
begin
  set local role provena_migrator;
  select cycle_row.id into cycle_ref from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = pg_temp.tid(p_role * 100)
  order by cycle_row.cycle_number desc limit 1;
  select * into search_row from app.autonomous_sourcing_searches as search_select
  where search_select.cycle_id = cycle_ref limit 1;
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum,
    observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || label, null, null, null,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
    'checksum-' || label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status, reject_sample)
  values (result_ref, search_row.role_id, person_ref, snapshot_ref, cycle_ref, search_row.id,
    search_row.target_company_id, 'awaiting_judgement', false);
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  select batch_ref, search_row.role_id, cycle_ref,
    coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted',
    array[result_ref], 1, pg_catalog.now()
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = cycle_ref;
  insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
    attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
    reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version)
  values (search_row.role_id, result_ref, cycle_ref, batch_ref, 1, 'judged', p_verdict,
    p_verdict, p_readings, '[]'::jsonb,
    'The profile fits the role as the Role Brain describes it.',
    (select prompt_row.id from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_judgement'),
    coalesce(p_version, pg_temp.tid(p_role * 100 + case when p_older then 1 else 2 end)),
    snapshot_ref, 1);
  update app.autonomous_sourcing_results as result_update set
    status = case when sample then 'hidden' else 'queued' end,
    reject_sample = sample
  where result_update.id = result_ref;
  set local role provena_web;
  if p_decision = 'approved' then
    select * into answered from private.approve_autonomous_sourcing_result(
      pg_temp.tid(11), pg_temp.au(1), search_row.role_id, result_ref, null::uuid,
      array[]::text[], p_note, 4200, pg_catalog.gen_random_uuid(),
      pg_catalog.gen_random_uuid());
  else
    select * into answered from private.reject_autonomous_sourcing_result(
      pg_temp.tid(11), pg_temp.au(1), search_row.role_id, result_ref, p_picks,
      case when pg_catalog.cardinality(p_picks) = 0 or 'other' = any (p_picks)
        then coalesce(p_note, 'A synthetic note about this person.') else p_note end,
      4200, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  end if;
  if answered.decision_id is null then
    raise exception 'the decision was refused: %', answered.outcome;
  end if;
  insert into pg_temp.sg_names (role_n, name, id) values (p_role, p_name, answered.decision_id);
  execute pg_catalog.format('set local role %I', caller);
  return answered.decision_id;
end
$function$;
grant execute on function pg_temp.decide1(integer, text, text, text, jsonb, text[], boolean,
  text, uuid) to public;

-- The readings of a judgement with each of the two must-haves read as given.
create function pg_temp.rd(p_first text, p_second text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('stableKey', reading.key,
    'modelReading', reading.value, 'reading', reading.value,
    'evidence', case when reading.value = 'cant_tell' then null
      else 'Led card payment systems.' end) order by reading.key)
  from (values ('must_have:1', p_first), ('must_have:2', p_second)) as reading(key, value)
$function$;
grant execute on function pg_temp.rd(text, text) to public;

-- n sampled approvals of people the judge read not_met on must_have:1, labelled with a
-- prefix and a number; the decision ids come back in order.
create function pg_temp.sampled(p_role integer, p_prefix text, p_count integer,
  p_second text default 'cant_tell', p_version uuid default null) returns uuid[]
language plpgsql as $function$
declare made uuid[] := '{}'::uuid[]; step integer;
begin
  for step in 1 .. p_count loop
    made := made || pg_temp.decide1(p_role, p_prefix || step::text, 'approved', 'no',
      pg_temp.rd('not_met', p_second), '{}'::text[], false, null, p_version);
  end loop;
  return made;
end
$function$;
-- n rejections of strong people who met every must-have, each with the same picks.
create function pg_temp.rejected(p_role integer, p_prefix text, p_count integer, p_picks text[],
  p_version uuid default null) returns uuid[] language plpgsql as $function$
declare made uuid[] := '{}'::uuid[]; step integer;
begin
  for step in 1 .. p_count loop
    made := made || pg_temp.decide1(p_role, p_prefix || step::text, 'rejected', 'strong',
      pg_temp.rd('met', 'met'), p_picks, false, null, p_version);
  end loop;
  return made;
end
$function$;
grant execute on function pg_temp.sampled(integer, text, integer, text, uuid),
  pg_temp.rejected(integer, text, integer, text[], uuid) to public;

-- A Member changes their mind: an approval is replaced by a rejection written as the
-- owner, because no review door replaces an approval, and a rejection by an approval
-- through the door that does.
create function pg_temp.supersede(p_role integer, p_name text) returns void language plpgsql
as $function$
declare
  caller text := current_user;
  original record;
  answered record;
begin
  set local role provena_migrator;
  select decision_row.* into original
  from app.autonomous_sourcing_review_decisions as decision_row
  join pg_temp.sg_names as named on named.id = decision_row.id
    and named.role_n = p_role and named.name = p_name;
  if original.decision = 'approved' then
    insert into app.autonomous_sourcing_review_decisions (role_id, result_id, person_id,
      cycle_id, decision, quick_picks, judge_verdict, reject_sample, supersedes_decision_id,
      decided_by_member_id, judgement_id)
    values (original.role_id, original.result_id, original.person_id, original.cycle_id,
      'rejected', array['wrong_level'], original.judge_verdict, original.reject_sample,
      original.id, pg_temp.tid(11), original.judgement_id);
  else
    set local role provena_web;
    select * into answered from private.approve_autonomous_sourcing_result(
      pg_temp.tid(11), pg_temp.au(1), original.role_id, original.result_id, original.id,
      array[]::text[], null, 4200, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
    if answered.decision_id is null then
      raise exception 'the change of mind was refused: %', answered.outcome;
    end if;
  end if;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.supersede(integer, text) to public;

-- The worker's and the web's door calls, kept as json so a test reads any column.
create function pg_temp.wrows(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select coalesce(jsonb_agg(to_jsonb(call_row)), ''[]''::jsonb) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.wcall(p_sql text) returns jsonb language sql as $function$
  select pg_temp.wrows(p_sql) -> 0
$function$;
create function pg_temp.brows(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_web;
  execute pg_catalog.format('select coalesce(jsonb_agg(to_jsonb(call_row)), ''[]''::jsonb) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.bcall(p_sql text) returns jsonb language sql as $function$
  select pg_temp.brows(p_sql) -> 0
$function$;
grant execute on function pg_temp.wrows(text), pg_temp.wcall(text), pg_temp.brows(text),
  pg_temp.bcall(text) to public;

-- The sweep as the worker, over up to 100 Roles, and the rows it answered for one Role.
create function pg_temp.sweep() returns jsonb language sql as $function$
  select pg_temp.wrows(pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(100, %L)',
    pg_catalog.gen_random_uuid()))
$function$;
create function pg_temp.sweep_of(p_sweep jsonb, p_role integer) returns text language sql as $function$
  select coalesce((select entry ->> 'raised_count' || ':' || (entry ->> 'evidence_added_count')
      || ':' || (entry ->> 'out_of_date_count')
    from pg_catalog.jsonb_array_elements(p_sweep) as swept(entry)
    where (entry ->> 'role_id')::uuid = pg_temp.tid(p_role * 100)), 'none')
$function$;
grant execute on function pg_temp.sweep(), pg_temp.sweep_of(jsonb, integer) to public;

-- The Role's suggestions as text: kind, subject, status and evidence count, in order.
create function pg_temp.sugs(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      suggestion_row.kind || '/' || suggestion_row.subject_key || '/' || suggestion_row.status
      || '/' || (select pg_catalog.count(*) from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
        where evidence_row.suggestion_id = suggestion_row.id)::text,
      ',' order by suggestion_row.kind, suggestion_row.subject_key, suggestion_row.status, suggestion_row.id)
    from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
    where suggestion_row.role_id = %L$q$, pg_temp.tid(p_role * 100))), '-')
$function$;
grant execute on function pg_temp.sugs(integer) to public;

create function pg_temp.void(anyelement) returns void language sql as 'select';
grant execute on function pg_temp.void(anyelement) to public;

-- The read door as the active Member, its json, and the keys of a json object in order.
create function pg_temp.load(p_role integer) returns jsonb language sql as $function$
  select pg_temp.bcall(pg_catalog.format(
    'select * from private.load_autonomous_sourcing_role_brain_suggestions(%L, %L, %L)',
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.keys(p_json jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(p_json) as key_row(key_name)
$function$;
grant execute on function pg_temp.load(integer), pg_temp.keys(jsonb) to public;

-- The id of a Role's suggestion of a kind and subject in a status, null when none.
create function pg_temp.sid(p_role integer, p_kind text, p_subject text,
  p_status text default 'open') returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select suggestion_row.id::text
    from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
    where suggestion_row.role_id = %L and suggestion_row.kind = %L
      and suggestion_row.subject_key = %L and suggestion_row.status = %L
    order by suggestion_row.id limit 1$q$, pg_temp.tid(p_role * 100), p_kind, p_subject,
    p_status))::uuid
$function$;
grant execute on function pg_temp.sid(integer, text, text, text) to public;

-- A resolve call as a Member: outcome, status, lock version and whether it replayed. The
-- lock version is passed as text so a test can send null or a negative number.
create function pg_temp.resolve(p_member integer, p_auth integer, p_role uuid, p_suggestion uuid,
  p_resolution text, p_lock text, p_key uuid) returns text language sql as $function$
  select (answer.r ->> 'outcome') || ':' || coalesce(answer.r ->> 'status', '-') || ':'
    || coalesce(answer.r ->> 'lock_version', '-') || ':' || (answer.r ->> 'was_replayed')
  from (select pg_temp.bcall(pg_catalog.format(
    'select * from private.resolve_autonomous_sourcing_role_brain_suggestion(%L, %L, %L, %L, %L, %L::bigint, %L, %L)',
    pg_temp.tid(p_member), pg_temp.au(p_auth), p_role, p_suggestion, p_resolution, p_lock,
    p_key, pg_catalog.gen_random_uuid())) as r) as answer
$function$;
grant execute on function pg_temp.resolve(integer, integer, uuid, uuid, text, text, uuid) to public;

-- A suggestion row as text: status, who closed it and the lock version.
create function pg_temp.row_of(p_suggestion uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select suggestion_row.status || ':'
    || coalesce(suggestion_row.resolved_by_member_id::text, '-') || ':'
    || suggestion_row.lock_version::text || ':' || (suggestion_row.resolved_at is not null)::text
    from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
    where suggestion_row.id = %L$q$, p_suggestion))
$function$;
-- How many audit rows an action has for a suggestion.
create function pg_temp.audits(p_action text, p_suggestion uuid) returns integer language sql
as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.audit_events as audit_row
    where audit_row.action = %L and audit_row.resource_id = %L$q$, p_action, p_suggestion))::integer
$function$;
-- A digest of every Role Brain row there is.
create function pg_temp.brain_digest() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.md5(
    coalesce((select pg_catalog.string_agg(pg_catalog.to_jsonb(brain_row)::text, '|' order by brain_row.id)
      from app.role_brains as brain_row), '') || '#'
    || coalesce((select pg_catalog.string_agg(pg_catalog.to_jsonb(version_row)::text, '|' order by version_row.id)
      from app.role_brain_versions as version_row), '') || '#'
    || coalesce((select pg_catalog.string_agg(pg_catalog.to_jsonb(item_row)::text, '|' order by item_row.id)
      from app.role_brain_items as item_row), '') || '#'
    || (select pg_catalog.count(*)::text from app.role_brain_approvals))$q$)
$function$;
grant execute on function pg_temp.row_of(uuid), pg_temp.audits(text, uuid),
  pg_temp.brain_digest() to public;

-- A complete snapshot of a Role's approved Role Brain for the edit door, each item kept and
-- every item carrying an exemption reason, with must_have:1 reworded.
create function pg_temp.edit_snapshot(p_role integer) returns jsonb language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'section', section.name,
        'coverage', case when exists (select 1 from app.role_brain_items as item_row
          where item_row.role_brain_version_id = %L and item_row.section = section.name)
          then 'covered' else 'not_covered' end,
        'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'sourceItemId', item_row.id,
            'displayText', case when item_row.stable_key = 'must_have:1'
              then 'Seven years running payment systems' else item_row.display_text end,
            'evidenceLineIds', '[]'::jsonb,
            'evidenceExemptionReason', 'reviewer decisions in autonomous sourcing')
            order by item_row.ordinal)
          from app.role_brain_items as item_row
          where item_row.role_brain_version_id = %L and item_row.section = section.name),
          '[]'::jsonb)) order by section.position)::text
    from pg_catalog.unnest(array['must_have', 'nice_to_have', 'anti_pattern', 'target_company',
      'target_background', 'salary_band', 'location_rule', 'seniority', 'selling_point'])
      with ordinality as section(name, position)$q$,
    pg_temp.tid(p_role * 100 + 2), pg_temp.tid(p_role * 100 + 2)))::jsonb
$function$;
grant execute on function pg_temp.edit_snapshot(integer) to public;

-- The Role Brain edit and approval doors as the active Member, on a Role's current version:
-- the outcome, the version number and the version id.
create function pg_temp.edit_brain(p_role integer) returns text language sql as $function$
  select (answer.r ->> 'outcome') || ':' || coalesce(answer.r ->> 'version_number', '-') || ':'
    || coalesce(answer.r ->> 'version_id', '-')
  from (select pg_temp.bcall(pg_catalog.format(
    'select * from private.edit_role_brain(%L, %L, %L, %L::bigint, %L, %L::jsonb, %L, %L)',
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100),
    pg_temp.q(pg_catalog.format('select lock_version::text from app.role_brains where role_id = %L',
      pg_temp.tid(p_role * 100))),
    pg_temp.q(pg_catalog.format('select current_version_id::text from app.role_brains where role_id = %L',
      pg_temp.tid(p_role * 100))),
    pg_temp.edit_snapshot(p_role)::text, pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid())) as r) as answer
$function$;
create function pg_temp.approve_brain(p_role integer) returns text language sql as $function$
  select (answer.r ->> 'outcome') || ':' || coalesce(answer.r ->> 'version_number', '-')
  from (select pg_temp.bcall(pg_catalog.format(
    'select * from private.approve_role_brain(%L, %L, %L, %L::bigint, %L, %L)',
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100),
    pg_temp.q(pg_catalog.format('select lock_version::text from app.role_brains where role_id = %L',
      pg_temp.tid(p_role * 100))),
    pg_temp.q(pg_catalog.format('select current_version_id::text from app.role_brains where role_id = %L',
      pg_temp.tid(p_role * 100))), pg_catalog.gen_random_uuid())) as r) as answer
$function$;
grant execute on function pg_temp.edit_brain(integer), pg_temp.approve_brain(integer) to public;

-- ---------------------------------------------------------------------------
-- The shared vectors: every case becomes a Role with its decisions and suggestions,
-- the rule's helper lists its disagreements and the sweep plans its suggestions, run in
-- SQL exactly as the domain package's JSON runs the same rule in TypeScript. A catalogue
-- test in scripts/database fails when the literal differs from the file. Roles 1 to 28 are
-- the cases, in order.
-- ---------------------------------------------------------------------------

create temporary table sg_vectors (v jsonb not null) on commit drop;
grant select on sg_vectors to public;
insert into sg_vectors (v) values ($sg_vectors$
{
  "schemaVersion": 1,
  "mustHaveKeys": ["must_have:1", "must_have:2"],
  "cases": [
    {"name": "five approvals of a person read not_met on one must-have open a suggestion", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d01"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d04"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d05"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}]},
    {"name": "four approvals are one short of the default threshold", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d01"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d04"}], "plans": []},
    {"name": "an approval with two not_met must-haves counts on each", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "not_met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "not_met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "not_met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "not_met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "not_met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d01"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d04"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d05"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionId": "d01"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionId": "d04"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionId": "d05"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}]},
    {"name": "a cant_tell reading is not a disagreement", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "cant_tell"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "cant_tell"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "cant_tell"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "cant_tell"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "cant_tell"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [], "plans": []},
    {"name": "an approval the judge agreed with counts for nothing", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [], "plans": []},
    {"name": "a superseded approval does not count", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": true, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d04"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d05"}], "plans": []},
    {"name": "a judgement on an older Role Brain version does not count", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": false}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d04"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d05"}], "plans": []},
    {"name": "a reading for a key the approved version does not hold counts for nothing", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:9", "reading": "not_met"}, {"stableKey": "must_have:1", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:9", "reading": "not_met"}, {"stableKey": "must_have:1", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:9", "reading": "not_met"}, {"stableKey": "must_have:1", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:9", "reading": "not_met"}, {"stableKey": "must_have:1", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:9", "reading": "not_met"}, {"stableKey": "must_have:1", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [], "plans": []},
    {"name": "a policy threshold of three opens at three", "minDisagreements": 3, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d01"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d01", "d02", "d03"], "action": "raise"}]},
    {"name": "six approvals open one suggestion with six decisions", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d01"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d04"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d05"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d01", "d02", "d03", "d04", "d05", "d06"], "action": "raise"}]},
    {"name": "five rejections of an all met strong person with one pick open a suggestion", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d01"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d05"}], "plans": [{"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}]},
    {"name": "a maybe with every must-have met counts like a strong", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d01"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d05"}], "plans": [{"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}]},
    {"name": "picks split three and two raise nothing", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["location"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["location"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d01"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "location", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "location", "decisionId": "d05"}], "plans": []},
    {"name": "a rejection with two picks counts on both", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["wrong_level", "location"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["wrong_level", "location"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["wrong_level", "location"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["wrong_level", "location"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["wrong_level", "location"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "rejected_meeting_all", "subjectKey": "location", "decisionId": "d01"}, {"kind": "rejected_meeting_all", "subjectKey": "location", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "location", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "location", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "location", "decisionId": "d05"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d01"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionId": "d05"}], "plans": [{"kind": "rejected_meeting_all", "subjectKey": "location", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}, {"kind": "rejected_meeting_all", "subjectKey": "wrong_level", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}]},
    {"name": "other is never a subject", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["other"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["other"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["other"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["other"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["other"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [], "plans": []},
    {"name": "a rejection of a no verdict with every must-have met does not count", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["wrong_level"], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [], "plans": []},
    {"name": "a rejection with one must-have cant_tell does not count", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["location"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["location"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["location"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["location"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["location"], "judgeVerdict": "maybe", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [], "plans": []},
    {"name": "a superseded rejection does not count", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": true, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d05"}], "plans": []},
    {"name": "a rejection judged on an older Role Brain version does not count", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": false}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d05"}], "plans": []},
    {"name": "both kinds on one Role are planned side by side, kind first", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "rejected", "quickPicks": ["job_hopper"], "judgeVerdict": "strong", "readings": [{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:2", "reading": "met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d07", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d08", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d09", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d10", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d07"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d08"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d09"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d10"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d01"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d02"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d03"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d04"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionId": "d05"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d06", "d07", "d08", "d09", "d10"], "action": "raise"}, {"kind": "rejected_meeting_all", "subjectKey": "job_hopper", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}]},
    {"name": "an open suggestion takes a later decision however few", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "status": "open", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d06"], "action": "add"}]},
    {"name": "an open suggestion on one subject leaves another to the threshold", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d07", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "cant_tell"}, {"stableKey": "must_have:2", "reading": "not_met"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d08", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "cant_tell"}, {"stableKey": "must_have:2", "reading": "not_met"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "status": "open", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionId": "d07"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "decisionId": "d08"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d06"], "action": "add"}]},
    {"name": "the decisions of a dismissed suggestion never raise it again", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "status": "dismissed", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [], "plans": []},
    {"name": "five new decisions after a dismissal raise a new suggestion", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d07", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d08", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d09", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d10", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "status": "dismissed", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d07"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d08"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d09"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d10"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d06", "d07", "d08", "d09", "d10"], "action": "raise"}]},
    {"name": "four new decisions after a dismissal raise nothing", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d07", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d08", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d09", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "status": "dismissed", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d07"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d08"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d09"}], "plans": []},
    {"name": "the evidence of a suggestion marked done stays cited", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d07", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "status": "done", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d07"}], "plans": []},
    {"name": "the evidence of an out of date suggestion stays cited", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d06", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d07", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "status": "out_of_date", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d06"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d07"}], "plans": []},
    {"name": "a citation on another kind or subject does not hide a decision", "minDisagreements": 5, "decisions": [{"decisionId": "d01", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d02", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d03", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d04", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}, {"decisionId": "d05", "decision": "approved", "quickPicks": [], "judgeVerdict": "no", "readings": [{"stableKey": "must_have:1", "reading": "not_met"}, {"stableKey": "must_have:2", "reading": "cant_tell"}], "superseded": false, "onApprovedVersion": true}], "suggestions": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:2", "status": "dismissed", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}, {"kind": "rejected_meeting_all", "subjectKey": "location", "status": "dismissed", "decisionIds": ["d01", "d02", "d03", "d04", "d05"]}], "disagreements": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d01"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d02"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d03"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d04"}, {"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionId": "d05"}], "plans": [{"kind": "approved_missing_must_have", "subjectKey": "must_have:1", "decisionIds": ["d01", "d02", "d03", "d04", "d05"], "action": "raise"}]}
  ]
}
$sg_vectors$::jsonb);

-- One case: a Role with a cycle, a decision for each decision the case names, and a
-- suggestion row for each suggestion it names, written as the owner; what existed
-- before the sweep is remembered, so the plan can name what the sweep added.
create function pg_temp.build_case(p_n integer, p_case jsonb) returns void language plpgsql
as $function$
declare
  caller text := current_user;
  decision_entry jsonb;
  suggestion_entry jsonb;
  suggestion_ref uuid;
begin
  perform pg_temp.new_role(p_n);
  perform pg_temp.scaffold(p_n);
  for decision_entry in
    select entry.value from pg_catalog.jsonb_array_elements(p_case -> 'decisions')
      as entry(value)
  loop
    perform pg_temp.decide1(p_n, decision_entry ->> 'decisionId',
      decision_entry ->> 'decision', decision_entry ->> 'judgeVerdict',
      (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'stableKey', reading.value ->> 'stableKey',
          'modelReading', reading.value ->> 'reading',
          'reading', reading.value ->> 'reading',
          'evidence', case when reading.value ->> 'reading' = 'cant_tell' then null
            else 'Led card payment systems.' end) order by reading.ordinal)
        from pg_catalog.jsonb_array_elements(decision_entry -> 'readings')
          with ordinality as reading(value, ordinal)),
      coalesce((select pg_catalog.array_agg(pick.value order by pick.ordinal)
        from pg_catalog.jsonb_array_elements_text(decision_entry -> 'quickPicks')
          with ordinality as pick(value, ordinal)), '{}'::text[]),
      not (decision_entry ->> 'onApprovedVersion')::boolean);
    if (decision_entry ->> 'superseded')::boolean then
      perform pg_temp.supersede(p_n, decision_entry ->> 'decisionId');
    end if;
  end loop;
  for suggestion_entry in
    select entry.value from pg_catalog.jsonb_array_elements(p_case -> 'suggestions')
      as entry(value)
  loop
    suggestion_ref := pg_catalog.gen_random_uuid();
    set local role provena_migrator;
    insert into app.autonomous_sourcing_role_brain_suggestions (id, role_id, kind,
      subject_key, role_brain_version_id, policy_version_id, threshold, status,
      resolved_at, resolved_by_member_id)
    values (suggestion_ref, pg_temp.tid(p_n * 100), suggestion_entry ->> 'kind',
      suggestion_entry ->> 'subjectKey',
      pg_temp.tid(p_n * 100 + case when suggestion_entry ->> 'status' = 'out_of_date'
        then 1 else 2 end),
      (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
        where policy_row.version_number = 1), 5, suggestion_entry ->> 'status',
      case when suggestion_entry ->> 'status' <> 'open' then pg_catalog.now() end,
      case when suggestion_entry ->> 'status' in ('dismissed', 'done')
        then pg_temp.tid(11) end);
    insert into app.autonomous_sourcing_role_brain_suggestion_evidence (suggestion_id,
      role_id, decision_id)
    select suggestion_ref, pg_temp.tid(p_n * 100), named.id
    from pg_catalog.jsonb_array_elements_text(suggestion_entry -> 'decisionIds')
      as cited(name)
    join pg_temp.sg_names as named on named.role_n = p_n and named.name = cited.name;
    insert into pg_temp.sg_pre_evidence (suggestion_id, decision_id)
    select evidence_row.suggestion_id, evidence_row.decision_id
    from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
    where evidence_row.suggestion_id = suggestion_ref;
    execute pg_catalog.format('set local role %I', caller);
  end loop;
end
$function$;
grant execute on function pg_temp.build_case(integer, jsonb) to public;

-- What the rule's helper lists for a case's Role: kind, subject and decision name.
create function pg_temp.flat_of(p_n integer) returns jsonb language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('kind', found.kind, 'subjectKey', found.subject_key,
        'decisionId', named.name)
      order by found.kind collate pg_catalog."C", found.subject_key collate pg_catalog."C",
        named.name collate pg_catalog."C"), '[]'::jsonb)::text
    from private.autonomous_sourcing_role_brain_disagreements(%L, %L) as found
    join pg_temp.sg_names as named on named.id = found.decision_id and named.role_n = %s$q$,
    pg_temp.tid(p_n * 100), pg_temp.tid(p_n * 100 + 2), p_n))::jsonb
$function$;
-- What the sweep added to a case's Role: a suggestion it opened, or the decisions it
-- added to one that was already open.
create function pg_temp.plans_of(p_n integer) returns jsonb language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('kind', added.kind, 'subjectKey', added.subject_key,
        'decisionIds', pg_catalog.to_jsonb(added.ids), 'action', added.action)
      order by added.kind collate pg_catalog."C",
        added.subject_key collate pg_catalog."C"), '[]'::jsonb)::text
    from (
      select suggestion_row.kind, suggestion_row.subject_key,
        case when exists (select 1 from pg_temp.sg_pre_evidence as pre
          where pre.suggestion_id = suggestion_row.id) then 'add' else 'raise' end as action,
        pg_catalog.array_agg(named.name order by named.name collate pg_catalog."C") as ids
      from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
      join app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
        on evidence_row.suggestion_id = suggestion_row.id
        and evidence_row.role_id = suggestion_row.role_id
      join pg_temp.sg_names as named
        on named.id = evidence_row.decision_id and named.role_n = %s
      where suggestion_row.role_id = %L
        and not exists (select 1 from pg_temp.sg_pre_evidence as pre
          where pre.suggestion_id = evidence_row.suggestion_id
            and pre.decision_id = evidence_row.decision_id)
      group by suggestion_row.id, suggestion_row.kind, suggestion_row.subject_key) as added$q$,
    p_n, pg_temp.tid(p_n * 100)))::jsonb
$function$;
grant execute on function pg_temp.flat_of(integer), pg_temp.plans_of(integer) to public;

select is((select pg_catalog.jsonb_array_length(v -> 'cases') from sg_vectors), 28,
  'twenty-eight vector cases are carried');
select is((select v -> 'mustHaveKeys' from sg_vectors), '["must_have:1", "must_have:2"]'::jsonb,
  'and the Role Brain they run on holds those two must-haves');

-- The cases at the default threshold of 5 are built and read before the first sweep.
select pg_temp.build_case(case_index::integer, case_entry)
from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases')
  with ordinality as cases(case_entry, case_index)
where (case_entry ->> 'minDisagreements')::integer = 5
order by case_index;

select is(pg_temp.flat_of(case_index::integer), case_entry -> 'disagreements',
  'the helper lists: ' || (case_entry ->> 'name'))
from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases')
  with ordinality as cases(case_entry, case_index)
where (case_entry ->> 'minDisagreements')::integer = 5
order by case_index;

select pg_temp.keep('vector_sweep', pg_temp.sweep()::text);
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.kept('vector_sweep')::jsonb) as swept(entry)),
  27, 'the first sweep looks at each of the twenty-seven Roles once');
select is((select pg_catalog.string_agg(
    pg_catalog.format('%s:%s:%s', swept.entry ->> 'raised_count',
      swept.entry ->> 'evidence_added_count', swept.entry ->> 'out_of_date_count'), ',')
  from (select entry from pg_catalog.jsonb_array_elements(pg_temp.kept('vector_sweep')::jsonb)
    as listed(entry)
    where (entry ->> 'raised_count')::integer + (entry ->> 'evidence_added_count')::integer
      + (entry ->> 'out_of_date_count')::integer > 0
    order by entry ->> 'role_id') as swept),
  (select pg_catalog.string_agg(pg_catalog.format('%s:%s:%s', counts.raised, counts.added, 0), ','
      order by counts.role_ref)
    from (
      select pg_temp.tid((cases.case_index::integer) * 100)::text as role_ref,
        (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(case_entry -> 'plans') as plan(value)
          where plan.value ->> 'action' = 'raise') as raised,
        (select coalesce(pg_catalog.sum(pg_catalog.jsonb_array_length(plan.value -> 'decisionIds')), 0)
          from pg_catalog.jsonb_array_elements(case_entry -> 'plans') as plan(value)
          where plan.value ->> 'action' = 'add') as added
      from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases')
        with ordinality as cases(case_entry, case_index)
      where (case_entry ->> 'minDisagreements')::integer = 5) as counts
    where counts.raised + counts.added > 0),
  'and raises, adds and marks out of date exactly what the vectors plan');

select is(pg_temp.plans_of(case_index::integer), case_entry -> 'plans',
  'the sweep plans: ' || (case_entry ->> 'name'))
from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases')
  with ordinality as cases(case_entry, case_index)
where (case_entry ->> 'minDisagreements')::integer = 5
order by case_index;

select is((select pg_catalog.count(*)::integer
  from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases') as cases(case_entry),
    pg_catalog.jsonb_array_elements(case_entry -> 'plans') as plan(value)
  where (case_entry ->> 'minDisagreements')::integer = 5 and plan.value ->> 'action' = 'raise'),
  (select pg_catalog.count(*)::integer from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.role_brain_suggestion_raised'),
  'one raised audit row is written for each suggestion the vectors open');
select is((select pg_catalog.count(*)::integer
  from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
  where suggestion_row.policy_version_id = (select policy_row.id
      from app.autonomous_sourcing_policy_versions as policy_row where policy_row.version_number = 1)
    and suggestion_row.threshold = 5 and suggestion_row.status = 'open'
    and suggestion_row.lock_version = 0 and suggestion_row.resolved_by_member_id is null),
  (select pg_catalog.count(*)::integer
    from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases') as cases(case_entry),
      pg_catalog.jsonb_array_elements(case_entry -> 'suggestions') as pre(value)
    where pre.value ->> 'status' = 'open')
  + (select pg_catalog.count(*)::integer
    from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases') as cases(case_entry),
      pg_catalog.jsonb_array_elements(case_entry -> 'plans') as plan(value)
    where (case_entry ->> 'minDisagreements')::integer = 5 and plan.value ->> 'action' = 'raise'),
  'the open suggestions are those the cases held and those the sweep raised, all at version 1 of the policy and threshold 5');


-- ---------------------------------------------------------------------------
-- Role 31: four sampled approvals raise nothing, five raise one suggestion, a sixth joins
-- it, and the sweep that has nothing new to read looks at nothing
-- ---------------------------------------------------------------------------

select pg_temp.new_role(31);
select pg_temp.void(pg_temp.scaffold(31));
select pg_temp.void(pg_temp.sampled(31, 'a', 4));
select pg_temp.keep('s31a', pg_temp.sweep()::text);
select is(pg_temp.sweep_of(pg_temp.kept('s31a')::jsonb, 31), '0:0:0',
  'four sampled approvals of a not_met must-have are looked at and raise nothing');
select is(pg_temp.sugs(31), '-', 'and no suggestion exists');
select is(pg_temp.q(pg_catalog.format($q$select check_row.decision_count::text || ':'
    || (check_row.role_brain_version_id = %L)::text
  from app.autonomous_sourcing_role_brain_suggestion_checks as check_row
  where check_row.role_id = %L$q$, pg_temp.tid(3102), pg_temp.tid(3100))),
  '4:true', 'the check row holds the four decisions and the approved version');
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), 'none',
  'a sweep with nothing new looks at no Role');

select pg_temp.void(pg_temp.sampled(31, 'b', 1));
select pg_temp.keep('s31b', pg_temp.sweep()::text);
select is(pg_temp.sweep_of(pg_temp.kept('s31b')::jsonb, 31), '1:0:0',
  'the fifth sampled approval raises one suggestion');
select is(pg_temp.sugs(31), 'approved_missing_must_have/must_have:1/open/5',
  'an open approved_missing_must_have suggestion for the must-have cites five decisions');
select is(pg_temp.q(pg_catalog.format($q$select suggestion_row.threshold::text || ':'
    || (suggestion_row.policy_version_id = %L)::text || ':'
    || (suggestion_row.role_brain_version_id = %L)::text || ':' || suggestion_row.lock_version::text
  from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
  where suggestion_row.role_id = %L$q$, (select policy_row.id from app.autonomous_sourcing_policy_versions
      as policy_row where policy_row.version_number = 1), pg_temp.tid(3102), pg_temp.tid(3100))),
  '5:true:true:0', 'it records the threshold, the first policy version and the approved Role Brain version');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.role_brain_suggestion_raised'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(3100))), '1',
  'one raised audit row is written');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':'
    || (audit_row.member_id is null)::text || ':' || (audit_row.correlation_id is not null)::text
    || ':' || (select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key_name))
    || ':' || (audit_row.after_json ->> 'evidenceCount') || ':' || (audit_row.after_json ->> 'kind')
    || ':' || (audit_row.after_json ->> 'subjectKey')
    || ':' || (audit_row.after_json ->> 'suggestionId' = audit_row.resource_id::text)::text
    || ':' || (audit_row.after_json ->> 'roleBrainVersionId' = %L)::text
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.role_brain_suggestion_raised'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(3102), pg_temp.tid(3100))),
  'system:true:true:evidenceCount,kind,roleBrainVersionId,roleId,subjectKey,suggestionId:5:approved_missing_must_have:must_have:1:true:true',
  'the audit row is the system''s and holds ids, the kind, the subject and a count');
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), 'none', 'a second sweep is a no-op');
select is(pg_temp.sugs(31), 'approved_missing_must_have/must_have:1/open/5',
  'and the suggestion and its evidence are as they were');

select pg_temp.void(pg_temp.sampled(31, 'c', 1));
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), '0:1:0',
  'a sixth decision on the same subject joins the open suggestion');
select is(pg_temp.sugs(31), 'approved_missing_must_have/must_have:1/open/6',
  'which then cites six and is the only one open');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.role_brain_suggestion_raised'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(3100))), '1',
  'and no second raised audit row is written');

-- ---------------------------------------------------------------------------
-- The read door: exact keys, the must-have text from the suggestion's own version, and
-- nothing that names a person
-- ---------------------------------------------------------------------------

select is(pg_temp.load(31) ->> 'outcome', 'loaded', 'an active Member loads the Role''s suggestions');
select is(pg_temp.keys(pg_temp.load(31) -> 'suggestions_json'), 'open,recent,roleBrain,threshold',
  'the read has exactly four keys');
select is(pg_temp.keys(pg_temp.load(31) -> 'suggestions_json' -> 'roleBrain'),
  'approvedVersionId,approvedVersionNumber,editPending', 'the Role Brain part has exactly three');
select is((pg_temp.load(31) -> 'suggestions_json' -> 'roleBrain')::text,
  pg_catalog.jsonb_build_object('approvedVersionId', pg_temp.tid(3102), 'approvedVersionNumber', 2,
    'editPending', false)::text, 'and reads the approved version and no pending edit');
select is((pg_temp.load(31) -> 'suggestions_json' ->> 'threshold'), '5', 'the threshold is the policy''s');
select is((pg_temp.load(31) -> 'suggestions_json' -> 'recent')::text, '[]', 'and nothing is closed yet');
select is(pg_temp.keys(pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0),
  'currentEvidenceCount,decisions,evidenceCount,kind,lockVersion,mustHave,outOfDate,quickPick,raisedAt,resolvedAt,resolvedByName,roleBrainVersionNumber,status,suggestionId',
  'a suggestion has exactly fourteen keys');
select is(((pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0) - 'raisedAt' - 'decisions' - 'suggestionId')::text,
  pg_catalog.jsonb_build_object('currentEvidenceCount', 6, 'evidenceCount', 6,
    'kind', 'approved_missing_must_have', 'lockVersion', 0,
    'mustHave', pg_catalog.jsonb_build_object('stableKey', 'must_have:1',
      'text', 'Five years running payment systems'),
    'outOfDate', false, 'quickPick', null, 'resolvedAt', null, 'resolvedByName', null,
    'roleBrainVersionNumber', 2, 'status', 'open')::text,
  'it reads the counts, the must-have text of its own version and an open state');
select is((pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0 ->> 'suggestionId')::uuid,
  pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1'), 'and names the suggestion');
select is(pg_catalog.jsonb_array_length(pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0 -> 'decisions'),
  6, 'it lists its six decisions');
select is(pg_temp.keys(pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0 -> 'decisions' -> 0),
  'decidedAt,decision,decisionId,judgeVerdict,note,quickPicks,rejectSample,superseded',
  'a cited decision has exactly eight keys');
select is(((pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0 -> 'decisions' -> 0)
    - 'decidedAt' - 'decisionId')::text,
  pg_catalog.jsonb_build_object('decision', 'approved', 'judgeVerdict', 'no', 'note', null,
    'quickPicks', '[]'::jsonb, 'rejectSample', true, 'superseded', false)::text,
  'and reads an approval of a person the judge rejected, drawn into the reject sample');
select is(pg_temp.load(31)::text ~ '(Quillfeather|Led card payment|profile|evidence"|fullName|linkedin)',
  false, 'nothing in it names a person, a profile or a quote from the judgement');

-- A Member changes their mind about one of the six: it stays cited, shown as changed.
select pg_temp.supersede(31, 'a1');
select is((pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0 ->> 'evidenceCount') || ':'
    || (pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0 ->> 'currentEvidenceCount'),
  '6:5', 'a decision a later one replaced stays cited and is not counted as current');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.load(31) -> 'suggestions_json' -> 'open' -> 0 -> 'decisions') as listed(entry)
  where (entry ->> 'superseded')::boolean), 1, 'and the card marks it as changed later');
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), '0:0:0',
  'the replacement is a decision to read and adds nothing, being a rejection of a no');

-- ---------------------------------------------------------------------------
-- Role 31, the second kind: five rejections of strong people who met every must-have
-- ---------------------------------------------------------------------------

select pg_temp.void(pg_temp.decide1(31, 'rn', 'rejected', 'strong', pg_temp.rd('met', 'met'),
  array['job_hopper'], false, 'Synthetic note: moved jobs every year'));
select pg_temp.void(pg_temp.rejected(31, 'r', 3, array['job_hopper']));
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), '0:0:0', 'four rejections sharing a pick raise nothing');
select pg_temp.void(pg_temp.rejected(31, 'rz', 1, array['job_hopper']));
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), '1:0:0', 'the fifth raises one suggestion');
select is(pg_temp.sugs(31),
  'approved_missing_must_have/must_have:1/open/6,rejected_meeting_all/job_hopper/open/5',
  'a rejected_meeting_all suggestion for the pick cites five decisions beside the first');
select is((select pg_catalog.string_agg(entry ->> 'kind' || ':' || coalesce(entry -> 'mustHave' ->> 'stableKey', '-')
    || ':' || coalesce(entry ->> 'quickPick', '-'), ',' order by entry ->> 'kind')
  from pg_catalog.jsonb_array_elements(pg_temp.load(31) -> 'suggestions_json' -> 'open') as listed(entry)),
  'approved_missing_must_have:must_have:1:-,rejected_meeting_all:-:job_hopper',
  'the read names the must-have of the first and the pick of the second');
select is((select pg_catalog.jsonb_agg(entry - 'decidedAt' - 'decisionId' order by entry ->> 'note' nulls last)
  from pg_catalog.jsonb_array_elements(
    (select listed.entry -> 'decisions' from pg_catalog.jsonb_array_elements(
      pg_temp.load(31) -> 'suggestions_json' -> 'open') as listed(entry)
      where listed.entry ->> 'kind' = 'rejected_meeting_all')) as cited(entry)
  where entry ->> 'note' is not null),
  '[{"note": "Synthetic note: moved jobs every year", "decision": "rejected", "quickPicks": ["job_hopper"], "superseded": false, "judgeVerdict": "strong", "rejectSample": false}]'::jsonb,
  'the card shows the Member''s note on a cited decision, a rejection the judge called strong');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
  where audit_row.action like 'autonomous_sourcing.role_brain_suggestion_%'
    and audit_row.after_json::text like '%moved jobs%'$q$), '0',
  'and the note is in no audit row');

-- ---------------------------------------------------------------------------
-- Resolve: every outcome, and nothing written by a refusal
-- ---------------------------------------------------------------------------

select pg_temp.keep('a', pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1')::text);
select pg_temp.keep('b', pg_temp.sid(31, 'rejected_meeting_all', 'job_hopper')::text);
select is(pg_temp.resolve(12, 2, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', '0', pg_temp.tid(5001)),
  'actor_forbidden:-:-:false', 'a revoked Member is refused');
select is(pg_temp.resolve(11, 3, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', '0', pg_temp.tid(5001)),
  'actor_forbidden:-:-:false', 'and so is a Member with another Member''s sign-in');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'open', '0', pg_temp.tid(5001)),
  'invalid_request:-:-:false', 'open is not a resolution');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, null, '0', pg_temp.tid(5001)),
  'invalid_request:-:-:false', 'a missing resolution is refused');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', '-1', pg_temp.tid(5001)),
  'invalid_request:-:-:false', 'a negative lock version is refused');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', null, pg_temp.tid(5001)),
  'invalid_request:-:-:false', 'a missing lock version is refused');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), null, 'dismissed', '0', pg_temp.tid(5001)),
  'invalid_request:-:-:false', 'a missing suggestion is refused');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', '0', null),
  'invalid_request:-:-:false', 'and a missing idempotency key');
select is(pg_temp.resolve(11, 1, pg_temp.tid(99), pg_temp.kept('a')::uuid, 'dismissed', '0', pg_temp.tid(5001)),
  'role_not_found:-:-:false', 'a Role that does not exist is refused');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.tid(98), 'dismissed', '0', pg_temp.tid(5001)),
  'not_found:-:-:false', 'a suggestion that does not exist is not found');
select is(pg_temp.row_of(pg_temp.kept('a')::uuid) || ':' || pg_temp.audits(
    'autonomous_sourcing.role_brain_suggestion_resolved', pg_temp.kept('a')::uuid),
  'open:-:0:false:0', 'and none of those refusals changed the suggestion or wrote an audit row');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', '5', pg_temp.tid(5001)),
  'stale:open:0:false', 'a lock version that is not the one read is stale, and says what is current');
select is(pg_temp.row_of(pg_temp.kept('a')::uuid), 'open:-:0:false', 'and writes nothing');

select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', '0', pg_temp.tid(5001)),
  'resolved:dismissed:1:false', 'a Member dismisses it');
select is(pg_temp.row_of(pg_temp.kept('a')::uuid),
  'dismissed:' || pg_temp.tid(11)::text || ':1:true', 'the row names the Member and the time and the lock version moved');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':' || audit_row.member_id::text
    || ':' || (audit_row.request_id = %L)::text || ':'
    || (select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key_name))
    || ':' || (audit_row.after_json ->> 'resolution') || ':' || (audit_row.after_json ->> 'kind')
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.role_brain_suggestion_resolved'
    and audit_row.resource_id = %L$q$, pg_temp.tid(5001), pg_temp.kept('a'))),
  'member:' || pg_temp.tid(11)::text || ':true:kind,resolution,roleId,suggestionId:dismissed:approved_missing_must_have',
  'one audit row holds the Member, the request, the resolution and ids');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'dismissed', '0', pg_temp.tid(5001)),
  'replayed:dismissed:1:true', 'the same request again is a replay and reports what the first did');
select is(pg_temp.audits('autonomous_sourcing.role_brain_suggestion_resolved', pg_temp.kept('a')::uuid), 1,
  'and writes no second audit row');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'done', '0', pg_temp.tid(5001)),
  'idempotency_conflict:-:-:false', 'the same key with another resolution is a conflict');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('a')::uuid, 'done', '1', pg_temp.tid(5002)),
  'already_resolved:dismissed:1:false', 'another request for a closed suggestion says it is already resolved');
select is(pg_temp.row_of(pg_temp.kept('a')::uuid), 'dismissed:' || pg_temp.tid(11)::text || ':1:true',
  'and the suggestion is as it was');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.idempotency_records
  where scope = %L$q$, 'autonomous_sourcing.role_brain_suggestion:' || pg_temp.kept('a'))), '1',
  'one idempotency record was stored for it');

select is(pg_temp.resolve(13, 3, pg_temp.tid(3100), pg_temp.kept('b')::uuid, 'done', '0', pg_temp.tid(5003)),
  'resolved:done:1:false', 'a second Member marks the other suggestion done');
select is(pg_temp.row_of(pg_temp.kept('b')::uuid), 'done:' || pg_temp.tid(13)::text || ':1:true',
  'and the row names that Member');
select is((pg_temp.load(31) -> 'suggestions_json' -> 'open')::text, '[]', 'the read lists nothing open');
select is((select pg_catalog.string_agg(entry ->> 'status' || ':' || coalesce(entry ->> 'resolvedByName', '-')
    || ':' || (entry ->> 'lockVersion'), ',' order by entry ->> 'status')
  from pg_catalog.jsonb_array_elements(pg_temp.load(31) -> 'suggestions_json' -> 'recent') as listed(entry)),
  'dismissed:Active Member:1,done:suggest-second@example.test:1',
  'and the two earlier ones with who closed them, a Member without a name by their email');

-- A dismissal is final for its decisions: the same decisions never raise it again, and
-- five new ones raise a new suggestion citing only themselves.
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), 'none', 'a sweep after the dismissals has nothing new to read');
select pg_temp.void(pg_temp.sampled(31, 'd', 4));
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), '0:0:0', 'four new decisions after a dismissal raise nothing');
select pg_temp.void(pg_temp.sampled(31, 'e', 1));
select is(pg_temp.sweep_of(pg_temp.sweep(), 31), '1:0:0', 'the fifth raises a new suggestion');
select is(pg_temp.sugs(31),
  'approved_missing_must_have/must_have:1/dismissed/6,approved_missing_must_have/must_have:1/open/5,rejected_meeting_all/job_hopper/done/5',
  'which cites five decisions beside the dismissed one''s six');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(distinct evidence_row.decision_id)::text
  from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
  join app.autonomous_sourcing_role_brain_suggestions as suggestion_row
    on suggestion_row.id = evidence_row.suggestion_id
  where suggestion_row.role_id = %L and suggestion_row.kind = 'approved_missing_must_have'$q$,
  pg_temp.tid(3100))), '11', 'so no decision is cited twice for the must-have');

-- ---------------------------------------------------------------------------
-- A suggestion of another Role is not found, and its Role's read never shows it
-- ---------------------------------------------------------------------------

select pg_temp.new_role(32);
select pg_temp.void(pg_temp.scaffold(32));
select pg_temp.void(pg_temp.sampled(32, 'a', 5));
select is(pg_temp.sweep_of(pg_temp.sweep(), 32), '1:0:0', 'Role 32 raises its own suggestion');
select pg_temp.keep('c', pg_temp.sid(32, 'approved_missing_must_have', 'must_have:1')::text);
select is(pg_temp.resolve(11, 1, pg_temp.tid(3100), pg_temp.kept('c')::uuid, 'dismissed', '0', pg_temp.tid(5004)),
  'not_found:-:-:false', 'Role 31 cannot resolve Role 32''s suggestion');
select is(pg_temp.row_of(pg_temp.kept('c')::uuid), 'open:-:0:false', 'which stays open');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.load(31) -> 'suggestions_json' -> 'open'
    || (pg_temp.load(31) -> 'suggestions_json' -> 'recent')) as listed(entry)
  where entry ->> 'suggestionId' = pg_temp.kept('c')), 0, 'and Role 31''s read does not list it');
select is((select pg_catalog.jsonb_agg(entry ->> 'suggestionId')::text
  from pg_catalog.jsonb_array_elements(pg_temp.load(32) -> 'suggestions_json' -> 'open') as listed(entry)),
  pg_catalog.jsonb_build_array(pg_temp.kept('c'))::text, 'Role 32''s read lists only its own');
select is((pg_temp.load(32) -> 'suggestions_json' -> 'open' -> 0 -> 'decisions' -> 0 ->> 'decisionId')::uuid
    in (select id from pg_temp.sg_names where role_n = 32), true, 'and only decisions of its own Role');
select is(pg_temp.load(99) ->> 'outcome', 'role_not_found', 'the read of a Role that does not exist is role_not_found');
select is(pg_temp.bcall(pg_catalog.format('select * from private.load_autonomous_sourcing_role_brain_suggestions(%L, %L, %L)',
    pg_temp.tid(12), pg_temp.au(2), pg_temp.tid(3100)))::text,
  '{"outcome": "actor_forbidden", "suggestions_json": null}', 'a revoked Member''s read is actor_forbidden');
select is(pg_temp.bcall(pg_catalog.format('select * from private.load_autonomous_sourcing_role_brain_suggestions(%L, %L, %L)',
    pg_temp.tid(11), pg_temp.au(3), pg_temp.tid(3100)))::text,
  '{"outcome": "actor_forbidden", "suggestions_json": null}', 'and so is one with another Member''s sign-in');

-- ---------------------------------------------------------------------------
-- Out of date: a Member edits and approves the Role Brain through the doors that exist
-- ---------------------------------------------------------------------------

select pg_temp.new_role(37);
select pg_temp.void(pg_temp.scaffold(37));
select pg_temp.void(pg_temp.sampled(37, 'a', 5));
select pg_temp.void(pg_temp.rejected(37, 'r', 5, array['job_hopper']));
select is(pg_temp.sweep_of(pg_temp.sweep(), 37), '2:0:0', 'Role 37 raises a suggestion of each kind');
select pg_temp.keep('oa', pg_temp.sid(37, 'approved_missing_must_have', 'must_have:1')::text);
select pg_temp.keep('ob', pg_temp.sid(37, 'rejected_meeting_all', 'job_hopper')::text);
select pg_temp.keep('edit', pg_temp.edit_brain(37));
select is(split_part(pg_temp.kept('edit'), ':', 1) || ':' || split_part(pg_temp.kept('edit'), ':', 2),
  'created:3', 'a Member edits the Role Brain through the edit door, which writes a third version');
select pg_temp.keep('v3', split_part(pg_temp.kept('edit'), ':', 3));
select is(pg_temp.q(pg_catalog.format($q$select (brain_row.current_version_id = %L)::text || ':'
    || (brain_row.latest_approved_version_id = %L)::text
  from app.role_brains as brain_row where brain_row.role_id = %L$q$,
  pg_temp.kept('v3'), pg_temp.tid(3702), pg_temp.tid(3700))), 'true:true',
  'the edit moves the current version and leaves the approved one');
select is((pg_temp.load(37) -> 'suggestions_json' -> 'roleBrain')::text,
  pg_catalog.jsonb_build_object('approvedVersionId', pg_temp.tid(3702), 'approvedVersionNumber', 2,
    'editPending', true)::text, 'the read reports the edit as waiting for approval');
select is((select pg_catalog.string_agg(entry ->> 'outOfDate', ',')
  from pg_catalog.jsonb_array_elements(pg_temp.load(37) -> 'suggestions_json' -> 'open') as listed(entry)),
  'false,false', 'and the suggestions are not out of date while the approved version stands');
select is(pg_temp.sweep_of(pg_temp.sweep(), 37), 'none', 'a sweep before the approval looks at nothing');

select is(pg_temp.approve_brain(37), 'approved:3', 'the Member approves the edited version through the approval door');
select is((pg_temp.load(37) -> 'suggestions_json' -> 'roleBrain')::text,
  pg_catalog.jsonb_build_object('approvedVersionId', pg_temp.kept('v3'), 'approvedVersionNumber', 3,
    'editPending', false)::text, 'the read reports the new approved version and no pending edit');
select is((select pg_catalog.string_agg(entry ->> 'outOfDate' || ':' || (entry ->> 'status'), ',' order by entry ->> 'kind')
  from pg_catalog.jsonb_array_elements(pg_temp.load(37) -> 'suggestions_json' -> 'open') as listed(entry)),
  'true:open,true:open', 'at once both suggestions read as out of date, still open before the sweep');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3700), pg_temp.kept('oa')::uuid, 'done', '0', pg_temp.tid(5011)),
  'out_of_date:out_of_date:1:false', 'resolving one answers out_of_date and closes it as such');
select is(pg_temp.row_of(pg_temp.kept('oa')::uuid), 'out_of_date:-:1:true',
  'the row names no Member, since none resolved it');
select is(pg_temp.audits('autonomous_sourcing.role_brain_suggestion_out_of_date', pg_temp.kept('oa')::uuid), 1,
  'and an audit row says so');
select is(pg_temp.audits('autonomous_sourcing.role_brain_suggestion_resolved', pg_temp.kept('oa')::uuid), 0,
  'but none says it was resolved');
select is(pg_temp.resolve(11, 1, pg_temp.tid(3700), pg_temp.kept('oa')::uuid, 'done', '0', pg_temp.tid(5011)),
  'already_resolved:out_of_date:1:false', 'a second try finds it already closed');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.idempotency_records
  where scope = %L$q$, 'autonomous_sourcing.role_brain_suggestion:' || pg_temp.kept('oa'))), '0',
  'and no idempotency record was stored for the closing as out of date');
select is(pg_temp.sweep_of(pg_temp.sweep(), 37), '0:0:1', 'the next sweep marks the other one out of date');
select is(pg_temp.sugs(37),
  'approved_missing_must_have/must_have:1/out_of_date/5,rejected_meeting_all/job_hopper/out_of_date/5',
  'so both are out of date with their evidence kept');
select is(pg_temp.row_of(pg_temp.kept('ob')::uuid), 'out_of_date:-:1:true', 'the sweep names no Member either');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':' || (audit_row.member_id is null)::text
    || ':' || (select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key_name))
    || ':' || (audit_row.after_json ->> 'roleBrainVersionId' = %L)::text
    || ':' || (audit_row.after_json ->> 'approvedVersionId' = %L)::text
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.role_brain_suggestion_out_of_date'
    and audit_row.resource_id = %L$q$, pg_temp.tid(3702), pg_temp.kept('v3'), pg_temp.kept('ob'))),
  'system:true:approvedVersionId,kind,roleBrainVersionId,roleId,subjectKey,suggestionId:true:true',
  'its audit row is the system''s and names the old and the approved version');
select is(pg_temp.sweep_of(pg_temp.sweep(), 37), 'none', 'a sweep after that looks at nothing');

-- Evidence gathered under the new version counts, and the old does not.
select pg_temp.void(pg_temp.sampled(37, 'n', 5, 'cant_tell', pg_temp.kept('v3')::uuid));
select is(pg_temp.sweep_of(pg_temp.sweep(), 37), '1:0:0',
  'five sampled approvals judged under the approved version raise a new suggestion');
select is(pg_temp.sugs(37),
  'approved_missing_must_have/must_have:1/open/5,approved_missing_must_have/must_have:1/out_of_date/5,rejected_meeting_all/job_hopper/out_of_date/5',
  'which cites those five and none of the out of date one''s');
select is((pg_temp.load(37) -> 'suggestions_json' -> 'open' -> 0 -> 'mustHave' ->> 'text')
    || ':' || (pg_temp.load(37) -> 'suggestions_json' -> 'open' -> 0 ->> 'roleBrainVersionNumber'),
  'Seven years running payment systems:3',
  'and its must-have text is read from the version it was raised against, the reworded one');
select is((select pg_catalog.string_agg(entry -> 'mustHave' ->> 'text', ',')
  from pg_catalog.jsonb_array_elements(pg_temp.load(37) -> 'suggestions_json' -> 'recent') as listed(entry)
  where entry ->> 'kind' = 'approved_missing_must_have'),
  'Five years running payment systems', 'while the closed one still reads the text of its own version');

-- ---------------------------------------------------------------------------
-- A suggestion that cites more decisions than the card shows, a Role whose switch is off,
-- and the ten newest closed suggestions
-- ---------------------------------------------------------------------------

select pg_temp.new_role(35);
select pg_temp.void(pg_temp.scaffold(35));
select pg_temp.void(pg_temp.sampled(35, 'a', 21, 'not_met'));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = false
  where role_id = %L$q$, pg_temp.tid(3500)));
select is(pg_temp.sweep_of(pg_temp.sweep(), 35), '2:0:0',
  'twenty-one approvals that read both must-haves not_met raise a suggestion for each, even with the switch off');
select is(pg_temp.sugs(35),
  'approved_missing_must_have/must_have:1/open/21,approved_missing_must_have/must_have:2/open/21',
  'each cites all twenty-one');
select is((select pg_catalog.jsonb_array_length(entry -> 'decisions')::text || ':' || (entry ->> 'evidenceCount')
    || ':' || (entry ->> 'currentEvidenceCount')
  from pg_catalog.jsonb_array_elements(pg_temp.load(35) -> 'suggestions_json' -> 'open') as listed(entry)
  where entry -> 'mustHave' ->> 'stableKey' = 'must_have:2'),
  '20:21:21', 'the read lists the twenty newest decisions and counts all twenty-one');
select is((select pg_catalog.string_agg(entry -> 'mustHave' ->> 'text', ',' order by entry -> 'mustHave' ->> 'stableKey')
  from pg_catalog.jsonb_array_elements(pg_temp.load(35) -> 'suggestions_json' -> 'open') as listed(entry)),
  'Five years running payment systems,Has led a team of engineers',
  'and reads the text of each must-have');

select pg_temp.new_role(36);
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestions (id, role_id,
    kind, subject_key, role_brain_version_id, policy_version_id, threshold, status, raised_at,
    resolved_at, resolved_by_member_id)
  select pg_catalog.gen_random_uuid(), %L, 'approved_missing_must_have',
    's' || pg_catalog.lpad(step::text, 2, '0'), %L,
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1), 5, 'dismissed',
    pg_catalog.now() - interval '2 days', pg_catalog.now() - interval '1 day' + step * interval '1 minute',
    %L
  from pg_catalog.generate_series(1, 12) as series(step)$q$,
  pg_temp.tid(3600), pg_temp.tid(3602), pg_temp.tid(11)));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestions (role_id, kind,
    subject_key, role_brain_version_id, policy_version_id, threshold)
  values (%L, 'rejected_meeting_all', 'location', %L, (select policy_row.id
    from app.autonomous_sourcing_policy_versions as policy_row where policy_row.version_number = 1), 5)$q$,
  pg_temp.tid(3600), pg_temp.tid(3602)));
select is(pg_catalog.jsonb_array_length(pg_temp.load(36) -> 'suggestions_json' -> 'recent'), 10,
  'twelve closed suggestions read as the ten newest');
select is((select pg_catalog.string_agg(entry -> 'mustHave' ->> 'stableKey', ',')
  from pg_catalog.jsonb_array_elements(pg_temp.load(36) -> 'suggestions_json' -> 'recent') as listed(entry)),
  's12,s11,s10,s09,s08,s07,s06,s05,s04,s03', 'newest first by when they closed');
select is((pg_temp.load(36) -> 'suggestions_json' -> 'recent' -> 0 -> 'mustHave' ->> 'text'), 's12',
  'a subject the version holds no must-have for is shown by its key');
select is((pg_temp.load(36) -> 'suggestions_json' -> 'open' -> 0 ->> 'quickPick'), 'location',
  'and the one open suggestion is not among the closed');

-- ---------------------------------------------------------------------------
-- Roles the sweep leaves alone or reads without a Role Brain, and the batch size
-- ---------------------------------------------------------------------------

select pg_temp.new_role(33);
select pg_temp.void(pg_temp.scaffold(33));
select pg_temp.void(pg_temp.sampled(33, 'a', 5));
select pg_temp.x(pg_catalog.format('delete from app.autonomous_sourcing_settings where role_id = %L',
  pg_temp.tid(3300)));
select is(pg_temp.sweep_of(pg_temp.sweep(), 33), 'none',
  'a Role with no switch row is never looked at, whatever its decisions say');
select is(pg_temp.sugs(33) || ':' || pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_role_brain_suggestion_checks where role_id = %L$q$, pg_temp.tid(3300))),
  '-:0', 'so it has no suggestion and no check');

select pg_temp.new_role(34, true, false);
select is(pg_temp.sweep_of(pg_temp.sweep(), 34), '0:0:0', 'a Role with no Role Brain is looked at and raises nothing');
select is(pg_temp.q(pg_catalog.format($q$select check_row.decision_count::text || ':'
    || coalesce(check_row.role_brain_version_id::text, '-')
  from app.autonomous_sourcing_role_brain_suggestion_checks as check_row
  where check_row.role_id = %L$q$, pg_temp.tid(3400))), '0:-', 'and its check holds no version');
select is(pg_temp.sweep_of(pg_temp.sweep(), 34), 'none', 'and is not looked at again');
select is(pg_temp.load(34) -> 'suggestions_json',
  '{"open": [], "recent": [], "threshold": 5, "roleBrain": {"approvedVersionId": null, "editPending": false, "approvedVersionNumber": null}}'::jsonb,
  'its read has no approved version, no pending edit and no suggestion');

select pg_temp.new_role(40);
select pg_temp.new_role(41);
select is(pg_temp.wrows(pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(1, %L)', pg_catalog.gen_random_uuid()))::text,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('role_id', pg_temp.tid(4000),
    'raised_count', 0, 'out_of_date_count', 0, 'evidence_added_count', 0))::text,
  'a batch of one looks at the Role with the lowest id');
select is(pg_temp.wrows(pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(1, %L)', pg_catalog.gen_random_uuid()))::text,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('role_id', pg_temp.tid(4100),
    'raised_count', 0, 'out_of_date_count', 0, 'evidence_added_count', 0))::text,
  'the next batch of one looks at the next');
select is(pg_temp.wrows(pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(1, %L)', pg_catalog.gen_random_uuid()))::text,
  '[]', 'and then there is nothing left');
select is(pg_temp.trap_as('provena_worker', pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(0, %L)', pg_catalog.gen_random_uuid())),
  '22023', 'a batch of none is refused');
select is(pg_temp.trap_as('provena_worker', pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(101, %L)', pg_catalog.gen_random_uuid())),
  '22023', 'a batch of 101 is refused');
select is(pg_temp.trap_as('provena_worker', pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(%s, %L)', 'null::integer', pg_catalog.gen_random_uuid())),
  '22023', 'a missing batch size is refused');
select is(pg_temp.trap_as('provena_worker',
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(10, null::uuid)'),
  '22023', 'and a missing correlation id');
select is(pg_temp.trap_as('provena_web', pg_catalog.format(
    'select * from private.raise_autonomous_sourcing_role_brain_suggestions(10, %L)', pg_catalog.gen_random_uuid())),
  '42501', 'the web runtime cannot sweep');
select is(pg_temp.trap_as('provena_worker', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_role_brain_suggestions(%L, %L, %L)',
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(3100))),
  '42501', 'the worker cannot read for a Member');
select is(pg_temp.trap_as('provena_worker', pg_catalog.format(
    'select * from private.resolve_autonomous_sourcing_role_brain_suggestion(%L, %L, %L, %L, %L, 0, %L, %L)',
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(3100), pg_temp.kept('c'), 'dismissed',
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())),
  '42501', 'or resolve one');
select is(pg_temp.trap_as('provena_web', pg_catalog.format(
    'select * from private.autonomous_sourcing_role_brain_disagreements(%L, %L)', pg_temp.tid(3100), pg_temp.tid(3102))),
  '42501', 'and no runtime calls the rule''s helper');

-- ---------------------------------------------------------------------------
-- The engine never changes the Role Brain
-- ---------------------------------------------------------------------------

select pg_temp.new_role(38);
select pg_temp.void(pg_temp.scaffold(38));
select pg_temp.keep('digest', pg_temp.brain_digest());
select pg_temp.void(pg_temp.sampled(38, 'a', 5));
select pg_temp.void(pg_temp.rejected(38, 'r', 5, array['location', 'wrong_level']));
select is(pg_temp.sweep_of(pg_temp.sweep(), 38), '3:0:0', 'Role 38 raises a suggestion for the must-have and for each pick');
select pg_temp.keep('d38', pg_temp.sid(38, 'rejected_meeting_all', 'location')::text);
select is(pg_temp.resolve(11, 1, pg_temp.tid(3800), pg_temp.kept('d38')::uuid, 'done', '0', pg_temp.tid(5020)),
  'resolved:done:1:false', 'a Member marks one done');
select pg_temp.void(pg_temp.sampled(38, 'b', 2));
select is(pg_temp.sweep_of(pg_temp.sweep(), 38), '0:2:0', 'two more decisions join the open suggestion of the must-have');
select is(pg_temp.sweep_of(pg_temp.sweep(), 38), 'none', 'and a last sweep has nothing to read');
select is(pg_temp.brain_digest(), pg_temp.kept('digest'),
  'every Role Brain, version and item row is exactly as it was through the sweeps and the resolution');
select is(pg_temp.q(pg_catalog.format($q$select (brain_row.current_version_id = %L)::text || ':'
    || (brain_row.latest_approved_version_id = %L)::text || ':' || brain_row.lock_version::text
  from app.role_brains as brain_row where brain_row.role_id = %L$q$,
  pg_temp.tid(3802), pg_temp.tid(3802), pg_temp.tid(3800))), 'true:true:0',
  'and the Role Brain still points at its approved version');
select is((select pg_catalog.count(*)::integer
  from (values ('private.edit_role_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)'),
    ('private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)'),
    ('private.approve_role_brain_unserialized(uuid,uuid,uuid,bigint,uuid,uuid)')) as doors(signature)
  where pg_catalog.has_function_privilege('provena_worker', doors.signature, 'EXECUTE')), 0,
  'the worker cannot execute the edit or approval doors');
select is((select pg_catalog.count(*)::integer
  from (values ('private.edit_role_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)'),
    ('private.approve_role_brain(uuid,uuid,uuid,bigint,uuid,uuid)')) as doors(signature)
  where pg_catalog.has_function_privilege('provena_web', doors.signature, 'EXECUTE')), 2,
  'and only the web runtime can, as before');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('raise_autonomous_sourcing_role_brain_suggestions',
      'load_autonomous_sourcing_role_brain_suggestions',
      'resolve_autonomous_sourcing_role_brain_suggestion',
      'autonomous_sourcing_role_brain_disagreements')
    and pg_catalog.pg_get_functiondef(proc_row.oid)
      ~* '(insert into|update|delete from) app\.role_brain(s|_versions|_items|_approvals)\M'), 0,
  'no suggestion function writes a Role Brain table');

-- ---------------------------------------------------------------------------
-- The judge still says no: a learning does not change the code rule
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_versions (id, role_id,
    version_number, source, policy_version_id, created_by_member_id, line_count)
  values (%L, %L, 1, 'human_edit', (select policy_row.id
    from app.autonomous_sourcing_policy_versions as policy_row where policy_row.version_number = 1),
    %L, 0)$q$, pg_temp.tid(9001), pg_temp.tid(3800), pg_temp.tid(11)));
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgements (role_id, result_id,
    cycle_id, batch_id, attempt, status, verdict, model_verdict, must_have_readings_json,
    anti_patterns_json, reason, prompt_version_id, role_brain_version_id, profile_snapshot_id,
    projection_version, learnings_version_id)
  select judgement_row.role_id, judgement_row.result_id, judgement_row.cycle_id,
    judgement_row.batch_id, 2, 'judged', 'maybe', 'maybe', judgement_row.must_have_readings_json,
    judgement_row.anti_patterns_json, judgement_row.reason, judgement_row.prompt_version_id,
    judgement_row.role_brain_version_id, judgement_row.profile_snapshot_id,
    judgement_row.projection_version, %L
  from app.autonomous_sourcing_judgements as judgement_row
  join app.autonomous_sourcing_review_decisions as decision_row
    on decision_row.judgement_id = judgement_row.id
  join pg_temp.sg_names as named on named.id = decision_row.id and named.role_n = 38
    and named.name = 'a1'$q$, pg_temp.tid(9001))),
  'autonomous_sourcing_judgements_bounded_check',
  'a judgement that read a must-have not_met cannot be maybe, with a learning pinned or not');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgements (role_id, result_id,
    cycle_id, batch_id, attempt, status, verdict, model_verdict, must_have_readings_json,
    anti_patterns_json, reason, prompt_version_id, role_brain_version_id, profile_snapshot_id,
    projection_version, learnings_version_id)
  select judgement_row.role_id, judgement_row.result_id, judgement_row.cycle_id,
    judgement_row.batch_id, 2, 'judged', 'no', 'strong', judgement_row.must_have_readings_json,
    judgement_row.anti_patterns_json, judgement_row.reason, judgement_row.prompt_version_id,
    judgement_row.role_brain_version_id, judgement_row.profile_snapshot_id,
    judgement_row.projection_version, %L
  from app.autonomous_sourcing_judgements as judgement_row
  join app.autonomous_sourcing_review_decisions as decision_row
    on decision_row.judgement_id = judgement_row.id
  join pg_temp.sg_names as named on named.id = decision_row.id and named.role_n = 38
    and named.name = 'a1'$q$, pg_temp.tid(9001))),
  'ok', 'and the same reading with a learning pinned stands as no, the code having lowered the model''s strong');

-- ---------------------------------------------------------------------------
-- Constraints, keys, the guard and the immutable evidence
-- ---------------------------------------------------------------------------

create function pg_temp.suggestion_insert(p_columns text, p_values text) returns text
language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestions (%s)
    values (%s)$q$, p_columns, p_values))
$function$;
grant execute on function pg_temp.suggestion_insert(text, text) to public;

select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.format($v$%L, 'approved_missing_must_have', 'must_have:1', %L, %L, 5$v$, pg_temp.tid(3800),
    pg_temp.tid(3802), (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1))), 'autonomous_sourcing_role_brain_suggestions_one_open_key',
  'a second open suggestion for an open subject is refused by the partial unique index');
select pg_temp.keep('valid', pg_catalog.format($v$%L, 'approved_missing_must_have', 'zz', %L, %L, 5$v$, pg_temp.tid(3800),
  pg_temp.tid(3802), (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1)));
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_temp.kept('valid')), 'ok', 'a valid open suggestion is accepted');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.replace(pg_temp.kept('valid'), '''approved_missing_must_have''', '''wrong_kind''')),
  'autonomous_sourcing_role_brain_suggestions_kind_check', 'an unknown kind is refused');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold, status, resolved_at',
  pg_temp.kept('valid') || $v$, 'closed', now()$v$),
  'autonomous_sourcing_role_brain_suggestions_status_check', 'an unknown status is refused');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.replace(pg_catalog.replace(pg_temp.kept('valid'), '''approved_missing_must_have''', '''rejected_meeting_all'''),
    '''zz''', '''other''')),
  'autonomous_sourcing_role_brain_suggestions_subject_check', 'a rejected_meeting_all subject must be one of the five picks, never other');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.replace(pg_catalog.replace(pg_temp.kept('valid'), '''approved_missing_must_have''', '''rejected_meeting_all'''),
    '''zz''', '''wrong_company_type''')), 'ok', 'and each of the five is accepted, here the third');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.replace(pg_temp.kept('valid'), '''zz''', '''''')),
  'autonomous_sourcing_role_brain_suggestions_subject_check', 'an approved_missing_must_have subject cannot be empty');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.replace(pg_temp.kept('valid'), '''zz''', '''' || pg_catalog.repeat('k', 201) || '''')),
  'autonomous_sourcing_role_brain_suggestions_subject_check', 'or longer than 200 characters');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.replace(pg_temp.kept('valid'), ', 5', ', 1')),
  'autonomous_sourcing_role_brain_suggestions_threshold_check', 'a threshold of 1 is refused');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.replace(pg_temp.kept('valid'), ', 5', ', 101')),
  'autonomous_sourcing_role_brain_suggestions_threshold_check', 'and one of 101');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold, lock_version',
  pg_temp.kept('valid') || ', -1'), 'autonomous_sourcing_role_brain_suggestions_lock_check',
  'a negative lock version is refused');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold, resolved_at',
  pg_temp.kept('valid') || ', now()'), 'autonomous_sourcing_role_brain_suggestions_resolution_check',
  'an open suggestion with a closing time is refused');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold, status',
  pg_temp.kept('valid') || ', ''done'''), 'autonomous_sourcing_role_brain_suggestions_resolution_check',
  'and a closed one without');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold, status, resolved_at',
  pg_temp.kept('valid') || ', ''dismissed'', now()'), 'autonomous_sourcing_role_brain_suggestions_resolver_check',
  'a dismissed one needs the Member who dismissed it');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold, status, resolved_at, resolved_by_member_id',
  pg_temp.kept('valid') || ', ''out_of_date'', now(), ' || pg_catalog.quote_literal(pg_temp.tid(11))),
  'autonomous_sourcing_role_brain_suggestions_resolver_check', 'and one marked out of date cannot name a Member');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold, status, resolved_at',
  pg_temp.kept('valid') || ', ''out_of_date'', now()'), 'ok', 'while out of date with no Member is accepted');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.format($v$%L, 'approved_missing_must_have', 'zz', %L, %L, 5$v$, pg_temp.tid(3800),
    pg_temp.tid(98), (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1))), 'autonomous_sourcing_role_brain_suggestions_version_fkey',
  'a Role Brain version that does not exist is refused');
select is(pg_temp.suggestion_insert('role_id, kind, subject_key, role_brain_version_id, policy_version_id, threshold',
  pg_catalog.format($v$%L, 'approved_missing_must_have', 'zz', %L, %L, 5$v$, pg_temp.tid(98),
    pg_temp.tid(3802), (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1))), 'autonomous_sourcing_role_brain_suggestions_role_fkey',
  'and a Role that does not exist');

select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestion_evidence
    (suggestion_id, role_id, decision_id)
  select %L, %L, named.id from pg_temp.sg_names as named where named.role_n = 32 and named.name = 'a1'$q$,
  pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1'), pg_temp.tid(3100))),
  'autonomous_sourcing_rb_suggestion_evidence_decision_fkey',
  'a suggestion cannot cite a decision of another Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestion_evidence
    (suggestion_id, role_id, decision_id)
  select %L, %L, named.id from pg_temp.sg_names as named where named.role_n = 31 and named.name = 'e1'$q$,
  pg_temp.kept('c'), pg_temp.tid(3100))),
  'autonomous_sourcing_rb_suggestion_evidence_suggestion_fkey',
  'nor name a suggestion of another Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestion_evidence
    (suggestion_id, role_id, decision_id)
  select evidence_row.suggestion_id, evidence_row.role_id, evidence_row.decision_id
  from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
  where evidence_row.suggestion_id = %L limit 1$q$, pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1'))),
  'autonomous_sourcing_rb_suggestion_evidence_pkey', 'a decision is cited once per suggestion');
select is(pg_temp.trap('update app.autonomous_sourcing_role_brain_suggestion_evidence set added_at = pg_catalog.now()'),
  '55000', 'evidence cannot be updated');
select is(pg_temp.trap('delete from app.autonomous_sourcing_role_brain_suggestion_evidence'),
  '55000', 'or deleted');
select is(pg_temp.trap('update app.autonomous_sourcing_role_brain_suggestions set subject_key = ''moved'' where status = ''open'''),
  '55000', 'the guard refuses a change of subject');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_brain_suggestions set
    role_brain_version_id = %L, status = 'dismissed', lock_version = lock_version + 1,
    resolved_at = now(), resolved_by_member_id = %L where id = %L$q$, pg_temp.tid(3801), pg_temp.tid(11),
    pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1'))),
  '55000', 'or of the version, even in the update that closes it');
select is(pg_temp.trap('delete from app.autonomous_sourcing_role_brain_suggestions'), '55000',
  'or a delete');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_brain_suggestions set
    updated_at = now() where id = %L$q$, pg_temp.kept('a'))), '55000',
  'or any change to a suggestion that was closed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_brain_suggestions set
    status = 'done', resolved_at = now(), resolved_by_member_id = %L where id = %L$q$, pg_temp.tid(11),
    pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1'))),
  '55000', 'or a closing that does not move the lock version');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_brain_suggestions set
    status = 'done', lock_version = lock_version + 1, resolved_by_member_id = %L where id = %L$q$,
    pg_temp.tid(11), pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1'))),
  'autonomous_sourcing_role_brain_suggestions_resolution_check',
  'and a closing with no time is refused by the table');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_brain_suggestions set
    status = 'done', lock_version = lock_version + 1, resolved_at = now(), resolved_by_member_id = %L
    where id = %L$q$, pg_temp.tid(11), pg_temp.sid(31, 'approved_missing_must_have', 'must_have:1'))),
  'ok', 'while a proper closing is allowed');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestion_checks
    (role_id, decision_count) values (%L, -1)$q$, pg_temp.tid(3100))),
  'autonomous_sourcing_rb_suggestion_checks_count_check', 'a check cannot hold a negative count');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestion_checks
    (role_id, decision_count, role_brain_version_id) values (%L, 0, %L)$q$, pg_temp.tid(98), pg_temp.tid(3102))),
  'autonomous_sourcing_rb_suggestion_checks_role_fkey', 'or a Role that does not exist');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_brain_suggestion_checks
    (role_id, decision_count) values (%L, 0)$q$, pg_temp.tid(3100))),
  'autonomous_sourcing_rb_suggestion_checks_pkey', 'and a Role has one');

select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    role_brain_suggestion_min_disagreements) values (90, 'migration', 1, 1, 1, 1, 1)$$),
  'autonomous_sourcing_policy_versions_suggestion_threshold_check', 'a policy threshold of 1 is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    role_brain_suggestion_min_disagreements) values (90, 'migration', 1, 1, 1, 1, 101)$$),
  'autonomous_sourcing_policy_versions_suggestion_threshold_check', 'and one of 101');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    role_brain_suggestion_min_disagreements) values (90, 'migration', 1, 1, 1, 1, 2)$$),
  'ok', 'a threshold of 2 is valid');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    role_brain_suggestion_min_disagreements) values (90, 'migration', 1, 1, 1, 1, 100)$$),
  'ok', 'and so is one of 100');

-- ---------------------------------------------------------------------------
-- Audit rows hold ids, codes and counts and no text of a Member or a person
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(audit_row.action || '=' || audit_row.actor_kind::text, ',' order by audit_row.action
    || '=' || audit_row.actor_kind::text)
  from (select distinct action, actor_kind from app.audit_events
    where action like 'autonomous_sourcing.role_brain_suggestion_%') as audit_row),
  'autonomous_sourcing.role_brain_suggestion_out_of_date=member,autonomous_sourcing.role_brain_suggestion_out_of_date=system,autonomous_sourcing.role_brain_suggestion_raised=system,autonomous_sourcing.role_brain_suggestion_resolved=member',
  'the three actions are written by the system for the sweep and by the Member for a resolution');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action like 'autonomous_sourcing.role_brain_suggestion_%'
    and audit_row.after_json::text ~* '(quillfeather|led card|moved jobs|@example|synthetic note)'), 0,
  'no such audit row carries a name, a quote, an email or a note');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action like 'autonomous_sourcing.role_brain_suggestion_%'
    and audit_row.before_json is not null), 0, 'and none carries a before image');


-- ---------------------------------------------------------------------------
-- A policy version that asks for three
-- ---------------------------------------------------------------------------

-- The case that names it is built last, so every sweep above read the first version and
-- the one that raises this case reads the second.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions (id,
    version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
    profiles_per_company, companies_per_cycle, role_brain_suggestion_min_disagreements)
  values (%L, 2, 'migration', 75000000, 500000000, 50, 15, 3)$q$, pg_temp.tid(91)));
select pg_temp.build_case(case_index::integer, case_entry)
from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases')
  with ordinality as cases(case_entry, case_index)
where (case_entry ->> 'minDisagreements')::integer = 3
order by case_index;
select is(pg_temp.flat_of(case_index::integer), case_entry -> 'disagreements',
  'the helper lists: ' || (case_entry ->> 'name'))
from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases')
  with ordinality as cases(case_entry, case_index)
where (case_entry ->> 'minDisagreements')::integer = 3
order by case_index;
select is(pg_temp.sweep_of(pg_temp.sweep(), 9), '1:0:0',
  'a sweep under the policy that asks for three raises the case of three');
select is(pg_temp.plans_of(case_index::integer), case_entry -> 'plans',
  'the sweep plans: ' || (case_entry ->> 'name'))
from sg_vectors, pg_catalog.jsonb_array_elements(v -> 'cases')
  with ordinality as cases(case_entry, case_index)
where (case_entry ->> 'minDisagreements')::integer = 3
order by case_index;
select is(pg_temp.q(pg_catalog.format($q$select suggestion_row.threshold::text || ':'
    || (suggestion_row.policy_version_id = %L)::text
  from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
  where suggestion_row.role_id = %L$q$, pg_temp.tid(91), pg_temp.tid(900))),
  '3:true', 'and records the threshold of three and the second policy version');

select * from finish();
rollback;
