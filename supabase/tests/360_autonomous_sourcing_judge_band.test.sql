-- PRO-671. The judge reads each person against the seniority band of the Role Brain version the cycle
-- pinned. The judgements gain a level and a fit with named checks, the verdict rule holds a person below
-- or above the band at no, four new doors wrap the ones a deployed build calls, and the old doors keep
-- writing nulls. The begin door returns the band of the pinned version and never that of a newer one, a
-- version with no band is a null band, and the settle door refuses every row it should and writes nothing
-- when it does. A deferred constraint trigger holds that a judged row has a fit exactly when its version has
-- a band, whichever door wrote it, so the old settle door cannot commit a judgement for a cycle whose version
-- has a band. This file never commits, so a deferred check would never run: the helpers that test it make it
-- immediate, which runs it over the same row state a commit would see. The review queue's and the replay's
-- doors are exercised where their fixtures live, in suites 318 and 355; this suite holds their shape and
-- grants.
begin;
select plan(137);

create temporary table band_doors (signature text primary key, runtime_role text) on commit drop;
insert into band_doors (signature, runtime_role) values
  ('private.begin_autonomous_sourcing_judgement_batch_v3(uuid, uuid, uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_judgement_batch_v4(uuid, uuid, uuid)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_judgement_batch(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid, uuid, uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_review_queue_v3(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_review_queue_v4(uuid, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_judgement_is_bounded(jsonb, jsonb, text, text)', null),
  ('private.autonomous_sourcing_judgement_is_bounded(jsonb, jsonb, text, text, text)', null),
  ('private.assert_autonomous_sourcing_judgement_band_fit()', null);
grant select on band_doors to public;

-- ---------------------------------------------------------------------------
-- Shape: columns, checks, doors, grants.
-- ---------------------------------------------------------------------------

select has_column('app', 'autonomous_sourcing_judgements', 'seniority_level',
  'the judgements have a seniority level');
select has_column('app', 'autonomous_sourcing_judgements', 'seniority_fit',
  'and a seniority fit');
select col_type_is('app', 'autonomous_sourcing_judgements', 'seniority_level', 'text',
  'the level is text');
select col_type_is('app', 'autonomous_sourcing_judgements', 'seniority_fit', 'text',
  'and so is the fit');
select col_is_null('app', 'autonomous_sourcing_judgements', 'seniority_level',
  'the level is null on a row that has none');
select col_is_null('app', 'autonomous_sourcing_judgements', 'seniority_fit',
  'and so is the fit, which keeps every old row valid');
select col_hasnt_default('app', 'autonomous_sourcing_judgements', 'seniority_level',
  'the level has no default');
select col_hasnt_default('app', 'autonomous_sourcing_judgements', 'seniority_fit',
  'and the fit has none');

select has_function('private', 'begin_autonomous_sourcing_judgement_batch_v4',
  array['uuid', 'uuid', 'uuid'], 'the band judgement begin door exists');
select has_function('private', 'settle_autonomous_sourcing_judgement_batch_v2',
  array['uuid', 'uuid', 'uuid', 'text', 'jsonb', 'text', 'integer', 'integer', 'bigint', 'text'],
  'the level and fit settle door exists');
select has_function('private', 'begin_autonomous_sourcing_judge_replay_batch_v2',
  array['uuid', 'uuid', 'uuid'], 'the band replay begin door exists');
select has_function('private', 'load_autonomous_sourcing_review_queue_v4',
  array['uuid', 'uuid', 'uuid'], 'the level and fit review queue read exists');
select has_function('private', 'autonomous_sourcing_judgement_is_bounded',
  array['jsonb', 'jsonb', 'text', 'text', 'text'], 'the verdict rules take the fit');
select has_function('private', 'autonomous_sourcing_judgement_is_bounded',
  array['jsonb', 'jsonb', 'text', 'text'], 'and the four-argument rules remain');

select is((select pg_catalog.count(*)::integer
  from band_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the three worker doors run only as the worker, the queue read only as the web runtime, the old doors as before and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc
  where proc.oid in (
      'private.begin_autonomous_sourcing_judgement_batch_v4(uuid,uuid,uuid)'::pg_catalog.regprocedure,
      'private.settle_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)'::pg_catalog.regprocedure,
      'private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure,
      'private.load_autonomous_sourcing_review_queue_v4(uuid,uuid,uuid)'::pg_catalog.regprocedure)
    and proc.prosecdef
    and proc.proconfig @> array['search_path=""']),
  4, 'each new door is a security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc
  where proc.oid in (
      'private.begin_autonomous_sourcing_judgement_batch_v4(uuid,uuid,uuid)'::pg_catalog.regprocedure,
      'private.settle_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)'::pg_catalog.regprocedure,
      'private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure,
      'private.load_autonomous_sourcing_review_queue_v4(uuid,uuid,uuid)'::pg_catalog.regprocedure,
      'private.autonomous_sourcing_judgement_is_bounded(jsonb,jsonb,text,text,text)'::pg_catalog.regprocedure,
      'private.assert_autonomous_sourcing_judgement_band_fit()'::pg_catalog.regprocedure)
    and pg_catalog.obj_description(proc.oid, 'pg_proc') like '%PRO-671.%'),
  6, 'each new function has a comment that names the ticket');
select ok((select proc.prosecdef and proc.proconfig @> array['search_path=""']
  from pg_catalog.pg_proc as proc
  where proc.oid = 'private.assert_autonomous_sourcing_judgement_band_fit()'::pg_catalog.regprocedure),
  'the band fit trigger function is a security definer with an empty search path');
select is(pg_catalog.pg_get_function_result(
    'private.begin_autonomous_sourcing_judgement_batch_v4(uuid,uuid,uuid)'::pg_catalog.regprocedure),
  pg_catalog.left(pg_catalog.pg_get_function_result(
      'private.begin_autonomous_sourcing_judgement_batch_v3(uuid,uuid,uuid)'::pg_catalog.regprocedure),
    -1) || ', seniority_band_json jsonb)',
  'the judgement begin door returns every column of the version-3 door, in its order, and then the band');
