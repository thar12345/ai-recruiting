-- PRO-646. A Role keeps a short numbered list of learnings: a version holds the
-- whole list, every save by a Member writes one new version under a lock
-- version, a line a Member changes becomes theirs and keeps the decisions it
-- cites, a line they delete is recorded, and nothing a Role holds is readable
-- from another Role. The limits come from the policy, the doors are web only,
-- and the cycle and the judgement can name a version of their own Role.
begin;
select plan(242);

create temporary table lrn_doors (signature text primary key, runtime_role text) on commit drop;
insert into lrn_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_learnings(uuid, uuid, uuid)', 'provena_web'),
  ('private.edit_autonomous_sourcing_learnings(uuid, uuid, uuid, uuid, bigint, jsonb, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_learnings_json(uuid)', null);
grant select on lrn_doors to public;

create temporary table lrn_tables (table_name text primary key, immutable boolean) on commit drop;
insert into lrn_tables (table_name, immutable) values
  ('autonomous_sourcing_learnings', false),
  ('autonomous_sourcing_learning_versions', true),
  ('autonomous_sourcing_learning_lines', true),
  ('autonomous_sourcing_learning_line_decisions', true),
  ('autonomous_sourcing_learning_examples', true),
  ('autonomous_sourcing_learning_dismissals', true);
grant select on lrn_tables to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer
  from lrn_tables as listed
  join pg_catalog.pg_class as class_row on class_row.relname = listed.table_name
    and class_row.relnamespace = 'app'::pg_catalog.regnamespace and class_row.relkind = 'r'),
  6, 'the six learnings tables exist');
select has_function('private', 'autonomous_sourcing_learnings_json', array['uuid'],
  'the view helper exists');
select has_function('private', 'load_autonomous_sourcing_learnings',
  array['uuid', 'uuid', 'uuid'], 'the read door exists');
select has_function('private', 'edit_autonomous_sourcing_learnings',
  array['uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'jsonb', 'uuid', 'uuid'],
  'the edit door exists');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261121201241'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from lrn_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two doors run only as the web runtime and the helper as no role');
select is((select pg_catalog.count(*)::integer
  from lrn_tables as listed
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('anon'),
    ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'),
    ('references'), ('trigger')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.' || listed.table_name, privilege.privilege_name)),
  0, 'no application login reaches a learnings table');
select is((select pg_catalog.count(*)::integer
  from lrn_tables as listed
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || listed.table_name, 'select')
    and not pg_catalog.has_table_privilege('provena_backup', 'app.' || listed.table_name, 'insert')),
  6, 'the backup role reads every table and writes none');
select is((select pg_catalog.count(*)::integer
  from lrn_tables as listed
  join pg_catalog.pg_class as class_row on class_row.relname = listed.table_name
    and class_row.relnamespace = 'app'::pg_catalog.regnamespace
  where class_row.relrowsecurity),
  6, 'row level security is on for every table');
select is((select pg_catalog.string_agg(policy_row.tablename || ':' || policy_row.policyname || ':'
    || policy_row.roles::text, ',' order by policy_row.tablename)
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app' and policy_row.tablename in (select table_name from lrn_tables)),
  'autonomous_sourcing_learning_dismissals:backup_select:{provena_backup},'
  || 'autonomous_sourcing_learning_examples:backup_select:{provena_backup},'
  || 'autonomous_sourcing_learning_line_decisions:backup_select:{provena_backup},'
  || 'autonomous_sourcing_learning_lines:backup_select:{provena_backup},'
  || 'autonomous_sourcing_learning_versions:backup_select:{provena_backup},'
  || 'autonomous_sourcing_learnings:backup_select:{provena_backup}',
  'the only policy on each table is the backup read policy');
select is((select pg_catalog.count(*)::integer
  from lrn_tables as listed
  join pg_catalog.pg_trigger as trigger_row on trigger_row.tgrelid = ('app.' || listed.table_name)::pg_catalog.regclass
    and trigger_row.tgname = listed.table_name || '_immutable' and not trigger_row.tgisinternal
  where listed.immutable),
  5, 'the five version tables carry the immutability trigger');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_learnings'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  0, 'the pointer has no immutability trigger');

-- What each table holds: ids, links, counts and the text of the lines, nothing else.
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learnings'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'role_id,current_version_id,lock_version,created_at,updated_at', 'the pointer holds the version and the lock');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_versions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id,role_id,version_number,parent_version_id,source,policy_version_id,role_brain_version_id,'
  || 'ai_run_id,created_by_member_id,decisions_through_id,decisions_through_at,line_count,created_at',
  'a version holds links and a count and no text');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_lines'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id,role_id,learnings_version_id,ordinal,stable_key,display_text,origin_kind,'
  || 'edited_from_line_id,created_by_member_id,role_persona_id',
  'a line holds its text, its origin, its lineage and the persona it is about');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_line_decisions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'line_id,role_id,decision_id', 'a citation holds ids only');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_examples'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id,role_id,learnings_version_id,decision_id,kind,ordinal', 'an example holds ids and its kind');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_learning_dismissals'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id,role_id,learnings_version_id,line_id,stable_key,dismissed_by_member_id,created_at',
  'a dismissal holds ids and the stable key, not the text');

-- Keys.
select is((select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid),
    '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_learnings'::pg_catalog.regclass
    and constraint_row.contype = 'f'),
  'FOREIGN KEY (role_id) REFERENCES app.roles(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (current_version_id, role_id) REFERENCES app.autonomous_sourcing_learning_versions(id, role_id) ON DELETE RESTRICT',
  'the pointer names a Role, and a version of that same Role');
select is((select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid),
    '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_learning_versions'::pg_catalog.regclass
    and constraint_row.contype = 'f'),
  'FOREIGN KEY (ai_run_id) REFERENCES app.ai_runs(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (role_brain_version_id) REFERENCES app.role_brain_versions(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (created_by_member_id) REFERENCES app.members(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (parent_version_id, role_id) REFERENCES app.autonomous_sourcing_learning_versions(id, role_id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (policy_version_id) REFERENCES app.autonomous_sourcing_policy_versions(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (role_id) REFERENCES app.roles(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (decisions_through_id, role_id) REFERENCES app.autonomous_sourcing_review_decisions(id, role_id) ON DELETE RESTRICT',
  'a version names its parent and its watermark inside its own Role');
select is((select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid),
    '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_learning_lines'::pg_catalog.regclass
    and constraint_row.contype = 'f'),
  'FOREIGN KEY (edited_from_line_id, role_id) REFERENCES app.autonomous_sourcing_learning_lines(id, role_id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (created_by_member_id) REFERENCES app.members(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (role_persona_id, role_id) REFERENCES app.autonomous_sourcing_role_personas(id, role_id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (learnings_version_id, role_id) REFERENCES app.autonomous_sourcing_learning_versions(id, role_id) ON DELETE RESTRICT',
  'a line sits in a version of its own Role, is edited from a line of that Role and is about a persona of that Role');
select is((select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid),
    '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_learning_line_decisions'::pg_catalog.regclass
    and constraint_row.contype = 'f'),
  'FOREIGN KEY (decision_id, role_id) REFERENCES app.autonomous_sourcing_review_decisions(id, role_id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (line_id, role_id) REFERENCES app.autonomous_sourcing_learning_lines(id, role_id) ON DELETE RESTRICT',
  'a citation joins a line and a decision of the same Role');
select is((select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid),
    '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_learning_examples'::pg_catalog.regclass
    and constraint_row.contype = 'f'),
  'FOREIGN KEY (decision_id, role_id) REFERENCES app.autonomous_sourcing_review_decisions(id, role_id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (learnings_version_id, role_id) REFERENCES app.autonomous_sourcing_learning_versions(id, role_id) ON DELETE RESTRICT',
  'an example joins a version and a decision of the same Role');
select is((select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid),
    '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_learning_dismissals'::pg_catalog.regclass
    and constraint_row.contype = 'f'),
  'FOREIGN KEY (line_id, role_id) REFERENCES app.autonomous_sourcing_learning_lines(id, role_id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (dismissed_by_member_id) REFERENCES app.members(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (learnings_version_id, role_id) REFERENCES app.autonomous_sourcing_learning_versions(id, role_id) ON DELETE RESTRICT',
  'a dismissal joins a version and a line of the same Role');
select is((select pg_catalog.string_agg(constraint_row.conrelid::pg_catalog.regclass::text || ':'
    || pg_catalog.pg_get_constraintdef(constraint_row.oid), '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_cycles_learnings_version_fkey',
    'autonomous_sourcing_judgements_learnings_version_fkey')
    and constraint_row.convalidated),
  'app.autonomous_sourcing_cycles:FOREIGN KEY (learnings_version_id, role_id) REFERENCES app.autonomous_sourcing_learning_versions(id, role_id) ON DELETE RESTRICT|'
  || 'app.autonomous_sourcing_judgements:FOREIGN KEY (learnings_version_id, role_id) REFERENCES app.autonomous_sourcing_learning_versions(id, role_id) ON DELETE RESTRICT',
  'a cycle and a judgement can name only a learnings version of their own Role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_review_decisions_id_role_key'
    and constraint_row.contype = 'u' and constraint_row.convalidated),
  1, 'a review decision can be cited by id and Role together');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (select ('app.' || table_name)::pg_catalog.regclass from lrn_tables)
    and constraint_row.contype = 'f' and not constraint_row.convalidated),
  0, 'every foreign key is validated');
