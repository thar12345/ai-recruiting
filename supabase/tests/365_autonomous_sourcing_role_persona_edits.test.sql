-- PRO-785. A Member edits, adds, retires, restores and hands back a Role's personas through five web
-- doors and one read door, over the store of PRO-783: a Member's version is human_edit and holds the
-- persona, so the persona writer's completion refuses it until the Member hands it back; a retired
-- persona comes back only through a restore; every refusal writes nothing.
begin;
select plan(171);

create temporary table edit_objects (signature text primary key, runtime_role text) on commit drop;
insert into edit_objects (signature, runtime_role) values
  ('private.change_autonomous_sourcing_role_persona(text, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)', null),
  ('private.retire_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)', 'provena_web'),
  ('private.restore_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.release_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.edit_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, text, jsonb, uuid, uuid)', 'provena_web'),
  ('private.add_autonomous_sourcing_role_persona(uuid, uuid, uuid, text, text, jsonb, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_role_persona_edit_context(uuid, uuid, uuid)', 'provena_web'),
  ('private.guard_autonomous_sourcing_role_persona()', null);
grant select on edit_objects to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer from edit_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  8, 'the five Member doors, the read door, the helper and the guard exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129145229'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from edit_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the doors run only as web, the helper and the guard as no role, and the worker holds none');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join edit_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[] or not proc_row.prosecdef)), 0,
  'every object is security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join edit_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'add_autonomous_sourcing_role_persona:v,change_autonomous_sourcing_role_persona:v,edit_autonomous_sourcing_role_persona:v,'
  || 'guard_autonomous_sourcing_role_persona:v,load_autonomous_sourcing_role_persona_edit_context:s,'
  || 'release_autonomous_sourcing_role_persona:v,restore_autonomous_sourcing_role_persona:v,retire_autonomous_sourcing_role_persona:v',
  'the read door is stable and every other object volatile');
select is((select pg_catalog.string_agg(proc_row.proname, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('change_autonomous_sourcing_role_persona', 'edit_autonomous_sourcing_role_persona',
      'add_autonomous_sourcing_role_persona')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'model') = 0),
  'add_autonomous_sourcing_role_persona,change_autonomous_sourcing_role_persona,edit_autonomous_sourcing_role_persona',
  'the write doors take the Company for share and then the Role for no key update and call no model');

-- The action table.
select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,role_id:uuid:true,persona_id:uuid:true,action:text:true,member_id:uuid:true,version_id:uuid:false,note:text:false,lock_version_after:bigint:true,created_at:timestamp with time zone:true',
  'the action table has the columns the doors write');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  'autonomous_sourcing_role_persona_actions_action_check:c,autonomous_sourcing_role_persona_actions_lock_check:c,autonomous_sourcing_role_persona_actions_lock_key:u,autonomous_sourcing_role_persona_actions_member_fkey:f,autonomous_sourcing_role_persona_actions_note_check:c,autonomous_sourcing_role_persona_actions_persona_fkey:f,autonomous_sourcing_role_persona_actions_pkey:p,autonomous_sourcing_role_persona_actions_role_fkey:f,autonomous_sourcing_role_persona_actions_version_check:c,autonomous_sourcing_role_persona_actions_version_fkey:f',
  'the action table has its named, validated constraints');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_role_persona_actions'),
  'autonomous_sourcing_role_persona_actions_lock_key,autonomous_sourcing_role_persona_actions_pkey,autonomous_sourcing_role_persona_actions_role_idx',
  'the action table has its indexes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 4,
  'every foreign key of the action table restricts deletes');
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass),
  'row-level security is enabled on the action table');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.autonomous_sourcing_role_persona_actions', privilege.privilege_name)),
  0, 'the runtime roles hold no privilege on the action table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.autonomous_sourcing_role_persona_actions', 'select'),
  'the backup role can read the action table');
select is((select pg_catalog.string_agg(policy.polname, ',')
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass),
  'backup_select', 'only the backup read policy exists on the action table');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgfoid::pg_catalog.regproc::text,
    ',' order by trigger_row.tgname collate pg_catalog."C")
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid in ('app.autonomous_sourcing_role_persona_actions'::pg_catalog.regclass,
      'app.autonomous_sourcing_role_personas'::pg_catalog.regclass)
    and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O'),
  'autonomous_sourcing_role_persona_actions_immutable:private.reject_immutable_product_row,'
  || 'autonomous_sourcing_role_personas_exhaustion_guard:private.guard_autonomous_sourcing_role_persona_exhaustion,'
  || 'autonomous_sourcing_role_personas_guard:private.guard_autonomous_sourcing_role_persona',
  'the action rows are immutable and the persona guard is still bound to the replaced function, beside the exhaustion guard');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_role_personas_held_active_check'),
  'CHECK (((held_by_member_id IS NULL) OR (status = ''active''::text)))',
  'only an active persona can be held');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036501'), ('00000000-0000-4000-8000-000000036502'),
  ('00000000-0000-4000-8000-000000036503');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000365' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The auth user of Member 11, 12 or 13.
create function pg_temp.au(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000365' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer) to public;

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
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
-- Runs a statement as web and returns its first column; a statement that raises leaves the role to the caller.
create function pg_temp.web(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_web;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.worker(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_worker;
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.web(text), pg_temp.worker(text),
  pg_temp.trap(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036501', 'pe-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000036502', 'pe-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000036503', 'pe-second@example.test', 'Second Member', 'active', null);
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Edit Alpha', 'pe-alpha', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'pe-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- A Role of Company 21 with an approved Role Brain (band mid to senior, 3 to 10 years). p_mode is the
-- mode of its settings row.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Edit Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'pe-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id) values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode) values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), 'per_company');
  if p_mode = 'role_personas' then
    update app.autonomous_sourcing_settings set persona_mode = 'role_personas'
    where role_id = pg_temp.tid(p_n * 100);
  end if;
end
$function$;
-- Role 1 is the Role under test, Role 2 stays per_company, Role 3 is a second role_personas Role and
-- Role 4 is one whose Role Brain has no approved version.
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');
select pg_temp.mk_role(3, 'role_personas');
select pg_temp.mk_role(4, 'role_personas');
update app.role_brains set latest_approved_version_id = null where role_id = pg_temp.tid(400);

-- A brief of Role p_role, written by hand. p_number tells the briefs of a Role apart.
create function pg_temp.mk_brief(p_role integer, p_number integer) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (pg_temp.tid(p_role * 100 + 70 + p_number), pg_temp.tid(p_role * 100), 'role_brain',
    pg_temp.tid(p_role * 100 + 1), pg_temp.tid(51), 1, 1,
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_role * 100), 'companyId', pg_temp.tid(21),
        'title', 'Edit Role ' || p_role::text),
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
    pg_catalog.md5('pe-brief-' || p_role::text || '-' || p_number::text)
      || pg_catalog.md5('pe-brief-x-' || p_role::text || '-' || p_number::text));
end
$function$;
select pg_temp.mk_brief(1, 1);
select pg_temp.mk_brief(1, 2);
select pg_temp.mk_brief(3, 1);

-- Target companies. Role 1: 1101 to 1105 are offerable (in the order 1102, 1101, 1103, 1104, 1105) and
-- 1106 was removed by a Member. Role 3 owns one.
insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  provider_company_id, excluded, removed_at, removed_by_member_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay', 'aurora.example.test', 'recommended', 'pending_lookup', 'prov-1101', false, null, null),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell', 'brightwell.example.test', 'recommended', 'queued', 'prov-1102', false, null, null),
  (pg_temp.tid(1103), pg_temp.tid(100), 'Cobalt Ledger', null, 'recommended', 'searching', 'prov-1103', false, null, null),
  (pg_temp.tid(1104), pg_temp.tid(100), 'Delta Rails', null, 'recommended', 'exhausted', 'prov-1104', false, null, null),
  (pg_temp.tid(1105), pg_temp.tid(100), 'Echo Bank', null, 'recommended', 'pending_lookup', null, false, null, null),
  (pg_temp.tid(1106), pg_temp.tid(100), 'Foxtrot Removed', null, 'recommended', 'pending_lookup', null, true, pg_catalog.now(), pg_temp.tid(11)),
  (pg_temp.tid(3101), pg_temp.tid(300), 'Role Three Company', null, 'recommended', 'pending_lookup', null, false, null, null);
insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id, source_group, reason, ordinal) values
  (pg_temp.tid(100), pg_temp.tid(1102), 'recommended', 'Fast growing payments team', 1),
  (pg_temp.tid(100), pg_temp.tid(1101), 'recommended', 'Strong payments team', 2),
  (pg_temp.tid(100), pg_temp.tid(1103), 'recommended', 'Ledger engineers', 3),
  (pg_temp.tid(100), pg_temp.tid(1104), 'recommended', 'Rails engineers', 4),
  (pg_temp.tid(100), pg_temp.tid(1105), 'recommended', 'Bank engineers', 5),
  (pg_temp.tid(300), pg_temp.tid(3101), 'recommended', 'Role three team', 1);