select is(pg_catalog.pg_get_function_result(
    'private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure),
  pg_catalog.left(pg_catalog.pg_get_function_result(
      'private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)'::pg_catalog.regprocedure),
    -1) || ', seniority_band_json jsonb)',
  'the replay begin door returns every column of the first door, in its order, and then the band');
select is(pg_catalog.pg_get_function_result(
    'private.settle_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)'::pg_catalog.regprocedure),
  pg_catalog.pg_get_function_result(
    'private.settle_autonomous_sourcing_judgement_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)'::pg_catalog.regprocedure),
  'the level and fit settle door answers exactly what the old settle door answers');
select is(pg_catalog.pg_get_function_result(
    'private.load_autonomous_sourcing_review_queue_v4(uuid,uuid,uuid)'::pg_catalog.regprocedure),
  pg_catalog.pg_get_function_result(
    'private.load_autonomous_sourcing_review_queue_v3(uuid,uuid,uuid)'::pg_catalog.regprocedure),
  'the queue read returns the same four columns, the cards carrying the new key');

select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
    and constraint_row.convalidated
    and constraint_row.conname in (
      'autonomous_sourcing_judgements_seniority_level_check',
      'autonomous_sourcing_judgements_seniority_fit_check',
      'autonomous_sourcing_judgements_seniority_judged_check',
      'autonomous_sourcing_judgements_seniority_placed_check',
      'autonomous_sourcing_judgements_bounded_check')),
  5, 'the four seniority checks and the bounded check exist and are validated');
select ok((select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%seniority_fit%'
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
    and constraint_row.conname = 'autonomous_sourcing_judgements_bounded_check'),
  'the bounded check passes the fit');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of the judgements was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
    and trigger_row.tgname = 'autonomous_sourcing_judgements_band_fit_check'
    and trigger_row.tgfoid = 'private.assert_autonomous_sourcing_judgement_band_fit()'::pg_catalog.regprocedure
    and trigger_row.tgconstraint <> 0
    and trigger_row.tgdeferrable
    and trigger_row.tginitdeferred
    and trigger_row.tgenabled = 'O'
    and trigger_row.tgtype & 1 = 1
    and trigger_row.tgtype & 2 = 0
    and trigger_row.tgtype & 4 = 4
    and trigger_row.tgtype & 16 = 16),
  1, 'the band fit check is an enabled deferred constraint trigger on each insert and update of a judgement');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_judgements', privilege.privilege_name)),
  0, 'the runtimes still hold no privilege on the judgements');

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261127071815'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor because the change is additive');

-- Fixtures: ids 360xxxx. Auth users 1-2, Members 11-12, Companies 21-22, Company
-- Brains 41-42, policy 91 and a Role n has id 360nn00.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036001'),
  ('00000000-0000-4000-8000-000000036002');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000360' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
-- when it would have succeeded, else the violated constraint or the SQLSTATE. The band fit
-- check is deferred, so it runs here as the statement ends, which is what a commit would do.
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    set constraints app.autonomous_sourcing_judgements_band_fit_check immediate;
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

select ok(pg_temp.q($q$select (exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261120034822'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null))::text$q$)::boolean,
  'the revision row keeps the ledger floor because the change is additive');

create function pg_temp.rd(p_first text, p_second text default null) returns jsonb
language sql as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'stableKey', 'must_have:' || reading.position::text,
    'modelReading', reading.value, 'reading', reading.value,
    'evidence', case when reading.value = 'cant_tell' then null else 'Staff Engineer' end)
    order by reading.position)
  from (values (1, p_first), (2, p_second)) as reading(position, value)
  where reading.value is not null
$function$;
grant execute on function pg_temp.rd(text, text) to public;

-- Fixtures: Companies, Members, a Role with an approved Role Brain and a newer draft.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036001',
   'judge-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000036002',
   'judge-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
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
  (pg_temp.tid(21), 'Judge Alpha', 'judge-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Judge Other', 'judge-other', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'judge-fixture', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'judge-fixture-22', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);
-- Two companies a cycle and five profiles a company: a cycle plans at most ten results.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 5, 2);

-- A Role whose approved Role Brain (version 1) holds two must-haves and an
-- anti-pattern, beside a newer draft (version 2) that adds a third must-have.
create function pg_temp.mk_role(p_n integer, p_company integer default 21)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_catalog.gen_random_uuid();
  draft_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Judge Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'judge-v1-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb),
    (draft_id, new_brain_id, 2, 'human_edit', 1, 'judge-v2-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'must_have:2', 'must_have', 'Has led a team of engineers', 1, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'anti_pattern:1', 'anti_pattern', 'Hops jobs every year', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'nice_to_have:1', 'nice_to_have', 'Knows Rust', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target_background:1', 'target_background', 'Large card processors', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'seniority:1', 'seniority', 'Staff level', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'location_rule:1', 'location_rule', 'London or remote in the UK', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'salary_band:1', 'salary_band', 'SALARYSECRET 200k', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'selling_point:1', 'selling_point', 'SELLINGSECRET remote first', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target:2', 'target_company', 'Borealis Bank', 1, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'must_have:1', 'must_have', 'NEWERDRAFT one', 0, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'must_have:2', 'must_have', 'NEWERDRAFT two', 1, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'must_have:3', 'must_have', 'NEWERDRAFT three', 2, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id,
    latest_approved_version_id = approved_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer) to public;
select pg_temp.mk_role(n) from pg_catalog.generate_series(1, 6) as role_number(n);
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
create function pg_temp.mk_cycle(p_role integer, p_status text default 'searching')
returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000036001', pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(requested.cycle_id);
  perform 1 from private.release_autonomous_sourcing_cycle(requested.cycle_id,
    claimed.claim_token);
  set local role provena_migrator;
  -- A newer draft appears after the cycle pinned the approved version.
  update app.role_brains as brain_update set current_version_id = (
    select version_row.id from app.role_brain_versions as version_row
    where version_row.role_brain_id = brain_update.id and version_row.version_number = 2)
  where brain_update.role_id = pg_temp.tid(p_role * 100);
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
    searches_planned_at = pg_catalog.now(), status = p_status
  where id = requested.cycle_id;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
grant execute on function pg_temp.mk_cycle(integer, text) to public;

create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.completed_at is not null, cycle_row.cycle_number desc
    limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
grant execute on function pg_temp.cyc(integer) to public;

-- A person, a profile snapshot and an awaiting result for a cycle. The profile text
-- is p_length characters, so a test can cut batches by length. The full name must
-- never reach the judge.
create function pg_temp.mk_result(p_cycle uuid, p_label text, p_length integer default 100,
  p_status text default 'awaiting_judgement', p_first_cycle uuid default null,
  p_age_days integer default 0) returns uuid language plpgsql as $function$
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
      'profileText', pg_catalog.left(pg_catalog.repeat('Led card payment systems. ', 2000),
        p_length)),
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status, created_at)
  values (result_id, cycle_row.role_id, person_id, snapshot_id,
    coalesce(p_first_cycle, p_cycle), search_row.id, search_row.target_company_id, p_status,
    pg_catalog.now() - pg_catalog.make_interval(days => p_age_days));
  execute pg_catalog.format('set local role %I', caller);
  return result_id;
