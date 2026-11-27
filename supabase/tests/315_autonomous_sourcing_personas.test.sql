-- PRO-633. A persona for each target company of a cycle: the stored shape is
-- enforced by the table, a saved persona is immutable, the worker doors fence
-- every paid attempt and charge its cost, a company with no persona is on record
-- with its reason, and no application login reaches a table directly.
begin;
select plan(253);

-- Migration 20261123132103 retires version 1 of the persona and target company prompts and
-- activates version 2 (suite 347). The story below starts from the lifecycle before it, so
-- both capabilities go back to version 1 active and version 2 as seeded, inside this suite's
-- own rolled-back transaction, as suites 344 and 345 do for the news prompt.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002');
update app.ai_prompt_versions set retired_at = null
where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

-- Objects, ledger and grants.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261119224220'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor because the change is additive');

create temporary table persona_doors (signature text primary key, runtime_role text) on commit drop;
insert into persona_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_searches(uuid, uuid, uuid)', 'provena_web'),
  ('private.check_autonomous_sourcing_persona_prompt(uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_persona_stage(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_persona(uuid, uuid, uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_persona_v3(uuid, uuid, uuid)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_persona(uuid, text, jsonb, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.finalize_autonomous_sourcing_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.autonomous_sourcing_persona_json_is_valid(jsonb, smallint, uuid)', null),
  ('private.autonomous_sourcing_persona_reserve_micro_usd()', null),
  ('private.interrupt_autonomous_sourcing_personas(uuid)', null),
  ('private.autonomous_sourcing_personas_settled(uuid)', null);
grant select on persona_doors to public;

select has_function('private', 'load_autonomous_sourcing_searches',
  array['uuid', 'uuid', 'uuid'], 'the Searches read door exists');
select has_function('private', 'check_autonomous_sourcing_persona_prompt',
  array['uuid'], 'the prompt gate exists');
select has_function('private', 'claim_autonomous_sourcing_persona_stage',
  array['uuid'], 'the persona claim door exists');
select has_function('private', 'begin_autonomous_sourcing_persona',
  array['uuid', 'uuid', 'uuid'], 'the persona begin door exists');
select has_function('private', 'complete_autonomous_sourcing_persona',
  array['uuid', 'text', 'jsonb', 'text', 'integer', 'integer', 'bigint', 'text'],
  'the persona complete door exists');
select has_function('private', 'autonomous_sourcing_persona_json_is_valid',
  array['jsonb', 'smallint', 'uuid'], 'the persona shape helper exists');
select has_function('private', 'autonomous_sourcing_persona_reserve_micro_usd',
  array[]::text[], 'the reserve helper exists');
select has_function('private', 'interrupt_autonomous_sourcing_personas',
  array['uuid'], 'the persona interrupt helper exists');
select has_function('private', 'autonomous_sourcing_personas_settled',
  array['uuid'], 'the settled helper exists');

select is((select pg_catalog.count(*)::integer
  from persona_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'web doors run only as the web runtime, worker doors only as the worker runtime, helpers as no role');

-- The new table: no application login reaches it.
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.autonomous_sourcing_cycle_personas'::pg_catalog.regclass),
  'row-level security is enabled on the cycle personas table');
select is((
  select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_cycle_personas', privilege.privilege_name)),
  0, 'the web and worker runtimes hold no privilege on the cycle personas table');
select ok(pg_catalog.has_table_privilege('provena_backup',
  'app.autonomous_sourcing_cycle_personas', 'select'),
  'the backup role can read the cycle personas table');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname)
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.autonomous_sourcing_cycle_personas'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the cycle personas table');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_persona_versions', privilege.privilege_name)),
  0, 'the web and worker runtimes still hold no privilege on the persona versions table');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (
    'app.autonomous_sourcing_cycle_personas'::pg_catalog.regclass,
    'app.autonomous_sourcing_persona_versions'::pg_catalog.regclass)
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of the persona tables was cut at 63 characters');

-- The prompt row: seeded inactive and never retired.

-- Migration 20261120105203 activates v1 (suite 320). This suite proves the gate
-- before that activation as well as after it, so it returns v1 to its seeded
-- lifecycle inside its own rolled-back transaction, as suite 135 rewinds the
-- classification prompt, and activates it again below.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id = 'a6000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_persona' and prompt_row.version_number = 1), 1,
  'exactly one version 1 persona prompt row is seeded');
select is((select prompt_row.id::text || ':' || prompt_row.version_number::text || ':'
    || prompt_row.provider || ':' || prompt_row.model_default || ':'
    || coalesce(prompt_row.reasoning_effort, '-') || ':'
    || (prompt_row.activated_at is null)::text || ':' || (prompt_row.retired_at is null)::text
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_persona' and prompt_row.version_number = 1),
  'a6000000-0000-4000-8000-000000000001:1:openai:gpt-5.6-luna:low:true:true',
  'the persona prompt is version 1, on the priced model, at low effort, inactive and not retired');
select is((select prompt_row.schema_hash from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_persona' and prompt_row.version_number = 1),
  (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'autonomous_sourcing_persona' and prompt_row.version_number = 1),
  'the stored schema hash is the hash of the stored schema');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_persona' and prompt_row.version_number = 1),
  'f9cf16b3b3875d3cf2c16664e660e3d108c887722f7b0315f6ec6e725f8b4eca', 'the persona prompt template is the reviewed text');
select is((select prompt_row.schema_hash from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_persona' and prompt_row.version_number = 1),
  'ca7e8552eef4ff2fc60915263f4427a9f47917b8a4d103991af85581d67aeede', 'the persona prompt schema is the reviewed schema');
set local role provena_migrator;
select throws_ok($$insert into app.ai_prompt_versions (id, capability, version_number,
  provider, model_default, prompt_template, output_schema_json, schema_hash) values (
  pg_catalog.gen_random_uuid(), 'autonomous_sourcing_persona', 1, 'openai',
  'gpt-5.6-luna', 'x', '{}'::jsonb, 'x')$$, '23505', null,
  'a second version 1 of the persona prompt is refused');
reset role;


-- Fixtures: ids 3150xx. 01-03 auth users, 11-13 Members, 21 Company, 41 Company
-- Brain, 51 its version, 31-79 Roles (a Role n has id 3150n).
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000031501'),
  ('00000000-0000-4000-8000-000000031502');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000315' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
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

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000031501',
   'persona-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000031502',
   'persona-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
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
  (pg_temp.tid(21), 'Persona Alpha', 'persona-alpha', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'persona-fixture', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51)
where id = pg_temp.tid(41);
-- Two companies per cycle, so the plan cap is easy to see.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 50, 2);

-- A Role with an approved Role Brain: the given target companies, then items in
-- every section the persona reads and in every section it must never read.
create function pg_temp.mk_role(p_n integer, p_targets text[], p_extra_must_haves integer default 0)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n), pg_temp.tid(21), 'Persona Role ' || p_n::text, 'active',
    'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'persona-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values
    (new_version_id, 'seniority-1', 'seniority', 'Senior individual contributor', 0, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'seniority-2', 'seniority', 'Can lead a small team', 1, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'location-1', 'location_rule', 'Based in London or remote in the UK', 0, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'background-1', 'target_background', 'Payments or fintech infrastructure', 0, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'must-1', 'must_have', 'Has run an on-call rota', 0, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'nice-1', 'nice_to_have', 'Speaks at conferences', 0, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'anti-1', 'anti_pattern', 'Job hopper', 0, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'salary-1', 'salary_band', 'Salary band 100 to 120', 0, 'human_authored', pg_temp.tid(11)),
    (new_version_id, 'selling-1', 'selling_point', 'Equity and a four-day week', 0, 'human_authored', pg_temp.tid(11));
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'must-x' || extra.n::text, 'must_have',
    pg_catalog.repeat('m', 1200), extra.n, 'human_authored', pg_temp.tid(11)
  from pg_catalog.generate_series(1, p_extra_must_haves) as extra(n);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[], integer) to public;

select pg_temp.mk_role(31, array['Aurora Pay', 'Borealis Bank', 'Cobalt Cards', 'Dune Data']);
select pg_temp.mk_role(32, array['Eagle Pay', 'Fjord Bank'], 25);
select pg_temp.mk_role(33, array['Gale Pay', 'Harbor Bank']);
select pg_temp.mk_role(34, array['Iris Pay', 'Jade Bank']);
select pg_temp.mk_role(35, array['Kite Pay', 'Lark Bank']);
select pg_temp.mk_role(36, array['Maple Pay', 'Nova Bank']);
select pg_temp.mk_role(37, array['Opal Pay', 'Pine Bank']);
select pg_temp.mk_role(38, array['Quartz Pay', 'Reef Bank']);
select pg_temp.mk_role(39, array['Sage Pay', 'Tide Bank']);
select pg_temp.mk_role(40, array['Umber Pay', 'Vale Bank']);
select pg_temp.mk_role(41, array['Willow Pay', 'Xenon Bank']);
select pg_temp.mk_role(42, array['Yarrow Pay', 'Zephyr Bank']);
select pg_temp.mk_role(43, array['Ash Pay', 'Birch Bank']);
select pg_temp.mk_role(44, array['Cedar Pay', 'Dogwood Bank']);
select pg_temp.mk_role(45, array['Elm Pay', 'Fir Bank']);
select pg_temp.mk_role(46, array['Gum Pay', 'Hazel Bank']);
select pg_temp.mk_role(47, array['Ivy Pay']);
select pg_temp.mk_role(48, array['Juniper Pay']);
select pg_temp.mk_role(49, array['Larch Pay']);
select pg_temp.mk_role(50, array['Moss Pay']);
select pg_temp.mk_role(51, array['Nettle Pay']);
select pg_temp.mk_role(52, array['Pearl Pay', 'Quill Bank']);
select pg_temp.mk_role(53, array['Rune Pay', 'Slate Bank']);
update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 99999
where role_id = pg_temp.tid(36);
reset role;

