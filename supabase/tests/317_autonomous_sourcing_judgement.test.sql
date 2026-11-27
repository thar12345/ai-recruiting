-- PRO-635. The judge of the autonomous sourcing engine: the stored judgement obeys
-- the verdict rules in the table itself, the prompt is seeded inactive, the cycle
-- pins it before it spends anything, each batch is planned and saved before its one
-- paid call, admitted under both caps with a reserve and settled once, a crash
-- leaves a batch to be offered again with an attempt left, and the doors that end a
-- cycle know about batches in flight.
begin;
select plan(241);

create temporary table judgement_doors (signature text primary key, runtime_role text) on commit drop;
insert into judgement_doors (signature, runtime_role) values
  ('private.pin_autonomous_sourcing_judgement_prompt(uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_judgement_stage(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_judgement_batch(uuid, uuid, uuid)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_judgement_batch(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.release_autonomous_sourcing_cycle(uuid, uuid)', 'provena_worker'),
  ('private.finalize_autonomous_sourcing_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.autonomous_sourcing_judgement_reserve_micro_usd()', null),
  ('private.autonomous_sourcing_judgement_is_bounded(jsonb, jsonb, text, text)', null),
  ('private.plan_autonomous_sourcing_judgement_batches(uuid, integer, integer)', null),
  ('private.interrupt_autonomous_sourcing_judgement_batches(uuid)', null);
grant select on judgement_doors to public;

select has_function('private', 'pin_autonomous_sourcing_judgement_prompt',
  array['uuid'], 'the prompt gate exists');
select has_function('private', 'claim_autonomous_sourcing_judgement_stage',
  array['uuid'], 'the judge stage claim door exists');
select has_function('private', 'begin_autonomous_sourcing_judgement_batch',
  array['uuid', 'uuid', 'uuid'], 'the batch begin door exists');
select has_function('private', 'settle_autonomous_sourcing_judgement_batch',
  array['uuid', 'uuid', 'uuid', 'text', 'jsonb', 'text', 'integer', 'integer', 'bigint', 'text'],
  'the batch settle door exists');
select has_function('private', 'autonomous_sourcing_judgement_reserve_micro_usd',
  array[]::text[], 'the reserve helper exists');
select has_function('private', 'autonomous_sourcing_judgement_is_bounded',
  array['jsonb', 'jsonb', 'text', 'text'], 'the verdict rules helper exists');
select has_function('private', 'plan_autonomous_sourcing_judgement_batches',
  array['uuid', 'integer', 'integer'], 'the batch planner exists');
select has_function('private', 'interrupt_autonomous_sourcing_judgement_batches',
  array['uuid'], 'the batch interrupt helper exists');

-- PRO-671 holds the table check over the verdict with the seniority fit as well, and suite 360 tests the fit.
select ok((select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%seniority_fit%'
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
    and constraint_row.conname = 'autonomous_sourcing_judgements_bounded_check'),
  'the table''s verdict check passes the seniority fit, which is null for every judgement here');

select is((select pg_catalog.count(*)::integer
  from judgement_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the doors run only as the worker runtime and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  cross join (values ('app.autonomous_sourcing_judgement_batches'),
    ('app.autonomous_sourcing_judgements'), ('app.autonomous_sourcing_results'),
    ('app.autonomous_sourcing_cycles')) as relation(name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, relation.name, privilege.privilege_name)),
  0, 'the runtimes still hold no privilege on the batch, judgement, result and cycle tables');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (
      'app.autonomous_sourcing_judgement_batches'::pg_catalog.regclass,
      'app.autonomous_sourcing_judgements'::pg_catalog.regclass,
      'app.autonomous_sourcing_cycles'::pg_catalog.regclass)
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of the three tables was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  where relation.relnamespace = 'app'::pg_catalog.regnamespace
    and relation.relname like 'autonomous\_sourcing\_judgement%'
    and pg_catalog.char_length(relation.relname) >= 63),
  0, 'no relation name of the judgement tables was cut at 63 characters');

-- Fixtures: ids 317xxxx. Auth users 1-2, Members 11-12, Companies 21-22, Company
-- Brains 41-42, policy 91 and a Role n has id 317nn00.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000031701'),
  ('00000000-0000-4000-8000-000000031702');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000317' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;

select ok(pg_temp.q($q$select (exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261120034822'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null))::text$q$)::boolean,
  'the revision row keeps the ledger floor because the change is additive');

-- The helpers belong to the migration owner, which no runtime role is.
set local role provena_migrator;
select is(private.autonomous_sourcing_judgement_reserve_micro_usd(), 200000::bigint,
  'an attempt holds twenty cents against the caps');
reset role;

-- ---------------------------------------------------------------------------
-- The prompt row: one inactive version, hash-pinned.
-- ---------------------------------------------------------------------------

-- Migration 20261120105207 activates v1 (suite 321). This suite proves the gate
-- before that activation as well as after it, so it returns v1 to its seeded
-- lifecycle inside its own rolled-back transaction, as suite 135 rewinds the
-- classification prompt, and activates it again below.
select pg_temp.x($q$alter table app.ai_prompt_versions
  disable trigger ai_prompt_versions_immutable$q$);
select pg_temp.x($q$update app.ai_prompt_versions set activated_at = null
  where id = 'a7000000-0000-4000-8000-000000000001'$q$);
select pg_temp.x($q$alter table app.ai_prompt_versions
  enable trigger ai_prompt_versions_immutable$q$);

select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_prompt_versions
  where capability = 'autonomous_sourcing_judgement'$q$), '1',
  'there is exactly one judge prompt row');
select is(pg_temp.q($q$select id::text || ':' || version_number::text || ':' || provider || ':'
    || model_default || ':' || reasoning_effort || ':' || (activated_at is null)::text || ':'
    || (retired_at is null)::text
  from app.ai_prompt_versions where capability = 'autonomous_sourcing_judgement'$q$),
  'a7000000-0000-4000-8000-000000000001:1:openai:gpt-6-sol:medium:true:true',
  'the row is version 1 on gpt-6-sol at medium effort, inactive and not retired');
select is(pg_temp.q($q$select pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions where capability = 'autonomous_sourcing_judgement'$q$),
  '41d2884414384274a164db957afce0257ebfa096178dcb71057fde75005a58be',
  'the template is the reviewed one');