end
$function$;
grant execute on function pg_temp.mk_result(uuid, text, integer, text, uuid, integer) to public;

-- A completed cycle with a cost, so a Role has spend this month or an earlier one.
create function pg_temp.seed_cycle(p_role integer, p_number integer, p_cost bigint,
  p_created_at timestamptz) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_cycle_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_catalog.gen_random_uuid(), 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, cost_micro_usd,
    completed_at, created_at)
  select new_cycle_id, pg_temp.tid(p_role * 100), p_number, 'completed', 'manual',
    'a5000000-0000-4000-8000-000000000001', brain_row.latest_approved_version_id,
    new_job_id, p_cost, p_created_at, p_created_at
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  execute pg_catalog.format('set local role %I', caller);
  return new_cycle_id;
end
$function$;
grant execute on function pg_temp.seed_cycle(integer, integer, bigint, timestamptz) to public;


create function pg_temp.cstate(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.status || ':'
    || coalesce(cycle_row.stop_reason, '-') || ':' || cycle_row.cost_micro_usd::text
    || ':' || cycle_row.judged_count::text || ':' || cycle_row.queued_count::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, p_cycle))
$function$;
create function pg_temp.bstate(p_batch uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select batch_row.status || ':'
    || batch_row.attempt_count::text || ':' || batch_row.cost_micro_usd::text || ':'
    || coalesce(batch_row.failure_reason, '-')
    from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L$q$,
    p_batch))
$function$;
create function pg_temp.rstate(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result_row.status
    from app.autonomous_sourcing_results as result_row where result_row.id = %L$q$, p_result))
$function$;
create function pg_temp.lapse(p_cycle uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
    pg_catalog.now() - interval '1 second' where id = (select job_run_id
    from app.autonomous_sourcing_cycles where id = %L)$q$, p_cycle))
$function$;
-- The batches of a cycle in index order, and a member of a batch by position.
create function pg_temp.bat(p_cycle uuid, p_index integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select batch_row.id::text
    from app.autonomous_sourcing_judgement_batches as batch_row
    where batch_row.cycle_id = %L and batch_row.batch_index = %s$q$, p_cycle, p_index))::uuid
$function$;
create function pg_temp.mem(p_batch uuid, p_position integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select batch_row.result_ids[%s]::text
    from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L$q$,
    p_position, p_batch))::uuid
$function$;
grant execute on function pg_temp.cstate(uuid), pg_temp.bstate(uuid), pg_temp.rstate(uuid),
  pg_temp.lapse(uuid), pg_temp.bat(uuid, integer), pg_temp.mem(uuid, integer) to public;

-- The doors, as the worker calls them. Each remembers what it was given.
create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on cycle_tokens to public;
create temporary table begun (batch_id uuid primary key, batch_token uuid, run_id uuid,
  attempt integer, rows_json jsonb, brain_json jsonb, projection integer, model text,
  effort text, prompt_id uuid) on commit drop;
grant all on begun to public;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
create function pg_temp.pin(p_cycle uuid) returns text language sql as $function$
  select pinned.outcome || ':' || coalesce(pinned.prompt_version_id::text, '-')
  from private.pin_autonomous_sourcing_judgement_prompt(p_cycle) as pinned
$function$;
create function pg_temp.jclaim(p_cycle uuid) returns text language plpgsql as $function$
declare claimed record;
begin
  select * into claimed from private.claim_autonomous_sourcing_judgement_stage(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  return claimed.outcome || ':' || coalesce(pg_catalog.jsonb_array_length(claimed.pending_json)::text, '-');
end
$function$;
create function pg_temp.jbegin(p_cycle uuid, p_batch uuid, p_token uuid default null)
returns text language plpgsql as $function$
declare opened record;
begin
  select * into opened from private.begin_autonomous_sourcing_judgement_batch(
    p_cycle, coalesce(p_token, pg_temp.tok(p_cycle)), p_batch);
  if opened.outcome = 'admitted' then
    insert into pg_temp.begun (batch_id, batch_token, run_id, attempt, rows_json, brain_json,
      projection, model, effort, prompt_id)
    values (p_batch, opened.batch_claim_token, opened.ai_run_id, opened.attempt_number,
      opened.rows_json, opened.role_brain_json, opened.projection_version, opened.model,
      opened.reasoning_effort, opened.prompt_version_id)
    on conflict (batch_id) do update set batch_token = excluded.batch_token,
      run_id = excluded.run_id, attempt = excluded.attempt, rows_json = excluded.rows_json,
      brain_json = excluded.brain_json;
  end if;
  return opened.outcome;
end
$function$;
create function pg_temp.cclaim(p_cycle uuid) returns text language plpgsql as $function$
declare claimed record;
begin
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  return claimed.outcome;
end
$function$;
create function pg_temp.jrel(p_cycle uuid) returns text language sql as $function$
  select released.outcome from private.release_autonomous_sourcing_cycle(p_cycle,
    pg_temp.tok(p_cycle)) as released
$function$;
grant execute on function pg_temp.tok(uuid), pg_temp.pin(uuid), pg_temp.jclaim(uuid),
  pg_temp.jbegin(uuid, uuid, uuid), pg_temp.jrel(uuid), pg_temp.cclaim(uuid) to public;

-- Rows for the settle door.
create function pg_temp.jr(p_result uuid, p_verdict text default 'strong',
  p_model text default null, p_readings jsonb default null, p_hits jsonb default '[]'::jsonb,
  p_reason text default 'Leads payments engineering.') returns jsonb language sql
as $function$
  select pg_catalog.jsonb_build_object('resultId', p_result, 'status', 'judged',
    'modelVerdict', coalesce(p_model, p_verdict), 'verdict', p_verdict,
    'mustHaveReadings', coalesce(p_readings, pg_temp.rd('met', 'met')),
    'antiPatternHits', p_hits, 'reason', p_reason, 'invalidReason', null)
$function$;
create function pg_temp.jinv(p_result uuid, p_reason text default 'output_invalid')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('resultId', p_result, 'status', 'invalid',
    'modelVerdict', null, 'verdict', null, 'mustHaveReadings', null, 'antiPatternHits', null,
    'reason', null, 'invalidReason', p_reason)
$function$;
create function pg_temp.jset(p_batch uuid, p_outcome text, p_rows jsonb,
  p_code text default null, p_cost bigint default 50000, p_status text default 'calculated',
  p_token uuid default null, p_run uuid default null) returns text language plpgsql
as $function$
declare settled record;
begin
  select * into settled from private.settle_autonomous_sourcing_judgement_batch(p_batch,
    coalesce(p_token, (select begun.batch_token from pg_temp.begun where begun.batch_id = p_batch)),
    coalesce(p_run, (select begun.run_id from pg_temp.begun where begun.batch_id = p_batch)),
    p_outcome, p_rows, p_code, 1000, 2000, p_cost, p_status);
  return settled.outcome || ':' || coalesce(settled.judged_count::text, '-') || ':'
    || coalesce(settled.queued_count::text, '-') || ':' || coalesce(settled.hidden_count::text, '-')
    || ':' || coalesce(settled.invalid_count::text, '-') || ':'
    || coalesce(settled.not_judged_count::text, '-') || ':' || coalesce(settled.batch_status, '-');
end
$function$;
grant execute on function pg_temp.jr(uuid, text, text, jsonb, jsonb, text),
  pg_temp.jinv(uuid, text),
  pg_temp.jset(uuid, text, jsonb, text, bigint, text, uuid, uuid) to public;
create function pg_temp.runs(p_capability text default 'autonomous_sourcing_judgement')
returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.ai_runs where capability = %L',
    p_capability))::bigint