select is((select pg_catalog.count(*)::integer
  from (
    select constraint_row.conname::text as object_name from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (select ('app.' || table_name)::pg_catalog.regclass from lrn_tables)
    union all
    select index_row.indexname::text from pg_catalog.pg_indexes as index_row
    where index_row.schemaname = 'app' and index_row.tablename in (select table_name from lrn_tables)
    union all
    select proc_row.proname::text from pg_catalog.pg_proc as proc_row
    where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
      and proc_row.proname like '%autonomous\_sourcing\_learning%'
  ) as named
  where pg_catalog.char_length(named.object_name) >= 60),
  0, 'no constraint, index or function name is near the 63 character cut');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid in (select ('app.' || table_name)::pg_catalog.regclass from lrn_tables)
    and not trigger_row.tgisinternal and pg_catalog.char_length(trigger_row.tgname) >= 60),
  0, 'no trigger name is near the cut');
select is((select learning_lines_max || ':' || learning_examples_max
  from app.autonomous_sourcing_policy_versions where version_number = 1),
  '15:10', 'policy version 1 reads 15 lines and 10 examples');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'and no policy row was added');
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033201'),
  ('00000000-0000-4000-8000-000000033202'),
  ('00000000-0000-4000-8000-000000033203');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000332' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000033201',
   'lrn-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000033202',
   'lrn-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000033203',
   'lrn-second@example.test', null, 'active', null);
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
-- anti-pattern, beside a newer draft (version 2) with other text.
create function pg_temp.mk_role(p_n integer, p_company integer default 21)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_catalog.gen_random_uuid();
  draft_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Review Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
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
    pg_temp.tid(11), '00000000-0000-4000-8000-000000033201', pg_temp.tid(p_role * 100),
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
  select ('00000000-0000-4000-8000-0000000332' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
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
-- Helpers for the learnings doors
-- ---------------------------------------------------------------------------

-- A Role without a Role Brain and without a switch, for an edit while the engine is off.
select pg_temp.x(pg_catalog.format($q$insert into app.roles (id, company_id, title, status, time_zone,
  activated_at, created_by_member_id) values (%L, %L, 'Learnings Role 5', 'active',
  'America/Toronto', pg_catalog.now(), %L)$q$, pg_temp.tid(500), pg_temp.tid(21), pg_temp.tid(11)));

create temporary table ed (n serial primary key, outcome text, version_id uuid,
  version_number integer, lock_version bigint, line_limit smallint, was_replayed boolean) on commit drop;
create temporary table ld (outcome text, learnings_json jsonb) on commit drop;
grant all on ed, ld to public;
grant usage on sequence ed_n_seq to public;

create function pg_temp.l(p_source uuid, p_text text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('sourceLineId', p_source, 'text', p_text)
$function$;
grant execute on function pg_temp.l(uuid, text) to public;

create function pg_temp.edit(p_role integer, p_version uuid, p_lock bigint, p_lines jsonb,
  p_key uuid default pg_catalog.gen_random_uuid(), p_member integer default 11,
  p_auth integer default null, p_role_id uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.edit_autonomous_sourcing_learnings(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), coalesce(p_role_id, pg_temp.tid(p_role * 100)),
    p_version, p_lock, p_lines, p_key, pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into ed (outcome, version_id, version_number, lock_version, line_limit, was_replayed)
  values (r.outcome, r.version_id, r.version_number, r.lock_version, r.line_limit, r.was_replayed);
  return r.outcome;
end
$function$;
create function pg_temp.last_edit() returns ed language sql as $function$
  select * from ed order by n desc limit 1
$function$;
create function pg_temp.load(p_role integer, p_member integer default 11,
  p_auth integer default null, p_role_id uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_learnings(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), coalesce(p_role_id, pg_temp.tid(p_role * 100)));
  execute pg_catalog.format('set local role %I', caller);
  delete from ld;
  insert into ld (outcome, learnings_json) values (r.outcome, r.learnings_json);
  return r.outcome;
end
$function$;
create function pg_temp.lj() returns jsonb language sql as $function$
  select learnings_json from ld
$function$;
grant execute on function pg_temp.edit(integer, uuid, bigint, jsonb, uuid, integer, integer, uuid),
  pg_temp.last_edit(), pg_temp.load(integer, integer, integer, uuid), pg_temp.lj() to public;

-- The pointer of a Role as version:lock, or none.
create function pg_temp.ptr(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pointer_row.current_version_id::text || ':'
    || pointer_row.lock_version::text from app.autonomous_sourcing_learnings as pointer_row
    where pointer_row.role_id = %L$q$, pg_temp.tid(p_role * 100))), 'none')
$function$;
-- Everything a Role holds, as a count of each kind of row, so a refusal can show it wrote nothing.
create function pg_temp.written(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select
      (select pg_catalog.count(*) from app.autonomous_sourcing_learnings where role_id = %1$L)::text
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_learning_versions where role_id = %1$L)::text
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_learning_lines where role_id = %1$L)::text
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_learning_line_decisions where role_id = %1$L)::text
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_learning_examples where role_id = %1$L)::text
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_learning_dismissals where role_id = %1$L)::text
      || ':' || (select pg_catalog.count(*) from app.audit_events
        where action = 'autonomous_sourcing.learnings_edited' and after_json ->> 'roleId' = %1$L::text)::text
      || ':' || (select pg_catalog.count(*) from app.idempotency_records
        where scope = 'autonomous_sourcing.learnings:' || %1$L::text)::text$q$, pg_temp.tid(p_role * 100)))
$function$;
-- The lines of a version as ordinal|text|origin|member|edited-from|citations.
create function pg_temp.lines_of(p_version uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(pg_catalog.string_agg(
      line_row.ordinal::text || '|' || line_row.display_text || '|' || line_row.origin_kind || '|'
      || (line_row.created_by_member_id is not null)::text || '|'
      || (line_row.edited_from_line_id is not null)::text || '|'
      || (select pg_catalog.count(*) from app.autonomous_sourcing_learning_line_decisions as link_row
          where link_row.line_id = line_row.id)::text,
      ';' order by line_row.ordinal), '')
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = %L$q$, p_version))
$function$;
create function pg_temp.line_id(p_version uuid, p_ordinal integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select line_row.id::text from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = %L and line_row.ordinal = %s$q$, p_version, p_ordinal))::uuid
$function$;
create function pg_temp.trap_state(p_sql text) returns text language plpgsql as $function$
declare caller text := current_user; outcome text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception when others then
    outcome := sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.ptr(integer), pg_temp.written(integer), pg_temp.lines_of(uuid),
  pg_temp.line_id(uuid, integer), pg_temp.trap_state(text) to public;

-- A version the learning agent wrote, the way its door will: an AI run, an approved Role
-- Brain version, lines with their citations, examples, and the newest decision read.
create function pg_temp.agent_version(p_role integer, p_texts text[], p_cites jsonb,
  p_through uuid, p_examples uuid[]) returns uuid
language plpgsql as $function$
declare
  caller text := current_user;
  role_ref uuid := pg_temp.tid(p_role * 100);
  version_ref uuid := pg_catalog.gen_random_uuid();
  run_ref uuid := pg_catalog.gen_random_uuid();
  line_ref uuid;
  parent_ref uuid;
  number_ref integer;
  slot integer;
  cited uuid;
begin
  set local role provena_migrator;
  select pointer_row.current_version_id into parent_ref
  from app.autonomous_sourcing_learnings as pointer_row where pointer_row.role_id = role_ref;
  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1 into number_ref
  from app.autonomous_sourcing_learning_versions as version_row where version_row.role_id = role_ref;
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json, completed_at)
  select run_ref, 'autonomous_sourcing_learnings', prompt_row.id, prompt_row.provider,
    prompt_row.model_default, 'succeeded', 'learnings-fixture-' || run_ref::text, '{}'::jsonb,
    pg_catalog.now()
  from app.ai_prompt_versions as prompt_row
  order by prompt_row.created_at, prompt_row.id
  limit 1;
  insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number,
    parent_version_id, source, policy_version_id, role_brain_version_id, ai_run_id,
    decisions_through_id, decisions_through_at, line_count)
  values (version_ref, role_ref, number_ref, parent_ref, 'agent',
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      order by policy_row.version_number desc limit 1),
    (select brain_row.latest_approved_version_id from app.role_brains as brain_row
      where brain_row.role_id = role_ref),
    run_ref, p_through,
    (select decision_row.decided_at from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.id = p_through),
    pg_catalog.cardinality(p_texts));
  for slot in 1 .. pg_catalog.cardinality(p_texts) loop
    line_ref := pg_catalog.gen_random_uuid();
    insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id,
      ordinal, stable_key, display_text, origin_kind)
    values (line_ref, role_ref, version_ref, slot - 1, 'agent:' || slot::text, p_texts[slot], 'agent');
    for cited in
      select citation.value::uuid
      from pg_catalog.jsonb_array_elements_text(p_cites -> (slot - 1)) as citation(value)
    loop
      insert into app.autonomous_sourcing_learning_line_decisions (line_id, role_id, decision_id)
      values (line_ref, role_ref, cited);
    end loop;
  end loop;
  for slot in 1 .. coalesce(pg_catalog.cardinality(p_examples), 0) loop
    insert into app.autonomous_sourcing_learning_examples (role_id, learnings_version_id,
      decision_id, kind, ordinal)
    values (role_ref, version_ref, p_examples[slot],
      (array['reject', 'approval', 'overrule'])[slot], slot - 1);
  end loop;
  if parent_ref is null then
    insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
    values (role_ref, version_ref, 1);
  else
    update app.autonomous_sourcing_learnings set current_version_id = version_ref,
      lock_version = lock_version + 1 where role_id = role_ref;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return version_ref;