select is(pg_temp.q($q$select (schema_hash = pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex'))::text
  from app.ai_prompt_versions where capability = 'autonomous_sourcing_judgement'$q$),
  'true', 'the schema hash is the hash of the stored schema');
select is(pg_temp.trap($q$insert into app.ai_prompt_versions (capability, version_number,
    provider, model_default, prompt_template, output_schema_json, schema_hash,
    reasoning_effort)
  values ('autonomous_sourcing_judgement', 1, 'openai', 'gpt-6-sol', 'again',
    '{}'::jsonb, 'again', 'medium')$q$),
  'ai_prompt_versions_capability_version_key', 'a second version 1 is refused');
select is(pg_temp.q($q$select (prompt_template like '%untrusted quoted data%'
    and prompt_template like '%copied exactly%')::text from app.ai_prompt_versions
  where capability = 'autonomous_sourcing_judgement'$q$), 'true',
  'the template says the input is untrusted and the evidence is copied exactly');

-- ---------------------------------------------------------------------------
-- The verdict rules: the helper and the table check hold the same rules.
-- ---------------------------------------------------------------------------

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

create function pg_temp.bounded(p_readings jsonb, p_hits jsonb, p_model text, p_final text)
returns text language plpgsql as $function$
declare caller text := current_user; found_value boolean;
begin
  set local role provena_migrator;
  found_value := private.autonomous_sourcing_judgement_is_bounded(p_readings, p_hits, p_model, p_final);
  execute pg_catalog.format('set local role %I', caller);
  return found_value::text;
end
$function$;
grant execute on function pg_temp.bounded(jsonb, jsonb, text, text) to public;

select is(pg_temp.bounded(pg_temp.rd('met', 'met'), '[]'::jsonb, 'strong', 'strong'), 'true',
  'every must-have met and nothing hit allows strong');
select is(pg_temp.bounded(pg_temp.rd('met', 'cant_tell'), '[]'::jsonb, 'strong', 'strong'), 'false',
  'a must-have that cannot be told forbids strong');
select is(pg_temp.bounded(pg_temp.rd('met', 'cant_tell'), '[]'::jsonb, 'strong', 'maybe'), 'true',
  'and allows maybe');
select is(pg_temp.bounded(pg_temp.rd('met', 'not_met'), '[]'::jsonb, 'maybe', 'maybe'), 'false',
  'a not_met reading forbids maybe');
select is(pg_temp.bounded(pg_temp.rd('met', 'not_met'), '[]'::jsonb, 'maybe', 'no'), 'true',
  'and allows no');
select is(pg_temp.bounded(pg_temp.rd('met', 'met'),
    '[{"stableKey":"anti_pattern:1","evidence":"Beta Bank"}]'::jsonb, 'maybe', 'maybe'), 'false',
  'an anti-pattern hit forbids maybe');
select is(pg_temp.bounded(pg_temp.rd('met', 'met'),
    '[{"stableKey":"anti_pattern:1","evidence":"Beta Bank"}]'::jsonb, 'strong', 'no'), 'true',
  'and allows no');
select is(pg_temp.bounded(pg_temp.rd('met', 'met'), '[]'::jsonb, 'maybe', 'strong'), 'false',
  'a final verdict above the model''s is refused');
select is(pg_temp.bounded(pg_temp.rd('met', 'met'), '[]'::jsonb, 'no', 'maybe'), 'false',
  'a model no cannot be raised to maybe');
select is(pg_temp.bounded('[]'::jsonb, '[]'::jsonb, 'strong', 'strong'), 'false',
  'no readings at all forbid strong');
select is(pg_temp.bounded('[]'::jsonb, '[]'::jsonb, 'strong', 'maybe'), 'true',
  'and allow maybe');
select is(pg_temp.bounded(pg_temp.rd('met', 'met') || pg_temp.rd('met'), '[]'::jsonb, 'strong', 'strong'),
  'false', 'two readings of one must-have are refused');
select is(pg_temp.bounded($j$[{"stableKey":"a","modelReading":"met","reading":"met","evidence":"Staff Engineer","extra":1}]$j$::jsonb,
    '[]'::jsonb, 'strong', 'strong'), 'false', 'a reading with an extra key is refused');
select is(pg_temp.bounded($j$[{"stableKey":"a","modelReading":"met","reading":"met","evidence":null}]$j$::jsonb,
    '[]'::jsonb, 'strong', 'strong'), 'false', 'a met reading with no evidence is refused');
select is(pg_temp.bounded($j$[{"stableKey":"a","modelReading":"cant_tell","reading":"met","evidence":"Staff Engineer"}]$j$::jsonb,
    '[]'::jsonb, 'strong', 'strong'), 'false', 'code may turn a reading into cant_tell and never into met');
select is(pg_temp.bounded($j$[{"stableKey":"a","modelReading":"met","reading":"cant_tell","evidence":null}]$j$::jsonb,
    '[]'::jsonb, 'strong', 'maybe'), 'true', 'a met the model gave that code read as cant_tell is allowed');
select is(pg_temp.bounded(pg_catalog.format($j$[{"stableKey":"a","modelReading":"met","reading":"met","evidence":"%s"}]$j$,
      pg_catalog.repeat('x', 301))::jsonb, '[]'::jsonb, 'strong', 'strong'), 'false',
  'evidence over 300 characters is refused');
select is(pg_temp.bounded(pg_temp.rd('met', 'met'), '[{"stableKey":"anti_pattern:1"}]'::jsonb, 'strong', 'no'),
  'false', 'a hit without evidence is refused');
select is(pg_temp.bounded(pg_temp.rd('met', 'met'),
    '[{"stableKey":"b","evidence":"Beta Bank"},{"stableKey":"b","evidence":"Beta Bank"}]'::jsonb,
    'strong', 'no'), 'false', 'two hits of one anti-pattern are refused');
select is(pg_temp.bounded('{}'::jsonb, '[]'::jsonb, 'strong', 'maybe'), 'false',
  'readings that are not an array are refused');
select is(pg_temp.bounded(pg_temp.rd('met', 'met'), '[]'::jsonb, 'great', 'strong'), 'false',
  'a verdict outside the closed set is refused');
select is(pg_temp.bounded(null, '[]'::jsonb, 'strong', 'strong'), 'false', 'a null reading list is refused');

-- ---------------------------------------------------------------------------
-- Fixtures: Companies, Members, a Role with an approved Role Brain and a newer draft.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000031701',
   'judge-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000031702',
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
select pg_temp.mk_role(n) from pg_catalog.generate_series(1, 40) as role_number(n);
select pg_temp.mk_role(41, 22);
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
    pg_temp.tid(11), '00000000-0000-4000-8000-000000031701', pg_temp.tid(p_role * 100),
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

-- State readers.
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
-- The gate: the prompt is pinned on the cycle before anything is spent.
-- ---------------------------------------------------------------------------

select pg_temp.mk_cycle(1);
select pg_temp.mk_cycle(2);
select pg_temp.mk_cycle(3);
select is(pg_temp.q(pg_catalog.format($q$select (cycle_row.judgement_prompt_version_id is null
    and cycle_row.judgements_planned_at is null)::text from app.autonomous_sourcing_cycles
  as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(1))), 'true',
  'a new cycle has no pinned prompt and no plan');
set local role provena_worker;
select is(pg_temp.pin(pg_temp.cyc(1)), 'unavailable:-', 'with no active judge prompt the gate says unavailable');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select (cycle_row.judgement_prompt_version_id is null)::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(1))),
  'true', 'and pins nothing');
select pg_temp.x($q$update app.ai_prompt_versions set activated_at = pg_catalog.now()
  where capability = 'autonomous_sourcing_judgement'$q$);
set local role provena_worker;
select is(pg_temp.pin(pg_temp.cyc(1)), 'pinned:a7000000-0000-4000-8000-000000000001',
  'with the prompt active the gate pins it');
select is(pg_temp.pin(pg_temp.cyc(1)), 'replayed:a7000000-0000-4000-8000-000000000001',
  'a second call returns the same pinned version');
select is(pg_temp.pin(pg_catalog.gen_random_uuid()), 'not_found:-', 'an unknown cycle is not found');
select is((select pinned.outcome from private.pin_autonomous_sourcing_judgement_prompt(null) as pinned),
  'not_found', 'a missing cycle id is not found');
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set status = 'completed', completed_at = pg_catalog.now() where id = %L$q$, pg_temp.cyc(3)));
set local role provena_worker;
select is(pg_temp.pin(pg_temp.cyc(3)), 'stale:-', 'a finished cycle is stale');
reset role;

-- ---------------------------------------------------------------------------
-- The table checks. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

-- Role 2 holds a planned batch with one result, for the judgement checks.
select pg_temp.mk_result(pg_temp.cyc(2), 'check-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(2));
select is(pg_temp.jclaim(pg_temp.cyc(2)), 'claimed:1', 'the stage plans one batch for one result');
reset role;

create function pg_temp.jins(p_status text, p_verdict text, p_model text, p_readings text,
  p_hits text, p_reason text, p_attempt integer default 1, p_invalid text default null)
returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgements (
      role_id, result_id, cycle_id, batch_id, attempt, status, verdict, model_verdict,
      must_have_readings_json, anti_patterns_json, reason, prompt_version_id,
      role_brain_version_id, profile_snapshot_id, projection_version, invalid_reason)
    select cycle_row.role_id, batch_row.result_ids[1], cycle_row.id, batch_row.id, %s, %L, %L, %L,
      %L::jsonb, %L::jsonb, %L, cycle_row.judgement_prompt_version_id,
      cycle_row.role_brain_version_id, result_row.profile_snapshot_id, 1, %L
    from app.autonomous_sourcing_cycles as cycle_row
    join app.autonomous_sourcing_judgement_batches as batch_row on batch_row.cycle_id = cycle_row.id
    join app.autonomous_sourcing_results as result_row on result_row.id = batch_row.result_ids[1]
    where cycle_row.id = %L$q$, p_attempt, p_status, p_verdict, p_model, p_readings, p_hits,
    p_reason, p_invalid, pg_temp.cyc(2)))
$function$;
grant execute on function pg_temp.jins(text, text, text, text, text, text, integer, text) to public;

select is(pg_temp.jins('judged', 'strong', 'strong', pg_temp.rd('met', 'met')::text, '[]', 'Fits.'),
  'ok', 'a judged row inside the rules is stored');