-- A cycle the way production gets one: the Member requests it, the worker's target
-- stage claims it and builds the target list, every identified company is queued,
-- and the claim is released so the persona stage can take it.
create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on cycle_tokens to public;
create function pg_temp.open_cycle(p_role integer, p_pin integer default null,
  p_exclude integer default null, p_unqueue integer default null) returns uuid
language plpgsql as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000031501', pg_temp.tid(p_role),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(requested.cycle_id);
  perform 1 from private.release_autonomous_sourcing_cycle(requested.cycle_id,
    claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_row set
    status = 'queued',
    provider_company_id = 'exa-' || p_role::text || '-' || target_row.rank::text,
    domain = 'company-' || target_row.rank::text || '.example.test'
  where target_row.role_id = pg_temp.tid(p_role) and target_row.status = 'pending_lookup'
    and target_row.rank is distinct from p_unqueue;
  update app.autonomous_sourcing_target_companies as target_row set
    pinned = true, pinned_at = pg_catalog.now()
  where target_row.role_id = pg_temp.tid(p_role) and target_row.rank = p_pin;
  update app.autonomous_sourcing_target_companies as target_row set
    excluded = true, removed_at = pg_catalog.now()
  where target_row.role_id = pg_temp.tid(p_role) and target_row.rank = p_exclude;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
grant execute on function pg_temp.open_cycle(integer, integer, integer, integer) to public;

-- The latest cycle of a Role, a target of a Role by its rank, and the cycle's row
-- for a target.
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role)))::uuid
$function$;
create function pg_temp.tgt(p_role integer, p_rank integer) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.rank = %s$q$,
    pg_temp.tid(p_role), p_rank))::uuid
$function$;
create function pg_temp.row_of(p_cycle uuid, p_target uuid) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select persona_row.id::text
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.cycle_id = %L and persona_row.target_company_id = %L$q$,
    p_cycle, p_target))::uuid
$function$;
create function pg_temp.rstate(p_row uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select persona_row.status || ':'
    || coalesce(persona_row.skip_reason, '-') || ':' || persona_row.attempt_count::text
    || ':' || persona_row.cost_micro_usd::text || ':' || persona_row.persona_reused::text
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.id = %L$q$, p_row))
$function$;
create function pg_temp.cstate(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.status || ':'
    || coalesce(cycle_row.stop_reason, '-') || ':' || cycle_row.cost_micro_usd::text
    || ':' || cycle_row.companies_planned::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, p_cycle))
$function$;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
grant execute on function pg_temp.cyc(integer), pg_temp.tgt(integer, integer),
  pg_temp.row_of(uuid, uuid), pg_temp.rstate(uuid), pg_temp.cstate(uuid),
  pg_temp.tok(uuid) to public;

create function pg_temp.pclaim(p_cycle uuid) returns text language plpgsql as $function$
declare claimed record;
begin
  select * into claimed from private.claim_autonomous_sourcing_persona_stage(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  return claimed.outcome || ':' || coalesce(pg_catalog.jsonb_array_length(claimed.pending_json)::text, '-');
end
$function$;
-- Begin one attempt for a company and remember its run.
create temporary table persona_runs (row_id uuid not null, run_id uuid not null,
  made serial) on commit drop;
grant all on persona_runs to public;
grant all on sequence persona_runs_made_seq to public;
create function pg_temp.pbegin(p_cycle uuid, p_row uuid, p_token uuid default null)
returns text language plpgsql as $function$
declare begun record;
begin
  select * into begun from private.begin_autonomous_sourcing_persona(
    p_cycle, coalesce(p_token, pg_temp.tok(p_cycle)), p_row);
  if begun.ai_run_id is not null then
    insert into pg_temp.persona_runs (row_id, run_id) values (p_row, begun.ai_run_id);
  end if;
  return begun.outcome;
end
$function$;
create function pg_temp.run_of(p_row uuid) returns uuid language sql as $function$
  select entry.run_id from pg_temp.persona_runs as entry
  where entry.row_id = p_row order by entry.made desc limit 1
$function$;
-- A valid persona for a target, with the given titles.
create function pg_temp.pj(p_target uuid, p_titles text default 'Staff Engineer')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array(p_titles, 'Engineering Manager'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
create function pg_temp.pdone(p_row uuid, p_outcome text, p_persona jsonb default null,
  p_error text default null, p_cost bigint default null, p_status text default 'unknown')
returns text language sql as $function$
  select done.outcome || ':' || coalesce(done.version_number::text, '-') || ':'
    || coalesce(done.row_status, '-')
  from private.complete_autonomous_sourcing_persona(pg_temp.run_of(p_row), p_outcome,
    p_persona, p_error, 100, 50, p_cost, p_status) as done
$function$;
grant execute on function pg_temp.pclaim(uuid), pg_temp.pbegin(uuid, uuid, uuid),
  pg_temp.run_of(uuid), pg_temp.pj(uuid, text),
  pg_temp.pdone(uuid, text, jsonb, text, bigint, text) to public;

-- A cycle that is requested and left queued.
create function pg_temp.request_cycle(p_role integer) returns uuid language plpgsql
as $function$
declare caller text := current_user; requested record;
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000031501', pg_temp.tid(p_role),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
-- Seed a persona version for a target, written against the Role's approved Brain version.
create function pg_temp.seed_persona(p_target uuid, p_version integer default 1)
returns uuid language plpgsql as $function$
declare new_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_versions
    (id, role_id, target_company_id, version_number, origin, schema_version, persona_json,
     rationale, created_by_member_id, role_brain_version_id)
    select %L, target_row.role_id, target_row.id, %s, 'human_edit', 1, %L::jsonb,
      'Senior engineers who run payment systems at scale.', %L,
      brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row
    join app.role_brains as brain_row on brain_row.role_id = target_row.role_id
    where target_row.id = %L$q$, new_id, p_version, pg_temp.pj(p_target)::text,
    pg_temp.tid(11), p_target));
  return new_id;
end
$function$;
-- End a cycle the plain way, so the Role can open another.
create function pg_temp.end_cycle(p_cycle uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
    set status = 'completed', completed_at = pg_catalog.now() where id = %L$q$, p_cycle))
$function$;
-- Approve a second Role Brain version with the same items.
create function pg_temp.next_brain_version(p_role integer) returns void language plpgsql
as $function$
declare new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    with old_version as (
      select brain_row.id as brain_id, brain_row.latest_approved_version_id as version_id
      from app.role_brains as brain_row where brain_row.role_id = %L),
    new_version as (
      insert into app.role_brain_versions (id, role_brain_id, version_number, source,
        schema_version, content_checksum, section_coverage_json, created_by_member_id,
        seniority_band_json)
      select %L, old_version.brain_id, 2, 'human_edit', 1, 'persona-fixture-next', '{}'::jsonb, %L,
        '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
      from old_version returning id)
    insert into app.role_brain_items (role_brain_version_id, stable_key, section,
      display_text, ordinal, origin_kind, created_by_member_id)
    select %L, item_row.stable_key, item_row.section, item_row.display_text, item_row.ordinal,
      item_row.origin_kind, item_row.created_by_member_id
    from app.role_brain_items as item_row join old_version
      on item_row.role_brain_version_id = old_version.version_id
    cross join new_version$q$, pg_temp.tid(p_role), new_version_id, pg_temp.tid(11),
    new_version_id));
  perform pg_temp.x(pg_catalog.format($q$update app.role_brains set
    current_version_id = %L, latest_approved_version_id = %L where role_id = %L$q$,
    new_version_id, new_version_id, pg_temp.tid(p_role)));
end
$function$;
grant execute on function pg_temp.request_cycle(integer), pg_temp.seed_persona(uuid, integer),
  pg_temp.end_cycle(uuid), pg_temp.next_brain_version(integer) to public;

-- The stored persona shape. Each mutation of a valid persona fails the shape check
-- and nothing else.
create function pg_temp.ins_version(p_target uuid, p_json jsonb,
  p_origin text default 'human_edit', p_rationale text default null,
  p_schema smallint default 1, p_member boolean default true,
  p_version integer default 77) returns text