end
$function$;
grant execute on function pg_temp.agent_version(integer, text[], jsonb, uuid, uuid[]) to public;

-- ---------------------------------------------------------------------------
-- Review decisions to cite: Role 1 has four, one of which supersedes another,
-- Role 2 has one.
-- ---------------------------------------------------------------------------

select pg_temp.judged(1, 'l1') as r1 \gset
select pg_temp.judged(1, 'l2', 'maybe') as r2 \gset
select pg_temp.judged(1, 'l3') as r3 \gset
select pg_temp.judged(2, 'l4') as r4 \gset
select is(pg_temp.reject(1, :'r1'::uuid, array['wrong_level']), 'rejected', 'the first decision is a rejection');
select pg_temp.last_decision() as d1 \gset
select is(pg_temp.reject(1, :'r2'::uuid, array['location'], 'Wrong city entirely'), 'rejected', 'the second decision is a rejection with a note');
select pg_temp.last_decision() as d2 \gset
select is(pg_temp.approve(1, :'r3'::uuid, null, array['great_fit']), 'approved', 'the third decision is an approval');
select pg_temp.last_decision() as d3 \gset
select is(pg_temp.approve(1, :'r1'::uuid, :'d1'::uuid, array['great_fit']), 'approved', 'the fourth decision changes the first one''s mind');
select pg_temp.last_decision() as d4 \gset
select is(pg_temp.reject(2, :'r4'::uuid, array['job_hopper']), 'rejected', 'a Role 2 decision exists');
select pg_temp.last_decision() as d5 \gset

-- ---------------------------------------------------------------------------
-- A Role with no learnings: the first save
-- ---------------------------------------------------------------------------

select is(pg_temp.load(3), 'loaded', 'a Role with no learnings loads');
select is((select pg_catalog.array_agg(top_key order by top_key collate pg_catalog."C")
  from ld, pg_catalog.jsonb_object_keys(ld.learnings_json) as listed(top_key)),
  array['createdAt', 'createdByName', 'examples', 'limits', 'lines', 'lockVersion', 'source',
    'versionId', 'versionNumber'],
  'the view has exactly the closed set of top-level keys');
select is((select ld.learnings_json::text from ld),
  pg_catalog.jsonb_build_object('versionId', null, 'versionNumber', null, 'lockVersion', 0,
    'source', null, 'createdAt', null, 'createdByName', null,
    'limits', pg_catalog.jsonb_build_object('lines', 15, 'examples', 10, 'lineMaxLength', 300),
    'lines', '[]'::jsonb, 'examples', '[]'::jsonb)::text,
  'an empty Role answers nulls, lock version 0, empty lists and the limits in force');
select is(pg_temp.written(3), '0:0:0:0:0:0:0:0', 'and nothing is stored for it');

select is(pg_temp.edit(3, null, 0, '[]'::jsonb), 'unchanged', 'an empty list on a Role with none changes nothing');
select is(pg_temp.written(3), '0:0:0:0:0:0:0:0', 'it creates no pointer row either');
select is(pg_temp.edit(3, pg_catalog.gen_random_uuid(), 2, pg_catalog.jsonb_build_array(pg_temp.l(null, 'A line'))),
  'stale', 'a version that does not exist is stale');
select is(pg_temp.edit(3, null, 1, pg_catalog.jsonb_build_array(pg_temp.l(null, 'A line'))),
  'stale', 'a lock version of 1 on a Role with no pointer is stale');
select is(pg_temp.edit(3, null, 0, pg_catalog.jsonb_build_array(pg_temp.l(pg_catalog.gen_random_uuid(), 'A line'))),
  'invalid_request', 'a source line cannot exist before the first version');
select is(pg_temp.written(3), '0:0:0:0:0:0:0:0', 'the three refusals wrote nothing, not even a pointer');

select pg_catalog.gen_random_uuid() as key_c1 \gset
select is(pg_temp.edit(3, null, 0, pg_catalog.jsonb_build_array(
    pg_temp.l(null, 'Prefers founders who ran a payments team'),
    pg_temp.l(null, 'Likes a stretch of consulting')), :'key_c1'::uuid),
  'edited', 'the first save writes the first version');
select is((select version_number || ':' || lock_version || ':' || line_limit || ':' || was_replayed
  from pg_temp.last_edit()), '1:1:15:false', 'it is version 1 at lock version 1 under a limit of 15');
select pg_temp.q(pg_catalog.format($q$select pointer_row.current_version_id::text
  from app.autonomous_sourcing_learnings as pointer_row where pointer_row.role_id = %L$q$, pg_temp.tid(300))) as c_v1 \gset
select is(pg_temp.ptr(3), :'c_v1' || ':1', 'the pointer names the version at lock version 1');
select is(pg_temp.q(pg_catalog.format($q$select version_row.source || ':' || version_row.version_number::text
    || ':' || (version_row.parent_version_id is null)::text || ':' || version_row.line_count::text
    || ':' || (version_row.created_by_member_id = %L)::text || ':' || (version_row.ai_run_id is null)::text
    || ':' || (version_row.role_brain_version_id is not null)::text
    || ':' || (version_row.decisions_through_id is null)::text
    || ':' || (version_row.policy_version_id = 'a5000000-0000-4000-8000-000000000001')::text
  from app.autonomous_sourcing_learning_versions as version_row where version_row.id = %L$q$,
  pg_temp.tid(11), :'c_v1')),
  'human_edit:1:true:2:true:true:true:true:true',
  'the version is a Member''s, has no parent, no run, the Role''s approved brain and the current policy');
select is(pg_temp.lines_of(:'c_v1'::uuid),
  '0|Prefers founders who ran a payments team|human|true|false|0;1|Likes a stretch of consulting|human|true|false|0',
  'both lines are human, written by the Member, edited from nothing and cite nothing');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = %L and line_row.stable_key = 'human:' || line_row.id::text$q$, :'c_v1')),
  '2', 'a new line''s stable key is human: and its own id');
select is(pg_temp.written(3), '1:1:2:0:0:0:1:1', 'one pointer, version, two lines, one audit row and one idempotency record');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.array_agg(audit_key order by audit_key collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(audit_row.after_json) as listed(audit_key))::text
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.learnings_edited'
    and audit_row.resource_id = %L$q$, :'c_v1')),
  '{addedCount,deletedCount,editedCount,lineCount,parentVersionId,roleId,versionId,versionNumber}',
  'the audit row has exactly ids and counts');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'addedCount') || ':' || (audit_row.after_json ->> 'editedCount')
    || ':' || (audit_row.after_json ->> 'deletedCount') || ':' || (audit_row.after_json ->> 'lineCount')
    || ':' || (audit_row.request_id = %L)::text || ':' || (audit_row.member_id = %L)::text
    || ':' || audit_row.actor_kind::text
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$,
  :'key_c1', pg_temp.tid(11), :'c_v1')), '2:0:0:2:true:true:member',
  'it counts two added lines, names the key and the Member, and is a Member action');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.learnings_edited'
    and (audit_row.after_json::text like '%payments team%' or audit_row.after_json::text like '%consulting%'
      or audit_row.before_json::text like '%payments team%')$q$), '0',
  'no audit row holds the text of a line');
select is(pg_temp.q(pg_catalog.format($q$select (record_row.response_json::text like '%%payments%%')::text || ':' || record_row.status
  from app.idempotency_records as record_row where record_row.scope = %L
    and record_row.idempotency_key = %L$q$, 'autonomous_sourcing.learnings:' || pg_temp.tid(300)::text, :'key_c1')),
  'false:completed', 'the completed record holds no line text');

-- A repeat of the finished save.
select is(pg_temp.edit(3, null, 0, pg_catalog.jsonb_build_array(
    pg_temp.l(null, 'Prefers founders who ran a payments team'),
    pg_temp.l(null, 'Likes a stretch of consulting')), :'key_c1'::uuid),
  'replayed', 'the same key and the same list answers replayed');
select is((select (version_id = :'c_v1'::uuid)::text || ':' || version_number || ':' || lock_version || ':' || was_replayed
  from pg_temp.last_edit()), 'true:1:1:true', 'with the same version, number and lock version');
select is(pg_temp.written(3), '1:1:2:0:0:0:1:1', 'and wrote nothing');
select is(pg_temp.edit(3, null, 0, pg_catalog.jsonb_build_array(pg_temp.l(null, 'Something else entirely')),
    :'key_c1'::uuid),
  'idempotency_conflict', 'the same key with another list is a conflict');