$function$;
grant execute on function pg_temp.runs(text) to public;


-- ---------------------------------------------------------------------------
-- The verdict rules with the fit.
-- ---------------------------------------------------------------------------

create function pg_temp.bounded5(p_readings jsonb, p_hits jsonb, p_model text, p_final text,
  p_fit text) returns text language plpgsql as $function$
declare caller text := current_user; found_value boolean;
begin
  set local role provena_migrator;
  found_value := private.autonomous_sourcing_judgement_is_bounded(
    p_readings, p_hits, p_model, p_final, p_fit);
  execute pg_catalog.format('set local role %I', caller);
  return found_value::text;
end
$function$;
create function pg_temp.bounded4(p_readings jsonb, p_hits jsonb, p_model text, p_final text)
returns text language plpgsql as $function$
declare caller text := current_user; found_value boolean;
begin
  set local role provena_migrator;
  found_value := private.autonomous_sourcing_judgement_is_bounded(
    p_readings, p_hits, p_model, p_final);
  execute pg_catalog.format('set local role %I', caller);
  return found_value::text;
end
$function$;
grant execute on function pg_temp.bounded5(jsonb, jsonb, text, text, text),
  pg_temp.bounded4(jsonb, jsonb, text, text) to public;

select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'no', 'above'), 'true',
  'a no for a person above the band is allowed even with every must-have met');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'no', 'below'), 'true',
  'and so is a no for a person below it');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong', 'above'), 'false',
  'strong for a person above the band is refused');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong', 'below'), 'false',
  'and so is strong for a person below it');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'maybe', 'above'), 'false',
  'maybe for a person above the band is refused');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'maybe', 'maybe', 'below'), 'false',
  'and so is maybe for a person below it');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'no', 'no', 'above'), 'true',
  'a model no stays a no above the band');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong', 'within'), 'true',
  'strong inside the band is allowed');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong', 'unknown'), 'true',
  'strong for a person the title and dates could not place is allowed');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong', null), 'true',
  'strong with no fit, a version with no band, is allowed');
select is(pg_temp.bounded5(pg_temp.rd('met', 'cant_tell'), '[]'::jsonb, 'strong', 'strong', 'within'),
  'false', 'the other rules still hold with a fit inside the band');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'maybe', 'unknown'), 'true',
  'a lowered verdict is allowed with an unknown fit');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'no', 'near'), 'false',
  'a fit outside the closed set is refused');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'no', ''), 'false',
  'and so is an empty one');
select is(pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'maybe', 'strong', 'above'), 'false',
  'a final verdict above the model''s is refused whatever the fit');
select is(pg_temp.bounded4(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong'),
  pg_temp.bounded5(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong', null),
  'the four-argument rules are the five-argument rules with no fit');
select is(pg_temp.bounded4(pg_temp.rd('met', 'not_met'), '[]'::jsonb, 'maybe', 'maybe'),
  pg_temp.bounded5(pg_temp.rd('met', 'not_met'), '[]'::jsonb, 'maybe', 'maybe', null),
  'and refuse what they refuse');

-- ---------------------------------------------------------------------------
-- The table checks. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

select pg_temp.mk_cycle(1);
select pg_temp.mk_result(pg_temp.cyc(1), 'check-1');
select pg_temp.mk_result(pg_temp.cyc(1), 'check-2');
select pg_temp.mk_result(pg_temp.cyc(1), 'check-3');
select pg_temp.mk_result(pg_temp.cyc(1), 'check-4');
set local role provena_worker;
select is(pg_temp.pin(pg_temp.cyc(1)), 'pinned:a7000000-0000-4000-8000-000000000001',
  'the first cycle pins the active judge prompt');
select is(pg_temp.jclaim(pg_temp.cyc(1)), 'claimed:1', 'and plans one batch of its four results');
reset role;

-- Cycle 5 pinned a version with no band, as a cycle that opened before the band existed did.
select pg_temp.mk_cycle(5);
select pg_temp.mk_result(pg_temp.cyc(5), 'plain-1');
select pg_temp.mk_result(pg_temp.cyc(5), 'plain-2');
set local role provena_migrator;
alter table app.role_brain_versions disable trigger role_brain_versions_immutable;
update app.role_brain_versions set seniority_band_json = null
where id = (select cycle_row.role_brain_version_id from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = pg_temp.cyc(5));
alter table app.role_brain_versions enable trigger role_brain_versions_immutable;
reset role;
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(5));
select is(pg_temp.jclaim(pg_temp.cyc(5)), 'claimed:1', 'the band-less cycle plans one batch of its two results');
reset role;

-- The insert of one judgement of a cycle's first result, as text, so a test can follow it with an update.
create function pg_temp.sins_sql(p_status text, p_verdict text, p_model text, p_level text,
  p_fit text, p_readings text, p_cycle integer) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.autonomous_sourcing_judgements (
      role_id, result_id, cycle_id, batch_id, attempt, status, verdict, model_verdict,
      must_have_readings_json, anti_patterns_json, reason, prompt_version_id,
      role_brain_version_id, profile_snapshot_id, projection_version, invalid_reason,
      seniority_level, seniority_fit)
    select cycle_row.role_id, batch_row.result_ids[1], cycle_row.id, batch_row.id, 1, %L, %L, %L,
      case when %L = 'judged' then %L::jsonb end, case when %L = 'judged' then '[]'::jsonb end,
      case when %L = 'judged' then 'Fits.' end, cycle_row.judgement_prompt_version_id,
      cycle_row.role_brain_version_id, result_row.profile_snapshot_id, 1,
      case when %L = 'invalid' then 'output_invalid' end, %L, %L
    from app.autonomous_sourcing_cycles as cycle_row
    join app.autonomous_sourcing_judgement_batches as batch_row on batch_row.cycle_id = cycle_row.id
    join app.autonomous_sourcing_results as result_row on result_row.id = batch_row.result_ids[1]
    where cycle_row.id = %L$q$, p_status, p_verdict, p_model, p_status,
    coalesce(p_readings, pg_temp.rd('met', 'met')::text), p_status, p_status, p_status,
    p_level, p_fit, pg_temp.cyc(p_cycle))