select is(pg_temp.jins('judged', 'strong', 'strong', pg_temp.rd('met', 'cant_tell')::text, '[]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'strong with a cant_tell is refused');
select is(pg_temp.jins('judged', 'maybe', 'maybe', pg_temp.rd('met', 'not_met')::text, '[]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'maybe with a not_met is refused');
select is(pg_temp.jins('judged', 'maybe', 'maybe', pg_temp.rd('met', 'met')::text,
    '[{"stableKey":"anti_pattern:1","evidence":"Beta Bank"}]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'maybe with an anti-pattern hit is refused');
select is(pg_temp.jins('judged', 'strong', 'maybe', pg_temp.rd('met', 'met')::text, '[]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'a final verdict above the model''s is refused');
select is(pg_temp.jins('judged', 'strong', 'strong', '[{"stableKey":"must_have:1","modelReading":"met","reading":"met","evidence":null}]',
    '[]', 'Fits.'), 'autonomous_sourcing_judgements_bounded_check', 'a met with no evidence is refused');
select is(pg_temp.jins('judged', 'strong', 'strong', '[]', '[]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'strong with zero readings is refused');
select is(pg_temp.jins('judged', 'maybe', 'maybe', '[]', '[]', 'Fits.'), 'ok',
  'maybe with zero readings is stored');
select is(pg_temp.jins('judged', 'maybe', 'maybe', (pg_temp.rd('met', 'met') || pg_temp.rd('met'))::text,
    '[]', 'Fits.'), 'autonomous_sourcing_judgements_bounded_check', 'duplicate stable keys are refused');
select is(pg_temp.jins('judged', 'maybe', 'maybe',
    '[{"stableKey":"must_have:1","modelReading":"met","reading":"met","evidence":"Staff Engineer","x":1}]',
    '[]', 'Fits.'), 'autonomous_sourcing_judgements_bounded_check', 'an extra reading key is refused');
select is(pg_temp.jins('judged', 'maybe', 'maybe', pg_temp.rd('met', 'cant_tell')::text, '[]', null),
  'autonomous_sourcing_judgements_shape_check', 'a judged row needs a reason');
select is(pg_temp.jins('judged', null, 'maybe', pg_temp.rd('met', 'cant_tell')::text, '[]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'a judged row needs a verdict');
select is(pg_temp.jins('judged', 'maybe', null, pg_temp.rd('met', 'cant_tell')::text, '[]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'a judged row needs the model''s verdict');
select is(pg_temp.jins('invalid', 'maybe', null, null, null, null, 1, 'output_invalid'),
  'autonomous_sourcing_judgements_shape_check', 'an invalid row has no verdict');
select is(pg_temp.jins('invalid', null, 'maybe', null, null, null, 1, 'output_invalid'),
  'autonomous_sourcing_judgements_invalid_check', 'an invalid row has no model verdict');
select is(pg_temp.jins('invalid', null, null, pg_temp.rd('met')::text, null, null, 1, 'output_invalid'),
  'autonomous_sourcing_judgements_invalid_check', 'an invalid row has no readings');
select is(pg_temp.jins('invalid', null, null, null, null, null, 1, null),
  'autonomous_sourcing_judgements_invalid_reason_check', 'an invalid row needs a reason code');
select is(pg_temp.jins('invalid', null, null, null, null, null, 1, 'made_up'),
  'autonomous_sourcing_judgements_invalid_reason_check', 'a reason code outside the closed set is refused');
select is(pg_temp.jins('invalid', null, null, null, null, null, 2, 'protected_attribute'), 'ok',
  'an invalid row with a closed reason is stored');
select is(pg_temp.jins('judged', 'maybe', 'maybe', pg_temp.rd('met', 'cant_tell')::text, '[]', 'Fits.', 1, 'output_invalid'),
  'autonomous_sourcing_judgements_invalid_reason_check', 'a judged row has no invalid reason');
select is(pg_temp.jins('judged', 'maybe', 'maybe', pg_temp.rd('met', 'cant_tell')::text, '[]', 'Fits.', 3),
  'autonomous_sourcing_judgements_attempt_check', 'a third attempt is refused');
select is(pg_temp.jins('judged', 'maybe', 'maybe', pg_temp.rd('met', 'cant_tell')::text, '[]',
    pg_catalog.format('One.%sTwo.', pg_catalog.chr(10))),
  'autonomous_sourcing_judgements_reason_text_check', 'a reason with a line break is refused');
select is(pg_temp.jins('judged', 'maybe', 'maybe', pg_temp.rd('met', 'cant_tell')::text, '[]',
    pg_catalog.repeat('x', 301)), 'autonomous_sourcing_judgements_reason_text_check',
  'a reason over 300 characters is refused');
select is(pg_temp.jins('judged', 'maybe', 'wrong', pg_temp.rd('met', 'cant_tell')::text, '[]', 'Fits.'),
  'autonomous_sourcing_judgements_bounded_check', 'a model verdict outside the closed set is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgements (
    role_id, result_id, cycle_id, batch_id, attempt, status, verdict, model_verdict,
    must_have_readings_json, anti_patterns_json, reason, prompt_version_id,
    role_brain_version_id, profile_snapshot_id, projection_version)
  select cycle_row.role_id, batch_row.result_ids[1], cycle_row.id, batch_row.id, 1, 'judged',
    'maybe', 'maybe', '[]'::jsonb, '[]'::jsonb, 'Fits.', cycle_row.judgement_prompt_version_id,
    cycle_row.role_brain_version_id, result_row.profile_snapshot_id, 0
  from app.autonomous_sourcing_cycles as cycle_row
  join app.autonomous_sourcing_judgement_batches as batch_row on batch_row.cycle_id = cycle_row.id
  join app.autonomous_sourcing_results as result_row on result_row.id = batch_row.result_ids[1]
  where cycle_row.id = %L$q$, pg_temp.cyc(2))),
  'autonomous_sourcing_judgements_projection_check', 'a projection version is positive');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgements (
    role_id, result_id, cycle_id, batch_id, attempt, status, verdict, model_verdict,
    must_have_readings_json, anti_patterns_json, reason, prompt_version_id,
    role_brain_version_id, profile_snapshot_id, projection_version)
  select cycle_row.role_id, batch_row.result_ids[1], cycle_row.id, batch_row.id, 1, 'judged',
    'maybe', 'maybe', '[]'::jsonb, '[]'::jsonb, 'Fits.', cycle_row.judgement_prompt_version_id,
    cycle_row.role_brain_version_id, pg_catalog.gen_random_uuid(), 1
  from app.autonomous_sourcing_cycles as cycle_row
  join app.autonomous_sourcing_judgement_batches as batch_row on batch_row.cycle_id = cycle_row.id
  where cycle_row.id = %L$q$, pg_temp.cyc(2))),
  'autonomous_sourcing_judgements_snapshot_fkey', 'a judgement points at a real profile snapshot');

create function pg_temp.bmut(p_batch uuid, p_set text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format(
    'update app.autonomous_sourcing_judgement_batches set %s where id = %L', p_set, p_batch))
$function$;
grant execute on function pg_temp.bmut(uuid, text) to public;
select is(pg_temp.bmut(pg_temp.bat(pg_temp.cyc(2), 0),
    'status = $$claimed$$, claim_token = pg_catalog.gen_random_uuid(), lease_expires_at = pg_catalog.now(), attempt_count = 1'),
  'autonomous_sourcing_judgement_batches_run_check', 'a claimed batch needs its AI run');
select is(pg_temp.bmut(pg_temp.bat(pg_temp.cyc(2), 0), 'attempt_count = 3'),
  'autonomous_sourcing_judgement_batches_attempts_check', 'a batch makes at most two attempts');
select is(pg_temp.bmut(pg_temp.bat(pg_temp.cyc(2), 0), 'cost_micro_usd = -1'),
  'autonomous_sourcing_judgement_batches_cost_check', 'a batch cost is never negative');
select is(pg_temp.bmut(pg_temp.bat(pg_temp.cyc(2), 0), 'failure_reason = $$not_reached$$'),
  'autonomous_sourcing_judgement_batches_failed_check', 'a failure reason belongs to a failed batch');
select is(pg_temp.bmut(pg_temp.bat(pg_temp.cyc(2), 0),
    'status = $$failed$$, settled_at = pg_catalog.now()'),
  'autonomous_sourcing_judgement_batches_failed_check', 'a failed batch has its reason');
select is(pg_temp.bmut(pg_temp.bat(pg_temp.cyc(2), 0),
    'status = $$failed$$, settled_at = pg_catalog.now(), failure_reason = $$not_reached$$'),
  'ok', 'a failed batch with its reason is stored');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgement_batches
    (role_id, cycle_id, batch_index, result_ids)
  select role_id, id, 9, array(select pg_catalog.gen_random_uuid()
    from pg_catalog.generate_series(1, 9)) from app.autonomous_sourcing_cycles where id = %L$q$,
    pg_temp.cyc(2))), 'autonomous_sourcing_judgement_batches_members_check',
  'a batch holds at most eight results');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgement_batches
    (role_id, cycle_id, batch_index, result_ids)
  select role_id, id, 9, '{}'::uuid[] from app.autonomous_sourcing_cycles where id = %L$q$,
    pg_temp.cyc(2))), 'autonomous_sourcing_judgement_batches_members_check',
  'and at least one');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgement_batches
    (role_id, cycle_id, batch_index, result_ids)
  select role_id, id, 9, array[null::uuid] from app.autonomous_sourcing_cycles where id = %L$q$,
    pg_temp.cyc(2))), 'autonomous_sourcing_judgement_batches_members_check',
  'and no null member');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set judgements_planned_at = pg_catalog.now(), judgement_prompt_version_id = null
  where id = %L$q$, pg_temp.cyc(2))), 'autonomous_sourcing_cycles_judgements_planned_check',
  'a cycle cannot have planned its judgements with no pinned prompt');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set status = 'searching' where id = %L$q$, pg_temp.cyc(2))),
  'autonomous_sourcing_cycles_judgements_planned_check',
  'a cycle that planned its judgements is not back to searching');