select is(pg_temp.written(3), '1:1:2:0:0:0:1:1', 'which wrote nothing either');
select is(pg_temp.edit(3, null, 0, pg_catalog.jsonb_build_array(
    pg_temp.l(null, 'Prefers founders who ran a payments team'),
    pg_temp.l(null, 'Likes a stretch of consulting'))),
  'stale', 'another save of the same list from the same read, with a new key, is stale');
select is((select (version_id = :'c_v1'::uuid)::text || ':' || version_number || ':' || lock_version
  from pg_temp.last_edit()), 'true:1:1', 'and tells the Member what is current');
select is(pg_temp.written(3), '1:1:2:0:0:0:1:1', 'a stale save wrote nothing and left no idempotency record');

-- The same list, read and sent again.
select pg_temp.line_id(:'c_v1'::uuid, 0) as c_l1, pg_temp.line_id(:'c_v1'::uuid, 1) as c_l2 \gset
select is(pg_temp.edit(3, :'c_v1'::uuid, 1, pg_catalog.jsonb_build_array(
    pg_temp.l(:'c_l1'::uuid, 'Prefers founders who ran a payments team'),
    pg_temp.l(:'c_l2'::uuid, 'Likes a stretch of consulting'))),
  'unchanged', 'a list equal to the current one is unchanged');
select is((select (version_id = :'c_v1'::uuid)::text || ':' || version_number || ':' || lock_version
  from pg_temp.last_edit()), 'true:1:1', 'it names the current version');
select is(pg_temp.written(3), '1:1:2:0:0:0:1:1', 'and writes nothing');

-- Deleting a line, keeping the other and adding one.
select is(pg_temp.edit(3, :'c_v1'::uuid, 1, pg_catalog.jsonb_build_array(
    pg_temp.l(:'c_l2'::uuid, 'Likes a stretch of consulting'),
    pg_temp.l(null, 'Has led a payments team'))),
  'edited', 'a save that deletes one line, keeps one and adds one writes version 2');
select is((select version_number || ':' || lock_version from pg_temp.last_edit()), '2:2', 'at version 2, lock version 2');
select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings where role_id = %L$q$,
  pg_temp.tid(300))) as c_v2 \gset
select is(pg_temp.lines_of(:'c_v2'::uuid),
  '0|Likes a stretch of consulting|human|true|false|0;1|Has led a payments team|human|true|false|0',
  'the kept line moved up and keeps its origin, the new line follows');
select is(pg_temp.q(pg_catalog.format($q$select (select line_row.stable_key from app.autonomous_sourcing_learning_lines as line_row
      where line_row.learnings_version_id = %L and line_row.ordinal = 0) = (select line_row.stable_key
      from app.autonomous_sourcing_learning_lines as line_row where line_row.id = %L)$q$, :'c_v2', :'c_l2')),
  'true', 'the kept line keeps its stable key');
select is(pg_temp.q(pg_catalog.format($q$select dismissal_row.line_id = %L and dismissal_row.stable_key =
    (select line_row.stable_key from app.autonomous_sourcing_learning_lines as line_row where line_row.id = %L)
    and dismissal_row.learnings_version_id = %L and dismissal_row.dismissed_by_member_id = %L
  from app.autonomous_sourcing_learning_dismissals as dismissal_row where dismissal_row.role_id = %L$q$,
  :'c_l1', :'c_l1', :'c_v2', pg_temp.tid(11), pg_temp.tid(300))::text),
  'true', 'the deleted line is recorded as dismissed by this Member in the new version');
select is(pg_temp.written(3), '1:2:4:0:0:1:2:2', 'one dismissal, two versions, four lines and two audit rows');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'addedCount') || ':' || (audit_row.after_json ->> 'editedCount')
    || ':' || (audit_row.after_json ->> 'deletedCount') || ':' || (audit_row.after_json ->> 'parentVersionId' = %L)::text
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$, :'c_v1', :'c_v2')),
  '1:0:1:true', 'the audit row counts one added, none edited and one deleted, and names the parent');

-- Editing a human line keeps its stable key and points at the line it came from.
select pg_temp.line_id(:'c_v2'::uuid, 1) as c2_l2 \gset
select is(pg_temp.edit(3, :'c_v2'::uuid, 2, pg_catalog.jsonb_build_array(
    pg_temp.l(pg_temp.line_id(:'c_v2'::uuid, 0), 'Likes a stretch of consulting'),
    pg_temp.l(:'c2_l2'::uuid, 'Has led a payments team of ten or more'))),
  'edited', 'a changed human line writes version 3');
select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings where role_id = %L$q$,
  pg_temp.tid(300))) as c_v3 \gset
select is(pg_temp.lines_of(:'c_v3'::uuid),
  '0|Likes a stretch of consulting|human|true|false|0;1|Has led a payments team of ten or more|human|true|true|0',
  'the changed line is marked as edited from another line');
select is(pg_temp.q(pg_catalog.format($q$select (line_row.edited_from_line_id = %L)::text
  from app.autonomous_sourcing_learning_lines as line_row where line_row.learnings_version_id = %L and line_row.ordinal = 1$q$,
  :'c2_l2', :'c_v3')), 'true', 'it names the line of the version before');
select is(pg_temp.written(3), '1:3:6:0:0:1:3:3', 'and deleted nothing, so no new dismissal');

-- Deleting every line.
select is(pg_temp.edit(3, :'c_v3'::uuid, 3, '[]'::jsonb), 'edited', 'a Member can empty the list');
select is(pg_temp.written(3), '1:4:6:0:0:3:4:4', 'both lines are dismissed and the empty version has no lines');
select is(pg_temp.load(3), 'loaded', 'the emptied Role loads');
select is((select (ld.learnings_json ->> 'versionNumber') || ':' || (ld.learnings_json ->> 'lockVersion') || ':'
    || pg_catalog.jsonb_array_length(ld.learnings_json -> 'lines')::text from ld), '4:4:0',
  'it reads version 4 with no lines');

-- ---------------------------------------------------------------------------
-- A version the learning agent wrote, then a Member edit of it
-- ---------------------------------------------------------------------------

select pg_temp.agent_version(1,
  array['Wants candidates who owned a payments product', 'Dislikes frequent job changes',
    'Prefers a platform background', 'Avoids agency-only careers'],
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(:'d1'), pg_catalog.jsonb_build_array(:'d2'),
    pg_catalog.jsonb_build_array(:'d3'), pg_catalog.jsonb_build_array(:'d2', :'d3')),
  :'d4'::uuid, array[:'d2', :'d3']::uuid[]) as a_v1 \gset
select is(pg_temp.ptr(1), :'a_v1' || ':1', 'the agent''s version is in force at lock version 1');
select is(pg_temp.load(1), 'loaded', 'a Role with an agent version loads');
select is((select (ld.learnings_json ->> 'versionNumber') || ':' || (ld.learnings_json ->> 'source') || ':'
    || (ld.learnings_json -> 'createdByName')::text || ':' || (ld.learnings_json ->> 'lockVersion')
  from ld), '1:agent:null:1', 'it is an agent version, with no author name');
select is((select pg_catalog.array_agg(line_key order by line_key collate pg_catalog."C")
  from ld, pg_catalog.jsonb_object_keys(ld.learnings_json -> 'lines' -> 0) as listed(line_key)),
  array['createdByName', 'decisions', 'editedFromLineId', 'lineId', 'ordinal', 'originKind',
    'stableKey', 'text'],
  'a line has exactly the closed set of keys');
select is((select pg_catalog.array_agg(decision_key order by decision_key collate pg_catalog."C")
  from ld, pg_catalog.jsonb_object_keys(ld.learnings_json -> 'lines' -> 0 -> 'decisions' -> 0) as listed(decision_key)),
  array['decidedAt', 'decision', 'decisionId', 'judgeVerdict', 'note', 'quickPicks', 'superseded'],
  'a cited decision has exactly the closed set of keys, and no person, candidacy or profile in it');
select is((select pg_catalog.array_agg(example_key order by example_key collate pg_catalog."C")
  from ld, pg_catalog.jsonb_object_keys(ld.learnings_json -> 'examples' -> 0) as listed(example_key)),
  array['decisionId', 'kind', 'ordinal'], 'an example has exactly the closed set of keys');
select is((select (entry.value ->> 'decision') || ':' || (entry.value -> 'quickPicks')::text || ':'
    || (entry.value -> 'note')::text || ':' || (entry.value ->> 'judgeVerdict') || ':'
    || (entry.value ->> 'superseded') || ':' || (entry.value ->> 'decisionId' = :'d1')::text
  from ld, pg_catalog.jsonb_array_elements(ld.learnings_json -> 'lines' -> 0 -> 'decisions') as entry(value)),
  'rejected:["wrong_level"]:null:strong:true:true',
  'the first line cites a rejection that was later superseded, and says so');
select is((select (entry.value ->> 'decision') || ':' || (entry.value -> 'note')::text || ':' || (entry.value ->> 'superseded')
  from ld, pg_catalog.jsonb_array_elements(ld.learnings_json -> 'lines' -> 1 -> 'decisions') as entry(value)),
  'rejected:"Wrong city entirely":false', 'the second line cites a rejection with its note, not superseded');