language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_versions
    (role_id, target_company_id, version_number, origin, schema_version, persona_json,
     rationale, created_by_member_id, role_brain_version_id)
    select target_row.role_id, target_row.id, %s, %L, %s, %L::jsonb, %L, %L,
      brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row
    join app.role_brains as brain_row on brain_row.role_id = target_row.role_id
    where target_row.id = %L$q$,
    p_version, p_origin, p_schema, p_json::text,
    coalesce(p_rationale, p_json ->> 'rationale'),
    case when p_member then pg_temp.tid(11)::text end, p_target))
$function$;
grant execute on function pg_temp.ins_version(uuid, jsonb, text, text, smallint, boolean,
  integer) to public;

select pg_temp.open_cycle(31, 3, 1);
select pg_temp.open_cycle(47);

select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_temp.pj(pg_temp.tgt(47, 1))), 'ok',
  'a valid persona is stored');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1),
    pg_temp.pj(pg_temp.tgt(47, 1)) || '{"age": 30}'::jsonb),
  'autonomous_sourcing_persona_versions_shape_check', 'an extra key is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1),
    pg_temp.pj(pg_temp.tgt(47, 1)) - 'minTenureMonths'),
  'autonomous_sourcing_persona_versions_shape_check', 'a missing key is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{titles}',
    '["a","b","c","d","e","f","g","h","i"]'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'nine titles are refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{titles}', '[]'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'no titles are refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{experienceYears}', '{"min": 9, "max": 3}'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'a range that ends before it starts is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{experienceYears}', '{"min": 3, "max": null}'::jsonb)),
  'ok', 'an open-ended range is stored');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{experienceYears}', '{"min": 3.5, "max": null}'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'a fractional year is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{company,targetCompanyId}',
    pg_catalog.to_jsonb(pg_temp.tgt(31, 1)::text))),
  'autonomous_sourcing_persona_versions_shape_check', 'a persona naming another company is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{schemaVersion}', '2'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'schema version 2 inside the persona is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_temp.pj(pg_temp.tgt(47, 1)),
    'human_edit', null, 2::smallint),
  'autonomous_sourcing_persona_versions_shape_check', 'schema version 2 on the row is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{rationale}', '"Line one.\nLine two."'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'a rationale with a line break is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{employment}', '"retired"'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'an employment outside the closed set is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{minTenureMonths}', '121'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'a tenure past ten years is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_catalog.jsonb_set(
    pg_temp.pj(pg_temp.tgt(47, 1)), '{titles}', '[" Padded"]'::jsonb)),
  'autonomous_sourcing_persona_versions_shape_check', 'a padded title is refused');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_temp.pj(pg_temp.tgt(47, 1)),
    'agent', null, 1::smallint, false),
  'autonomous_sourcing_persona_versions_agent_run_check',
  'an agent persona needs its AI run and its cycle');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_temp.pj(pg_temp.tgt(47, 1)),
    'human_edit', 'A different rationale.'),
  'autonomous_sourcing_persona_versions_rationale_check',
  'a rationale that differs from the persona is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_versions
    (role_id, target_company_id, version_number, origin, schema_version, persona_json,
     rationale, created_by_member_id, role_brain_version_id)
    select target_row.role_id, target_row.id, 77, 'human_edit', 1, %L::jsonb, %L, %L, null
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    pg_temp.pj(pg_temp.tgt(47, 1))::text, 'Senior engineers who run payment systems at scale.',
    pg_temp.tid(11), pg_temp.tgt(47, 1))),
  '23502', 'a persona names the Role Brain version it was written against');

-- A persona version cannot be changed or removed, even by its owner.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_versions
    (id, role_id, target_company_id, version_number, origin, schema_version, persona_json,
     rationale, created_by_member_id, role_brain_version_id)
    select pg_temp.tid(61), target_row.role_id, target_row.id, 1, 'human_edit', 1, %L::jsonb,
      %L, %L, brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row
    join app.role_brains as brain_row on brain_row.role_id = target_row.role_id
    where target_row.id = %L$q$,
    pg_temp.pj(pg_temp.tgt(47, 1))::text, 'Senior engineers who run payment systems at scale.',
    pg_temp.tid(11), pg_temp.tgt(47, 1)));
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_persona_versions set rationale = 'x' where id = %L$q$,
  pg_temp.tid(61))), '55000', 'a saved persona cannot be updated');
select is(pg_temp.trap(pg_catalog.format(
  $q$delete from app.autonomous_sourcing_persona_versions where id = %L$q$,
  pg_temp.tid(61))), '55000', 'a saved persona cannot be deleted');
select is(pg_temp.ins_version(pg_temp.tgt(47, 1), pg_temp.pj(pg_temp.tgt(47, 1)),
    'human_edit', null, 1::smallint, true, 1),
  'autonomous_sourcing_persona_versions_target_version_key',
  'a company has one persona per version number');

-- The cycle persona row's own checks.
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (role_id, cycle_id, target_company_id, rank, status, settled_at)
  values (%L, %L, %L, 1, 'ready', pg_catalog.now())$q$,
  pg_temp.tid(31), pg_temp.cyc(31), pg_temp.tgt(31, 4))),
  'autonomous_sourcing_cycle_personas_ready_check', 'a ready company needs its persona');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (role_id, cycle_id, target_company_id, rank, status, settled_at)
  values (%L, %L, %L, 1, 'skipped', pg_catalog.now())$q$,
  pg_temp.tid(31), pg_temp.cyc(31), pg_temp.tgt(31, 4))),
  'autonomous_sourcing_cycle_personas_skipped_check', 'a skipped company needs its reason');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (role_id, cycle_id, target_company_id, rank, status, attempt_count)
  values (%L, %L, %L, 1, 'pending', 3)$q$,
  pg_temp.tid(31), pg_temp.cyc(31), pg_temp.tgt(31, 4))),
  'autonomous_sourcing_cycle_personas_attempts_check', 'a company has at most two attempts');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (role_id, cycle_id, target_company_id, rank, status, persona_version_id, settled_at)
  values (%L, %L, %L, 1, 'ready', %L, pg_catalog.now())$q$,
  pg_temp.tid(31), pg_temp.cyc(31), pg_temp.tgt(31, 4), pg_temp.tid(61))),
  'autonomous_sourcing_cycle_personas_persona_fkey',
  'a company cannot point at another company''s persona');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (role_id, cycle_id, target_company_id, rank, status)
  values (%L, %L, %L, 1, 'drafting')$q$,
  pg_temp.tid(31), pg_temp.cyc(31), pg_temp.tgt(31, 4))),
  'autonomous_sourcing_cycle_personas_drafting_check', 'a drafting company needs its AI run');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (role_id, cycle_id, target_company_id, rank, status, persona_reused)
  values (%L, %L, %L, 1, 'pending', true)$q$,
  pg_temp.tid(31), pg_temp.cyc(31), pg_temp.tgt(31, 4))),
  'autonomous_sourcing_cycle_personas_reused_check', 'only a ready company reuses a persona');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (role_id, cycle_id, target_company_id, rank, status, settled_at)
  values (%L, %L, %L, 1, 'pending', pg_catalog.now())$q$,
  pg_temp.tid(31), pg_temp.cyc(31), pg_temp.tgt(31, 4))),
  'autonomous_sourcing_cycle_personas_settled_check',
  'a company that is still waiting has no settlement time');

-- The prompt gate.
set local role provena_worker;
select is((select gate.outcome from private.check_autonomous_sourcing_persona_prompt(
  pg_temp.cyc(31)) as gate), 'unavailable', 'with no active prompt the gate says unavailable');
select is((select gate.outcome from private.check_autonomous_sourcing_persona_prompt(null) as gate),
  'not_found', 'a missing cycle id is not found');
select is((select gate.outcome from private.check_autonomous_sourcing_persona_prompt(
  pg_catalog.gen_random_uuid()) as gate), 'not_found', 'an unknown cycle is not found');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(31)), 'planning:-:0:0',
  'the gate wrote nothing and spent nothing');
select pg_temp.x($q$update app.ai_prompt_versions set activated_at = pg_catalog.now()
  where capability = 'autonomous_sourcing_persona' and version_number = 1$q$);
select pg_temp.open_cycle(50);
select pg_temp.end_cycle(pg_temp.cyc(50));
set local role provena_worker;
select is((select gate.outcome || ':' || (gate.prompt_version_id is not null)::text
  from private.check_autonomous_sourcing_persona_prompt(pg_temp.cyc(31)) as gate),
  'available:true', 'with the prompt active the gate says available and names it');
select is((select gate.outcome from private.check_autonomous_sourcing_persona_prompt(
  pg_temp.cyc(50)) as gate), 'stale', 'a completed cycle is stale at the gate');

-- The claim plans the cycle's companies once.
select is(pg_temp.pclaim(null), 'not_found:-', 'a missing cycle id is not found');
select is(pg_temp.pclaim(pg_catalog.gen_random_uuid()), 'not_found:-',
  'an unknown cycle is not found');