-- A succeeded AI run whose manifest names run p_run.
create function pg_temp.mk_ai(p_n integer, p_run uuid) returns uuid
language plpgsql as $function$
begin
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, completed_at)
  values (pg_temp.tid(7000 + p_n), 'autonomous_sourcing_role_personas', 'a2000000-0000-4000-8000-000000000001',
    'openai', 'fixture-model', 'succeeded'::app.work_status, 'pe-ai-' || p_n::text,
    pg_catalog.jsonb_build_object('personaRunId', p_run), pg_catalog.now());
  return pg_temp.tid(7000 + p_n);
end
$function$;
reset role;

-- A persona spec of Role 1 naming the target companies 1100 + n. Everything else is fixed.
create function pg_temp.spec(p_current integer[] default array[1], p_past integer[] default array[]::integer[],
  p_title text default 'Payments Engineer') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 2,
    'titles', pg_catalog.jsonb_build_array(p_title),
    'currentEmployers', coalesce((select pg_catalog.jsonb_agg(pg_temp.tid(1100 + listed.n) order by listed.ordinality)
      from pg_catalog.unnest(p_current) with ordinality as listed (n, ordinality)), '[]'::jsonb),
    'employment', 'current',
    'pastEmployers', coalesce((select pg_catalog.jsonb_agg(pg_temp.tid(1100 + listed.n) order by listed.ordinality)
      from pg_catalog.unnest(p_past) with ordinality as listed (n, ordinality)), '[]'::jsonb),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
    'minTenureMonths', 12,
    'educationLevel', 'none')
$function$;
create function pg_temp.wr(p_persona uuid, p_label text, p_spec jsonb,
  p_rationale text default 'Engineers at payment companies.') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('personaId', p_persona, 'label', p_label, 'rationale', p_rationale,
    'spec', p_spec)
$function$;
grant execute on function pg_temp.spec(integer[], integer[], text), pg_temp.wr(uuid, text, jsonb, text) to public;

-- The id of the persona whose first version has this label (a persona the writer wrote or a Member added).
create function pg_temp.pid(p_label text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select version_row.persona_id::text
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.label = %L and version_row.version_number = 1$q$, p_label))::uuid
$function$;
-- The id of the persona a Member added under this label.
create function pg_temp.pid_by_member(p_label text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select version_row.persona_id::text
    from app.autonomous_sourcing_role_persona_versions as version_row
    where version_row.label = %L and version_row.version_number = 1
      and version_row.created_by_member_id is not null$q$, p_label))::uuid
$function$;
grant execute on function pg_temp.pid_by_member(text) to public;
-- The lock version of a persona.
create function pg_temp.lk(p_persona uuid) returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format('select lock_version::text from app.autonomous_sourcing_role_personas where id = %L', p_persona))::bigint
$function$;
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;
-- The edit door as outcome:versionNumber:lockVersion:replayed.
create function pg_temp.ed(p_member integer, p_role integer, p_persona uuid, p_lock bigint, p_label text,
  p_spec jsonb, p_key integer, p_rationale text default 'Engineers at payment companies.') returns text
language sql as $function$
  select pg_temp.web(pg_catalog.format($q$select answer.outcome || ':' || coalesce(answer.version_number::text, '-')
      || ':' || coalesce(answer.lock_version::text, '-') || ':' || answer.was_replayed::text
    from private.edit_autonomous_sourcing_role_persona(%L::uuid, %L::uuid, %L::uuid, %L::uuid, %L::bigint,
      %L, %L, %L::jsonb, %L::uuid, pg_catalog.gen_random_uuid()) as answer$q$,
    pg_temp.tid(p_member), pg_temp.au(p_member), pg_temp.tid(p_role * 100), p_persona, p_lock,
    p_label, p_rationale, p_spec::text, pg_temp.tid(9000 + p_key)))
$function$;
-- The add door as outcome:lockVersion:replayed.
create function pg_temp.ad(p_member integer, p_role integer, p_label text, p_spec jsonb, p_key integer,
  p_rationale text default 'Engineers at payment companies.') returns text language sql as $function$
  select pg_temp.web(pg_catalog.format($q$select answer.outcome || ':' || coalesce(answer.lock_version::text, '-')
      || ':' || answer.was_replayed::text
    from private.add_autonomous_sourcing_role_persona(%L::uuid, %L::uuid, %L::uuid, %L, %L, %L::jsonb,
      %L::uuid, pg_catalog.gen_random_uuid()) as answer$q$,
    pg_temp.tid(p_member), pg_temp.au(p_member), pg_temp.tid(p_role * 100),
    p_label, p_rationale, p_spec::text, pg_temp.tid(9000 + p_key)))
$function$;
-- The retire, restore and release doors as outcome:status:held:lockVersion:replayed.
create function pg_temp.ch(p_door text, p_member integer, p_role integer, p_persona uuid, p_lock bigint,
  p_key integer, p_note text default null) returns text language sql as $function$
  select pg_temp.web(pg_catalog.format($q$select answer.outcome || ':' || coalesce(answer.persona_status, '-')
      || ':' || coalesce(answer.held::text, '-') || ':' || coalesce(answer.lock_version::text, '-')
      || ':' || answer.was_replayed::text
    from private.%I(%L::uuid, %L::uuid, %L::uuid, %L::uuid, %L::bigint, %s%L::uuid,
      pg_catalog.gen_random_uuid()) as answer$q$,
    p_door || '_autonomous_sourcing_role_persona',
    pg_temp.tid(p_member), pg_temp.au(p_member), pg_temp.tid(p_role * 100), p_persona, p_lock,
    case when p_door = 'retire' then pg_catalog.quote_nullable(p_note) || ', ' else '' end,
    pg_temp.tid(9000 + p_key)))