$function$;
-- One insert, undone, and what stopped it.
create function pg_temp.sins(p_status text, p_verdict text, p_model text, p_level text, p_fit text,
  p_cycle integer default 1) returns text language sql as $function$
  select pg_temp.trap(pg_temp.sins_sql(p_status, p_verdict, p_model, p_level, p_fit, null, p_cycle))
$function$;
-- An insert followed by statements in the same transaction, undone, and what stopped it.
create function pg_temp.sins_then(p_fit text, p_then text, p_cycle integer default 1)
returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format('do $d$ begin %s; %s; end $d$',
    pg_temp.sins_sql('judged', 'no', 'strong', null, p_fit, null, p_cycle), p_then))
$function$;
grant execute on function pg_temp.sins_sql(text, text, text, text, text, text, integer),
  pg_temp.sins(text, text, text, text, text, integer),
  pg_temp.sins_then(text, text, integer) to public;

select is(pg_temp.sins('judged', 'strong', 'strong', null, null, 5), 'ok',
  'a judged row with no level and no fit, as every old row is, is stored for a version with no band');
select is(pg_temp.sins('judged', 'strong', 'strong', null, null),
  'autonomous_sourcing_judgements_band_fit_check',
  'but not for a version with a band: it would commit a verdict the band never capped');
select is(pg_temp.sins('judged', 'no', 'strong', null, null),
  'autonomous_sourcing_judgements_band_fit_check',
  'whatever the verdict, for a no was not read against the band either');
select is(pg_temp.sins('judged', 'no', 'strong', null, 'within', 5),
  'autonomous_sourcing_judgements_band_fit_check',
  'and a fit for a version with no band names a band that did not exist');
select is(pg_temp.sins('judged', 'maybe', 'strong', null, 'unknown', 5),
  'autonomous_sourcing_judgements_band_fit_check', 'an unknown fit is a fit and is refused there too');
select is(pg_temp.sins('invalid', null, null, null, null), 'ok',
  'an invalid row on a version with a band carries no fit and is stored');
select is(pg_temp.sins('invalid', null, null, null, null, 5), 'ok', 'and on a version with none');
select is(pg_temp.sins_then(null, $u$update app.autonomous_sourcing_judgements
  set seniority_fit = 'within' where cycle_id = pg_temp.cyc(1)$u$), 'ok',
  'a row inserted with no fit and given one later in the transaction, as the new settle door does, is stored');
select is(pg_temp.sins_then('within', $u$update app.autonomous_sourcing_judgements
  set seniority_fit = null where cycle_id = pg_temp.cyc(1)$u$),
  'autonomous_sourcing_judgements_band_fit_check', 'a fit taken away later in the transaction is refused');
select is(pg_temp.sins_then(null, $u$update app.autonomous_sourcing_judgements
  set seniority_fit = 'within' where cycle_id = pg_temp.cyc(5)$u$, 5),
  'autonomous_sourcing_judgements_band_fit_check', 'and a fit given to a row of a version with no band is refused');
select is(pg_temp.trap(pg_catalog.format($q$do $d$ begin
    alter table app.autonomous_sourcing_judgements disable trigger autonomous_sourcing_judgements_band_fit_check;
    %s;
    alter table app.autonomous_sourcing_judgements enable trigger autonomous_sourcing_judgements_band_fit_check;
    update app.autonomous_sourcing_judgements set reason = '[redacted]' where cycle_id = pg_temp.cyc(1);
  end $d$$q$, pg_temp.sins_sql('judged', 'strong', 'strong', null, null, null, 1))), 'ok',
  'an older judgement with no fit on a version with a band is left alone by an update that touches none of the columns the check reads, as a redaction does');
select is(pg_temp.sins('judged', 'no', 'strong', 'lead', 'above'), 'ok',
  'a no above the band is stored with its level');
select is(pg_temp.sins('judged', 'no', 'maybe', null, 'below'), 'ok',
  'a no below the band decided by the work dates is stored with no level');
select is(pg_temp.sins('judged', 'strong', 'strong', 'senior', 'within'), 'ok',
  'strong inside the band is stored');
select is(pg_temp.sins('judged', 'maybe', 'strong', null, 'unknown'), 'ok',
  'a verdict for an unknown fit is stored');
select is(pg_temp.sins('judged', 'no', 'no', 'mid', 'within'), 'ok',
  'a no inside the band is stored: the band only lowers');
select is(pg_temp.sins('judged', 'strong', 'strong', 'lead', 'above'),
  'autonomous_sourcing_judgements_bounded_check', 'strong above the band is refused');
select is(pg_temp.sins('judged', 'maybe', 'maybe', null, 'below'),
  'autonomous_sourcing_judgements_bounded_check', 'maybe below the band is refused');
select is(pg_temp.sins('judged', 'strong', 'strong', 'staff', 'within'),
  'autonomous_sourcing_judgements_seniority_level_check', 'a level off the ladder is refused');
select is(pg_temp.sins('judged', 'strong', 'strong', '', 'within'),
  'autonomous_sourcing_judgements_seniority_level_check', 'and so is an empty one');
select is(pg_temp.sins('invalid', null, null, null, 'near'),
  'autonomous_sourcing_judgements_seniority_fit_check', 'a fit outside the four is refused');
select is(pg_temp.sins('judged', 'strong', 'strong', null, 'near'),
  'autonomous_sourcing_judgements_bounded_check',
  'and a judged row with one is refused by the verdict rules too');
select is(pg_temp.sins('judged', 'strong', 'strong', 'senior', null),
  'autonomous_sourcing_judgements_seniority_placed_check', 'a level with no fit to place it is refused');