select is(pg_temp.pclaim(pg_temp.cyc(50)), 'stale:-', 'a completed cycle cannot be claimed');
reset role;
select is((select pg_temp.request_cycle(48) is not null), true, 'a cycle is requested and left queued');
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(48)), 'stale:-',
  'a cycle that has not built its target list cannot be claimed for personas');
select is(pg_temp.pclaim(pg_temp.cyc(31)), 'claimed:2', 'a planning cycle is claimed with two companies to write');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.rank::text, ','
    order by persona_row.rank)
  from app.autonomous_sourcing_cycle_personas as persona_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = persona_row.target_company_id
  where persona_row.cycle_id = %L$q$, pg_temp.cyc(31))), '3,2',
  'the plan holds the pinned company first, then by rank, up to the policy''s two, and leaves the excluded and the rest');
select is(pg_temp.q(pg_catalog.format($q$select (cycle_row.personas_planned_at is not null)::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(31))),
  'true', 'the cycle records that it planned its personas');
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(31)), 'busy:-', 'a live lease is busy');
select is((select claimed.outcome from private.release_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_temp.tok(pg_temp.cyc(31))) as claimed), 'released',
  'the persona claim is released through the cycle release door');
select is(pg_temp.pclaim(pg_temp.cyc(31)), 'claimed:2', 'the next step claims again');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_cycle_personas as persona_row where persona_row.cycle_id = %L$q$,
  pg_temp.cyc(31))), '2', 'the plan is made once');

-- A company is reused only when its newest persona was written against the cycle's Role Brain version.
select pg_temp.open_cycle(33);
select pg_temp.seed_persona(pg_temp.tgt(33, 1));
select pg_temp.end_cycle(pg_temp.cyc(33));
select pg_temp.open_cycle(33);
select pg_temp.open_cycle(34);
select pg_temp.seed_persona(pg_temp.tgt(34, 1));
select pg_temp.end_cycle(pg_temp.cyc(34));
select pg_temp.next_brain_version(34);
select pg_temp.open_cycle(34);
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(33)), 'claimed:1',
  'a company with a current persona is not waiting to be written');
select is(pg_temp.pclaim(pg_temp.cyc(34)), 'claimed:2',
  'a company whose persona predates the cycle''s Role Brain version is written again');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(33), pg_temp.tgt(33, 1))), 'ready:-:0:0:true',
  'the reused persona is ready with no attempt and no cost');
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(33), pg_temp.tgt(33, 2))), 'pending:-:0:0:false',
  'a company with no persona waits');
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(34), pg_temp.tgt(34, 1))), 'pending:-:0:0:false',
  'an older Role Brain version''s persona is not reused');
select is(pg_temp.q(pg_catalog.format($q$select (persona_row.persona_version_id is not null)::text
  from app.autonomous_sourcing_cycle_personas as persona_row where persona_row.id = %L$q$,
  pg_temp.row_of(pg_temp.cyc(33), pg_temp.tgt(33, 1)))), 'true',
  'the reused row points at the earlier persona version');

-- Begin: admission of one attempt.
create function pg_temp.run_count() returns bigint language sql as $function$
  select pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_runs
    where capability = 'autonomous_sourcing_persona'$q$)::bigint
$function$;
grant execute on function pg_temp.run_count() to public;

select pg_temp.open_cycle(35);
select pg_temp.open_cycle(32);
select pg_temp.open_cycle(36);
select pg_temp.open_cycle(37);
select pg_temp.open_cycle(38);
select pg_temp.open_cycle(39);
select pg_temp.open_cycle(40);
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(35)), 'claimed:2', 'the begin cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(32)), 'claimed:2', 'the input cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(36)), 'claimed:2', 'the monthly cap cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(37)), 'claimed:2', 'the cycle cap cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(38)), 'claimed:2', 'the switch-off cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(39)), 'claimed:2', 'the inactive Role cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(40)), 'claimed:2', 'the lease cycle is claimed');
reset role;

-- Refusals write nothing.
select is(pg_temp.run_count(), 0::bigint, 'no persona AI run exists before the first admission');
set local role provena_worker;
select is((select begun.outcome from private.begin_autonomous_sourcing_persona(
  null, pg_temp.tok(pg_temp.cyc(35)), pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))) as begun),
  'invalid_request', 'a missing cycle id is invalid');
select is((select begun.outcome from private.begin_autonomous_sourcing_persona(
  pg_temp.cyc(35), null, pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))) as begun),
  'invalid_request', 'a missing token is invalid');
select is((select begun.outcome from private.begin_autonomous_sourcing_persona(
  pg_temp.cyc(35), pg_temp.tok(pg_temp.cyc(35)), null) as begun),
  'invalid_request', 'a missing row id is invalid');
select is((select begun.outcome from private.begin_autonomous_sourcing_persona(
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))) as begun),
  'not_found', 'an unknown cycle is not found');
select is(pg_temp.pbegin(pg_temp.cyc(35), pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1)),
  pg_catalog.gen_random_uuid()), 'stale', 'another token is stale');
select is(pg_temp.pbegin(pg_temp.cyc(35), pg_catalog.gen_random_uuid()), 'not_found',
  'an unknown row is not found');
select is(pg_temp.pbegin(pg_temp.cyc(35), pg_temp.row_of(pg_temp.cyc(36), pg_temp.tgt(36, 1))),
  'not_found', 'a row of another cycle is not found');
reset role;
select is(pg_temp.run_count(), 0::bigint, 'the refusals wrote no AI run');

-- Admitted.
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(35), pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))),
  'admitted', 'a pending company is admitted');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))),
  'drafting:-:1:0:false', 'the company is drafting on its first attempt');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.provider
    || ':' || run_row.model || ':' || run_row.idempotency_key || ':'
    || (run_row.started_at is not null)::text || ':' || (run_row.completed_at is null)::text
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.run_of(
    pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))))),
  'processing:openai:gpt-5.6-luna:autonomous-sourcing-persona:'
    || pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))::text || ':1:true:true',
  'one processing AI run is written under the attempt''s key');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.array_to_string(array(
    select key_name from pg_catalog.jsonb_object_keys(run_row.input_manifest_json) as key_name
    order by key_name collate "C"), ',')
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.run_of(
    pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))))),
  'attemptNumber,cycleId,cyclePersonaId,promptVersionId,roleBrainItemIds,roleBrainVersionId,schemaVersion,targetCompanyId',
  'the manifest names the attempt, its ids and the Brain items sent, and no text');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_array_length(
    run_row.input_manifest_json -> 'roleBrainItemIds')::text
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.run_of(
    pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))))),
  '5', 'the manifest lists the five items sent: two seniority, one location, one background, one must-have');
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(35), pg_temp.row_of(pg_temp.cyc(35), pg_temp.tgt(35, 1))),
  'already_settled', 'a company that is drafting is not admitted again');
reset role;
select is(pg_temp.run_count(), 1::bigint, 'a refused second admission wrote no AI run');

-- The input holds the four sections and nothing else, from the pinned version.
select pg_temp.next_brain_version(32);
select pg_temp.x(pg_catalog.format($q$insert into app.role_brain_items (role_brain_version_id,
    stable_key, section, display_text, ordinal, origin_kind, created_by_member_id)
  select brain_row.latest_approved_version_id, 'newer-1', 'must_have', 'Newer draft only', 99,
    'human_authored', %L from app.role_brains as brain_row where brain_row.role_id = %L$q$,
  pg_temp.tid(11), pg_temp.tid(32)));
set local role provena_worker;
create temporary table begin_input (input_json jsonb, target_json jsonb) on commit drop;
grant all on begin_input to public;
insert into begin_input
select begun.input_json, begun.target_json from private.begin_autonomous_sourcing_persona(pg_temp.cyc(32),
  pg_temp.tok(pg_temp.cyc(32)), pg_temp.row_of(pg_temp.cyc(32), pg_temp.tgt(32, 1))) as begun;
select is((select pg_catalog.array_to_string(array(
    select key_name from begin_input, pg_catalog.jsonb_object_keys(input_json) as key_name
    order by key_name collate "C"), ',')),
  'roleBrain,roleTitle,targetCompany', 'the input holds the Role title, the company and the Brain');
select is((select pg_catalog.array_to_string(array(
    select key_name from begin_input,
      pg_catalog.jsonb_object_keys(input_json -> 'roleBrain') as key_name
    order by key_name collate "C"), ',')),
  'locationRule,mustHave,seniority,targetBackground', 'the Brain part holds the four sections');