$function$;
-- The read door's context, read as web.
create function pg_temp.ctx(p_member integer, p_role integer) returns jsonb language sql as $function$
  select pg_temp.web(pg_catalog.format($q$select pg_catalog.jsonb_build_object('outcome', answer.outcome,
      'context', answer.context_json)::text
    from private.load_autonomous_sourcing_role_persona_edit_context(%L::uuid, %L::uuid, %L::uuid) as answer$q$,
    pg_temp.tid(p_member), pg_temp.au(p_member), pg_temp.tid(p_role * 100)))::jsonb
$function$;
-- One persona of a context by its label.
create function pg_temp.pe(p_ctx jsonb, p_label text) returns jsonb language sql as $function$
  select entry.value from pg_catalog.jsonb_array_elements(p_ctx -> 'context' -> 'personas') as entry (value)
  where entry.value ->> 'label' = p_label
$function$;
-- The complete door, as outcome:written:kept:retired with - for a refusal.
create function pg_temp.cp(p_run uuid, p_ai uuid, p_writes jsonb, p_retired uuid[] default array[]::uuid[])
returns text language sql as $function$
  select pg_temp.worker(pg_catalog.format($q$select answer.outcome || ':' || coalesce(answer.personas_written::text, '-')
      || ':' || coalesce(answer.personas_kept::text, '-') || ':' || coalesce(answer.personas_retired::text, '-')
    from private.complete_autonomous_sourcing_persona_run(%L::uuid, %L::uuid, %L::jsonb, %L::uuid[],
      array[]::uuid[], pg_catalog.gen_random_uuid()) as answer$q$,
    p_run, p_ai, p_writes::text, p_retired::text))
$function$;
create function pg_temp.bg(p_role integer, p_key integer, p_trigger text, p_brief integer) returns uuid
language sql as $function$
  select pg_temp.worker(pg_catalog.format($q$select answer.run_id::text
    from private.begin_autonomous_sourcing_persona_run(%L::uuid, %L::uuid, %L, null, %L::uuid, null,
      pg_catalog.gen_random_uuid()) as answer where answer.outcome = 'opened'$q$,
    pg_temp.tid(p_role * 100), pg_temp.tid(8000 + p_key), p_trigger, pg_temp.tid(p_role * 100 + 70 + p_brief)))::uuid
$function$;
create function pg_temp.ai(p_n integer, p_run uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_temp.mk_ai(%s, %L::uuid)::text$q$, p_n, p_run))::uuid
$function$;
grant execute on function pg_temp.pid(text), pg_temp.lk(uuid), pg_temp.n(text),
  pg_temp.ed(integer, integer, uuid, bigint, text, jsonb, integer, text),
  pg_temp.ad(integer, integer, text, jsonb, integer, text),
  pg_temp.ch(text, integer, integer, uuid, bigint, integer, text),
  pg_temp.ctx(integer, integer), pg_temp.pe(jsonb, text),
  pg_temp.cp(uuid, uuid, jsonb, uuid[]), pg_temp.bg(integer, integer, text, integer),
  pg_temp.ai(integer, uuid) to public;

-- A snapshot of every table the doors write, so a refusal can prove it wrote nothing.
create temporary table marks (v text) on commit drop;
grant all on marks to public;
create function pg_temp.snap() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws(',',
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_personas),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_versions),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_companies),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_persona_actions),
    (select pg_catalog.count(*) from app.audit_events where action like 'autonomous_sourcing.role_persona_%'),
    (select pg_catalog.count(*) from app.idempotency_records where scope like 'autonomous_sourcing.role_personas:%'),
    (select coalesce(pg_catalog.sum(lock_version), 0) from app.autonomous_sourcing_role_personas),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_personas where status = 'retired'),
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_personas where held_by_member_id is not null))$q$)
$function$;
create function pg_temp.mark() returns void language sql as $function$
  delete from marks;
  insert into marks select pg_temp.snap()
$function$;
create function pg_temp.same() returns boolean language sql as $function$
  select (select v from marks) = pg_temp.snap()
$function$;
grant execute on function pg_temp.snap(), pg_temp.mark(), pg_temp.same() to public;


create temporary table kept (name text primary key, id uuid) on commit drop;
grant all on kept to public;
create function pg_temp.keep(p_name text, p_id uuid) returns void language sql as $function$
  insert into kept values (p_name, p_id)
$function$;
create function pg_temp.k(p_name text) returns uuid language sql as $function$
  select id from kept where name = p_name
$function$;
grant execute on function pg_temp.keep(text, uuid), pg_temp.k(text) to public;

-- Moves a run p_hours into the past, so the tests do not depend on how one transaction orders ties.
create function pg_temp.age(p_name text, p_hours integer) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_persona_runs
    set created_at = pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => %s),
      completed_at = case when completed_at is null then null
        else pg_catalog.transaction_timestamp() - pg_catalog.make_interval(hours => %s) + interval '1 minute' end
    where id = %L$q$, p_hours, p_hours, pg_temp.k(p_name)))
$function$;
grant execute on function pg_temp.age(text, integer) to public;

-- Role 1 gets three personas from a completed run on brief 1, the way the writer writes them; Role 3 one.
select pg_temp.keep('r1', pg_temp.bg(1, 1, 'first', 1));
select pg_temp.ai(1, pg_temp.k('r1'));
select pg_temp.age('r1', 6);
select is(pg_temp.cp(pg_temp.k('r1'), pg_temp.tid(7001), pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Payments engineers', pg_temp.spec(array[1])),
    pg_temp.wr(null, 'Cards engineers', pg_temp.spec(array[2])),
    pg_temp.wr(null, 'Lending engineers', pg_temp.spec(array[3], array[4], 'Lending Engineer')))),
  'completed:3:0:0', 'the writer wrote three personas of Role 1');
select pg_temp.keep('r3', pg_temp.bg(3, 2, 'first', 1));
select pg_temp.ai(2, pg_temp.k('r3'));
select is(pg_temp.cp(pg_temp.k('r3'), pg_temp.tid(7002), pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Role three persona', pg_temp.spec(array[2001])))),
  'completed:1:0:0', 'and one persona of Role 3');

-- ---------------------------------------------------------------------------
-- The read door before any Member action
-- ---------------------------------------------------------------------------

select is(pg_temp.ctx(11, 1) ->> 'outcome', 'loaded', 'an active Member loads the edit context of a role_personas Role');
select is((select pg_catalog.string_agg(key_row.name, ',' order by key_row.name collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.ctx(11, 1) -> 'context') as key_row (name)),
  'currentBriefId,limits,offerableCompanies,personas,roleBrainVersionId,roleId,seniorityBand',
  'the context has exactly its seven keys');
select is((select pg_catalog.string_agg(key_row.name, ',' order by key_row.name collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.pe(pg_temp.ctx(11, 1), 'Payments engineers')) as key_row (name)),
  'held,heldAt,heldByName,label,lockVersion,origin,personaId,possiblyOutOfDate,rationale,retiredAt,retiredByName,retiredNote,retiredReason,spec,status,versionCreatedByName,versionId,versionNumber',
  'a persona has exactly its eighteen keys');
select is(pg_temp.ctx(11, 1) -> 'context' -> 'seniorityBand',
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
  'the band is the approved Role Brain version''s');
select is(pg_temp.ctx(11, 1) -> 'context' -> 'limits', '{"personasMax": 15, "sourceCompaniesMax": 12}'::jsonb,
  'the limits are the current policy''s');
select is(pg_temp.ctx(11, 1) -> 'context' ->> 'currentBriefId', pg_temp.tid(171)::text,
  'the current brief is the newest persona run''s');
select is((select pg_catalog.string_agg(entry.value ->> 'targetCompanyId', ',' order by entry.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.ctx(11, 1) -> 'context' -> 'offerableCompanies')
    with ordinality as entry (value, ordinality)),
  pg_temp.tid(1102)::text || ',' || pg_temp.tid(1101)::text || ',' || pg_temp.tid(1103)::text || ','
  || pg_temp.tid(1104)::text || ',' || pg_temp.tid(1105)::text,
  'the offerable companies come in target order, without the removed one');
select is(pg_catalog.jsonb_array_length(pg_temp.ctx(11, 1) -> 'context' -> 'personas'), 3,
  'the three personas are listed');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.ctx(11, 1) -> 'context' -> 'personas') as entry (value)
  where entry.value ->> 'origin' = 'agent' and entry.value ->> 'held' = 'false'
    and entry.value ->> 'possiblyOutOfDate' = 'false' and entry.value ->> 'status' = 'active'
    and entry.value ->> 'lockVersion' = '1'), 3,
  'each is an active agent persona at lock version 1, not held and not out of date');