select is((select pg_catalog.string_agg(pg_temp.trap(pg_catalog.format($q$update
    app.autonomous_sourcing_cycles set status = 'completed', completed_at = pg_catalog.now(),
    stop_reason = %L where id = %L$q$, reason.name, pg_temp.cyc(1))), ',' order by reason.name)
  from (values ('judge_prompt_unavailable'), ('judge_unavailable'),
    ('judge_budget_exhausted')) as reason(name)),
  'ok,ok,ok', 'the three new stop reasons are accepted');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set status = 'completed', completed_at = pg_catalog.now(), stop_reason = 'made_up'
  where id = %L$q$, pg_temp.cyc(1))), 'autonomous_sourcing_cycles_stop_reason_check',
  'an unknown stop reason is still refused');

-- ---------------------------------------------------------------------------
-- The stage claim: which results are planned, once.
-- ---------------------------------------------------------------------------

-- Role 3's cycle was completed above; Role 4 plans an earlier cycle's leftover and
-- its own results, and skips a redacted profile.
select pg_temp.mk_cycle(4);
select pg_temp.seed_cycle(4, 50, 0, pg_catalog.now() - interval '40 days') as earlier_cycle \gset
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-new-1');
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-new-2');
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-new-3');
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-leftover', 100, 'awaiting_judgement',
  :'earlier_cycle', 30);
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-notjudged', 100, 'not_judged', :'earlier_cycle', 31);
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-hidden', 100, 'hidden');
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-queued', 100, 'queued');
select pg_temp.mk_result(pg_temp.cyc(4), 'plan-redacted');
select pg_temp.x($q$update app.person_profile_snapshots set profile_redacted_at = pg_catalog.now(),
  profile_json = '{"redacted":true}'::jsonb where content_checksum = 'checksum-plan-redacted'$q$);
select is(pg_temp.cstate(pg_temp.cyc(4)), 'searching:-:0:0:0', 'before the judge stage the cycle is searching');
set local role provena_worker;
select is(pg_temp.jclaim(pg_temp.cyc(4)), 'prompt_unavailable:-',
  'a cycle whose prompt was never pinned cannot claim the stage');
select pg_temp.pin(pg_temp.cyc(4));
select is(pg_temp.jclaim(pg_temp.cyc(4)), 'claimed:1',
  'the first claim plans one batch of the five results that wait');
select is(pg_temp.jclaim(pg_temp.cyc(4)), 'busy:-', 'a live lease makes the next claim busy');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(4)), 'judging:-:0:0:0', 'the cycle is judging');
select is(pg_temp.q(pg_catalog.format($q$select (cycle_row.judgements_planned_at is not null)::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(4))),
  'true', 'the plan time is recorded');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.cardinality(batch_row.result_ids)::text
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = %L$q$,
  pg_temp.cyc(4))), '5',
  'the batch holds this cycle''s three results, the earlier cycle''s leftover and its not_judged one');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(result_row.status, ','
    order by result_row.status)
  from app.autonomous_sourcing_results as result_row
  where result_row.id in (select pg_catalog.unnest(batch_row.result_ids)
    from app.autonomous_sourcing_judgement_batches as batch_row
    where batch_row.cycle_id = %L)$q$, pg_temp.cyc(4))),
  'awaiting_judgement,awaiting_judgement,awaiting_judgement,awaiting_judgement,awaiting_judgement',
  'a result an earlier cycle left not_judged waits again');
select is(pg_temp.q($q$select pg_catalog.string_agg(result_row.status, ',' order by result_row.status)
  from app.autonomous_sourcing_results as result_row
  where result_row.person_id in (select person_row.id from app.people as person_row
    where person_row.full_name in ('Zed Quillfeather plan-hidden', 'Zed Quillfeather plan-queued',
      'Zed Quillfeather plan-redacted'))$q$), 'awaiting_judgement,hidden,queued',
  'a hidden and a queued result are left alone, and a redacted profile is not planned');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_judgement_batches as batch_row
  where batch_row.cycle_id = %L and batch_row.result_ids @> array[(
    select result_row.id from app.autonomous_sourcing_results as result_row
    join app.people as person_row on person_row.id = result_row.person_id
    where person_row.full_name = 'Zed Quillfeather plan-redacted')]$q$, pg_temp.cyc(4))), '0',
  'the redacted result is in no batch');
set local role provena_worker;
select is(pg_temp.jrel(pg_temp.cyc(4)), 'released', 'the claim is released between steps');
select is(pg_temp.jclaim(pg_temp.cyc(4)), 'claimed:1', 'the next claim lists the same batch and plans nothing new');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = %L$q$,
  pg_temp.cyc(4))), '1', 'there is still one batch');

-- Claims of a cycle that cannot judge.
set local role provena_worker;
select is(pg_temp.jclaim(pg_temp.cyc(3)), 'stale:-', 'a completed cycle is stale');
select is(pg_temp.jclaim(pg_catalog.gen_random_uuid()), 'not_found:-', 'an unknown cycle is not found');
select is((select claimed.outcome from private.claim_autonomous_sourcing_judgement_stage(null) as claimed),
  'not_found', 'a missing cycle id is not found');
reset role;

-- A cycle still in planning (a hard stop before the searches) judges what is stored.
select pg_temp.mk_cycle(5, 'planning');
select pg_temp.mk_result(pg_temp.cyc(5), 'planning-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(5));
select is(pg_temp.jclaim(pg_temp.cyc(5)), 'claimed:1', 'a cycle in planning claims the judge stage');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(5)), 'judging:-:0:0:0', 'and becomes judging');

-- Batches are cut by the eight-row cap and by the character budget.
select pg_temp.mk_cycle(6);
select pg_temp.mk_result(pg_temp.cyc(6), 'cap-' || n::text, 100, 'awaiting_judgement', null, 20 - n)
from pg_catalog.generate_series(1, 10) as series(n);
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(6));
select is(pg_temp.jclaim(pg_temp.cyc(6)), 'claimed:2', 'ten short profiles make two batches');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    pg_catalog.cardinality(batch_row.result_ids)::text, ',' order by batch_row.batch_index)
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = %L$q$,
  pg_temp.cyc(6))), '8,2', 'the first batch holds the eight-row cap');
select pg_temp.mk_cycle(7);
select pg_temp.mk_result(pg_temp.cyc(7), 'long-' || n::text, 20000, 'awaiting_judgement', null, 31 - n)
from pg_catalog.generate_series(1, 3) as series(n);
select pg_temp.mk_result(pg_temp.cyc(7), 'short-' || n::text, 1000, 'awaiting_judgement', null, 10 - n)
from pg_catalog.generate_series(1, 2) as series(n);
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(7));
select is(pg_temp.jclaim(pg_temp.cyc(7)), 'claimed:3', 'long profiles are cut by their length');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    pg_catalog.cardinality(batch_row.result_ids)::text, ',' order by batch_row.batch_index)
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = %L$q$,
  pg_temp.cyc(7))), '1,1,3',
  'two profiles that do not fit together each get a batch, and the short ones share one');

-- Only the pinned policy's results per cycle are planned.
select pg_temp.mk_cycle(8);
select pg_temp.seed_cycle(8, 50, 0, pg_catalog.now() - interval '40 days') as earlier_cycle_8 \gset
select pg_temp.mk_result(pg_temp.cyc(8), 'limit-' || n::text, 100, 'awaiting_judgement', null, 30 - n)
from pg_catalog.generate_series(1, 12) as series(n);
select pg_temp.mk_result(pg_temp.cyc(8), 'limit-leftover', 100, 'awaiting_judgement',
  :'earlier_cycle_8', 35);
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(8));
select is(pg_temp.jclaim(pg_temp.cyc(8)), 'claimed:2', 'twelve waiting results are cut to the policy''s ten');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.sum(pg_catalog.cardinality(batch_row.result_ids))::text
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = %L$q$,
  pg_temp.cyc(8))), '10', 'ten results are planned');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = %L
    and batch_row.result_ids @> array[(select result_row.id from app.autonomous_sourcing_results as result_row
      join app.people as person_row on person_row.id = result_row.person_id
      where person_row.full_name = 'Zed Quillfeather limit-leftover')]$q$, pg_temp.cyc(8))), '0',
  'this cycle''s results come before an older cycle''s leftover when the policy''s limit is reached');