select is((select input_json #>> '{roleTitle}' || ':' || (input_json #>> '{targetCompany,name}')
    || ':' || (input_json #>> '{targetCompany,domain}') from begin_input),
  'Persona Role 32:Eagle Pay:company-1.example.test',
  'the Role title and the company name and domain are the stored ones');
select is((select (target_json ->> 'targetCompanyId' = pg_temp.tgt(32, 1)::text)::text || ':'
    || (target_json ->> 'providerCompanyId') || ':' || (target_json ->> 'sourceGroup')
  from begin_input), 'true:exa-32-1:mentioned',
  'the door returns the company''s id, provider id and source group apart from the model input');
select is((select (input_json::text !~ 'exa-32-1')::text from begin_input), 'true',
  'the provider id is never part of the model input');
select is((select pg_catalog.jsonb_array_length(input_json #> '{roleBrain,mustHave}')::text
  from begin_input), '20', 'at most twenty items go to a section');
select is((select pg_catalog.max(pg_catalog.char_length(item ->> 'text'))::text
  from begin_input, pg_catalog.jsonb_array_elements(input_json #> '{roleBrain,mustHave}') as item),
  '1000', 'an item is cut at 1,000 characters');
select is((select (input_json::text !~ '(Salary band|Equity and|Job hopper|Speaks at|Newer draft only|Fjord Bank)')::text
  from begin_input), 'true',
  'salary, selling points, anti-patterns, nice-to-haves, other companies and a newer draft never reach the model');
select is((select (item ->> 'itemId' is not null and item ->> 'text' is not null
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(item)) = 2)::text
  from begin_input, pg_catalog.jsonb_array_elements(input_json #> '{roleBrain,seniority}') as item
  limit 1), 'true', 'an item is its id and its text');
reset role;

-- The caps, with the reserve of every attempt in flight.
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 74900001 where id = %L$q$, pg_temp.cyc(37)));
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(37), pg_temp.row_of(pg_temp.cyc(37), pg_temp.tgt(37, 1))),
  'admitted', 'an attempt that fits under the cycle cap is admitted');
select is(pg_temp.pbegin(pg_temp.cyc(37), pg_temp.row_of(pg_temp.cyc(37), pg_temp.tgt(37, 2))),
  'cycle_cap_reached', 'the second attempt does not fit once the first holds its reserve');
select is(pg_temp.pbegin(pg_temp.cyc(36), pg_temp.row_of(pg_temp.cyc(36), pg_temp.tgt(36, 1))),
  'admitted', 'an attempt that fits under the monthly cap is admitted');
select is(pg_temp.pbegin(pg_temp.cyc(36), pg_temp.row_of(pg_temp.cyc(36), pg_temp.tgt(36, 2))),
  'monthly_cap_reached', 'the second attempt does not fit once the first holds its reserve');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(36), pg_temp.tgt(36, 2))),
  'pending:-:0:0:false', 'a refused company stays pending');
select is(pg_temp.run_count(), 4::bigint, 'only the four admissions wrote an AI run');

-- The switch, the Role, the lease and the token.
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set enabled = false where role_id = %L$q$, pg_temp.tid(38)));
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived',
  archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(39)));
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
  pg_catalog.now() - interval '1 second' where id = (select job_run_id
  from app.autonomous_sourcing_cycles where id = %L)$q$, pg_temp.cyc(40)));
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(38), pg_temp.row_of(pg_temp.cyc(38), pg_temp.tgt(38, 1))),
  'not_enabled', 'a switched-off Role is not admitted');
select is(pg_temp.pbegin(pg_temp.cyc(39), pg_temp.row_of(pg_temp.cyc(39), pg_temp.tgt(39, 1))),
  'role_inactive', 'an archived Role is not admitted');
select is(pg_temp.pbegin(pg_temp.cyc(40), pg_temp.row_of(pg_temp.cyc(40), pg_temp.tgt(40, 1))),
  'stale', 'an expired lease is stale');
reset role;
select is(pg_temp.run_count(), 4::bigint, 'the refusals wrote no AI run');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_cycle_personas as persona_row
  where persona_row.cycle_id in (%L, %L, %L) and persona_row.status = 'pending'$q$,
  pg_temp.cyc(38), pg_temp.cyc(39), pg_temp.cyc(40))), '6', 'the refused companies are still pending');

-- Complete: settle one attempt and charge its cost.
select pg_temp.open_cycle(41);
select pg_temp.open_cycle(42);
select pg_temp.open_cycle(43);
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(41)), 'claimed:2', 'the success cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(42)), 'claimed:2', 'the retry cycle is claimed');
select is(pg_temp.pclaim(pg_temp.cyc(43)), 'claimed:2', 'the unavailable cycle is claimed');
select is(pg_temp.pbegin(pg_temp.cyc(41), pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1))), 'admitted',
  'the first success attempt is admitted');
select is(pg_temp.pbegin(pg_temp.cyc(41), pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2))), 'admitted',
  'the second success attempt is admitted');

select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1)), 'succeeded',
    pg_temp.pj(pg_temp.tgt(41, 1)), null, 2500, 'calculated'),
  'recorded:1:ready', 'a valid persona is saved as version 1 and the company is ready');
select throws_ok(pg_catalog.format($q$select * from private.complete_autonomous_sourcing_persona(
    %L, 'succeeded', %L::jsonb, null, 1, 1, null, 'calculated')$q$,
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2))),
  pg_temp.pj(pg_temp.tgt(41, 2))::text), '22023', null,
  'a calculated cost with no amount is refused');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2)), 'succeeded',
    pg_catalog.jsonb_set(pg_temp.pj(pg_temp.tgt(41, 2)), '{company,providerCompanyId}', '"other"'),
    null, 2500, 'calculated'),
  'invalid_request:-:-', 'a persona that names another provider company is refused');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2)), 'succeeded',
    pg_catalog.jsonb_set(pg_temp.pj(pg_temp.tgt(41, 2)), '{sourceGroup}', '"market"'),
    null, 2500, 'calculated'),
  'invalid_request:-:-', 'a persona that changes the source group is refused');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2)), 'succeeded',
    pg_catalog.jsonb_set(pg_temp.pj(pg_temp.tgt(41, 2)), '{titles}', '[]'::jsonb),
    null, 2500, 'calculated'),
  'invalid_request:-:-', 'a persona that does not match the stored shape is refused');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2)), 'bogus'),
  'invalid_request:-:-', 'an unknown outcome is refused');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2)), 'provider_failed'),
  'invalid_request:-:-', 'a provider failure needs its code');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2)), 'output_invalid',
    null, 'provider_timeout'),
  'invalid_request:-:-', 'invalid output carries no provider code');
select is((select done.outcome from private.complete_autonomous_sourcing_persona(
  null, 'succeeded', null, null, 0, 0, null, 'unknown') as done), 'invalid_request',
  'a missing run id is invalid');
select is((select done.outcome from private.complete_autonomous_sourcing_persona(
  pg_catalog.gen_random_uuid(), 'output_invalid', null, null, 0, 0, null, 'unknown') as done),
  'not_found', 'an unknown run is not found');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2))), 'drafting:-:1:0:false',
  'the refused completions left the company drafting');
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1))), 'ready:-:1:2500:false',
  'the ready company carries its calculated cost');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':'
    || run_row.cost_calculation_status || ':' || run_row.cost_micro_usd::text || ':'
    || run_row.cost_minor::text || ':' || run_row.input_token_count::text || ':'
    || run_row.output_token_count::text || ':' || run_row.total_token_count::text || ':'
    || run_row.output_schema_version::text || ':' || (run_row.output_json is not null)::text
  from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1))))),
  'succeeded:calculated:2500:1:100:50:150:1:true',
  'the run is succeeded with its priced cost, tokens and output');
select is(pg_temp.q(pg_catalog.format($q$select version_row.version_number::text || ':'
    || version_row.origin || ':' || (version_row.cycle_id = %L)::text || ':'
    || (version_row.role_brain_version_id = cycle_row.role_brain_version_id)::text || ':'
    || (version_row.ai_run_id = %L)::text || ':'
    || (version_row.rationale = version_row.persona_json ->> 'rationale')::text
  from app.autonomous_sourcing_persona_versions as version_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = version_row.cycle_id
  where version_row.target_company_id = %L$q$, pg_temp.cyc(41),
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1))), pg_temp.tgt(41, 1))),
  '1:agent:true:true:true:true',
  'the version is the agent''s, tied to its cycle, Role Brain version and AI run');
select is(pg_temp.cstate(pg_temp.cyc(41)), 'planning:-:2500:0', 'the cycle carries the cost');
set local role provena_worker;
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1)), 'succeeded',
    pg_temp.pj(pg_temp.tgt(41, 1)), null, 2500, 'calculated'),
  'replayed:1:ready', 'a repeat of a settled attempt is replayed with the stored version');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1)), 'output_invalid',
    null, null, 2500, 'calculated'),
  'replayed:1:ready', 'a settled attempt cannot be changed by another outcome');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2)), 'succeeded',
    pg_temp.pj(pg_temp.tgt(41, 2)), null, null, 'unpriced'),
  'recorded:1:ready', 'an unpriced attempt is saved');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2))), 'ready:-:1:50000:false',
  'an unpriced attempt is charged the reserve');
select is(pg_temp.cstate(pg_temp.cyc(41)), 'planning:-:52500:0',
  'the repeat charged nothing and the reserve joined the cycle cost');
select is(pg_temp.q(pg_catalog.format($q$select run_row.cost_calculation_status || ':'
    || coalesce(run_row.cost_micro_usd::text, '-') || ':' || run_row.cost_minor::text
  from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 2))))),
  'unpriced:-:0', 'the unpriced run records no amount');