select is(pg_temp.ctx(12, 1) ->> 'outcome', 'actor_forbidden', 'a revoked Member loads nothing');
select is(pg_temp.ctx(11, 99) ->> 'outcome', 'role_not_found', 'an unknown Role loads nothing');
select is(pg_temp.ctx(11, 2) ->> 'outcome', 'not_role_personas', 'a per_company Role loads nothing');
select is(pg_temp.ctx(11, 4) -> 'context' -> 'seniorityBand', 'null'::jsonb,
  'a Role whose Role Brain has no approved version has no band');
select is(pg_temp.ctx(11, 3) -> 'context' -> 'personas' -> 0 ->> 'label', 'Role three persona',
  'Role 3 lists its own persona');

-- ---------------------------------------------------------------------------
-- Edit
-- ---------------------------------------------------------------------------

select pg_temp.keep('a1', pg_temp.pid('Payments engineers'));
select pg_temp.keep('b1', pg_temp.pid('Cards engineers'));
select pg_temp.keep('c1', pg_temp.pid('Lending engineers'));
select pg_temp.keep('x3', pg_temp.pid('Role three persona'));
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 1, 'Payments engineers (edited)',
    pg_temp.spec(array[1, 2], array[3], 'Staff Payments Engineer'), 1, 'Staff engineers at payment companies.'),
  'edited:2:2:false', 'a Member''s edit writes version 2 and moves the lock version to 2');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_persona_versions as version_row
  join app.autonomous_sourcing_role_personas as persona_row on persona_row.current_version_id = version_row.id
  where persona_row.id = '$q$ || pg_temp.k('a1') || $q$' and version_row.version_number = 2
    and version_row.origin = 'human_edit' and version_row.created_by_member_id = '$q$ || pg_temp.tid(11) || $q$'
    and version_row.run_id is null and version_row.ai_run_id is null and version_row.prompt_version_id is null
    and version_row.learnings_version_id is null and version_row.brief_id = '$q$ || pg_temp.tid(171) || $q$'
    and version_row.schema_version = 2 and version_row.label = 'Payments engineers (edited)'
    and version_row.rationale = 'Staff engineers at payment companies.'$q$), 1,
  'the version is a human_edit by the Member with no run, no AI run and the newest run''s brief, and the persona points at it');
select is(pg_temp.q($q$select pg_catalog.string_agg(company_row.kind || company_row.ordinal::text || ':' || company_row.target_company_id::text,
    ',' order by company_row.kind, company_row.ordinal)
  from app.autonomous_sourcing_role_persona_companies as company_row
  join app.autonomous_sourcing_role_personas as persona_row on persona_row.current_version_id = company_row.persona_version_id
  where persona_row.id = '$q$ || pg_temp.k('a1') || $q$'$q$),
  'past0:' || pg_temp.tid(1103)::text || ',source0:' || pg_temp.tid(1101)::text || ',source1:' || pg_temp.tid(1102)::text,
  'the company rows equal the spec''s employers in order');
select is(pg_temp.q($q$select held_by_member_id::text || ':' || (held_at is not null)::text || ':' || lock_version::text || ':' || status
  from app.autonomous_sourcing_role_personas where id = '$q$ || pg_temp.k('a1') || $q$'$q$),
  pg_temp.tid(11)::text || ':true:2:active', 'the persona is held by the Member at lock version 2');
select is(pg_temp.q($q$select action_row.action || ':' || action_row.member_id::text || ':' || action_row.lock_version_after::text
    || ':' || (action_row.version_id = persona_row.current_version_id)::text || ':' || (action_row.note is null)::text
  from app.autonomous_sourcing_role_persona_actions as action_row
  join app.autonomous_sourcing_role_personas as persona_row on persona_row.id = action_row.persona_id
  where action_row.persona_id = '$q$ || pg_temp.k('a1') || $q$'$q$),
  'edited:' || pg_temp.tid(11)::text || ':2:true:true', 'one action row records who edited, the version and the lock version');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events
  where action = 'autonomous_sourcing.role_persona_edited' and member_id = '$q$ || pg_temp.tid(11) || $q$'
    and request_id = '$q$ || pg_temp.tid(9001) || $q$' and resource_id = '$q$ || pg_temp.k('a1') || $q$'
    and after_json::text not like '%Payments%' and after_json::text not like '%Staff%'
    and before_json::text not like '%Payments%'$q$), '1',
  'one audit row names the ids and counts and none of the Member''s text');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.idempotency_records
  where scope = 'autonomous_sourcing.role_personas:$q$ || pg_temp.tid(100) || $q$' and status = 'completed'
    and idempotency_key = '$q$ || pg_temp.tid(9001) || $q$'$q$), 1, 'one completed idempotency record is stored');

select pg_temp.mark();
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 1, 'Payments engineers (edited)',
    pg_temp.spec(array[1, 2], array[3], 'Staff Payments Engineer'), 1, 'Staff engineers at payment companies.'),
  'replayed:2:2:true', 'the same request again is replayed');
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 1, 'Another label',
    pg_temp.spec(array[1, 2], array[3], 'Staff Payments Engineer'), 1, 'Staff engineers at payment companies.'),
  'idempotency_conflict:-:-:false', 'the same key with other input is a conflict');
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 2, 'Payments engineers (edited)',
    pg_temp.spec(array[1, 2], array[3], 'Staff Payments Engineer'), 2, 'Staff engineers at payment companies.'),
  'unchanged:2:2:false', 'an edit that changes nothing is unchanged');
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 1, 'Payments engineers (again)',
    pg_temp.spec(array[1]), 3), 'stale:2:2:false', 'an edit of an older lock version is stale');
select is(pg_temp.ed(11, 1, pg_temp.k('x3'), 1, 'Foreign', pg_temp.spec(array[1]), 4),
  'persona_not_found:-:-:false', 'a persona of another Role is not found');