select is((select pg_catalog.jsonb_array_length(ld.learnings_json -> 'lines' -> 3 -> 'decisions') from ld), 2,
  'the fourth line cites two decisions');
select is((select pg_catalog.string_agg((entry.value ->> 'kind') || ':' || (entry.value ->> 'ordinal'), ',' order by (entry.value ->> 'ordinal'))
  from ld, pg_catalog.jsonb_array_elements(ld.learnings_json -> 'examples') as entry(value)),
  'reject:0,approval:1', 'the two examples keep their kinds and order');
select is((select (ld.learnings_json -> 'limits')::text from ld),
  '{"lines": 15, "examples": 10, "lineMaxLength": 300}', 'the limits come from the policy in force');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from (
  select line_row.created_by_member_id from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = %L and line_row.created_by_member_id is null
    and line_row.origin_kind = 'agent') as agent_lines$q$, :'a_v1')),
  '4', 'every agent line has no author');

-- A decision superseded after the version was written shows as superseded on the next read.
select is(pg_temp.approve(1, :'r2'::uuid, :'d2'::uuid, array['great_fit']), 'approved', 'the second rejection is overturned');
select pg_temp.last_decision() as d6 \gset
select is(pg_temp.load(1), 'loaded', 'the Role loads again');
select is((select pg_catalog.string_agg(lines.ord || ':' || (entry.value ->> 'superseded'), ','
    order by lines.ord, entry.value ->> 'superseded' desc)
  from ld, pg_catalog.jsonb_array_elements(ld.learnings_json -> 'lines') with ordinality as lines(value, ord),
    pg_catalog.jsonb_array_elements(lines.value -> 'decisions') as entry(value)),
  '1:true,2:true,3:false,4:true,4:false',
  'every citation of the overturned decision now reads superseded, and the others do not');

-- A Member edits the agent's version: keep, move, change, add and delete.
select pg_temp.line_id(:'a_v1'::uuid, 0) as a_l1, pg_temp.line_id(:'a_v1'::uuid, 1) as a_l2,
  pg_temp.line_id(:'a_v1'::uuid, 2) as a_l3, pg_temp.line_id(:'a_v1'::uuid, 3) as a_l4 \gset
select is(pg_temp.edit(1, :'a_v1'::uuid, 1, pg_catalog.jsonb_build_array(
    pg_temp.l(:'a_l3'::uuid, 'Prefers a platform background'),
    pg_temp.l(:'a_l1'::uuid, 'Wants candidates who owned a payments product'),
    pg_temp.l(:'a_l2'::uuid, 'Dislikes job changes within two years'),
    pg_temp.l(null, 'Likes people who have been on call'))),
  'edited', 'the Member''s save of the agent''s list is accepted');
select is((select version_number || ':' || lock_version from pg_temp.last_edit()), '2:2', 'as version 2 at lock version 2');
select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings where role_id = %L$q$,
  pg_temp.tid(100))) as a_v2 \gset
select is(pg_temp.lines_of(:'a_v2'::uuid),
  '0|Prefers a platform background|agent|false|false|1;1|Wants candidates who owned a payments product|agent|false|false|1;'
  || '2|Dislikes job changes within two years|human|true|true|1;3|Likes people who have been on call|human|true|false|0',
  'unchanged lines stay the agent''s, the changed line is human and edited, the new line is human with no citation');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(line_row.stable_key, ',' order by line_row.ordinal)
  from app.autonomous_sourcing_learning_lines as line_row where line_row.learnings_version_id = %L
    and line_row.ordinal < 3$q$, :'a_v2')), 'agent:3,agent:1,agent:2',
  'every kept line keeps the agent''s stable key, the changed one too');
select is(pg_temp.q(pg_catalog.format($q$select (line_row.edited_from_line_id = %L)::text || ':' || line_row.created_by_member_id::text
  from app.autonomous_sourcing_learning_lines as line_row where line_row.learnings_version_id = %L and line_row.ordinal = 2$q$,
  :'a_l2', :'a_v2')), 'true:' || pg_temp.tid(11)::text, 'the changed line names the agent''s line and the Member');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.array_agg(link_row.decision_id order by link_row.decision_id)
    from app.autonomous_sourcing_learning_line_decisions as link_row
    join app.autonomous_sourcing_learning_lines as line_row on line_row.id = link_row.line_id
    where line_row.learnings_version_id = %L and line_row.ordinal = 2)
  = array[%L]::uuid[]$q$, :'a_v2', :'d2')), 'true',
  'the changed line keeps the decision its source cited');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.array_agg(link_row.decision_id order by link_row.decision_id)
    from app.autonomous_sourcing_learning_line_decisions as link_row
    join app.autonomous_sourcing_learning_lines as line_row on line_row.id = link_row.line_id
    where line_row.learnings_version_id = %L and line_row.ordinal = 1)
  = array[%L]::uuid[]$q$, :'a_v2', :'d1')), 'true', 'a kept line keeps its citation');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_dismissals as dismissal_row
  where dismissal_row.learnings_version_id = %L and dismissal_row.line_id = %L
    and dismissal_row.stable_key = 'agent:4'$q$, :'a_v2', :'a_l4')), '1', 'the deleted agent line is dismissed with its key');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_dismissals
  where role_id = %L$q$, pg_temp.tid(100))), '1', 'and it is the only dismissal');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(example_row.decision_id::text || ':' || example_row.kind || ':'
    || example_row.ordinal::text, ',' order by example_row.ordinal)
  from app.autonomous_sourcing_learning_examples as example_row where example_row.learnings_version_id = %L$q$, :'a_v2')),
  :'d2' || ':reject:0,' || :'d3' || ':approval:1', 'the examples are copied with their kinds and ordinals');
select is(pg_temp.q(pg_catalog.format($q$select (new_row.decisions_through_id = old_row.decisions_through_id
    and new_row.decisions_through_at = old_row.decisions_through_at
    and new_row.decisions_through_id = %L)::text || ':' || new_row.source || ':' || (new_row.parent_version_id = old_row.id)::text
    || ':' || (new_row.role_brain_version_id = old_row.role_brain_version_id)::text
    || ':' || (new_row.ai_run_id is null)::text
  from app.autonomous_sourcing_learning_versions as new_row
  join app.autonomous_sourcing_learning_versions as old_row on old_row.id = %L
  where new_row.id = %L$q$, :'d4', :'a_v1', :'a_v2')), 'true:human_edit:true:true:true',
  'the watermark is copied from the agent''s version and the Role Brain version is the approved one');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'addedCount') || ':' || (audit_row.after_json ->> 'editedCount')
    || ':' || (audit_row.after_json ->> 'deletedCount') || ':' || (audit_row.after_json ->> 'lineCount')
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$, :'a_v2')), '1:1:1:4',
  'the audit row counts one added, one edited and one deleted over four lines');

-- Only a reorder.
select is(pg_temp.edit(1, :'a_v2'::uuid, 2, pg_catalog.jsonb_build_array(
    pg_temp.l(pg_temp.line_id(:'a_v2'::uuid, 1), 'Wants candidates who owned a payments product'),
    pg_temp.l(pg_temp.line_id(:'a_v2'::uuid, 0), 'Prefers a platform background'),
    pg_temp.l(pg_temp.line_id(:'a_v2'::uuid, 2), 'Dislikes job changes within two years'),
    pg_temp.l(pg_temp.line_id(:'a_v2'::uuid, 3), 'Likes people who have been on call'))),
  'edited', 'a pure reorder is a new version');
select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings where role_id = %L$q$,
  pg_temp.tid(100))) as a_v3 \gset
select is(pg_temp.lines_of(:'a_v3'::uuid),
  '0|Wants candidates who owned a payments product|agent|false|false|1;1|Prefers a platform background|agent|false|false|1;'
  || '2|Dislikes job changes within two years|human|true|true|1;3|Likes people who have been on call|human|true|false|0',
  'a reorder keeps every origin, edit marker and citation');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'addedCount') || ':' || (audit_row.after_json ->> 'editedCount')
    || ':' || (audit_row.after_json ->> 'deletedCount')
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$, :'a_v3')), '0:0:0',
  'the audit row counts nothing changed but the order');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_dismissals
  where role_id = %L$q$, pg_temp.tid(100))), '1', 'and a reorder dismisses nothing');

-- A line of an older version is not a source.
select is(pg_temp.edit(1, :'a_v3'::uuid, 3, pg_catalog.jsonb_build_array(pg_temp.l(:'a_l1'::uuid, 'Wants candidates who owned a payments product'))),
  'invalid_request', 'a line of the agent''s older version cannot be a source');
select is(pg_temp.ptr(1), :'a_v3' || ':3', 'and the pointer did not move');

-- ---------------------------------------------------------------------------
-- Another Role
-- ---------------------------------------------------------------------------

select pg_temp.agent_version(2, array['Prefers fintech experience', 'Avoids contractors'],
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(:'d5'), pg_catalog.jsonb_build_array(:'d5')),
  :'d5'::uuid, array[:'d5']::uuid[]) as b_v1 \gset