-- A later cycle against a newer Role Brain version writes version 2.
select pg_temp.end_cycle(pg_temp.cyc(41));
select pg_temp.next_brain_version(41);
select pg_temp.open_cycle(41);
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(41)), 'claimed:2', 'the next cycle writes both companies again');
select is(pg_temp.pbegin(pg_temp.cyc(41), pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1))), 'admitted',
  'the next cycle''s attempt is admitted');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(41), pg_temp.tgt(41, 1)), 'succeeded',
    pg_temp.pj(pg_temp.tgt(41, 1), 'Principal Engineer'), null, 1800, 'calculated'),
  'recorded:2:ready', 'the same company''s next persona is version 2');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(version_row.version_number::text
    || ':' || (version_row.persona_json -> 'titles' ->> 0), ',' order by version_row.version_number)
  from app.autonomous_sourcing_persona_versions as version_row
  where version_row.target_company_id = %L$q$, pg_temp.tgt(41, 1))),
  '1:Staff Engineer,2:Principal Engineer', 'both versions are kept');

-- Output the code refuses: retried once, then the company is skipped with its reason.
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(42), pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1))), 'admitted',
  'the first attempt is admitted');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'output_invalid'),
  'recorded:-:pending', 'invalid output returns the company to pending after its first attempt');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1))), 'pending:-:1:50000:false',
  'the unknown cost of the failed attempt is charged as the reserve');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.error_code
    || ':' || run_row.cost_calculation_status || ':' || (run_row.output_json is null)::text
  from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1))))),
  'failed:persona_output_invalid:unknown:true', 'the failed run says why and keeps no output');
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(42), pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1))), 'admitted',
  'the second attempt is admitted');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'protected_attribute'),
  'recorded:-:skipped', 'a persona that mentions age or gender twice skips the company');
select is(pg_temp.pbegin(pg_temp.cyc(42), pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1))),
  'already_settled', 'a skipped company is not tried a third time');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1))),
  'skipped:protected_attribute:2:100000:false', 'the company is skipped with its reason and both charges');
select is(pg_temp.q(pg_catalog.format($q$select run_row.error_code
  from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 1))))),
  'persona_protected_attribute', 'the second run records the protected attribute refusal');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_persona_versions as version_row
  where version_row.target_company_id = %L$q$, pg_temp.tgt(42, 1))), '0',
  'a refused persona is never saved');
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(42), pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 2))), 'admitted',
  'the other company''s first attempt is admitted');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 2)), 'provider_failed', null,
    'provider_rate_limited'), 'recorded:-:pending', 'a provider failure returns the company to pending');
select is(pg_temp.pbegin(pg_temp.cyc(42), pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 2))), 'admitted',
  'its second attempt is admitted');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 2)), 'provider_failed', null,
    'provider_timeout', 1200, 'calculated'), 'recorded:-:skipped',
  'a second provider failure skips the company');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(42), pg_temp.tgt(42, 2))),
  'skipped:provider_failed:2:51200:false',
  'a failed attempt is charged its calculated cost when it has one');
select is(pg_temp.cstate(pg_temp.cyc(42)), 'planning:-:151200:0', 'the cycle carries every attempt''s cost');

-- A provider that is not configured or not allowed stops the stage, so the company stays pending and nothing is charged.
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(43), pg_temp.row_of(pg_temp.cyc(43), pg_temp.tgt(43, 1))), 'admitted',
  'the unavailable agent''s attempt is admitted');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(43), pg_temp.tgt(43, 1)), 'agent_unavailable', null,
    'configuration_unavailable'), 'recorded:-:pending', 'an unavailable agent leaves the company pending');
select is(pg_temp.pbegin(pg_temp.cyc(43), pg_temp.row_of(pg_temp.cyc(43), pg_temp.tgt(43, 2))), 'admitted',
  'the next attempt is admitted');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(43), pg_temp.tgt(43, 2)), 'agent_unavailable', null,
    'provider_rate_limited'), 'invalid_request:-:-',
  'only configuration, credential and credit failures make the agent unavailable');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(43), pg_temp.tgt(43, 1))), 'pending:-:1:0:false',
  'an unavailable agent is charged nothing');
select is(pg_temp.cstate(pg_temp.cyc(43)), 'planning:-:0:0', 'the cycle is charged nothing');

-- Recovery: a lapsed lease settles the attempt in flight as interrupted.
select pg_temp.open_cycle(44);
create function pg_temp.lapse(p_cycle uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
    pg_catalog.now() - interval '1 second' where id = (select job_run_id
    from app.autonomous_sourcing_cycles where id = %L)$q$, p_cycle))
$function$;
create function pg_temp.swap_token(p_cycle uuid) returns uuid language plpgsql as $function$
declare fresh uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$update app.job_runs set claim_token = %L,
    lease_expires_at = pg_catalog.now() + interval '300 seconds' where id = (select job_run_id
    from app.autonomous_sourcing_cycles where id = %L)$q$, fresh, p_cycle));
  return fresh;
end
$function$;
grant execute on function pg_temp.lapse(uuid), pg_temp.swap_token(uuid) to public;
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(44)), 'claimed:2', 'the recovery cycle is claimed');
select is(pg_temp.pbegin(pg_temp.cyc(44), pg_temp.row_of(pg_temp.cyc(44), pg_temp.tgt(44, 1))), 'admitted',
  'the first attempt is admitted');
reset role;
select pg_temp.lapse(pg_temp.cyc(44));
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(44)), 'claimed:2',
  'a new claimant takes over after the lease lapsed and finds both companies waiting');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(44), pg_temp.tgt(44, 1))), 'pending:-:1:50000:false',
  'the interrupted attempt returns to pending and is charged the reserve');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.error_code
    || ':' || run_row.cost_calculation_status
  from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(44), pg_temp.tgt(44, 1))))),
  'failed:workflow_interrupted:unknown', 'the interrupted run failed with its cost unknown');
select is(pg_temp.cstate(pg_temp.cyc(44)), 'planning:-:50000:0', 'the cycle is charged the reserve');
set local role provena_worker;
select is(pg_temp.pbegin(pg_temp.cyc(44), pg_temp.row_of(pg_temp.cyc(44), pg_temp.tgt(44, 1))), 'admitted',
  'the company gets its second attempt under a new key');
reset role;
select pg_temp.lapse(pg_temp.cyc(44));
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(44)), 'claimed:1', 'the next claimant takes over again');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(44), pg_temp.tgt(44, 1)), 'succeeded',
    pg_temp.pj(pg_temp.tgt(44, 1)), null, 3000, 'calculated'),
  'replayed:-:skipped', 'a late completion of an interrupted attempt is replayed and written nowhere');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(44), pg_temp.tgt(44, 1))),
  'skipped:interrupted:2:100000:false', 'a second interrupted attempt skips the company');
select is(pg_temp.cstate(pg_temp.cyc(44)), 'planning:-:100000:0', 'the late completion charged nothing');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_persona_versions as version_row
  where version_row.target_company_id = %L$q$, pg_temp.tgt(44, 1))), '0',
  'the late completion saved no persona');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.ai_runs as run_row
  where run_row.idempotency_key like 'autonomous-sourcing-persona:%s:%%'$q$,
  pg_temp.row_of(pg_temp.cyc(44), pg_temp.tgt(44, 1)))), '2',
  'each attempt has its own AI run key');

-- A company that is not drafting for the run that settles stale.
select pg_temp.open_cycle(49);
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(49)), 'claimed:1', 'the dead-letter cycle is claimed');
select is(pg_temp.pbegin(pg_temp.cyc(49), pg_temp.row_of(pg_temp.cyc(49), pg_temp.tgt(49, 1))), 'admitted',
  'its attempt is admitted');
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
  set status = 'pending' where id = %L$q$, pg_temp.row_of(pg_temp.cyc(49), pg_temp.tgt(49, 1))));
set local role provena_worker;
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(49), pg_temp.tgt(49, 1)), 'output_invalid'),
  'stale:-:-', 'an attempt whose company is not drafting for it is stale and writes nothing');
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
  set status = 'drafting' where id = %L$q$, pg_temp.row_of(pg_temp.cyc(49), pg_temp.tgt(49, 1))));

-- Dead-lettering waits through a live lease, then settles the attempt in flight.
set local role provena_worker;
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  pg_temp.cyc(49)) as door), 'busy', 'a live lease makes dead-lettering wait');
reset role;
select pg_temp.lapse(pg_temp.cyc(49));
set local role provena_worker;
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  pg_temp.cyc(49)) as door), 'dead_lettered', 'a lapsed lease is dead-lettered');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(49), pg_temp.tgt(49, 1))), 'pending:-:1:50000:false',
  'dead-lettering settles the attempt in flight');
select is(pg_temp.cstate(pg_temp.cyc(49)), 'failed:-:50000:0', 'the cycle failed carrying the reserve');