select is(pg_temp.ed(11, 1, pg_temp.tid(9999), 1, 'Nobody', pg_temp.spec(array[1]), 5),
  'persona_not_found:-:-:false', 'nor is an unknown persona');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, 'Cards engineers', pg_temp.spec(array[2]) || '{"keywords": ["cards"]}'::jsonb, 6),
  'spec_invalid:-:-:false', 'a spec with an unknown key is invalid');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, 'Cards engineers', pg_temp.spec(array[2]) || pg_catalog.jsonb_build_object(
    'currentEmployers', (select pg_catalog.jsonb_agg(pg_temp.tid(5000 + series.n)) from pg_catalog.generate_series(1, 13) as series (n))), 7),
  'spec_invalid:-:-:false', 'thirteen employers are more than the policy''s twelve');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, pg_catalog.repeat('l', 81), pg_temp.spec(array[2]), 8),
  'spec_invalid:-:-:false', 'a label of 81 characters is invalid');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, ' Cards ', pg_temp.spec(array[2]), 9),
  'spec_invalid:-:-:false', 'a label that is not trimmed is invalid');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, 'Cards engineers', pg_temp.spec(array[2]), 10, E'two\nlines'),
  'spec_invalid:-:-:false', 'a rationale with a line break is invalid');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, 'Cards engineers', pg_temp.spec(array[2], array[6]), 11),
  'company_not_offered:1:1:false', 'a company a Member removed is not offered');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, 'Cards engineers', pg_temp.spec(array[2001]), 12),
  'company_not_offered:1:1:false', 'nor is a company of another Role');
select is(pg_temp.ed(11, 1, pg_temp.k('b1'), 1, 'PAYMENTS ENGINEERS (EDITED)', pg_temp.spec(array[2]), 13),
  'label_duplicate:1:1:false', 'a label another active persona has is refused whatever its case');
select is(pg_temp.ed(11, 2, pg_temp.k('a1'), 2, 'Payments', pg_temp.spec(array[1]), 14),
  'not_role_personas:-:-:false', 'a per_company Role refuses');
select is(pg_temp.ed(12, 1, pg_temp.k('a1'), 2, 'Payments', pg_temp.spec(array[1]), 15),
  'actor_forbidden:-:-:false', 'a revoked Member is forbidden');
select is(pg_temp.ed(11, 99, pg_temp.k('a1'), 2, 'Payments', pg_temp.spec(array[1]), 16),
  'role_not_found:-:-:false', 'an unknown Role is not found');
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), -1, 'Payments', pg_temp.spec(array[1]), 17),
  'invalid_request:-:-:false', 'a negative lock version is invalid');
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 2, null, pg_temp.spec(array[1]), 18),
  'invalid_request:-:-:false', 'a missing label is invalid');
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 2, 'Payments', '[]'::jsonb, 19),
  'invalid_request:-:-:false', 'a spec that is not an object is invalid');
select ok(pg_temp.same(), 'no refusal wrote a persona, a version, a company row, an action, an audit row or an idempotency record');

-- A company removed after a version named it may stay; one that was never offered may not come in.
select pg_temp.x($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now(), removed_by_member_id = '$q$ || pg_temp.tid(11) || $q$'
  where id = '$q$ || pg_temp.tid(1103) || $q$'$q$);
select is(pg_catalog.jsonb_array_length(pg_temp.ctx(11, 1) -> 'context' -> 'offerableCompanies'), 4,
  'the removed company is no longer offered');
select is(pg_temp.ed(11, 1, pg_temp.k('c1'), 1, 'Lending engineers',
    pg_temp.spec(array[3], array[4, 5], 'Lending Engineer'), 20),
  'edited:2:2:false', 'an edit may keep a company removed since the version named it');
select is(pg_temp.ed(11, 1, pg_temp.k('c1'), 2, 'Lending engineers',
    pg_temp.spec(array[3, 6], array[4, 5], 'Lending Engineer'), 21),
  'company_not_offered:2:2:false', 'but may not add one that was never offered');

-- ---------------------------------------------------------------------------
-- A held persona is left alone by the writer, until a Member hands it back
-- ---------------------------------------------------------------------------

select is(pg_temp.ed(13, 1, pg_temp.k('b1'), 1, 'Cards engineers (member)', pg_temp.spec(array[2, 5]), 22),
  'edited:2:2:false', 'a second Member edits another persona');
select pg_temp.keep('r2', pg_temp.bg(1, 3, 'brief_changed', 2));
select pg_temp.ai(3, pg_temp.k('r2'));
select pg_temp.age('r2', 4);
select pg_temp.mark();
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7003), pg_catalog.jsonb_build_array(
    pg_temp.wr(pg_temp.k('a1'), 'Payments engineers (agent)', pg_temp.spec(array[1])))),
  'member_held:-:-:-', 'the writer''s write of a held persona is refused');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7003), pg_catalog.jsonb_build_array(
    pg_temp.wr(null, 'Fresh', pg_temp.spec(array[4]))), array[pg_temp.k('b1')]),
  'member_held:-:-:-', 'nor may the writer retire a held persona');
select ok(pg_temp.same(), 'the refusals wrote nothing');
select is(pg_temp.ch('release', 11, 1, pg_temp.k('a1'), 2, 30),
  'released:active:false:3:false', 'the Member hands the persona back and the lock version moves to 3');
select is(pg_temp.q($q$select (held_by_member_id is null)::text || ':' || (held_at is null)::text || ':' || version_row.version_number::text
  from app.autonomous_sourcing_role_personas as persona_row
  join app.autonomous_sourcing_role_persona_versions as version_row on version_row.id = persona_row.current_version_id
  where persona_row.id = '$q$ || pg_temp.k('a1') || $q$'$q$), 'true:true:2', 'the hold is cleared and the persona keeps its version');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_persona_actions
  where persona_id = '$q$ || pg_temp.k('a1') || $q$' and action = 'released' and lock_version_after = 3$q$), 1,
  'the release is recorded');
select is(pg_temp.ch('release', 11, 1, pg_temp.k('a1'), 3, 31), 'unchanged:active:false:3:false',
  'releasing a persona that is not held is unchanged');
select is(pg_temp.ch('release', 11, 1, pg_temp.k('b1'), 1, 32), 'stale:active:true:2:false',
  'a release of an older lock version is stale');
select is(pg_temp.ch('release', 11, 1, pg_temp.k('x3'), 1, 33), 'persona_not_found:-:-:-:false',
  'a release of another Role''s persona is not found');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7003), pg_catalog.jsonb_build_array(
    pg_temp.wr(pg_temp.k('a1'), 'Payments engineers (agent)', pg_temp.spec(array[1])))),
  'completed:1:2:0', 'after the hand back the same write completes');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_persona_versions
  where persona_id = '$q$ || pg_temp.k('a1') || $q$' and version_number = 3 and origin = 'agent'$q$), 1,
  'the writer''s version 3 follows the Member''s version 2');

-- A held persona written against an earlier brief than the newest run's is possibly out of date.
select is(pg_temp.pe(pg_temp.ctx(11, 1), 'Payments engineers (agent)') ->> 'possiblyOutOfDate', 'false',
  'a persona the writer owns is never out of date');
select is(pg_temp.pe(pg_temp.ctx(11, 1), 'Cards engineers (member)') ->> 'possiblyOutOfDate', 'true',
  'a held persona written on brief 1 is out of date once a run read brief 2');
select is((select pg_catalog.concat_ws(':', entry.value ->> 'held', entry.value ->> 'heldByName', entry.value ->> 'versionCreatedByName', entry.value ->> 'origin')
  from (select pg_temp.pe(pg_temp.ctx(11, 1), 'Cards engineers (member)') as value) as entry),
  'true:Second Member:Second Member:human_edit', 'the read names who holds it and who wrote its version');