-- ---------------------------------------------------------------------------
-- Begin: admit one attempt of one batch.
-- ---------------------------------------------------------------------------

set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(4), pg_temp.bat(pg_temp.cyc(4), 0)), 'admitted',
  'a batch of waiting results is admitted');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(4), 0)), 'claimed:1:0:-',
  'the batch is claimed with its first attempt');
select is(pg_temp.q(pg_catalog.format($q$select run_row.capability || ':' || run_row.status::text
    || ':' || run_row.idempotency_key = 'autonomous_sourcing_judgement:processing:autonomous-sourcing-judgement:'
    || %L || ':1'
  from app.ai_runs as run_row where run_row.id = (select batch_row.current_ai_run_id
    from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L)$q$,
  pg_temp.bat(pg_temp.cyc(4), 0), pg_temp.bat(pg_temp.cyc(4), 0))), 'true',
  'one processing AI run is written with the batch and attempt in its key');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(run_row.input_manifest_json) as key)::text
  from app.ai_runs as run_row where run_row.id = (select batch_row.current_ai_run_id
    from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L)$q$,
  pg_temp.bat(pg_temp.cyc(4), 0))),
  '{attemptNumber,batchId,cycleId,learningsVersionId,profileSnapshotIds,projectionVersion,promptVersionId,resultIds,roleBrainVersionId,schemaVersion}',
  'the manifest names the prompt, Role Brain, empty learnings, projection, results and snapshots');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.ai_run_sources as source_row
  where source_row.ai_run_id = (select batch_row.current_ai_run_id
    from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L)
    and source_row.source_type = 'person_profile_snapshot'$q$, pg_temp.bat(pg_temp.cyc(4), 0))),
  '5', 'one source row is written for each profile');
select is((select (begun.attempt::text || ':' || begun.projection::text || ':' || begun.model || ':'
    || begun.effort || ':' || (begun.prompt_id = 'a7000000-0000-4000-8000-000000000001')::text)
  from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)),
  '1:1:gpt-6-sol:medium:true', 'the door returns the attempt, projection, model, effort and pinned prompt');
select is((select pg_catalog.jsonb_array_length(begun.rows_json)::integer
  from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)), 5,
  'five profiles are returned');
select is((select (select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(begun.rows_json -> 0) as key)
  from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)),
  array['profileJson', 'profileSnapshotId', 'resultId'],
  'a returned row is the result, the snapshot and the profile');
select is((select (begun.rows_json::text like '%Quillfeather%' or begun.rows_json::text like '%full_name%'
    or begun.rows_json::text like '%fullName%')
  from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)), false,
  'no name reaches the judge');
select is((select (select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(begun.brain_json) as key)
  from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)),
  array['antiPatterns', 'locationRule', 'mustHaveKeys', 'mustHaves', 'niceToHaves',
    'seniority', 'targetBackgrounds'],
  'the Role Brain is the sections the judge reads and nothing else');
select is((select begun.brain_json -> 'mustHaveKeys' from pg_temp.begun
  where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)), '["must_have:1","must_have:2"]'::jsonb,
  'the must-have keys come from the approved version, not the newer draft');
select is((select (begun.brain_json::text like '%NEWERDRAFT%' or begun.brain_json::text like '%SALARYSECRET%'
    or begun.brain_json::text like '%SELLINGSECRET%' or begun.brain_json::text like '%Aurora Pay%')
  from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)), false,
  'no newer draft text, salary, selling point or target company is sent');
select is((select begun.brain_json -> 'mustHaves' -> 0 from pg_temp.begun
  where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)),
  '{"stableKey":"must_have:1","text":"Five years running payment systems"}'::jsonb,
  'a must-have carries its stable key and its text');

set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(4), pg_temp.bat(pg_temp.cyc(4), 0)), 'busy',
  'a batch already in flight is busy');
select is(pg_temp.jbegin(pg_temp.cyc(4), pg_temp.bat(pg_temp.cyc(4), 0), pg_catalog.gen_random_uuid()),
  'stale', 'another claimant''s token is stale');
select is(pg_temp.jbegin(pg_temp.cyc(4), pg_catalog.gen_random_uuid()), 'not_found',
  'a batch of no cycle is not found');
select is((select opened.outcome from private.begin_autonomous_sourcing_judgement_batch(
    pg_temp.cyc(4), null, pg_temp.bat(pg_temp.cyc(4), 0)) as opened),
  'invalid_request', 'a missing token is invalid');
select is((select opened.outcome from private.begin_autonomous_sourcing_judgement_batch(
    pg_catalog.gen_random_uuid(), pg_temp.tok(pg_temp.cyc(4)), pg_temp.bat(pg_temp.cyc(4), 0)) as opened),
  'not_found', 'an unknown cycle is not found');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(4), 0)), 'claimed:1:0:-', 'refusals changed nothing');

-- The pinned version is used even after a newer draft or a new approval.
select is(pg_temp.q(pg_catalog.format($q$select (run_row.input_manifest_json ->> 'roleBrainVersionId')::uuid
    = (select cycle_row.role_brain_version_id from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = %L) from app.ai_runs as run_row
  where run_row.id = (select batch_row.current_ai_run_id
    from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.id = %L)$q$,
  pg_temp.cyc(4), pg_temp.bat(pg_temp.cyc(4), 0)))::text, 'true',
  'the manifest records the cycle''s Role Brain version');

-- A batch whose members are all settled, a batch out of attempts and a lapsed lease.
select pg_temp.mk_cycle(9);
select pg_temp.mk_result(pg_temp.cyc(9), 'begin9-1');
select pg_temp.mk_result(pg_temp.cyc(9), 'begin9-2');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(9));
select pg_temp.jclaim(pg_temp.cyc(9));
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_results set status = 'hidden'
  where id in (select unnest(result_ids) from app.autonomous_sourcing_judgement_batches
    where cycle_id = %L)$q$, pg_temp.cyc(9)));
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(9), pg_temp.bat(pg_temp.cyc(9), 0)), 'already_settled',
  'a batch whose results are all settled is already settled');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(9), 0)), 'persisted:0:0:-',
  'and the batch becomes persisted without a call');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.ai_runs as run_row
  where run_row.capability = 'autonomous_sourcing_judgement'
    and run_row.input_manifest_json ->> 'cycleId' = %L$q$, pg_temp.cyc(9))), '0',
  'no run was written for it');
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(9), pg_temp.bat(pg_temp.cyc(9), 0)), 'already_settled',
  'a persisted batch is never offered again');
reset role;

select pg_temp.mk_cycle(10);
select pg_temp.mk_result(pg_temp.cyc(10), 'begin10-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(10));
select pg_temp.jclaim(pg_temp.cyc(10));
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_judgement_batches
  set attempt_count = 2 where cycle_id = %L$q$, pg_temp.cyc(10)));
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(10), pg_temp.bat(pg_temp.cyc(10), 0)), 'already_settled',
  'a batch that used both attempts is not admitted a third time');
select is(pg_temp.jrel(pg_temp.cyc(10)), 'released', 'the claim is released');
select is(pg_temp.jclaim(pg_temp.cyc(10)), 'claimed:0',
  'a queued batch with no attempt left is not listed again');
reset role;

select pg_temp.mk_cycle(11);
select pg_temp.mk_result(pg_temp.cyc(11), 'begin11-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(11));
select pg_temp.jclaim(pg_temp.cyc(11));
reset role;
select pg_temp.lapse(pg_temp.cyc(11));
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(11), pg_temp.bat(pg_temp.cyc(11), 0)), 'stale', 'an expired lease is stale');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(11), 0)), 'queued:0:0:-', 'and writes nothing');

-- The Role and the switch.
select pg_temp.mk_cycle(12);
select pg_temp.mk_result(pg_temp.cyc(12), 'begin12-1');
select pg_temp.mk_cycle(13);
select pg_temp.mk_result(pg_temp.cyc(13), 'begin13-1');
select pg_temp.mk_cycle(14);
select pg_temp.mk_result(pg_temp.cyc(14), 'begin14-1');
select pg_temp.mk_cycle(15);
select pg_temp.mk_result(pg_temp.cyc(15), 'begin15-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(12));
select pg_temp.jclaim(pg_temp.cyc(12));
select pg_temp.pin(pg_temp.cyc(13));
select pg_temp.jclaim(pg_temp.cyc(13));
select pg_temp.pin(pg_temp.cyc(14));
select pg_temp.jclaim(pg_temp.cyc(14));
select pg_temp.pin(pg_temp.cyc(15));
select pg_temp.jclaim(pg_temp.cyc(15));
reset role;
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived',
  archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(1200)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = false
  where role_id = %L$q$, pg_temp.tid(1300)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = %L$q$,
  pg_temp.tid(1400)));