-- The fail door settles it the same way.
select pg_temp.open_cycle(46);
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(46)), 'claimed:2', 'the fail cycle is claimed');
select is(pg_temp.pbegin(pg_temp.cyc(46), pg_temp.row_of(pg_temp.cyc(46), pg_temp.tgt(46, 1))), 'admitted',
  'its attempt is admitted');
select is((select door.outcome from private.fail_autonomous_sourcing_cycle(pg_temp.cyc(46),
  pg_temp.tok(pg_temp.cyc(46)), 'provider_credits_exhausted') as door), 'failed',
  'the provider refusing the engine fails the cycle');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(46), pg_temp.tgt(46, 1))), 'pending:-:1:50000:false',
  'the fail door settles the attempt in flight');

-- Finalize records the personas and refuses while one is in flight.
select pg_temp.open_cycle(45);
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(45)), 'claimed:2', 'the finalize cycle is claimed');
select is(pg_temp.pbegin(pg_temp.cyc(45), pg_temp.row_of(pg_temp.cyc(45), pg_temp.tgt(45, 1))), 'admitted',
  'the first company is admitted');
select is(pg_temp.pbegin(pg_temp.cyc(45), pg_temp.row_of(pg_temp.cyc(45), pg_temp.tgt(45, 2))), 'admitted',
  'the second company is admitted');
reset role;
create temporary table finalize_token (token uuid) on commit drop;
grant all on finalize_token to public;
insert into finalize_token select pg_temp.swap_token(pg_temp.cyc(45));
set local role provena_worker;
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(45),
  (select token from finalize_token), null) as door), 'invalid_state',
  'a cycle with an attempt in flight is not finalized');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(45),
  (select token from finalize_token), 'persona_unknown') as door), 'invalid_request',
  'an unknown stop reason is invalid');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(45), pg_temp.tgt(45, 1)), 'succeeded',
    pg_temp.pj(pg_temp.tgt(45, 1)), null, 2000, 'calculated'),
  'recorded:1:ready', 'the first company''s persona is saved');
select is(pg_temp.pdone(pg_temp.row_of(pg_temp.cyc(45), pg_temp.tgt(45, 2)), 'output_invalid'),
  'recorded:-:pending', 'the second company is waiting for another attempt');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(45),
  (select token from finalize_token), 'persona_budget_exhausted') as door), 'completed',
  'the cycle completes with a persona stop reason');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(45),
  (select token from finalize_token), 'persona_budget_exhausted') as door), 'replayed',
  'a repeat is replayed');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(45)), 'completed:persona_budget_exhausted:52000:1',
  'the cycle plans the companies whose persona is ready');
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(45), pg_temp.tgt(45, 2))), 'not_reached:-:1:50000:false',
  'a company still waiting is recorded as not reached');
select is(pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':'
    || (job_row.output_summary_json ->> 'personasReady') || ':'
    || (job_row.output_summary_json ->> 'personasReused') || ':'
    || (job_row.output_summary_json ->> 'personasSkipped') || ':'
    || (job_row.output_summary_json ->> 'personasNotReached') || ':'
    || (job_row.output_summary_json ->> 'stopReason')
  from app.job_runs as job_row where job_row.id = (select cycle_row.job_run_id
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L)$q$, pg_temp.cyc(45))),
  'succeeded:1:0:0:1:persona_budget_exhausted', 'the job run carries the persona counts');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'personasReady') || ':'
    || (audit_row.after_json ->> 'personasNotReached') || ':'
    || (audit_row.after_json ->> 'costMicroUsd')
  from app.audit_events as audit_row where audit_row.resource_id = %L
    and audit_row.action = 'autonomous_sourcing.cycle_completed'$q$, pg_temp.cyc(45))),
  '1:1:52000', 'the completion audit carries the persona counts and the cost');

-- The gate path: a cycle that never reaches the persona stage still ends cleanly.
set local role provena_worker;
create temporary table gate_token (token uuid) on commit drop;
grant all on gate_token to public;
insert into gate_token select claimed.claim_token
  from private.claim_autonomous_sourcing_cycle(pg_temp.cyc(48)) as claimed;
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(48),
  (select token from gate_token), 'persona_prompt_unavailable') as door), 'completed',
  'a cycle ends as not available straight from the claim');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(48)), 'completed:persona_prompt_unavailable:0:0',
  'it ended with nothing spent and nothing planned');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_cycle_personas as persona_row where persona_row.cycle_id = %L$q$,
  pg_temp.cyc(48))), '0', 'no company was planned');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_company_lookups
  as lookup_row where lookup_row.cycle_id = %L)::text$q$, pg_temp.cyc(48))), '0',
  'no lookup was written');

-- PRO-671. The persona clamp reads the seniority band of the Role Brain version a cycle pinned
-- from the begin door the new worker calls. The door wraps the version-2 door, so it answers every
-- refusal as that door does, and adds one column.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261127053514'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the band door''s revision row keeps the ledger floor because the change is additive');
select has_function('private', 'begin_autonomous_sourcing_persona_v3',
  array['uuid', 'uuid', 'uuid'], 'the band persona begin door exists');
select is(pg_catalog.pg_get_function_result(
    'private.begin_autonomous_sourcing_persona_v3(uuid,uuid,uuid)'::pg_catalog.regprocedure),
  pg_catalog.left(pg_catalog.pg_get_function_result(
      'private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure),
    -1) || ', seniority_band_json jsonb)',
  'it returns every column of the version-2 door, in its order, and then the band');
select function_privs_are('private', 'begin_autonomous_sourcing_persona_v3',
  array['uuid', 'uuid', 'uuid'], 'provena_worker', array['EXECUTE'],
  'the worker runtime calls the band door');
select function_privs_are('private', 'begin_autonomous_sourcing_persona_v3',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array[]::text[],
  'and the web runtime cannot');
select function_privs_are('private', 'begin_autonomous_sourcing_persona_v2',
  array['uuid', 'uuid', 'uuid'], 'provena_worker', array['EXECUTE'],
  'a deployed worker still calls the version-2 door');
select ok(pg_catalog.obj_description(
    'private.begin_autonomous_sourcing_persona_v3(uuid,uuid,uuid)'::pg_catalog.regprocedure,
    'pg_proc') like 'PRO-671. Worker only.%',
  'the door''s comment says it is for the worker and names the ticket');

create temporary table band_begin (outcome text, input_keys text, band jsonb,
  band_is_null boolean, run_id uuid) on commit drop;
grant all on band_begin to public;
create function pg_temp.pbegin3(p_cycle uuid, p_row uuid, p_token uuid default null)
returns text language plpgsql as $function$
declare begun record;
begin
  select * into begun from private.begin_autonomous_sourcing_persona_v3(
    p_cycle, coalesce(p_token, pg_temp.tok(p_cycle)), p_row);
  delete from pg_temp.band_begin;
  insert into pg_temp.band_begin values (begun.outcome,
    pg_catalog.array_to_string(array(
      select key_name from pg_catalog.jsonb_object_keys(begun.input_json) as key_name
      order by key_name collate "C"), ','),
    begun.seniority_band_json, begun.seniority_band_json is null, begun.ai_run_id);
  if begun.ai_run_id is not null then
    insert into pg_temp.persona_runs (row_id, run_id) values (p_row, begun.ai_run_id);
  end if;
  return begun.outcome;
end
$function$;
grant execute on function pg_temp.pbegin3(uuid, uuid, uuid) to public;

-- A cycle that pinned a banded version. A newer version with another band is approved after the
-- cycle opened, and the door still answers the band of the pinned one.
select pg_temp.open_cycle(52);
select pg_temp.next_brain_version(52);
set local role provena_migrator;
alter table app.role_brain_versions disable trigger role_brain_versions_immutable;
update app.role_brain_versions set seniority_band_json
  = '{"levelMax": "executive", "levelMin": "director", "yearsMax": 30, "yearsMin": 12}'::jsonb
where role_brain_id = (select brain_row.id from app.role_brains as brain_row
  where brain_row.role_id = pg_temp.tid(52)) and version_number = 2;
alter table app.role_brain_versions enable trigger role_brain_versions_immutable;
reset role;
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(52)), 'claimed:2', 'the banded cycle is claimed');
select is(pg_temp.pbegin3(pg_temp.cyc(52), pg_temp.row_of(pg_temp.cyc(52), pg_temp.tgt(52, 1)),
  pg_catalog.gen_random_uuid()), 'stale',
  'the band door answers a refusal as the version-2 door does');
select is((select coalesce(band::text, '-') || ':' || input_keys || ':' || (run_id is null)::text
  from band_begin), '-::true', 'and a refusal carries no band, no input and no run');
select is(pg_temp.pbegin3(pg_temp.cyc(52), pg_temp.row_of(pg_temp.cyc(52), pg_temp.tgt(52, 1))),
  'admitted', 'a pending company of the banded cycle is admitted');
select is((select band from band_begin),
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
  'the band is the one of the version the cycle pinned, not of the newer approved version');
select is((select input_keys from band_begin), 'feedback,roleBrain,roleTitle,targetCompany',
  'the band is not part of the model input');