select is(pg_temp.ed(13, 1, pg_temp.k('b1'), 2, 'Cards engineers (member)', pg_temp.spec(array[2, 5], array[1]), 34),
  'edited:3:3:false', 'a new edit pins the newest run''s brief');
select is(pg_temp.pe(pg_temp.ctx(11, 1), 'Cards engineers (member)') ->> 'possiblyOutOfDate', 'false',
  'and clears the flag');

-- ---------------------------------------------------------------------------
-- Retire and restore
-- ---------------------------------------------------------------------------

select pg_temp.mark();
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 40, ''), 'invalid_request:-:-:-:false',
  'an empty note is invalid');
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 41, E'two\nlines'), 'invalid_request:-:-:-:false',
  'a note with a line break is invalid');
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 42, pg_catalog.repeat('n', 301)), 'invalid_request:-:-:-:false',
  'a note of 301 characters is invalid');
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 43, null), 'invalid_request:-:-:-:false',
  'a retirement without a note is invalid');
select is(pg_temp.ch('retire', 12, 1, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 44, 'Not a fit'), 'actor_forbidden:-:-:-:false',
  'a revoked Member cannot retire');
select is(pg_temp.ch('retire', 13, 2, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 45, 'Not a fit'), 'not_role_personas:-:-:-:false',
  'a per_company Role refuses a retirement');
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('c1'), 1, 46, 'Not a fit'), 'stale:active:true:2:false',
  'a retirement of an older lock version is stale');
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('x3'), 1, 47, 'Not a fit'), 'persona_not_found:-:-:-:false',
  'another Role''s persona cannot be retired');
select ok(pg_temp.same(), 'no refusal wrote anything');

select pg_temp.keep('a_version', (select pg_temp.q($q$select current_version_id::text from app.autonomous_sourcing_role_personas where id = '$q$ || pg_temp.k('a1') || $q$'$q$)::uuid));
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('a1'), 4, 48, 'Not a fit for this search'),
  'retired:retired:false:5:false', 'a Member retires a persona with a note');
select is(pg_temp.q($q$select status || ':' || retired_reason || ':' || retired_by_member_id::text || ':' || (retired_at is not null)::text
    || ':' || (held_by_member_id is null)::text || ':' || (retired_by_run_id is null)::text
  from app.autonomous_sourcing_role_personas where id = '$q$ || pg_temp.k('a1') || $q$'$q$),
  'retired:member_retired:' || pg_temp.tid(13)::text || ':true:true:true',
  'the persona is retired member_retired by the Member, with the time, and the hold cleared');
select is(pg_temp.q($q$select action_row.note || ':' || action_row.lock_version_after::text
  from app.autonomous_sourcing_role_persona_actions as action_row
  where action_row.persona_id = '$q$ || pg_temp.k('a1') || $q$' and action_row.action = 'retired'$q$),
  'Not a fit for this search:5', 'the note is kept on the action row');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.audit_events
  where action = 'autonomous_sourcing.role_persona_retired' and member_id = '$q$ || pg_temp.tid(13) || $q$'
    and after_json::text not like '%Not a fit%' and before_json::text not like '%Not a fit%'$q$), 1,
  'the audit row carries no note');
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('a1'), 4, 48, 'Not a fit for this search'),
  'replayed:retired:false:5:true', 'the same retirement again is replayed');
select is(pg_temp.ch('retire', 13, 1, pg_temp.k('a1'), 5, 49, 'Again'), 'unchanged:retired:false:5:false',
  'retiring a retired persona is unchanged');
select is(pg_temp.ed(11, 1, pg_temp.k('a1'), 5, 'Retired edit', pg_temp.spec(array[1]), 50),
  'persona_retired:3:5:false', 'a retired persona cannot be edited');
select is(pg_temp.pe(pg_temp.ctx(11, 1), 'Payments engineers (agent)') ->> 'status', 'retired', 'the read lists the retired persona');
select is((select pg_catalog.concat_ws(':', entry.value ->> 'retiredReason', entry.value ->> 'retiredByName',
    entry.value ->> 'retiredNote', entry.value ->> 'held')
  from (select pg_temp.pe(pg_temp.ctx(11, 1), 'Payments engineers (agent)') as value) as entry),
  'member_retired:Second Member:Not a fit for this search:false', 'with the reason, who retired it, the note and no hold');

select pg_temp.mark();
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('c1'), 2, 51), 'unchanged:active:true:2:false',
  'restoring an active persona is unchanged');
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('a1'), 4, 52), 'stale:retired:false:5:false',
  'a restore of an older lock version is stale');
select ok(pg_temp.same(), 'neither wrote anything');
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('a1'), 5, 53), 'restored:active:true:6:false',
  'a Member restores the persona and holds it');
select is(pg_temp.q($q$select status || ':' || (retired_reason is null)::text || ':' || (retired_at is null)::text
    || ':' || (retired_by_member_id is null)::text || ':' || held_by_member_id::text
    || ':' || (current_version_id = '$q$ || pg_temp.k('a_version') || $q$')::text
  from app.autonomous_sourcing_role_personas where id = '$q$ || pg_temp.k('a1') || $q$'$q$),
  'active:true:true:true:' || pg_temp.tid(11)::text || ':true',
  'every retirement column is cleared, the Member holds it and the pointer is unchanged');
select is(pg_temp.q($q$select action_row.action || ':' || action_row.member_id::text from app.autonomous_sourcing_role_persona_actions as action_row
  where action_row.persona_id = '$q$ || pg_temp.k('a1') || $q$' and action_row.lock_version_after = 6$q$),
  'restored:' || pg_temp.tid(11)::text, 'the restore is recorded');
select is(pg_temp.cp(pg_temp.k('r2'), pg_temp.tid(7003), '[]'::jsonb), 'replayed:1:2:0',
  'the writer''s completed run still replays');

-- The last active persona cannot be retired.
select is(pg_temp.ch('retire', 11, 1, pg_temp.k('a1'), 6, 54, 'Out'), 'retired:retired:false:7:false', 'one persona is retired');
select is(pg_temp.ch('retire', 11, 1, pg_temp.k('c1'), 2, 55, 'Out'), 'retired:retired:false:3:false', 'a second is retired');
select is(pg_temp.ch('retire', 11, 1, pg_temp.k('b1'), 3, 56, 'Out'), 'last_persona:active:true:3:false',
  'the only active persona cannot be retired');

-- A restore may not make two active personas share a label.
select is(pg_temp.ad(11, 1, 'Lending engineers', pg_temp.spec(array[2]), 57), 'added:1:false',
  'a Member adds a persona that takes a retired persona''s label');
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('c1'), 3, 58), 'label_duplicate:retired:false:3:false',
  'restoring the retired persona is refused while the label is taken');
select pg_temp.keep('n1', pg_temp.pid_by_member('Lending engineers'));
select ok(pg_temp.k('n1') <> pg_temp.k('c1'), 'the added persona is another persona than the retired one');
select is(pg_temp.ch('retire', 11, 1, pg_temp.k('n1'), 1, 59, 'Taken by mistake'), 'retired:retired:false:2:false',
  'the added persona is retired again');
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('c1'), 3, 60), 'restored:active:true:4:false',
  'and the first one can be restored');
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('a1'), 7, 61), 'restored:active:true:8:false',
  'as can the persona retired first');