select pg_temp.mk_cycle(41);
select pg_temp.mk_result(pg_temp.cyc(41), 'begin41-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(41));
select pg_temp.jclaim(pg_temp.cyc(41));
reset role;
select pg_temp.x(pg_catalog.format($q$update app.companies set status = 'archived',
  archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(22)));
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(12), pg_temp.bat(pg_temp.cyc(12), 0)), 'role_inactive',
  'an archived Role is refused');
select is(pg_temp.jbegin(pg_temp.cyc(13), pg_temp.bat(pg_temp.cyc(13), 0)), 'admitted',
  'a switched-off Role still judges the profiles it already paid for');
select is(pg_temp.jbegin(pg_temp.cyc(14), pg_temp.bat(pg_temp.cyc(14), 0)), 'admitted',
  'and so does a paused engine');
select is(pg_temp.jbegin(pg_temp.cyc(41), pg_temp.bat(pg_temp.cyc(41), 0)), 'role_inactive',
  'a Role of an archived Company is refused');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(12), 0)), 'queued:0:0:-', 'the refusal wrote nothing');

-- The caps, with the reserve of every claimed batch.
select pg_temp.mk_cycle(16);
select pg_temp.mk_result(pg_temp.cyc(16), 'cap16-' || n::text, 20000) from pg_catalog.generate_series(1, 3) as series(n);
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(16));
select is(pg_temp.jclaim(pg_temp.cyc(16)), 'claimed:3', 'three long profiles make three batches');
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 74600000 where id = %L$q$, pg_temp.cyc(16)));
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(16), pg_temp.bat(pg_temp.cyc(16), 0)), 'admitted',
  'a batch whose reserve leaves the cycle at 74,800,000 is admitted');
select is(pg_temp.jbegin(pg_temp.cyc(16), pg_temp.bat(pg_temp.cyc(16), 1)), 'admitted',
  'and a second brings it to 75,000,000 exactly');
select is(pg_temp.jbegin(pg_temp.cyc(16), pg_temp.bat(pg_temp.cyc(16), 2)), 'cycle_cap_reached',
  'a third does not fit once the first two hold their reserve');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(16), 2)), 'queued:0:0:-', 'the refused batch is untouched');

select pg_temp.mk_cycle(17);
select pg_temp.mk_result(pg_temp.cyc(17), 'cap17-1');
select pg_temp.mk_cycle(18);
select pg_temp.mk_result(pg_temp.cyc(18), 'cap18-1');
select pg_temp.mk_cycle(19);
select pg_temp.mk_result(pg_temp.cyc(19), 'cap19-1');
select pg_temp.mk_cycle(20);
select pg_temp.mk_result(pg_temp.cyc(20), 'cap20-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(17));
select pg_temp.jclaim(pg_temp.cyc(17));
select pg_temp.pin(pg_temp.cyc(18));
select pg_temp.jclaim(pg_temp.cyc(18));
select pg_temp.pin(pg_temp.cyc(19));
select pg_temp.jclaim(pg_temp.cyc(19));
select pg_temp.pin(pg_temp.cyc(20));
select pg_temp.jclaim(pg_temp.cyc(20));
reset role;
-- Role 17 has spent this month, 18 only in an earlier month, 19 has its own cap and
-- spend, and 20 has the policy's cap with spend just under it.
select pg_temp.seed_cycle(17, 50, 499900000, pg_catalog.now());
select pg_temp.seed_cycle(18, 50, 499900000, pg_catalog.timezone('UTC', pg_catalog.date_trunc('month',
  pg_catalog.timezone('UTC', pg_catalog.now()))) - interval '1 second');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 600000 where role_id = %L$q$, pg_temp.tid(1900)));
select pg_temp.seed_cycle(19, 50, 500000, pg_catalog.now());
select pg_temp.seed_cycle(20, 50, 499800000, pg_catalog.now());
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(17), pg_temp.bat(pg_temp.cyc(17), 0)), 'monthly_cap_reached',
  'an earlier cycle of this month counts against the monthly cap');
select is(pg_temp.jbegin(pg_temp.cyc(18), pg_temp.bat(pg_temp.cyc(18), 0)), 'admitted',
  'a cycle of the previous month does not');
select is(pg_temp.jbegin(pg_temp.cyc(19), pg_temp.bat(pg_temp.cyc(19), 0)), 'monthly_cap_reached',
  'the Role''s own monthly cap is honoured over the policy''s');
select is(pg_temp.jbegin(pg_temp.cyc(20), pg_temp.bat(pg_temp.cyc(20), 0)), 'admitted',
  'spend plus the reserve exactly at the cap is admitted');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(17), 0)), 'queued:0:0:-', 'a monthly refusal writes nothing');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.ai_runs as run_row
  where run_row.capability = 'autonomous_sourcing_judgement'
    and run_row.input_manifest_json ->> 'cycleId' in (%L, %L)$q$, pg_temp.cyc(17), pg_temp.cyc(19))),
  '0', 'and no AI run');

-- ---------------------------------------------------------------------------
-- Settle: one attempt and its cost.
-- ---------------------------------------------------------------------------

-- Role 4's batch is claimed with five results.
set local role provena_worker;
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(4), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 1)),
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 2), 'maybe', 'strong',
      pg_temp.rd('met', 'cant_tell')),
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 3), 'no', 'maybe',
      pg_temp.rd('met', 'not_met')),
    pg_temp.jinv(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 4), 'must_have_coverage'),
    pg_temp.jinv(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 5), 'missing_from_answer'))),
  'settled:3:2:1:2:0:queued',
  'a strong, a maybe and a no are judged, two answers are invalid, and the batch waits for a retry');
reset role;
select is(pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 1)) || ',' ||
  pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 2)) || ',' ||
  pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 3)) || ',' ||
  pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 4)),
  'queued,queued,hidden,awaiting_judgement',
  'strong and maybe become queued, no becomes hidden and an invalid answer keeps waiting');
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(4), 0)), 'queued:1:50000:-',
  'the batch is offered again with its calculated cost and its first attempt');
select is(pg_temp.cstate(pg_temp.cyc(4)), 'judging:-:50000:3:2',
  'the cycle holds the cost, three judged and two queued');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(judgement_row.attempt::text || ':'
    || judgement_row.status || ':' || coalesce(judgement_row.verdict, '-') || ':'
    || coalesce(judgement_row.model_verdict, '-') || ':' || coalesce(judgement_row.invalid_reason, '-'),
    ',' order by judgement_row.status desc, judgement_row.verdict, judgement_row.invalid_reason)
  from app.autonomous_sourcing_judgements as judgement_row where judgement_row.cycle_id = %L$q$,
  pg_temp.cyc(4))),
  '1:judged:maybe:strong:-,1:judged:no:maybe:-,1:judged:strong:strong:-,1:invalid:-:-:missing_from_answer,1:invalid:-:-:must_have_coverage',
  'both the model''s verdict and the final verdict are kept, and an invalid answer has its reason');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_judgements as judgement_row
  where judgement_row.cycle_id = %L and judgement_row.prompt_version_id = 'a7000000-0000-4000-8000-000000000001'
    and judgement_row.role_brain_version_id = (select cycle_row.role_brain_version_id
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L)
    and judgement_row.learnings_version_id is null and judgement_row.projection_version = 1
    and judgement_row.profile_snapshot_id = (select result_row.profile_snapshot_id
      from app.autonomous_sourcing_results as result_row where result_row.id = judgement_row.result_id)
    and judgement_row.ai_run_id is not null$q$, pg_temp.cyc(4), pg_temp.cyc(4))), '5',
  'each judgement records the prompt, the Role Brain version, no learnings, the projection, the snapshot and the run');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.cost_micro_usd::text
    || ':' || run_row.cost_calculation_status || ':' || run_row.input_token_count::text
  from app.ai_runs as run_row where run_row.id = (select begun.run_id from pg_temp.begun
    where begun.batch_id = %L)$q$, pg_temp.bat(pg_temp.cyc(4), 0))),
  'succeeded:50000:calculated:1000', 'the run succeeded with its calculated cost and tokens');

set local role provena_worker;
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(4), 0), 'answered', '[]'::jsonb, null, 99),
  'replayed:3:2:1:2:0:queued', 'settling the same run again replays with the stored counts');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(4)), 'judging:-:50000:3:2', 'and charges nothing more');

-- A second attempt for the two unresolved results.
set local role provena_worker;
select pg_temp.jrel(pg_temp.cyc(4));
select pg_temp.jclaim(pg_temp.cyc(4));
select is(pg_temp.jbegin(pg_temp.cyc(4), pg_temp.bat(pg_temp.cyc(4), 0)), 'admitted',
  'a batch with an attempt left is admitted again');