select is(pg_temp.pbegin3(pg_temp.cyc(52), pg_temp.row_of(pg_temp.cyc(52), pg_temp.tgt(52, 1))),
  'already_settled', 'a company that is drafting is not admitted again, as the version-2 door says');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(52), pg_temp.tgt(52, 1))),
  'drafting:-:1:0:false', 'the admitted company is drafting on its first attempt');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.model || ':'
    || run_row.idempotency_key from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.run_of(pg_temp.row_of(pg_temp.cyc(52), pg_temp.tgt(52, 1))))),
  'processing:gpt-5.6-luna:autonomous-sourcing-persona:'
    || pg_temp.row_of(pg_temp.cyc(52), pg_temp.tgt(52, 1))::text || ':1',
  'the door wrote the one processing AI run of the first attempt');

-- A cycle that opened before the band existed pins a version that has none.
select pg_temp.open_cycle(53);
set local role provena_migrator;
alter table app.role_brain_versions disable trigger role_brain_versions_immutable;
update app.role_brain_versions set seniority_band_json = null
where id = (select cycle_row.role_brain_version_id from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = pg_temp.cyc(53));
alter table app.role_brain_versions enable trigger role_brain_versions_immutable;
reset role;
set local role provena_worker;
select is(pg_temp.pclaim(pg_temp.cyc(53)), 'claimed:2', 'the band-less cycle is claimed');
select is(pg_temp.pbegin3(pg_temp.cyc(53), pg_temp.row_of(pg_temp.cyc(53), pg_temp.tgt(53, 1))),
  'admitted', 'a company of a cycle whose pinned version has no band is still admitted');
select is((select band_is_null::text || ':' || input_keys from band_begin),
  'true:feedback,roleBrain,roleTitle,targetCompany',
  'and the door answers a null band, so the worker clamps nothing');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select (version_row.seniority_band_json is null)::text
  from app.role_brain_versions as version_row
  where version_row.id = (select cycle_row.role_brain_version_id
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L)$q$, pg_temp.cyc(53))),
  'true', 'the pinned version of that cycle has no band');

-- The settled helper.
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_personas_settled(%L)::text',
  pg_temp.cyc(45))), 'true', 'a cycle with nothing pending or drafting is settled');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_personas_settled(%L)::text',
  pg_temp.cyc(35))), 'false', 'a cycle with a drafting company is not settled');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_personas_settled(%L)::text',
  pg_temp.cyc(31))), 'false', 'a cycle with a pending company is not settled');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_personas_settled(%L)::text',
  pg_temp.cyc(47))), 'false', 'a cycle that has not planned its personas is not settled');

-- The Searches read.
create temporary table searches_load (role_n integer primary key, outcome text, cycle_json jsonb,
  personas_json jsonb, prompt_available boolean, truncated boolean) on commit drop;
grant all on searches_load to public;
set local role provena_web;
insert into searches_load
select r.n, loaded.outcome, loaded.cycle_json, loaded.personas_json, loaded.prompt_available,
  loaded.truncated
from (values (31), (33), (41), (42), (45), (51)) as r(n),
  lateral private.load_autonomous_sourcing_searches(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000031501', pg_temp.tid(r.n)) as loaded;
select is((select pg_catalog.count(*)::integer from searches_load where outcome = 'loaded'), 6,
  'an active Member reads the Searches of each Role');
select is((select outcome from private.load_autonomous_sourcing_searches(pg_temp.tid(12),
  '00000000-0000-4000-8000-000000031502', pg_temp.tid(31))), 'actor_forbidden',
  'a revoked Member is forbidden');
select is((select outcome from private.load_autonomous_sourcing_searches(pg_temp.tid(11),
  pg_catalog.gen_random_uuid(), pg_temp.tid(31))), 'actor_forbidden',
  'a Member with another auth user is forbidden');
select is((select outcome from private.load_autonomous_sourcing_searches(pg_temp.tid(11),
  '00000000-0000-4000-8000-000000031501', pg_catalog.gen_random_uuid())), 'role_not_found',
  'an unknown Role is not found');
select is((select loaded.personas_json::text || ':' || coalesce(loaded.cycle_json::text, 'none')
  from private.load_autonomous_sourcing_searches(pg_temp.tid(12),
    '00000000-0000-4000-8000-000000031502', pg_temp.tid(31)) as loaded), null,
  'a refusal returns no data');
reset role;
select is((select cycle_json ->> 'status' || ':' || (cycle_json ->> 'cycleNumber') || ':'
    || (cycle_json ->> 'personasPlannedAt' is not null)::text || ':' || prompt_available::text
    || ':' || truncated::text from searches_load where role_n = 31),
  'planning:1:true:true:false', 'the cycle, whether the prompt is on, and that nothing was cut');
select is((select pg_catalog.string_agg((p ->> 'companyName') || '=' || (p ->> 'status'), ',' order by ord)
  from searches_load, pg_catalog.jsonb_array_elements(personas_json) with ordinality as e(p, ord)
  where role_n = 31), 'Cobalt Cards=pending,Borealis Bank=pending',
  'the companies are in plan order with their status');
select is((select (p -> 'persona') #>> '{}' from searches_load,
    pg_catalog.jsonb_array_elements(personas_json) as e(p) where role_n = 31 limit 1),
  null, 'a company with no persona has no persona object');
select is((select (p ->> 'versionCount') || ':' || (p ->> 'reused') || ':'
    || (p #>> '{persona,versionNumber}') || ':' || (p #>> '{persona,origin}') || ':'
    || (p #>> '{persona,personaJson,titles,0}') || ':'
    || coalesce(p #>> '{persona,cycleNumber}', 'none') || ':' || (p ->> 'companyDomain')
  from searches_load, pg_catalog.jsonb_array_elements(personas_json) as e(p)
  where role_n = 33 and p ->> 'companyName' = 'Gale Pay'),
  '1:true:1:human_edit:Staff Engineer:none:company-1.example.test',
  'a reused persona is shown with its version, origin, content and the company');
select is((select (p ->> 'versionCount') || ':' || (p ->> 'reused') || ':'
    || (p #>> '{persona,versionNumber}') || ':' || (p #>> '{persona,origin}') || ':'
    || (p #>> '{persona,personaJson,titles,0}') || ':' || (p #>> '{persona,cycleNumber}')
    || ':' || (p ->> 'attemptCount')
  from searches_load, pg_catalog.jsonb_array_elements(personas_json) as e(p)
  where role_n = 41 and p ->> 'companyName' = 'Willow Pay'),
  '2:false:2:agent:Principal Engineer:2:1',
  'a written persona is its newest version, with the cycle that wrote it and the number of versions');
select is((select pg_catalog.string_agg((p ->> 'companyName') || '=' || (p ->> 'status') || '/'
      || coalesce(p ->> 'skipReason', '-') || '/' || (p ->> 'attemptCount') || '/'
      || ((p -> 'persona') = 'null'::pg_catalog.jsonb)::text, ',' order by ord)
  from searches_load, pg_catalog.jsonb_array_elements(personas_json) with ordinality as e(p, ord)
  where role_n = 42),
  'Yarrow Pay=skipped/protected_attribute/2/true,Zephyr Bank=skipped/provider_failed/2/true',
  'a skipped company shows its reason and no persona');
select is((select pg_catalog.string_agg((p ->> 'companyName') || '=' || (p ->> 'status'), ',' order by ord)
  from searches_load, pg_catalog.jsonb_array_elements(personas_json) with ordinality as e(p, ord)
  where role_n = 45), 'Elm Pay=ready,Fir Bank=not_reached', 'a finished cycle shows ready and not reached companies');
select is((select cycle_json ->> 'stopReason' from searches_load where role_n = 45),
  'persona_budget_exhausted', 'the cycle''s stop reason is shown');
select is((select coalesce(cycle_json::text, 'none') || ':' || personas_json::text
  from searches_load where role_n = 51), 'none:[]', 'a Role that never ran a cycle has no Searches');

-- With the prompt retired nothing is available and nothing is admitted.
select pg_temp.x($q$update app.ai_prompt_versions set retired_at = pg_catalog.now()
  where capability = 'autonomous_sourcing_persona' and version_number = 1$q$);
set local role provena_web;
select is((select loaded.prompt_available from private.load_autonomous_sourcing_searches(
  pg_temp.tid(11), '00000000-0000-4000-8000-000000031501', pg_temp.tid(31)) as loaded), false,
  'the read says the prompt is switched off');
set local role provena_worker;
select is((select gate.outcome from private.check_autonomous_sourcing_persona_prompt(
  pg_temp.cyc(31)) as gate), 'unavailable', 'the gate says unavailable');
select is(pg_temp.pbegin(pg_temp.cyc(31), pg_temp.row_of(pg_temp.cyc(31), pg_temp.tgt(31, 3))),
  'prompt_unavailable', 'a company is not admitted without an active prompt');
reset role;
select is(pg_temp.rstate(pg_temp.row_of(pg_temp.cyc(31), pg_temp.tgt(31, 3))), 'pending:-:0:0:false',
  'the refused company is untouched');

select * from finish();
rollback;