-- ---------------------------------------------------------------------------
-- Add
-- ---------------------------------------------------------------------------

select pg_temp.mark();
select is(pg_temp.ad(11, 1, 'Risk engineers', pg_temp.spec(array[4]), 70), 'added:1:false',
  'a Member adds a persona and its lock version is 1');
select pg_temp.keep('risk', pg_temp.pid('Risk engineers'));
select is(pg_temp.q($q$select persona_row.held_by_member_id::text || ':' || persona_row.status || ':' || persona_row.lock_version::text
    || ':' || (persona_row.created_by_run_id is null)::text || ':' || version_row.version_number::text
    || ':' || version_row.origin || ':' || version_row.created_by_member_id::text
    || ':' || (version_row.run_id is null)::text || ':' || (version_row.brief_id = '$q$ || pg_temp.tid(172) || $q$')::text
  from app.autonomous_sourcing_role_personas as persona_row
  join app.autonomous_sourcing_role_persona_versions as version_row on version_row.id = persona_row.current_version_id
  where persona_row.id = '$q$ || pg_temp.k('risk') || $q$'$q$),
  pg_temp.tid(11)::text || ':active:1:true:1:human_edit:' || pg_temp.tid(11)::text || ':true:true',
  'the persona is held by the Member, active, with version 1 of origin human_edit on the newest run''s brief');
select is(pg_temp.q($q$select pg_catalog.string_agg(company_row.kind || company_row.ordinal::text || ':' || company_row.target_company_id::text,
    ',' order by company_row.kind, company_row.ordinal)
  from app.autonomous_sourcing_role_persona_companies as company_row
  join app.autonomous_sourcing_role_personas as persona_row on persona_row.current_version_id = company_row.persona_version_id
  where persona_row.id = '$q$ || pg_temp.k('risk') || $q$'$q$),
  'source0:' || pg_temp.tid(1104)::text, 'its company rows equal the spec''s');
select is(pg_temp.q($q$select action_row.action || ':' || action_row.lock_version_after::text || ':' || (action_row.version_id is not null)::text
  from app.autonomous_sourcing_role_persona_actions as action_row where action_row.persona_id = '$q$ || pg_temp.k('risk') || $q$'$q$),
  'added:1:true', 'the add is recorded');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.audit_events
  where action = 'autonomous_sourcing.role_persona_added' and resource_id = '$q$ || pg_temp.k('risk') || $q$'
    and before_json is null and after_json::text not like '%Risk%'$q$), 1, 'one audit row names ids and counts only');
select is(pg_temp.ad(11, 1, 'Risk engineers', pg_temp.spec(array[4]), 70), 'replayed:1:true', 'the same add again is replayed');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_personas where role_id = '$q$ || pg_temp.tid(100) || $q$'$q$),
  5, 'and adds no persona (three of the writer, one added and retired again, one more)');
select pg_temp.mark();
select is(pg_temp.ad(11, 1, 'Other', pg_temp.spec(array[4]), 70), 'idempotency_conflict:-:false', 'the same key with other input is a conflict');
select is(pg_temp.ad(11, 1, 'RISK ENGINEERS', pg_temp.spec(array[4]), 71), 'label_duplicate:-:false', 'a label an active persona has is refused whatever its case');
select is(pg_temp.ad(11, 1, 'Cards', pg_temp.spec(array[1], array[6]), 72), 'company_not_offered:-:false', 'a company a Member removed is not offered');
select is(pg_temp.ad(11, 1, 'Cards', pg_temp.spec(array[3]), 73), 'company_not_offered:-:false',
  'a company removed since a persona named it is not offered to a new persona either');
select is(pg_temp.ad(11, 1, 'Cards', pg_temp.spec(array[1]) || '{"skills": ["go"]}'::jsonb, 74), 'spec_invalid:-:false', 'a spec with an unknown key is invalid');
select is(pg_temp.ad(11, 1, pg_catalog.repeat('l', 81), pg_temp.spec(array[1]), 75), 'spec_invalid:-:false', 'a label of 81 characters is invalid');
select is(pg_temp.ad(11, 2, 'Cards', pg_temp.spec(array[1]), 76), 'not_role_personas:-:false', 'a per_company Role refuses');
select is(pg_temp.ad(12, 1, 'Cards', pg_temp.spec(array[1]), 77), 'actor_forbidden:-:false', 'a revoked Member is forbidden');
select is(pg_temp.ad(11, 99, 'Cards', pg_temp.spec(array[1]), 78), 'role_not_found:-:false', 'an unknown Role is not found');
select is(pg_temp.ad(11, 1, null, pg_temp.spec(array[1]), 79), 'invalid_request:-:false', 'a missing label is invalid');
select ok(pg_temp.same(), 'no refusal wrote anything');

-- ---------------------------------------------------------------------------
-- The policy maximum
-- ---------------------------------------------------------------------------

select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_role_personas
  where role_id = '$q$ || pg_temp.tid(100) || $q$' and status = 'active'$q$), 4, 'four personas of Role 1 are active');
select is((select pg_catalog.count(*)::integer from pg_catalog.generate_series(1, 11) as series (n)
  where pg_temp.ad(11, 1, 'Filler ' || series.n::text, pg_temp.spec(array[1]), 100 + series.n) = 'added:1:false'),
  11, 'eleven more personas are added, up to the policy''s fifteen');
select pg_temp.mark();
select is(pg_temp.ad(11, 1, 'One too many', pg_temp.spec(array[1]), 120), 'persona_count:-:false',
  'a sixteenth active persona is refused');
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('n1'), 2, 121), 'persona_count:retired:false:2:false',
  'so is a restore that would make a sixteenth');
select ok(pg_temp.same(), 'neither wrote anything');
select is(pg_temp.ed(11, 1, pg_temp.k('risk'), 1, 'Risk engineers', pg_temp.spec(array[4], array[5]), 122),
  'edited:2:2:false', 'an edit at the maximum still works');
select is(pg_temp.ch('retire', 11, 1, pg_temp.k('risk'), 2, 123, 'Making room'), 'retired:retired:false:3:false',
  'a retirement makes room');
select is(pg_temp.ch('restore', 11, 1, pg_temp.k('n1'), 2, 124), 'label_duplicate:retired:false:2:false',
  'but the restore of the persona whose label an active one took is still refused');

-- ---------------------------------------------------------------------------
-- The writer against a retired persona and the guard
-- ---------------------------------------------------------------------------

select pg_temp.keep('r4', pg_temp.bg(1, 4, 'feedback', 2));
select pg_temp.ai(4, pg_temp.k('r4'));
select pg_temp.age('r4', 2);
select is(pg_temp.cp(pg_temp.k('r4'), pg_temp.tid(7004), pg_catalog.jsonb_build_array(
    pg_temp.wr(pg_temp.k('risk'), 'Risk again', pg_temp.spec(array[4])))),
  'persona_not_found:-:-:-', 'the writer cannot write a persona a Member retired');
select is(pg_temp.cp(pg_temp.k('r4'), pg_temp.tid(7004), pg_catalog.jsonb_build_array(
    pg_temp.wr(pg_temp.k('b1'), 'Cards again', pg_temp.spec(array[2])))),
  'member_held:-:-:-', 'and still cannot write a held one');