select is(pg_temp.sins('judged', 'strong', 'strong', 'senior', 'unknown'),
  'autonomous_sourcing_judgements_seniority_placed_check', 'and so is a level with an unknown fit');
select is(pg_temp.sins('invalid', null, null, null, 'within'),
  'autonomous_sourcing_judgements_seniority_judged_check', 'an invalid answer carries no fit');
select is(pg_temp.sins('invalid', null, null, 'senior', null),
  'autonomous_sourcing_judgements_seniority_judged_check', 'and no level');
select is(pg_temp.sins('invalid', null, null, null, null), 'ok',
  'an invalid answer with neither is stored');

-- ---------------------------------------------------------------------------
-- The begin door: the band of the pinned version.
-- ---------------------------------------------------------------------------

create temporary table begun4 (batch_id uuid primary key, outcome text, band jsonb,
  band_is_null boolean, run_id uuid) on commit drop;
grant all on begun4 to public;
create function pg_temp.jbegin4(p_cycle uuid, p_batch uuid, p_token uuid default null)
returns text language plpgsql as $function$
declare opened record;
begin
  select * into opened from private.begin_autonomous_sourcing_judgement_batch_v4(
    p_cycle, coalesce(p_token, pg_temp.tok(p_cycle)), p_batch);
  delete from pg_temp.begun4 where batch_id = p_batch;
  insert into pg_temp.begun4 values (p_batch, opened.outcome, opened.seniority_band_json,
    opened.seniority_band_json is null, opened.ai_run_id);
  if opened.outcome = 'admitted' then
    insert into pg_temp.begun (batch_id, batch_token, run_id, attempt, rows_json, brain_json,
      projection, model, effort, prompt_id)
    values (p_batch, opened.batch_claim_token, opened.ai_run_id, opened.attempt_number,
      opened.rows_json, opened.role_brain_json, opened.projection_version, opened.model,
      opened.reasoning_effort, opened.prompt_version_id)
    on conflict (batch_id) do update set batch_token = excluded.batch_token,
      run_id = excluded.run_id, attempt = excluded.attempt, rows_json = excluded.rows_json,
      brain_json = excluded.brain_json;
  end if;
  return opened.outcome;
end
$function$;
grant execute on function pg_temp.jbegin4(uuid, uuid, uuid) to public;

-- A newer approved version carries another band after the cycle pinned the first.
set local role provena_migrator;
alter table app.role_brain_versions disable trigger role_brain_versions_immutable;
update app.role_brain_versions set seniority_band_json
  = '{"levelMax": "executive", "levelMin": "director", "yearsMax": 30, "yearsMin": 12}'::jsonb
where role_brain_id = (select brain_row.id from app.role_brains as brain_row
  where brain_row.role_id = pg_temp.tid(100)) and version_number = 2;
alter table app.role_brain_versions enable trigger role_brain_versions_immutable;
reset role;

set local role provena_worker;
select is(pg_temp.jbegin4(pg_temp.cyc(1), pg_temp.bat(pg_temp.cyc(1), 0), pg_catalog.gen_random_uuid()),
  'stale', 'a begin with another claim token is stale');
select is((select coalesce(band::text, '-') || ':' || (run_id is null)::text from begun4),
  '-:true', 'and carries no band and no run');
select is(pg_temp.jbegin4(pg_temp.cyc(1), pg_catalog.gen_random_uuid()), 'not_found',
  'a batch that does not exist is not found');
select is((select band_is_null::text from begun4 where outcome = 'not_found'), 'true',
  'and carries no band');
select is(pg_temp.jbegin4(pg_temp.cyc(1), pg_temp.bat(pg_temp.cyc(1), 0)), 'admitted',
  'the batch is admitted');
select is((select band from begun4 where batch_id = pg_temp.bat(pg_temp.cyc(1), 0)),
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
  'the band is the one of the version the cycle pinned');
select is(pg_temp.jbegin4(pg_temp.cyc(1), pg_temp.bat(pg_temp.cyc(1), 0)), 'busy',
  'a batch in flight answers busy, as the version-3 door does');
select is((select band_is_null::text from begun4 where outcome = 'busy'), 'true',
  'and carries no band');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select version_row.seniority_band_json ->> 'levelMin'
  from app.role_brain_versions as version_row
  join app.role_brains as brain_row on brain_row.id = version_row.role_brain_id
  where brain_row.role_id = %L and version_row.version_number = 2$q$, pg_temp.tid(100))),
  'director', 'the newer version does carry the other band, so the pin is what decided it');
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(1), 0)), 'claimed:1:0:-',
  'the admitted batch is claimed on its first attempt, as the version-3 door leaves it');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.capability
  from app.ai_runs as run_row where run_row.id = %L$q$,
  (select run_id from pg_temp.begun where batch_id = pg_temp.bat(pg_temp.cyc(1), 0)))),
  'processing:autonomous_sourcing_judgement', 'the door wrote the one processing AI run of the attempt');

-- ---------------------------------------------------------------------------
-- The settle door: level and fit on every row, and what it refuses.
-- ---------------------------------------------------------------------------

create function pg_temp.jr2(p_result uuid, p_verdict text default 'strong', p_model text default null,
  p_level text default null, p_fit text default null, p_readings jsonb default null)
returns jsonb language sql as $function$
  select pg_temp.jr(p_result, p_verdict, p_model, p_readings)
    || pg_catalog.jsonb_build_object('seniorityLevel', p_level, 'seniorityFit', p_fit)
$function$;
create function pg_temp.jinv2(p_result uuid, p_level text default null, p_fit text default null)
returns jsonb language sql as $function$
  select pg_temp.jinv(p_result)
    || pg_catalog.jsonb_build_object('seniorityLevel', p_level, 'seniorityFit', p_fit)
$function$;
create function pg_temp.jset2(p_batch uuid, p_outcome text, p_rows jsonb,
  p_code text default null, p_cost bigint default 50000, p_status text default 'calculated')
returns text language plpgsql as $function$
declare settled record;
begin
  select * into settled from private.settle_autonomous_sourcing_judgement_batch_v2(p_batch,
    (select begun.batch_token from pg_temp.begun where begun.batch_id = p_batch),
    (select begun.run_id from pg_temp.begun where begun.batch_id = p_batch),
    p_outcome, p_rows, p_code, 1000, 2000, p_cost, p_status);
  return settled.outcome || ':' || coalesce(settled.judged_count::text, '-') || ':'
    || coalesce(settled.queued_count::text, '-') || ':' || coalesce(settled.hidden_count::text, '-')
    || ':' || coalesce(settled.invalid_count::text, '-') || ':'
    || coalesce(settled.not_judged_count::text, '-') || ':' || coalesce(settled.batch_status, '-');