select pg_temp.line_id(:'b_v1'::uuid, 0) as b_l1 \gset
select pg_temp.written(1) as role_a_before \gset
select is(pg_temp.edit(1, :'a_v3'::uuid, 3, pg_catalog.jsonb_build_array(pg_temp.l(:'b_l1'::uuid, 'Prefers fintech experience'))),
  'invalid_request', 'a line of another Role cannot be a source');
select is(pg_temp.written(1), :'role_a_before', 'and nothing was written for the Role');
select is(pg_temp.edit(2, :'a_v3'::uuid, 3, pg_catalog.jsonb_build_array(pg_temp.l(null, 'Another line'))),
  'stale', 'another Role''s version is not the version of this one');
select is(pg_temp.load(1), 'loaded', 'Role 1 loads');
select is((select (ld.learnings_json::text like '%' || :'b_l1' || '%'
    or ld.learnings_json::text like '%' || :'d5' || '%'
    or ld.learnings_json::text like '%Prefers fintech%')::text from ld), 'false',
  'its learnings hold no line, decision or text of Role 2');
select is(pg_temp.load(2), 'loaded', 'Role 2 loads');
select is((select (ld.learnings_json::text like '%' || :'d1' || '%' or ld.learnings_json::text like '%' || :'d3' || '%'
    or ld.learnings_json::text like '%payments product%')::text from ld), 'false',
  'and holds nothing of Role 1');
select is((select (ld.learnings_json -> 'lines' -> 0 -> 'decisions' -> 0 ->> 'decisionId') = :'d5' from ld), true,
  'it shows its own decision');
select is(pg_temp.trap_state(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_line_decisions
  (line_id, role_id, decision_id) values (%L, %L, %L)$q$, :'a_l3', pg_temp.tid(100), :'d5')), '23503',
  'a line cannot cite a decision of another Role');
select is(pg_temp.trap_state(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_examples
  (role_id, learnings_version_id, decision_id, kind, ordinal) values (%L, %L, %L, 'reject', 9)$q$,
  pg_temp.tid(100), :'a_v3', :'d5')), '23503', 'an example cannot be a decision of another Role');
select is(pg_temp.trap_state(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_versions
  (role_id, version_number, parent_version_id, source, policy_version_id, created_by_member_id, line_count)
  values (%L, 90, %L, 'human_edit', 'a5000000-0000-4000-8000-000000000001', %L, 0)$q$,
  pg_temp.tid(100), :'b_v1', pg_temp.tid(11))), '23503', 'a version cannot take a parent of another Role');
select is(pg_temp.trap_state(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_versions
  (role_id, version_number, source, policy_version_id, created_by_member_id, line_count,
   decisions_through_id, decisions_through_at)
  values (%L, 90, 'human_edit', 'a5000000-0000-4000-8000-000000000001', %L, 0, %L, pg_catalog.now())$q$,
  pg_temp.tid(100), pg_temp.tid(11), :'d5')), '23503', 'nor a watermark of another Role');
select is(pg_temp.trap_state(pg_catalog.format($q$update app.autonomous_sourcing_learnings set current_version_id = %L
  where role_id = %L$q$, :'b_v1', pg_temp.tid(100))), '23503', 'the pointer cannot name a version of another Role');
select is(pg_temp.trap_state(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_lines
  (role_id, learnings_version_id, ordinal, stable_key, display_text, origin_kind, edited_from_line_id)
  values (%L, %L, 9, 'trap:9', 'A line', 'agent', %L)$q$, pg_temp.tid(100), :'a_v3', :'b_l1')), '23503',
  'a line cannot be edited from a line of another Role');
select is(pg_temp.trap_state(pg_catalog.format($q$update app.autonomous_sourcing_cycles set learnings_version_id = %L
  where role_id = %L$q$, :'b_v1', pg_temp.tid(100))), '23503', 'a cycle cannot read another Role''s learnings');
select is(pg_temp.trap_state(pg_catalog.format($q$update app.autonomous_sourcing_cycles set learnings_version_id = %L
  where role_id = %L$q$, :'a_v3', pg_temp.tid(100))), 'PT999', 'but can read its own');
select is(pg_temp.trap_state(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_dismissals
  (role_id, learnings_version_id, line_id, stable_key, dismissed_by_member_id)
  values (%L, %L, %L, 'agent:9', %L)$q$, pg_temp.tid(100), :'a_v3', :'b_l1', pg_temp.tid(11))), '23503',
  'a dismissal cannot name a line of another Role');

-- ---------------------------------------------------------------------------
-- The engine's switch and the Role Brain do not matter to an edit
-- ---------------------------------------------------------------------------

select is((select (pg_catalog.count(*))::integer from app.autonomous_sourcing_settings
  where role_id = pg_temp.tid(500)), 0, 'Role 5 has no switch row');
select is((select (pg_catalog.count(*))::integer from app.role_brains where role_id = pg_temp.tid(500)),
  0, 'and no Role Brain');
select is(pg_temp.edit(5, null, 0, pg_catalog.jsonb_build_array(pg_temp.l(null, 'Likes direct communicators'))),
  'edited', 'a Member can save learnings for a Role whose engine was never switched on');
select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings where role_id = %L$q$,
  pg_temp.tid(500))) as e_v1 \gset
select is(pg_temp.q(pg_catalog.format($q$select (version_row.role_brain_version_id is null)::text || ':' || version_row.source
  from app.autonomous_sourcing_learning_versions as version_row where version_row.id = %L$q$, :'e_v1')),
  'true:human_edit', 'the version has no Role Brain version');
select is(pg_temp.q(pg_catalog.format($q$select (select version_row.role_brain_version_id from app.autonomous_sourcing_learning_versions as version_row
    where version_row.id = %L) = (select brain_row.latest_approved_version_id from app.role_brains as brain_row
    where brain_row.role_id = %L)$q$, :'c_v1', pg_temp.tid(300))), 'true',
  'while another Role''s version records its approved Role Brain version');
select is(pg_temp.q(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = false,
    enabled_changed_by_member_id = %L, enabled_changed_at = pg_catalog.now() where role_id = %L returning 'off'$q$,
  pg_temp.tid(11), pg_temp.tid(400))), 'off', 'the engine of Role 4 is switched off');
select is(pg_temp.edit(4, null, 0, pg_catalog.jsonb_build_array(pg_temp.l(null, 'Prefers calm communicators'))),
  'edited', 'a Member can save learnings while the engine is switched off');

-- ---------------------------------------------------------------------------
-- The limit
-- ---------------------------------------------------------------------------

select is(pg_temp.edit(4, pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings
    where role_id = %L$q$, pg_temp.tid(400)))::uuid, 1, (select pg_catalog.jsonb_agg(pg_temp.l(null, 'Line number ' || position::text))
    from pg_catalog.generate_series(1, 16) as lines(position))),
  'too_many_lines', 'sixteen lines are refused');
select is((select line_limit from pg_temp.last_edit()), 15::smallint, 'with the limit of 15');
select is(pg_temp.ptr(4) like '%:1', true, 'and the pointer did not move');
select is(pg_temp.written(4), '1:1:1:0:0:0:1:1', 'and nothing was written beyond the first version');
select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings
    where role_id = %L$q$, pg_temp.tid(400))) as f_v1 \gset
select is(pg_temp.edit(4, :'f_v1'::uuid, 1, (select pg_catalog.jsonb_agg(pg_temp.l(null, 'Line number ' || position::text))
    from pg_catalog.generate_series(1, 15) as lines(position))),
  'edited', 'fifteen lines are saved');
select is((select version_number || ':' || lock_version || ':' || line_limit from pg_temp.last_edit()), '2:2:15',
  'as version 2');
select is(pg_temp.load(4), 'loaded', 'Role 4 loads');
select is((select pg_catalog.jsonb_array_length(ld.learnings_json -> 'lines') from ld), 15,
  'the read door lists all fifteen lines');

-- ---------------------------------------------------------------------------
-- A refused shape writes nothing
-- ---------------------------------------------------------------------------

select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings
  where role_id = %L$q$, pg_temp.tid(300))) as c_v4 \gset
select pg_temp.line_id(:'a_v3'::uuid, 0) as dup_source \gset
select is(pg_temp.written(3), '1:4:6:0:0:3:4:4', 'Role 3 holds four versions before the shape refusals');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(null, ''))),
  'invalid_request', 'an empty text is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(null, ' padded'))),
  'invalid_request', 'a text with a leading space is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(null, 'padded '))),
  'invalid_request', 'and one with a trailing space');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(null, pg_catalog.repeat('x', 301)))),
  'invalid_request', 'a text of 301 characters is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(null, 'Same'), pg_temp.l(null, 'same'))),
  'invalid_request', 'two lines that differ only in case are refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(:'dup_source'::uuid, 'One'), pg_temp.l(:'dup_source'::uuid, 'Two'))),
  'invalid_request', 'two lines with the same source line are refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('sourceLineId', 'not-a-uuid', 'text', 'One'))),
  'invalid_request', 'a source line that is not a uuid is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('sourceLineId', 7, 'text', 'One'))),
  'invalid_request', 'nor a number');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('sourceLineId', null, 'text', 'One', 'extra', 1))),
  'invalid_request', 'an extra key is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('text', 'One'))),
  'invalid_request', 'a missing source key is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('sourceLineId', null, 'text', 5))),
  'invalid_request', 'a text that is not a string is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array('"One"'::jsonb)),
  'invalid_request', 'an entry that is not an object is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, '{"sourceLineId": null, "text": "One"}'::jsonb),
  'invalid_request', 'a list that is not an array is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, null),
  'invalid_request', 'a null list is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, (select pg_catalog.jsonb_agg(pg_temp.l(null, 'Line ' || position::text))
    from pg_catalog.generate_series(1, 51) as lines(position))),
  'invalid_request', 'more than fifty lines are refused as a malformed request');