reset role;
select is((select pg_catalog.jsonb_array_length(begun.rows_json)::integer || ':' || begun.attempt::text
  from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(4), 0)), '2:2',
  'only the two results still waiting are sent, as the second attempt');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.ai_runs
  where capability = 'autonomous_sourcing_judgement'
    and idempotency_key = 'autonomous-sourcing-judgement:' || %L || ':2'$q$, pg_temp.bat(pg_temp.cyc(4), 0))),
  '1', 'the second attempt has its own run key');
set local role provena_worker;
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(4), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 4), 'maybe', 'maybe', pg_temp.rd('cant_tell', 'cant_tell')),
    pg_temp.jinv(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 5), 'output_invalid')), null, null, 'unpriced'),
  'settled:1:1:0:1:1:persisted',
  'an answer that is invalid twice leaves the result not judged and the batch persisted');
reset role;
select is(pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 4)) || ',' ||
  pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(4), 0), 5)), 'queued,not_judged',
  'the result is not_judged, never dropped and never queued');
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(4), 0)), 'persisted:2:250000:-',
  'an unpriced cost is charged the reserve');
select is(pg_temp.cstate(pg_temp.cyc(4)), 'judging:-:250000:4:3', 'and the cycle holds both attempts');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.cost_calculation_status
  from app.ai_runs as run_row where run_row.id = (select begun.run_id from pg_temp.begun
    where begun.batch_id = %L)$q$, pg_temp.bat(pg_temp.cyc(4), 0))), 'succeeded:unpriced',
  'the run records that its cost was not priced');
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(4), pg_temp.bat(pg_temp.cyc(4), 0)), 'already_settled',
  'a settled batch is never offered again');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(4), 0), 'answered', '[]'::jsonb, null, 99, 'calculated'),
  'replayed:1:1:0:1:1:persisted', 'settling it again replays and charges nothing more');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(4)), 'judging:-:250000:4:3', 'the replay did not charge twice');

-- A provider failure, twice, leaves the results not judged.
select pg_temp.mk_cycle(21);
select pg_temp.mk_result(pg_temp.cyc(21), 'fail21-1');
select pg_temp.mk_result(pg_temp.cyc(21), 'fail21-2');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(21));
select pg_temp.jclaim(pg_temp.cyc(21));
select pg_temp.jbegin(pg_temp.cyc(21), pg_temp.bat(pg_temp.cyc(21), 0));
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(21), 0), 'provider_failed', null, 'provider_rate_limited', null, 'unknown'),
  'settled:0:0:0:0:0:queued', 'a provider failure judges nothing and the batch waits for a retry');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(21), 0)), 'queued:1:200000:-',
  'an unknown cost is charged the reserve');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.error_code
  from app.ai_runs as run_row where run_row.idempotency_key = 'autonomous-sourcing-judgement:' || %L || ':1'$q$,
  pg_temp.bat(pg_temp.cyc(21), 0))), 'failed:provider_rate_limited', 'the run records the provider error');
set local role provena_worker;
select pg_temp.jrel(pg_temp.cyc(21));
select pg_temp.jclaim(pg_temp.cyc(21));
select pg_temp.jbegin(pg_temp.cyc(21), pg_temp.bat(pg_temp.cyc(21), 0));
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(21), 0), 'provider_failed', null, 'provider_unavailable', 30000),
  'settled:0:0:0:0:2:persisted', 'a second failure leaves both results not judged');
reset role;
select is(pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(21), 0), 1)) || ',' ||
  pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(21), 0), 2)), 'not_judged,not_judged',
  'neither is dropped or queued');
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(21), 0)), 'persisted:2:230000:-',
  'the calculated cost of the second attempt is added to the reserve of the first');

-- A judge that is not available charges nothing and keeps the results waiting.
select pg_temp.mk_cycle(22);
select pg_temp.mk_result(pg_temp.cyc(22), 'unavail22-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(22));
select pg_temp.jclaim(pg_temp.cyc(22));
select pg_temp.jbegin(pg_temp.cyc(22), pg_temp.bat(pg_temp.cyc(22), 0));
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(22), 0), 'judge_unavailable', null, 'configuration_unavailable', null, 'unknown'),
  'settled:0:0:0:0:0:queued', 'a judge that is not configured judges nothing');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(22), 0)) || ':' || pg_temp.cstate(pg_temp.cyc(22)),
  'queued:1:0:-:judging:-:0:0:0', 'and charges nothing');
select is(pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(22), 0), 1)), 'awaiting_judgement',
  'the result keeps waiting for the next cycle');

-- Refusals write nothing.
select pg_temp.mk_cycle(23);
select pg_temp.mk_result(pg_temp.cyc(23), 'refuse23-1');
select pg_temp.mk_result(pg_temp.cyc(23), 'refuse23-2');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(23));
select pg_temp.jclaim(pg_temp.cyc(23));
select pg_temp.jbegin(pg_temp.cyc(23), pg_temp.bat(pg_temp.cyc(23), 0));
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1)),
    pg_temp.jr(pg_catalog.gen_random_uuid()))), 'invalid_request:-:-:-:-:-:-',
  'an answer for a result that is not a member is refused whole');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1), 'strong', 'strong',
      '[{"stableKey":"must_have:1","modelReading":"met","reading":"met","evidence":"Staff Engineer"}]'))),
  'invalid_request:-:-:-:-:-:-', 'an answer that misses a must-have of the pinned version is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1), 'strong', 'strong',
      '[{"stableKey":"must_have:1","modelReading":"met","reading":"met","evidence":"Staff Engineer"},{"stableKey":"must_have:3","modelReading":"met","reading":"met","evidence":"Staff Engineer"}]'))),
  'invalid_request:-:-:-:-:-:-', 'an answer for a must-have of the newer draft is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1), 'no', 'no', null,
      '[{"stableKey":"anti_pattern:9","evidence":"Beta Bank"}]'))),
  'invalid_request:-:-:-:-:-:-', 'a hit of an unknown anti-pattern is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1), 'strong', 'maybe'))),
  'invalid_request:-:-:-:-:-:-', 'a final verdict above the model''s is refused before it reaches the table');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1), 'maybe', 'maybe', null, '[]',
      pg_catalog.format('One.%sTwo.', pg_catalog.chr(10))))),
  'invalid_request:-:-:-:-:-:-', 'a reason with a line break is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1)),
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1)))),
  'invalid_request:-:-:-:-:-:-', 'two answers for one result are refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jinv(pg_temp.mem(pg_temp.bat(pg_temp.cyc(23), 0), 1), 'made_up'))),
  'invalid_request:-:-:-:-:-:-', 'an invalid answer with a reason outside the closed set is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', null), 'invalid_request:-:-:-:-:-:-',
  'an answered attempt with no rows is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'provider_failed', '[]'::jsonb, 'provider_unavailable'),
  'invalid_request:-:-:-:-:-:-', 'a failed attempt that carries rows is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'provider_failed', null, 'made_up'),
  'invalid_request:-:-:-:-:-:-', 'a provider failure outside the closed codes is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'made_up', null), 'invalid_request:-:-:-:-:-:-',
  'an outcome outside the closed set is refused');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', '[]'::jsonb, null, 5, 'calculated',
    pg_catalog.gen_random_uuid()), 'stale:-:-:-:-:-:-', 'another claimant''s batch token is stale');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(23), 0), 'answered', '[]'::jsonb, null, 5, 'calculated',
    null, pg_catalog.gen_random_uuid()), 'not_found:-:-:-:-:-:-', 'a run of no batch is not found');
select is(pg_temp.jset(pg_catalog.gen_random_uuid(), 'answered', '[]'::jsonb, null, 5, 'calculated',
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()), 'not_found:-:-:-:-:-:-', 'an unknown batch is not found');
select throws_ok($q$select * from private.settle_autonomous_sourcing_judgement_batch(
    '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-000000000003', 'answered', '[]'::jsonb, null, 1, 1, 5, 'unknown')$q$,
  '22023', null, 'an invalid cost is refused');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(23), 0)) || ':' || pg_temp.cstate(pg_temp.cyc(23))
    || ':' || pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
      from app.autonomous_sourcing_judgements where cycle_id = %L$q$, pg_temp.cyc(23))),
  'claimed:1:0:-:judging:-:0:0:0:0', 'every refusal left the batch, the cycle and the judgements untouched');

-- ---------------------------------------------------------------------------
-- Recovery: a lapsed lease settles what the claimant left in flight.
-- ---------------------------------------------------------------------------