end
$function$;
grant execute on function pg_temp.jr2(uuid, text, text, text, text, jsonb),
  pg_temp.jinv2(uuid, text, text),
  pg_temp.jset2(uuid, text, jsonb, text, bigint, text) to public;
create function pg_temp.stored(p_cycle uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      coalesce(judgement_row.seniority_level, '-') || '/' || coalesce(judgement_row.seniority_fit, '-')
        || '/' || coalesce(judgement_row.verdict, '-'), ',' order by
        (coalesce(judgement_row.seniority_level, '-') || '/'
          || coalesce(judgement_row.seniority_fit, '-') || '/'
          || coalesce(judgement_row.verdict, '-')) collate "C")
    from app.autonomous_sourcing_judgements as judgement_row where judgement_row.cycle_id = %L$q$,
    p_cycle)), '-')
$function$;
grant execute on function pg_temp.stored(uuid) to public;
-- A settlement and then the commit-time band fit check, which this file never reaches because it never commits:
-- the check is made immediate to run it over the rows as the transaction leaves them. A settlement the check
-- refuses would not commit, so it is undone and reported as aborted with the constraint that stopped it, and
-- one it passes is kept. p_v2 chooses the new settle door over the old one.
create function pg_temp.settle_at_commit(p_batch uuid, p_rows jsonb, p_v2 boolean)
returns text language plpgsql as $function$
declare outcome text; violated text;
begin
  begin
    outcome := case when p_v2
      then pg_temp.jset2(p_batch, 'answered', p_rows)
      else pg_temp.jset(p_batch, 'answered', p_rows) end;
    set constraints app.autonomous_sourcing_judgements_band_fit_check immediate;
    set constraints app.autonomous_sourcing_judgements_band_fit_check deferred;
  exception when check_violation then
    get stacked diagnostics violated = constraint_name;
    return 'aborted:' || violated;
  end;
  return outcome;
end
$function$;
grant execute on function pg_temp.settle_at_commit(uuid, jsonb, boolean) to public;

set local role provena_worker;
-- Every refusal writes nothing and leaves the batch claimed.
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1)))),
  'invalid_request:-:-:-:-:-:-', 'a row of the old shape, with no level and no fit key, is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'strong', null, 'lead', 'above'))),
  'invalid_request:-:-:-:-:-:-', 'strong above the band is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'maybe', 'strong', null, 'below'))),
  'invalid_request:-:-:-:-:-:-', 'maybe below the band is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'strong', null, 'staff', 'within'))),
  'invalid_request:-:-:-:-:-:-', 'a level off the ladder is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'strong', null, 'senior', null))),
  'invalid_request:-:-:-:-:-:-', 'a level with no fit is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'strong', null, 'senior', 'unknown'))),
  'invalid_request:-:-:-:-:-:-', 'a level with an unknown fit is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'strong', null, null, 'near'))),
  'invalid_request:-:-:-:-:-:-', 'a fit outside the four is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1)))),
  'invalid_request:-:-:-:-:-:-',
  'no fit for a person of a cycle whose pinned version has a band is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jinv2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    null, 'within'))),
  'invalid_request:-:-:-:-:-:-', 'an invalid row that carries a fit is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'strong', null, null, 'within') || '{"seniorityYears": 9}'::jsonb)),
  'invalid_request:-:-:-:-:-:-', 'a row with a key beyond the two is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1),
    'strong', null, null, 'within'), 'not an object'::text)),
  'invalid_request:-:-:-:-:-:-', 'a row that is not an object is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered', null),
  'invalid_request:-:-:-:-:-:-', 'an answer with no rows is refused, as the old door refuses it');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered', '{}'::jsonb),
  'invalid_request:-:-:-:-:-:-', 'rows that are not a list are refused');
select is((select outcome from private.settle_autonomous_sourcing_judgement_batch_v2(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'answered', pg_catalog.jsonb_build_array(
      pg_temp.jr2(pg_catalog.gen_random_uuid(), 'strong', null, null, 'within')),
    null, 1, 1, 1, 'calculated')),
  'not_found', 'a batch that does not exist is not found, as the old door answers');
reset role;
select is(pg_temp.stored(pg_temp.cyc(1)), '-', 'no refusal wrote a judgement');
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(1), 0)), 'claimed:1:0:-',
  'and the batch is still claimed');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text
  from app.ai_runs as run_row where run_row.id = %L$q$,
  (select run_id from pg_temp.begun where batch_id = pg_temp.bat(pg_temp.cyc(1), 0)))),
  'processing', 'with its AI run still processing');

set local role provena_worker;
select is(pg_temp.settle_at_commit(pg_temp.bat(pg_temp.cyc(1), 0),
  pg_catalog.jsonb_build_array(
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1), 'no', 'strong', 'lead', 'above'),
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 2), 'strong', null, 'senior', 'within'),
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 3), 'maybe', 'strong', null, 'unknown'),
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 4), 'no', 'maybe', null, 'below')), true),
  'settled:4:2:2:0:0:persisted',
  'rows above, within, unknown and below the band settle, the two outside it are hidden, and the settlement passes the commit check');
reset role;
select is(pg_temp.stored(pg_temp.cyc(1)), '-/below/no,-/unknown/maybe,lead/above/no,senior/within/strong',
  'each judgement stores its level, its fit and its verdict');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(result_row.status, ','
    order by result_row.status) from app.autonomous_sourcing_results as result_row
  where result_row.id = any (select unnest(batch_row.result_ids) from
    app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = %L)$q$,
  pg_temp.cyc(1))), 'hidden,hidden,queued,queued',
  'the results of the two outside the band are hidden and the other two queued');
select is(pg_temp.cstate(pg_temp.cyc(1)), 'judging:-:50000:4:2',
  'the cycle counts four judged, two queued and the call''s cost');
set local role provena_worker;
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(1), 0), 'answered',
  pg_catalog.jsonb_build_array(
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(1), 0), 1), 'no', 'strong', 'director', 'above'))),
  'replayed:4:2:2:0:0:persisted', 'a settlement sent again is replayed');
reset role;
select is(pg_temp.stored(pg_temp.cyc(1)), '-/below/no,-/unknown/maybe,lead/above/no,senior/within/strong',
  'and changes no stored level or fit');