select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set status = 'active', retired_reason = null,
  retired_at = null, retired_by_member_id = null where id = '$q$ || pg_temp.k('risk') || $q$'$q$), '55000',
  'a bare reactivation of a retired persona raises');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set held_by_member_id = '$q$ || pg_temp.tid(11) || $q$',
  held_at = pg_catalog.transaction_timestamp() where id = '$q$ || pg_temp.k('risk') || $q$'$q$), '55000',
  'a hold on a retired persona raises');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set status = 'active', retired_reason = null,
  retired_at = null, retired_by_member_id = null, held_by_member_id = '$q$ || pg_temp.tid(11) || $q$',
  held_at = pg_catalog.transaction_timestamp() - interval '1 second', lock_version = lock_version + 1
  where id = '$q$ || pg_temp.k('risk') || $q$'$q$), '55000', 'a restore with a stale hold time raises');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set status = 'active', retired_reason = null,
  retired_at = null, retired_by_member_id = null, held_by_member_id = '$q$ || pg_temp.tid(11) || $q$',
  held_at = pg_catalog.transaction_timestamp() where id = '$q$ || pg_temp.k('risk') || $q$'$q$), '55000',
  'a restore that does not raise the lock version raises');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set status = 'active', retired_reason = null,
  retired_at = null, retired_by_member_id = null, held_by_member_id = null, held_at = null,
  lock_version = lock_version + 1 where id = '$q$ || pg_temp.k('risk') || $q$'$q$), '55000',
  'a restore that holds nobody raises');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set status = 'active', retired_reason = null,
  retired_at = null, retired_by_member_id = null, retired_by_run_id = null,
  held_by_member_id = '$q$ || pg_temp.tid(11) || $q$', held_at = pg_catalog.transaction_timestamp(),
  lock_version = lock_version + 1 where id = '$q$ || pg_temp.k('risk') || $q$'$q$), 'ok',
  'the restore shape itself is accepted');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
  retired_at = pg_catalog.now(), retired_by_member_id = '$q$ || pg_temp.tid(11) || $q$'
  where id = '$q$ || pg_temp.k('b1') || $q$'$q$), 'autonomous_sourcing_role_personas_held_active_check',
  'retiring a persona without clearing the hold breaks the check');
select is(pg_temp.trap($q$delete from app.autonomous_sourcing_role_personas where id = '$q$ || pg_temp.k('b1') || $q$'$q$), '55000',
  'a persona is never deleted');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set role_id = '$q$ || pg_temp.tid(300) || $q$'
  where id = '$q$ || pg_temp.k('b1') || $q$'$q$), '55000', 'a persona keeps its Role');
select is(pg_temp.trap($q$update app.autonomous_sourcing_role_personas set current_version_id = null
  where id = '$q$ || pg_temp.k('b1') || $q$'$q$), '55000', 'a pointer never goes back');

select is(pg_temp.trap($q$update app.autonomous_sourcing_role_persona_actions set note = 'changed'$q$), '55000',
  'an action row is never updated');
select is(pg_temp.trap($q$delete from app.autonomous_sourcing_role_persona_actions$q$), '55000',
  'nor deleted');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_role_persona_actions (role_id, persona_id, action, member_id, note, lock_version_after)
  values ('$q$ || pg_temp.tid(100) || $q$', '$q$ || pg_temp.k('b1') || $q$', 'retired', '$q$ || pg_temp.tid(11) || $q$', null, 50)$q$),
  'autonomous_sourcing_role_persona_actions_note_check', 'a retirement without a note is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_role_persona_actions (role_id, persona_id, action, member_id, note, lock_version_after)
  values ('$q$ || pg_temp.tid(100) || $q$', '$q$ || pg_temp.k('b1') || $q$', 'released', '$q$ || pg_temp.tid(11) || $q$', 'a note', 50)$q$),
  'autonomous_sourcing_role_persona_actions_note_check', 'another action with a note is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_role_persona_actions (role_id, persona_id, action, member_id, note, lock_version_after)
  values ('$q$ || pg_temp.tid(100) || $q$', '$q$ || pg_temp.k('b1') || $q$', 'edited', '$q$ || pg_temp.tid(11) || $q$', null, 50)$q$),
  'autonomous_sourcing_role_persona_actions_version_check', 'an edit without a version is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_role_persona_actions (role_id, persona_id, action, member_id, note, lock_version_after)
  values ('$q$ || pg_temp.tid(100) || $q$', '$q$ || pg_temp.k('b1') || $q$', 'deleted', '$q$ || pg_temp.tid(11) || $q$', null, 50)$q$),
  'autonomous_sourcing_role_persona_actions_action_check', 'an unknown action is refused');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_role_persona_actions (role_id, persona_id, action, member_id, note, lock_version_after)
  select role_id, persona_id, 'released', member_id, null, lock_version_after
  from app.autonomous_sourcing_role_persona_actions limit 1$q$),
  'autonomous_sourcing_role_persona_actions_lock_key', 'two actions cannot share a lock version of one persona');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_role_persona_actions (role_id, persona_id, action, member_id, note, lock_version_after)
  values ('$q$ || pg_temp.tid(300) || $q$', '$q$ || pg_temp.k('b1') || $q$', 'released', '$q$ || pg_temp.tid(11) || $q$', null, 50)$q$),
  'autonomous_sourcing_role_persona_actions_persona_fkey', 'an action names the persona''s own Role');

-- ---------------------------------------------------------------------------
-- Scope and the runtime roles
-- ---------------------------------------------------------------------------

select pg_temp.mark();
select is(pg_temp.ch('retire', 11, 3, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 130, 'Wrong Role'), 'persona_not_found:-:-:-:false',
  'Role 3''s door never reaches a persona of Role 1');
select is(pg_temp.ed(11, 3, pg_temp.k('a1'), pg_temp.lk(pg_temp.k('a1')), 'Wrong Role', pg_temp.spec(array[2001]), 131),
  'persona_not_found:-:-:false', 'nor does its edit');
select is(pg_temp.ch('retire', 11, 1, pg_temp.k('x3'), 1, 132, 'Wrong Role'), 'persona_not_found:-:-:-:false',
  'and Role 1''s door never reaches a persona of Role 3');
select ok(pg_temp.same(), 'nothing changed');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.ctx(11, 3) -> 'context' -> 'personas') as entry (value)), 1,
  'Role 3''s context lists only its own persona');
select is(pg_temp.q($q$select held_by_member_id is null || ':' || lock_version::text from app.autonomous_sourcing_role_personas
  where id = '$q$ || pg_temp.k('x3') || $q$'$q$), 'true:1', 'and that persona was never touched');

set local role provena_worker;
select throws_ok($q$select * from private.edit_autonomous_sourcing_role_persona(null, null, null, null, null, null, null, null, null, null)$q$,
  '42501', null, 'the worker cannot run the edit door');
select throws_ok($q$select * from private.retire_autonomous_sourcing_role_persona(null, null, null, null, null, null, null, null)$q$,
  '42501', null, 'nor the retire door');
select throws_ok($q$select * from private.load_autonomous_sourcing_role_persona_edit_context(null, null, null)$q$,
  '42501', null, 'nor the read door');
reset role;
set local role provena_web;
select throws_ok($q$select * from private.change_autonomous_sourcing_role_persona('retire', null, null, null, null, null, null, null, null)$q$,
  '42501', null, 'web cannot run the helper');
select throws_ok($q$select * from private.complete_autonomous_sourcing_persona_run(null, null, null, null, null, null)$q$,
  '42501', null, 'nor the writer''s completion');
reset role;

select * from finish();
rollback;