select pg_temp.mk_cycle(24);
select pg_temp.mk_result(pg_temp.cyc(24), 'recover24-1');
select pg_temp.mk_result(pg_temp.cyc(24), 'recover24-2');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(24));
select pg_temp.jclaim(pg_temp.cyc(24));
select pg_temp.jbegin(pg_temp.cyc(24), pg_temp.bat(pg_temp.cyc(24), 0));
reset role;
select pg_temp.lapse(pg_temp.cyc(24));
set local role provena_worker;
select is(pg_temp.jclaim(pg_temp.cyc(24)), 'claimed:1', 'a reclaim after the lease lapsed offers the batch again');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(24), 0)), 'queued:1:200000:-',
  'the interrupted attempt is charged the reserve and the batch has an attempt left');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.error_code
  from app.ai_runs as run_row where run_row.id = %L$q$,
  (select begun.run_id from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(24), 0)))),
  'failed:workflow_interrupted', 'its run failed as interrupted');
select is(pg_temp.cstate(pg_temp.cyc(24)), 'judging:-:200000:0:0', 'and the cycle holds the reserve');
set local role provena_worker;
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(24), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(24), 0), 1)))),
  'stale:-:-:-:-:-:-', 'the interrupted attempt writes nothing when it answers late');
select is(pg_temp.jbegin(pg_temp.cyc(24), pg_temp.bat(pg_temp.cyc(24), 0)), 'admitted',
  'the batch is admitted again as its second attempt');
reset role;
select is((select begun.attempt from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(24), 0)), 2,
  'it is attempt two');
select pg_temp.lapse(pg_temp.cyc(24));
set local role provena_worker;
select is(pg_temp.jclaim(pg_temp.cyc(24)), 'claimed:0', 'a second crash leaves no batch to offer');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(24), 0)), 'persisted:2:400000:-',
  'the batch is persisted after its second interrupted attempt');
select is(pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(24), 0), 1)) || ',' ||
  pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(24), 0), 2)), 'not_judged,not_judged',
  'its results are not judged, never dropped');
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(24), pg_temp.bat(pg_temp.cyc(24), 0)), 'already_settled',
  'a persisted batch is never offered again');
reset role;

-- ---------------------------------------------------------------------------
-- The doors that end a cycle know about batches in flight.
-- ---------------------------------------------------------------------------

select pg_temp.mk_cycle(25);
select pg_temp.mk_result(pg_temp.cyc(25), 'end25-1', 20000, 'awaiting_judgement', null, 3);
select pg_temp.mk_result(pg_temp.cyc(25), 'end25-2', 20000, 'awaiting_judgement', null, 2);
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(25));
select is(pg_temp.jclaim(pg_temp.cyc(25)), 'claimed:2', 'a cycle with two batches claims the stage');
select pg_temp.jbegin(pg_temp.cyc(25), pg_temp.bat(pg_temp.cyc(25), 0));
select is(pg_temp.jrel(pg_temp.cyc(25)), 'invalid_state', 'release refuses while a batch is claimed');
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(
    pg_temp.cyc(25), pg_temp.tok(pg_temp.cyc(25)), null) as finalized), 'invalid_state',
  'finalize refuses while a batch is claimed');
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(
    pg_temp.cyc(25), pg_temp.tok(pg_temp.cyc(25)), 'made_up') as finalized), 'invalid_request',
  'finalize refuses a stop reason outside the closed set');
select is(pg_temp.jset(pg_temp.bat(pg_temp.cyc(25), 0), 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jr(pg_temp.mem(pg_temp.bat(pg_temp.cyc(25), 0), 1)))),
  'settled:1:1:0:0:0:persisted', 'the batch is settled');
select is(pg_temp.jrel(pg_temp.cyc(25)), 'released', 'and the claim is released');
select is(pg_temp.jclaim(pg_temp.cyc(25)), 'claimed:1', 'the next claim lists the batch that was not judged');
select is(pg_temp.jrel(pg_temp.cyc(25)), 'released', 'and releases it');
reset role;
select pg_temp.mk_cycle(26);
select pg_temp.mk_result(pg_temp.cyc(26), 'end26-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(26));
select pg_temp.jclaim(pg_temp.cyc(26));
reset role;

-- Finalize ends the cycle and records the batch it never judged.
set local role provena_worker;
select is(pg_temp.cclaim(pg_temp.cyc(25)), 'claimed', 'the cycle claim takes a judging cycle');
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(
    pg_temp.cyc(25), pg_temp.tok(pg_temp.cyc(25)), 'judge_budget_exhausted') as finalized),
  'completed', 'finalize accepts a judging cycle and the new stop reason');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(25)), 'completed:judge_budget_exhausted:50000:1:1',
  'the cycle completed with its stop reason and counts');
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(25), 1)), 'failed:0:0:not_reached',
  'the batch it never judged is failed as not reached');
select is(pg_temp.rstate(pg_temp.mem(pg_temp.bat(pg_temp.cyc(25), 1), 1)), 'awaiting_judgement',
  'and its result keeps waiting for the next cycle');
select is(pg_temp.q(pg_catalog.format($q$select (job_row.output_summary_json
    - 'targetsCount' - 'resolvedCount' - 'unresolvedCount' - 'pendingCount' - 'personasReady'
    - 'personasReused' - 'personasSkipped' - 'personasNotReached' - 'searchesPersisted'
    - 'searchesFailed' - 'searchesAmbiguous' - 'searchesNotSent' - 'profilesStored'
    - 'suppressedCount')::text
  from app.job_runs as job_row join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.job_run_id = job_row.id where cycle_row.id = %L$q$, pg_temp.cyc(25)))::jsonb,
  '{"stopReason": "judge_budget_exhausted", "resultsHidden": 0, "resultsJudged": 1, "resultsMaybe": 0, "resultsStrong": 1, "resultsNotJudged": 0, "resultsAwaitingJudgement": 1, "judgementBatchesPersisted": 1, "judgementBatchesNotReached": 1}'::jsonb,
  'the job summary adds the judgement counts');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.after_json ->> 'resultsJudged') || ':'
    || (event_row.after_json ->> 'judgementBatchesNotReached')
  from app.audit_events as event_row where event_row.action = 'autonomous_sourcing.cycle_completed'
    and event_row.resource_id = %L$q$, pg_temp.cyc(25))), '1:1',
  'the completion audit row carries the same counts and no text');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.strpos(event_row.after_json::text, 'Quillfeather') > 0
    or pg_catalog.strpos(event_row.after_json::text, 'Staff Engineer') > 0)::text
  from app.audit_events as event_row where event_row.action = 'autonomous_sourcing.cycle_completed'
    and event_row.resource_id = %L$q$, pg_temp.cyc(25))), 'false',
  'it names no person and quotes no profile');
set local role provena_worker;
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(
    pg_temp.cyc(25), pg_catalog.gen_random_uuid(), null) as finalized), 'replayed',
  'finalizing a completed cycle again is a replay');
reset role;

-- Dead-lettering a cycle interrupts a claimed batch.
select pg_temp.mk_cycle(27);
select pg_temp.mk_result(pg_temp.cyc(27), 'dead27-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(27));
select pg_temp.jclaim(pg_temp.cyc(27));
select pg_temp.jbegin(pg_temp.cyc(27), pg_temp.bat(pg_temp.cyc(27), 0));
reset role;
select pg_temp.lapse(pg_temp.cyc(27));
set local role provena_worker;
select is((select dead.outcome from private.dead_letter_autonomous_sourcing_cycle(pg_temp.cyc(27)) as dead),
  'dead_lettered', 'a cycle that ran out of retries is dead-lettered');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(27), 0)) || ':' || pg_temp.cstate(pg_temp.cyc(27)),
  'queued:1:200000:-:failed:-:200000:0:0', 'its claimed batch was interrupted and charged the reserve');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.error_code
  from app.ai_runs as run_row where run_row.id = %L$q$,
  (select begun.run_id from pg_temp.begun where begun.batch_id = pg_temp.bat(pg_temp.cyc(27), 0)))),
  'failed:workflow_interrupted', 'and its run failed as interrupted');

-- A pinned prompt that was retired is not used.
select pg_temp.mk_cycle(28);
select pg_temp.mk_result(pg_temp.cyc(28), 'retired28-1');
set local role provena_worker;
select pg_temp.pin(pg_temp.cyc(28));
select pg_temp.jclaim(pg_temp.cyc(28));
reset role;
select pg_temp.x($q$update app.ai_prompt_versions set retired_at = pg_catalog.now()
  where capability = 'autonomous_sourcing_judgement'$q$);
set local role provena_worker;
select is(pg_temp.jbegin(pg_temp.cyc(28), pg_temp.bat(pg_temp.cyc(28), 0)), 'prompt_unavailable',
  'a pinned prompt that has since been retired is not sent');
reset role;
select is(pg_temp.bstate(pg_temp.bat(pg_temp.cyc(28), 0)), 'queued:0:0:-', 'and nothing was written');
select pg_temp.mk_cycle(29);
set local role provena_worker;
select is(pg_temp.pin(pg_temp.cyc(29)), 'unavailable:-', 'a retired prompt is not pinned on a new cycle');
reset role;

select * from finish();
rollback;