-- A deployed persona-band worker: the old doors, which write no fit. Its cycle pinned a version with a band, so
-- the settlement cannot commit: nothing is stored, the batch stays claimed until the lease lapses, and the new
-- worker judges it again.
select pg_temp.mk_cycle(2);
select pg_temp.mk_result(pg_temp.cyc(2), 'old-1');
select pg_temp.mk_result(pg_temp.cyc(2), 'old-2');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(2));
select is(pg_temp.jclaim(pg_temp.cyc(2)), 'claimed:1', 'the second cycle plans one batch');
select is(pg_temp.jbegin(pg_temp.cyc(2), pg_temp.bat(pg_temp.cyc(2), 0)), 'admitted',
  'a deployed worker is admitted by the old begin door');
select is(pg_temp.settle_at_commit(pg_temp.bat(pg_temp.cyc(2), 0), pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(2), 0), 1), 'strong'),
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(2), 0), 2), 'maybe', 'strong')), false),
  'aborted:autonomous_sourcing_judgements_band_fit_check',
  'the old settle door cannot commit judgements for a cycle whose pinned version has a band');
reset role;
select is(pg_temp.stored(pg_temp.cyc(2)), '-', 'it left no judgement');
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(2), 0)), 'claimed:1:0:-', 'the batch is still claimed on its first attempt');
select is(pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(2), 0), 1)) || ','
  || pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(2), 0), 2)),
  'awaiting_judgement,awaiting_judgement', 'its results still await judgement, neither queued nor hidden');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text
  from app.ai_runs as run_row where run_row.id = %L$q$,
  (select run_id from pg_temp.begun where batch_id = pg_temp.bat(pg_temp.cyc(2), 0)))),
  'processing', 'with its AI run still processing');
select is(pg_temp.cstate(pg_temp.cyc(2)), 'judging:-:0:0:0', 'and the cycle counts nothing judged');
select pg_temp.lapse(pg_temp.cyc(2));
set local role provena_worker;
select is(pg_temp.jclaim(pg_temp.cyc(2)), 'claimed:1', 'when the lease lapses the next claim offers the batch again');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(2), 0)), 'queued:1:200000:-',
  'the lost attempt is charged the reserve and the batch has an attempt left');
set local role provena_worker;
select is(pg_temp.jbegin4(pg_temp.cyc(2), pg_temp.bat(pg_temp.cyc(2), 0)), 'admitted',
  'the new worker is admitted for the second attempt');
select is(pg_temp.settle_at_commit(pg_temp.bat(pg_temp.cyc(2), 0), pg_catalog.jsonb_build_array(
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(2), 0), 1), 'strong', null, 'senior', 'within'),
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(2), 0), 2), 'maybe', 'strong', null, 'unknown')), true),
  'settled:2:2:0:0:0:persisted', 'and settles it through the new door, which commits');
reset role;
select is(pg_temp.stored(pg_temp.cyc(2)), '-/unknown/maybe,senior/within/strong',
  'storing each judgement with its fit');

-- The old doors on a cycle whose pinned version has no band: the settlement commits with no level and no fit.
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(5), pg_temp.bat(pg_temp.cyc(5), 0)), 'admitted',
  'a deployed worker is admitted for the band-less cycle');
select is(pg_temp.settle_at_commit(pg_temp.bat(pg_temp.cyc(5), 0), pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(5), 0), 1), 'strong'),
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(5), 0), 2), 'maybe', 'strong')), false),
  'settled:2:2:0:0:0:persisted',
  'and settles through the old door with rows of the old shape, which passes the commit check');
reset role;
select is(pg_temp.stored(pg_temp.cyc(5)), '-/-/maybe,-/-/strong',
  'which stores no level and no fit, and keeps the verdicts as the model gave them');

-- A cycle that opened before the band existed pins a version with none.
select pg_temp.mk_cycle(3);
select pg_temp.mk_result(pg_temp.cyc(3), 'bandless-1');
select pg_temp.mk_result(pg_temp.cyc(3), 'bandless-2');
set local role provena_migrator;
alter table app.role_brain_versions disable trigger role_brain_versions_immutable;
update app.role_brain_versions set seniority_band_json = null
where id = (select cycle_row.role_brain_version_id from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = pg_temp.cyc(3));
alter table app.role_brain_versions enable trigger role_brain_versions_immutable;
reset role;
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(3));
select is(pg_temp.jclaim(pg_temp.cyc(3)), 'claimed:1', 'the band-less cycle plans its batch');
select is(pg_temp.jbegin4(pg_temp.cyc(3), pg_temp.bat(pg_temp.cyc(3), 0)), 'admitted',
  'and is admitted, never refused for having no band');
select is((select band_is_null::text from begun4 where batch_id = pg_temp.bat(pg_temp.cyc(3), 0)),
  'true', 'the door answers a null band, so the worker caps nothing');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(3), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(3), 0), 1), 'strong', null, null, 'within'))),
  'invalid_request:-:-:-:-:-:-', 'a fit for a person of a cycle with no band is refused');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(3), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(3), 0), 1), 'strong', null, 'senior', null))),
  'invalid_request:-:-:-:-:-:-', 'and so is a level');
select is(pg_temp.settle_at_commit(pg_temp.bat(pg_temp.cyc(3), 0), pg_catalog.jsonb_build_array(
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(3), 0), 1), 'strong'),
    pg_temp.jr2(pg_temp.mem(pg_temp.bat(pg_temp.cyc(3), 0), 2), 'maybe', 'strong')), true),
  'settled:2:2:0:0:0:persisted',
  'rows with no level and no fit settle, the verdicts are as the model gave them, and the settlement passes the commit check');
reset role;
select is(pg_temp.stored(pg_temp.cyc(3)), '-/-/maybe,-/-/strong',
  'which stores no level and no fit');

-- A provider failure carries no rows, and passes through to the old door.
select pg_temp.mk_cycle(4);
select pg_temp.mk_result(pg_temp.cyc(4), 'failed-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(4));
select is(pg_temp.jclaim(pg_temp.cyc(4)), 'claimed:1', 'the fourth cycle plans its batch');
select is(pg_temp.jbegin4(pg_temp.cyc(4), pg_temp.bat(pg_temp.cyc(4), 0)), 'admitted', 'and admits it');
select is(pg_temp.jset2(pg_temp.bat(pg_temp.cyc(4), 0), 'provider_failed', null,
    'provider_rate_limited'),
  'settled:0:0:0:0:0:queued', 'a provider failure settles as the old door settles it');
reset role;
select is(pg_temp.stored(pg_temp.cyc(4)), '-', 'and writes no judgement');

select * from finish();
rollback;