select is(pg_temp.edit(3, :'c_v4'::uuid, -1, '[]'::jsonb), 'invalid_request', 'a negative lock version is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, null, '[]'::jsonb), 'invalid_request', 'a missing lock version is refused');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(null, 'One')), null), 'invalid_request',
  'a missing idempotency key is refused');
select is(pg_temp.written(3), '1:4:6:0:0:3:4:4', 'none of them wrote anything');
select is(pg_temp.edit(3, :'c_v4'::uuid, 4, pg_catalog.jsonb_build_array(pg_temp.l(null, pg_catalog.repeat('x', 300)))),
  'edited', 'a text of 300 characters is saved');

-- ---------------------------------------------------------------------------
-- Who may read and save
-- ---------------------------------------------------------------------------

select pg_temp.written(1) as before_forbidden \gset
select is(pg_temp.load(1, 12), 'actor_forbidden', 'a revoked Member cannot read');
select is((select ld.learnings_json is null from ld), true, 'and gets no learnings');
select is(pg_temp.load(1, 11, 12), 'actor_forbidden', 'a Member with another Member''s login cannot read');
select is(pg_temp.load(1, 11, null, pg_catalog.gen_random_uuid()), 'role_not_found', 'an unknown Role is not found');
select is(pg_temp.edit(1, :'a_v3'::uuid, 3, '[]'::jsonb, pg_catalog.gen_random_uuid(), 12), 'actor_forbidden',
  'a revoked Member cannot save');
select is(pg_temp.edit(1, :'a_v3'::uuid, 3, '[]'::jsonb, pg_catalog.gen_random_uuid(), 11, 12), 'actor_forbidden',
  'nor a Member with another Member''s login');
select is(pg_temp.edit(1, :'a_v3'::uuid, 3, '[]'::jsonb, pg_catalog.gen_random_uuid(), 11, null, pg_catalog.gen_random_uuid()),
  'role_not_found', 'an unknown Role is not found by a save');
select is(pg_temp.written(1), :'before_forbidden', 'none of them wrote anything');
select is(pg_temp.ptr(1), :'a_v3' || ':3', 'or moved the pointer');

-- ---------------------------------------------------------------------------
-- The table checks. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

create function pg_temp.ins_version(p_override jsonb default '{}'::jsonb) returns text
language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_versions
    select * from pg_catalog.jsonb_populate_record(
      null::app.autonomous_sourcing_learning_versions, %L::jsonb)$q$,
    (pg_catalog.jsonb_build_object(
      'id', pg_catalog.gen_random_uuid(), 'role_id', pg_temp.tid(100), 'version_number', 99,
      'source', 'human_edit', 'policy_version_id', 'a5000000-0000-4000-8000-000000000001',
      'created_by_member_id', pg_temp.tid(11), 'line_count', 0, 'created_at', pg_catalog.now())
      || p_override)::text))
$function$;
create function pg_temp.ins_line(p_version uuid, p_override jsonb default '{}'::jsonb) returns text
language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_lines
    select * from pg_catalog.jsonb_populate_record(
      null::app.autonomous_sourcing_learning_lines, %L::jsonb)$q$,
    (pg_catalog.jsonb_build_object(
      'id', pg_catalog.gen_random_uuid(), 'role_id', pg_temp.tid(100), 'learnings_version_id', p_version,
      'ordinal', 9, 'stable_key', 'trap:1', 'display_text', 'Valid line', 'origin_kind', 'agent')
      || p_override)::text))
$function$;
create function pg_temp.ins_example(p_version uuid, p_decision uuid, p_override jsonb default '{}'::jsonb)
returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_examples
    select * from pg_catalog.jsonb_populate_record(
      null::app.autonomous_sourcing_learning_examples, %L::jsonb)$q$,
    (pg_catalog.jsonb_build_object(
      'id', pg_catalog.gen_random_uuid(), 'role_id', pg_temp.tid(100), 'learnings_version_id', p_version,
      'decision_id', p_decision, 'kind', 'reject', 'ordinal', 9)
      || p_override)::text))
$function$;
grant execute on function pg_temp.ins_version(jsonb), pg_temp.ins_line(uuid, jsonb),
  pg_temp.ins_example(uuid, uuid, jsonb) to public;

select pg_temp.q($q$select id::text from app.ai_runs where capability = 'autonomous_sourcing_learnings' limit 1$q$) as some_run \gset

select is(pg_temp.ins_version(), 'ok', 'a whole Member version is accepted');
select is(pg_temp.ins_version('{"source": "made_up"}'), 'autonomous_sourcing_learning_versions_author_check',
  'the sources are a closed list, and a version of another source has no valid author');
select is(pg_temp.ins_version('{"source": "agent", "created_by_member_id": null}'),
  'autonomous_sourcing_learning_versions_author_check', 'an agent version needs a run');
select is(pg_temp.ins_version(pg_catalog.jsonb_build_object('source', 'agent', 'created_by_member_id', null,
    'ai_run_id', :'some_run'::text)),
  'autonomous_sourcing_learning_versions_author_check', 'an agent version needs the approved Role Brain version');
select is(pg_temp.ins_version(pg_catalog.jsonb_build_object('source', 'agent', 'created_by_member_id', null,
    'ai_run_id', :'some_run'::text, 'role_brain_version_id', pg_temp.q(pg_catalog.format(
      $q$select latest_approved_version_id::text from app.role_brains where role_id = %L$q$, pg_temp.tid(100))))),
  'ok', 'an agent version with a run, a brain version and no Member is accepted');
select is(pg_temp.ins_version(pg_catalog.jsonb_build_object('source', 'agent', 'ai_run_id', :'some_run'::text,
    'role_brain_version_id', pg_temp.q(pg_catalog.format(
      $q$select latest_approved_version_id::text from app.role_brains where role_id = %L$q$, pg_temp.tid(100))))),
  'autonomous_sourcing_learning_versions_author_check', 'an agent version has no Member');
select is(pg_temp.ins_version('{"created_by_member_id": null}'),
  'autonomous_sourcing_learning_versions_author_check', 'a Member version needs its Member');
select is(pg_temp.ins_version(pg_catalog.jsonb_build_object('ai_run_id', :'some_run'::text)),
  'autonomous_sourcing_learning_versions_author_check', 'and has no run');
select is(pg_temp.ins_version(pg_catalog.jsonb_build_object('decisions_through_id', :'d4'::text)),
  'autonomous_sourcing_learning_versions_watermark_pair_check', 'the watermark id comes with its time');
select is(pg_temp.ins_version('{"decisions_through_at": "2026-11-21T00:00:00Z"}'),
  'autonomous_sourcing_learning_versions_watermark_pair_check', 'and the time with its id');
select is(pg_temp.ins_version(pg_catalog.jsonb_build_object('decisions_through_id', :'d4'::text,
    'decisions_through_at', '2026-11-21T00:00:00Z')), 'ok', 'a watermark with both is accepted');
select is(pg_temp.ins_version(pg_catalog.jsonb_build_object('id', '00000000-0000-4000-8000-000000332999',
    'parent_version_id', '00000000-0000-4000-8000-000000332999')),
  'autonomous_sourcing_learning_versions_parent_check', 'a version is not its own parent');
select is(pg_temp.ins_version('{"version_number": 0}'), 'autonomous_sourcing_learning_versions_number_check',
  'a version number is positive');
select is(pg_temp.ins_version('{"line_count": 51}'), 'autonomous_sourcing_learning_versions_line_count_check',
  'a version holds at most 50 lines');
select is(pg_temp.ins_version('{"line_count": -1}'), 'autonomous_sourcing_learning_versions_line_count_check',
  'and never a negative count');
select is(pg_temp.ins_version('{"version_number": 1}'), 'autonomous_sourcing_learning_versions_number_key',
  'a version number is used once for a Role');

select is(pg_temp.ins_line(:'a_v3'::uuid), 'ok', 'a whole agent line is accepted');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"display_text": " padded"}'), 'autonomous_sourcing_learning_lines_text_check',
  'a line is stored trimmed');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"display_text": ""}'), 'autonomous_sourcing_learning_lines_text_check',
  'a line has text');
select is(pg_temp.ins_line(:'a_v3'::uuid, pg_catalog.jsonb_build_object('display_text', pg_catalog.repeat('x', 301))),
  'autonomous_sourcing_learning_lines_text_check', 'a line has at most 300 characters');
select is(pg_temp.ins_line(:'a_v3'::uuid, pg_catalog.jsonb_build_object('display_text', pg_catalog.repeat('x', 300))),
  'ok', 'and 300 is accepted');
select is(pg_temp.ins_line(:'a_v3'::uuid, pg_catalog.jsonb_build_object('origin_kind', 'made_up',
    'created_by_member_id', pg_temp.tid(11))), 'autonomous_sourcing_learning_lines_origin_check',
  'the origins are a closed list');
select is(pg_temp.ins_line(:'a_v3'::uuid, pg_catalog.jsonb_build_object('created_by_member_id', pg_temp.tid(11))),
  'autonomous_sourcing_learning_lines_author_check', 'an agent line has no Member');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"origin_kind": "human"}'), 'autonomous_sourcing_learning_lines_author_check',
  'a human line has its Member');
select is(pg_temp.ins_line(:'a_v3'::uuid, pg_catalog.jsonb_build_object('origin_kind', 'human',
    'created_by_member_id', pg_temp.tid(11))), 'ok', 'a human line with its Member is accepted');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"ordinal": 50}'), 'autonomous_sourcing_learning_lines_ordinal_check',
  'a line is at most the fiftieth');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"ordinal": -1}'), 'autonomous_sourcing_learning_lines_ordinal_check',
  'and never before the first');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"stable_key": ""}'), 'autonomous_sourcing_learning_lines_stable_key_check',
  'a stable key is not empty');
select is(pg_temp.ins_line(:'a_v3'::uuid, pg_catalog.jsonb_build_object('stable_key', pg_catalog.repeat('k', 101))),
  'autonomous_sourcing_learning_lines_stable_key_check', 'and has at most 100 characters');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"ordinal": 0}'), 'autonomous_sourcing_learning_lines_ordinal_key',
  'a position in a version is used once');
select is(pg_temp.ins_line(:'a_v3'::uuid, pg_catalog.jsonb_build_object('stable_key', pg_temp.q(pg_catalog.format(
    $q$select stable_key from app.autonomous_sourcing_learning_lines where learnings_version_id = %L and ordinal = 0$q$, :'a_v3')))),
  'autonomous_sourcing_learning_lines_stable_key_key', 'a stable key in a version is used once');
select is(pg_temp.ins_line(:'a_v3'::uuid, '{"id": "00000000-0000-4000-8000-000000332998", "edited_from_line_id": "00000000-0000-4000-8000-000000332998"}'),
  'autonomous_sourcing_learning_lines_edited_from_check', 'a line is not edited from itself');

select is(pg_temp.ins_example(:'a_v3'::uuid, :'d4'::uuid), 'ok', 'a whole example is accepted');
select is(pg_temp.ins_example(:'a_v3'::uuid, :'d4'::uuid, '{"kind": "made_up"}'),
  'autonomous_sourcing_learning_examples_kind_check', 'the example kinds are a closed list');
select is(pg_temp.ins_example(:'a_v3'::uuid, :'d4'::uuid, '{"kind": "overrule"}'), 'ok', 'overrule is a kind');
select is(pg_temp.ins_example(:'a_v3'::uuid, :'d4'::uuid, '{"ordinal": 50}'),
  'autonomous_sourcing_learning_examples_ordinal_check', 'an example is at most the fiftieth');
select is(pg_temp.ins_example(:'a_v1'::uuid, :'d2'::uuid, '{"ordinal": 5}'),
  'autonomous_sourcing_learning_examples_decision_key', 'a decision is an example of a version once');
select is(pg_temp.ins_example(:'a_v1'::uuid, :'d1'::uuid, '{"ordinal": 0}'),
  'autonomous_sourcing_learning_examples_ordinal_key', 'and a position is used once');

select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_dismissals
  (role_id, learnings_version_id, line_id, stable_key, dismissed_by_member_id)
  values (%L, %L, %L, '', %L)$q$, pg_temp.tid(100), :'a_v3', :'a_l4', pg_temp.tid(11))),
  'autonomous_sourcing_learning_dismissals_stable_key_check', 'a dismissal has a stable key');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_dismissals
  (role_id, learnings_version_id, line_id, stable_key, dismissed_by_member_id)
  values (%L, %L, %L, 'agent:4', %L)$q$, pg_temp.tid(100), :'a_v2', :'a_l4', pg_temp.tid(11))),
  'autonomous_sourcing_learning_dismissals_line_key', 'a line is dismissed once by a version');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_line_decisions
  (line_id, role_id, decision_id) values (%L, %L, %L)$q$, :'a_l3', pg_temp.tid(100), :'d3')),
  'autonomous_sourcing_learning_line_decisions_pkey', 'a line cites a decision once');

select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    learning_lines_max) values (50, 'migration', 1, 1, 1, 1, 0)$q$),
  'autonomous_sourcing_policy_versions_learning_limits_check', 'a policy keeps at least one line');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    learning_lines_max) values (50, 'migration', 1, 1, 1, 1, 51)$q$),
  'autonomous_sourcing_policy_versions_learning_limits_check', 'and at most the ceiling of fifty');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    learning_examples_max) values (50, 'migration', 1, 1, 1, 1, 51)$q$),
  'autonomous_sourcing_policy_versions_learning_limits_check', 'a policy keeps at most fifty examples');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    learning_lines_max, learning_examples_max) values (50, 'migration', 1, 1, 1, 1, 50, 0)$q$),
  'ok', 'and may keep none');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_learnings set lock_version = 0
  where role_id = %L$q$, pg_temp.tid(100))), 'autonomous_sourcing_learnings_version_check',
  'a pointer with a version has a lock version above 0');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learnings (role_id)
  values (%L)$q$, pg_temp.tid(600))), 'autonomous_sourcing_learnings_role_fkey', 'and a pointer needs a real Role');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_learnings (role_id, lock_version)
  values (%L, 1)$q$, pg_temp.tid(100))), 'autonomous_sourcing_learnings_version_check',
  'and a pointer without a version has lock version 0');

-- Immutability: every version table refuses an update and a delete.
select is((select pg_catalog.string_agg(pg_temp.trap(pg_catalog.format('delete from app.%I', listed.table_name)), ','
    order by listed.table_name)
  from lrn_tables as listed where listed.immutable),
  '55000,55000,55000,55000,55000', 'no version table lets a row be deleted');
select is(pg_temp.trap($q$update app.autonomous_sourcing_learning_versions set line_count = line_count$q$), '55000',
  'a version cannot be changed');
select is(pg_temp.trap($q$update app.autonomous_sourcing_learning_lines set display_text = display_text$q$), '55000',
  'a line cannot be changed');
select is(pg_temp.trap($q$update app.autonomous_sourcing_learning_line_decisions set decision_id = decision_id$q$), '55000',
  'a citation cannot be changed');
select is(pg_temp.trap($q$update app.autonomous_sourcing_learning_examples set kind = kind$q$), '55000',
  'an example cannot be changed');
select is(pg_temp.trap($q$update app.autonomous_sourcing_learning_dismissals set stable_key = stable_key$q$), '55000',
  'a dismissal cannot be changed');

-- ---------------------------------------------------------------------------
-- The limit comes from the policy in force
-- ---------------------------------------------------------------------------

select pg_temp.x($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
  learning_lines_max, learning_examples_max)
  values ('00000000-0000-4000-8000-000003320091', 2, 'migration', 75000000, 500000000, 50, 15, 3, 2)$q$);
select is(pg_temp.load(5), 'loaded', 'Role 5 loads under the new policy');
select is((select (ld.learnings_json -> 'limits')::text from ld),
  '{"lines": 3, "examples": 2, "lineMaxLength": 300}', 'the limits are the new policy''s');
select is(pg_temp.edit(5, :'e_v1'::uuid, 1, pg_catalog.jsonb_build_array(pg_temp.l(null, 'One'), pg_temp.l(null, 'Two'),
    pg_temp.l(null, 'Three'), pg_temp.l(null, 'Four'))),
  'too_many_lines', 'four lines are refused under a limit of three');
select is((select line_limit from pg_temp.last_edit()), 3::smallint, 'with the limit of three');
select is(pg_temp.written(5), '1:1:1:0:0:0:1:1', 'and nothing was written');
select is(pg_temp.edit(5, :'e_v1'::uuid, 1, pg_catalog.jsonb_build_array(pg_temp.l(null, 'One'), pg_temp.l(null, 'Two'),
    pg_temp.l(null, 'Three'))),
  'edited', 'three lines are saved');
select is((select line_limit from pg_temp.last_edit()), 3::smallint, 'under the same limit');
select pg_temp.q(pg_catalog.format($q$select current_version_id::text from app.autonomous_sourcing_learnings
  where role_id = %L$q$, pg_temp.tid(500))) as e_v2 \gset
select is(pg_temp.q(pg_catalog.format($q$select (version_row.policy_version_id = '00000000-0000-4000-8000-000003320091')::text
  from app.autonomous_sourcing_learning_versions as version_row where version_row.id = %L$q$, :'e_v2')),
  'true', 'the version records the policy version it was saved under');
select is(pg_temp.load(4), 'loaded', 'a Role that already holds fifteen lines still loads');
select is((select pg_catalog.jsonb_array_length(ld.learnings_json -> 'lines') || ':' || (ld.learnings_json -> 'limits' ->> 'lines')
  from ld), '15:3', 'it shows all of them under the lower limit');

select * from finish();
rollback;
