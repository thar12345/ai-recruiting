-- PRO-644. When a Member switches the engine on, the target company agent proposes
-- companies, each recommended one is confirmed with one Exa lookup, and the
-- confirmed ones join the Role's list beside the companies the Role Brain names. A
-- build is a row of intent with its job run, outbox event and audit row, written in
-- the request's transaction; the worker doors fence the one paid agent call and each
-- lookup before it is sent, keep every proposal and its cost before any lookup, and
-- end the build by merging and opening the Role's first cycle. Every acceptance
-- criterion of the ticket is one of the stories below.
begin;
select plan(286);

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

create temporary table bd_doors (signature text primary key, runtime_role text) on commit drop;
insert into bd_doors (signature, runtime_role) values
  ('private.request_autonomous_sourcing_target_list_build(uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid)', 'provena_web'),
  ('private.claim_autonomous_sourcing_target_list_build(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_target_list_research(uuid, uuid)', 'provena_worker'),
  ('private.record_autonomous_sourcing_target_list_proposals(uuid, uuid, text, jsonb, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_proposal_lookup(uuid, uuid, uuid, text)', 'provena_worker'),
  ('private.release_autonomous_sourcing_target_list_build(uuid, uuid)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_target_list_build(uuid, uuid)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_target_list_build(uuid)', 'provena_worker'),
  ('private.record_autonomous_sourcing_target_lookup(uuid, text, text, text, text, bigint, boolean, text)', 'provena_worker'),
  ('private.note_autonomous_sourcing_target_list_answer(uuid, uuid, jsonb)', 'provena_worker'),
  ('private.autonomous_sourcing_target_list_answer_detail_is_valid(jsonb)', null),
  ('private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_whole_words(text, integer)', null),
  ('private.autonomous_sourcing_build_reserve_micro_usd()', null),
  ('private.autonomous_sourcing_target_list_build_blocker(uuid)', null),
  ('private.autonomous_sourcing_target_list_build_inputs_stale(uuid, uuid)', null),
  ('private.queue_autonomous_sourcing_target_list_build(uuid, text, uuid, uuid, boolean, uuid)', null),
  ('private.open_autonomous_sourcing_cycle(uuid, uuid, text)', null),
  ('private.interrupt_autonomous_sourcing_target_list_build(uuid)', null),
  ('private.settle_autonomous_sourcing_exclusion_effects(uuid, uuid[])', null),
  ('private.write_autonomous_sourcing_agent_exclusion(uuid, uuid, uuid, text, integer, text, text, text, text)', null),
  ('private.merge_autonomous_sourcing_target_list_build(uuid)', null),
  ('private.finish_autonomous_sourcing_target_list_build(uuid, text, text, text)', null),
  ('private.autonomous_sourcing_target_list_answer_is_valid(jsonb)', null),
  ('private.autonomous_sourcing_month_spend_micro_usd(uuid)', null),
  ('private.autonomous_sourcing_role_inflight_micro_usd(uuid)', null);
grant select on bd_doors to public;

-- Objects, ledger and grants.
select has_table('app', 'autonomous_sourcing_target_list_builds', 'the builds table exists');
select has_table('app', 'autonomous_sourcing_target_proposals', 'the proposals table exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass,
    'app.autonomous_sourcing_target_proposals'::pg_catalog.regclass)
    and class_row.relrowsecurity), 2, 'both tables have row level security');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('autonomous_sourcing_target_list_builds',
      'autonomous_sourcing_target_proposals')
    and policy_row.policyname = 'backup_select'
    and policy_row.roles = array['provena_backup']::name[]), 2,
  'each table has only the backup read policy');
select is((select pg_catalog.count(*)::integer
  from (values ('autonomous_sourcing_target_list_builds'),
    ('autonomous_sourcing_target_proposals')) as table_name(name)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_name.name,
    'select,insert,update,delete')), 0, 'no runtime role holds a table privilege');
select is((select pg_catalog.count(*)::integer
  from (values ('autonomous_sourcing_target_list_builds'),
    ('autonomous_sourcing_target_proposals')) as table_name(name)
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name.name, 'select')
    and not pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name.name,
      'insert,update,delete')), 2, 'the backup role only reads them');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261121073846'
    and revision.minimum_runtime_revision = '20261117030958'),
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from bd_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'each door runs only as the runtime that calls it and each helper as no role');
select is((select pg_catalog.count(*)::integer
  from (select conname::text as name from pg_catalog.pg_constraint
      where conrelid in ('app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass,
        'app.autonomous_sourcing_target_proposals'::pg_catalog.regclass)
        or conname in ('autonomous_sourcing_company_lookups_proposal_fkey',
          'autonomous_sourcing_company_lookups_subject_check',
          'job_runs_autonomous_sourcing_target_list_shape_check')
      union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app'
        and (tablename in ('autonomous_sourcing_target_list_builds',
          'autonomous_sourcing_target_proposals')
          or indexname = 'autonomous_sourcing_company_lookups_proposal_key')
      union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      where proc_row.oid in (select door.signature::pg_catalog.regprocedure
        from bd_doors as door)) as named
  where pg_catalog.char_length(named.name) >= 58),
  0, 'no identifier this change adds is near the 63 character cut');
select ok(not (select attribute_row.attnotnull from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass
    and attribute_row.attname = 'target_company_id'),
  'a lookup needs no target when it belongs to a proposal');

-- Fixtures: ids 327xxxx. Auth users 01-03, Members 11-13, Companies 21-25 with a Company
-- Brain version each, and a Role n has id 327(n*100).
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000032701'),
  ('00000000-0000-4000-8000-000000032702'),
  ('00000000-0000-4000-8000-000000032703');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000327' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000327' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer) to public;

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

-- The prompt row as the migration seeds it or an activation leaves it: tests move it
-- inside this rolled-back transaction.
create function pg_temp.prompt(p_active boolean) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions
  set activated_at = case when p_active then pg_catalog.transaction_timestamp() end
  where id = 'a8000000-0000-4000-8000-000000000001';
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.prompt(boolean) to public;
select pg_temp.prompt(false);

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'bd-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'bd-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'bd-second@example.test', 'Second Member', 'active', null);
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Bd Alpha', 'bd-alpha', 'bdalpha.example.test', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Bd Beta', 'bd-beta', 'bdbeta.example.test', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Bd Gamma', 'bd-gamma', 'bdgamma.example.test', pg_temp.tid(11)),
  (pg_temp.tid(24), 'Bd Delta', 'bd-delta', 'bddelta.example.test', pg_temp.tid(11)),
  (pg_temp.tid(25), 'Bd Epsilon', 'bd-epsilon', 'bdepsilon.example.test', pg_temp.tid(11));
-- A cycle needs the client's own stage, so each Company has one.
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider'), (pg_temp.tid(22), 50, 'provider'),
  (pg_temp.tid(23), 50, 'provider'), (pg_temp.tid(24), 50, 'provider'),
  (pg_temp.tid(25), 50, 'provider');
-- Every company a build lists is smaller than the client, so the stage rule leaves it queued.
insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status,
  headcount, facts_observed_at)
select company_id, 'found', 10, pg_catalog.now()
from pg_catalog.unnest(array['exa-acme', 'exa-dawn', 'exa-excl', 'exa-hex', 'exa-listed',
  'exa-member', 'exa-new', 'exa-nile', 'exa-old', 'exa-pinned', 'exa-quartz',
  'exa-removed', 'exa-yew', 'exa-zeta', 'exa-zinc']) as company_id;
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22)), (pg_temp.tid(43), pg_temp.tid(23)),
  (pg_temp.tid(44), pg_temp.tid(24));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'bd-fixture-1', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'bd-fixture-2', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(53), pg_temp.tid(43), 1, 'human_edit', 1, 'bd-fixture-3', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(54), pg_temp.tid(44), 1, 'human_edit', 1, 'bd-fixture-4', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);
update app.company_brains set current_version_id = pg_temp.tid(53) where id = pg_temp.tid(43);
update app.company_brains set current_version_id = pg_temp.tid(54) where id = pg_temp.tid(44);
insert into app.company_brain_items (company_brain_version_id, section, display_text, ordinal)
values (pg_temp.tid(51), 'what_they_do', 'Bd Alpha sells payment software to retailers.', 0),
  (pg_temp.tid(51), 'selling_point', 'A private selling point that never leaves the database.', 0),
  (pg_temp.tid(51), 'talent_source', 'Hires from payment firms.', 0);

-- A Role with an approved Role Brain, the given target companies and anti-patterns,
-- and a switched-on settings row written directly so no client exclusion exists for
-- it until a test writes one. A job description version is written when asked.
create function pg_temp.mk_role(p_n integer, p_targets text[], p_company integer default 21,
  p_enabled boolean default true, p_anti text[] default array[]::text[],
  p_job_description text default null)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_jd_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Bd Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'bd-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'anti-' || listed.position::text, 'anti_pattern', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_anti) with ordinality as listed(name, position);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  if p_job_description is not null then
    insert into app.job_description_versions (id, role_id, version_number, source_kind,
      pasted_text, effective_text, fetch_status, content_checksum, fetched_at,
      created_by_member_id)
    values (new_jd_id, pg_temp.tid(p_n * 100), 1, 'pasted_text', p_job_description,
      p_job_description, 'succeeded', 'bd-jd-' || p_n::text, pg_catalog.now(),
      pg_temp.tid(11));
    update app.roles set current_job_description_id = new_jd_id
    where id = pg_temp.tid(p_n * 100);
  end if;
  if p_enabled then
    insert into app.autonomous_sourcing_settings (role_id, enabled,
      enabled_changed_by_member_id, enabled_changed_at)
    values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
  end if;
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[], integer, boolean, text[], text)
  to public;

-- A new version of the Role's Role Brain with the same items and the given band (none when
-- null), current and approved, as an edit followed by an approval leaves it.
create function pg_temp.set_band(p_n integer, p_band jsonb) returns void
language plpgsql as $function$
declare
  caller text := current_user;
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.role_brain_versions (id, role_brain_id, version_number, parent_version_id,
    source, schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  select new_version_id, brain_row.id,
    (select pg_catalog.max(any_version.version_number) + 1
      from app.role_brain_versions as any_version where any_version.role_brain_id = brain_row.id),
    brain_row.latest_approved_version_id, 'human_edit', 1,
    'band-fixture-' || new_version_id::text, '{}'::jsonb, pg_temp.tid(11), p_band
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_n * 100);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id)
  select new_version_id, item_row.stable_key, item_row.section, item_row.display_text,
    item_row.ordinal, item_row.origin_kind, item_row.created_by_member_id
  from app.role_brains as brain_row
  join app.role_brain_items as item_row
    on item_row.role_brain_version_id = brain_row.latest_approved_version_id
  where brain_row.role_id = pg_temp.tid(p_n * 100);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id
  where role_id = pg_temp.tid(p_n * 100);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.set_band(integer, jsonb) to public;

-- Roles: 1 the switch and the first cycle, 2 a refresh a switch-on adopts, 3 a Role
-- that is not active, 4 a paused engine, 5 an unapproved Role Brain, 6 a missing
-- Company Brain, 7 a cap below the reserve, 8 research, the proposals and the lookups,
-- 9 to 12 and 26 failures and retries, 13 the merge, 14 the reverse order, 15 inputs
-- changed, 16 exclusions, 17 the gate, 18 the cap, 19 to 25 the ways a build ends, 27 and 28 a
-- Role Brain whose band is cleared.
select pg_temp.mk_role(1, array['Aurora Pay'], 21, false, array['Anti Corp'],
  'Senior payments engineer. Contact jane.doe@example.test or +1 555 010 0199 about the role.');
select pg_temp.mk_role(2, array['Borealis Bank'], 22);
select pg_temp.mk_role(3, array['Cobalt Cards'], 23);
select pg_temp.mk_role(4, array['Dune Data'], 24);
select pg_temp.mk_role(5, array['Delta Dynamics'], 21);
select pg_temp.mk_role(6, array['Echo Energy'], 25);
select pg_temp.mk_role(7, array['Foxtrot Freight'], 21);
select pg_temp.mk_role(8, array['Gull Cards'], 21, true,
  array['Heron Competitor', 'Ibis Rival'],
  'Build payment rails.');
select pg_temp.mk_role(9, array['Jay Pay'], 21);
select pg_temp.mk_role(10, array['Kestrel Bank'], 21);
select pg_temp.mk_role(11, array['Lark Cards'], 21);
select pg_temp.mk_role(12, array['Mesa Data'], 21);
select pg_temp.mk_role(13, array['Nile Pay', 'Opal Payments'], 21);
select pg_temp.mk_role(14, array['Quartz Pay'], 21);
select pg_temp.mk_role(15, array['Raven Cards'], 21);
select pg_temp.mk_role(16, array['Sable Data'], 21, true, array['Tern Rival']);
select pg_temp.mk_role(17, array[]::text[], 21);
select pg_temp.mk_role(18, array['Umber Pay'], 21);
select pg_temp.mk_role(19, array['Vale Pay'], 21, false);
select pg_temp.mk_role(20, array['Wren Pay'], 21, false);
select pg_temp.mk_role(21, array['Xenon Pay'], 21, false);
select pg_temp.mk_role(22, array['Yarrow Pay'], 21, false);
select pg_temp.mk_role(23, array['Zephyr Pay'], 21, false);
select pg_temp.mk_role(24, array[]::text[], 21, false);
select pg_temp.mk_role(25, array[]::text[], 21, false);
select pg_temp.mk_role(27, array['Pine Pay'], 21, false);
select pg_temp.mk_role(28, array['Quill Pay'], 21);
update app.roles set status = 'paused' where id = pg_temp.tid(300);
update app.autonomous_sourcing_settings set pause_reason = 'queue_full',
  paused_at = pg_catalog.now() where role_id = pg_temp.tid(400);
-- Role 5's Role Brain has an unapproved current version.
insert into app.role_brain_versions (id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
select pg_temp.tid(561), brain_row.id, 2, 'human_edit', 1, 'bd-fixture-5b', '{}'::jsonb,
  pg_temp.tid(11)
from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(500);
update app.role_brains set current_version_id = pg_temp.tid(561)
  where role_id = pg_temp.tid(500);
reset role;

-- ---------------------------------------------------------------------------
-- Calls
-- ---------------------------------------------------------------------------

create temporary table bd_tokens (build_id uuid primary key, claim_token uuid not null)
  on commit drop;
create temporary table bd_runs (build_id uuid primary key, ai_run_id uuid not null,
  context_json jsonb, model text, effort text) on commit drop;
create temporary table bd_lookups (proposal_id uuid primary key, lookup_id uuid not null)
  on commit drop;
grant all on bd_tokens, bd_runs, bd_lookups to public;

create function pg_temp.bld(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select build_row.id::text
    from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.role_id = %L order by build_row.created_at desc, build_row.id desc
    limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.job_of(p_build uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_run_id::text
    from app.autonomous_sourcing_target_list_builds where id = %L$q$, p_build))::uuid
$function$;
-- A build's state: status, error, agent cost, first cycle outcome.
create function pg_temp.bs(p_build uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select build_row.status || ':'
    || coalesce(build_row.error_code, '-') || ':' || build_row.ai_cost_micro_usd::text
    || ':' || coalesce(build_row.cycle_start_outcome, '-')
    from app.autonomous_sourcing_target_list_builds as build_row where build_row.id = %L$q$,
    p_build))
$function$;
create function pg_temp.js(p_job uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':'
    || coalesce(job_row.error_code, '-') || ':' || (job_row.claim_token is not null)::text
    from app.job_runs as job_row where job_row.id = %L$q$, p_job))
$function$;
-- The proposals of a build in order, as kind-ordinal:status/merge/drop.
create function pg_temp.ps(p_build uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      pg_catalog.left(proposal_row.kind, 1) || proposal_row.ordinal::text || ':'
      || coalesce(proposal_row.confirmation_status, '-') || '/'
      || coalesce(proposal_row.merge_outcome, '-') || '/'
      || coalesce(proposal_row.drop_code, '-'), ' ' order by proposal_row.kind,
      proposal_row.ordinal)
    from app.autonomous_sourcing_target_proposals as proposal_row
    where proposal_row.build_id = %L$q$, p_build)), '')
$function$;
create function pg_temp.pid(p_build uuid, p_kind text, p_ordinal integer)
returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select proposal_row.id::text
    from app.autonomous_sourcing_target_proposals as proposal_row
    where proposal_row.build_id = %L and proposal_row.kind = %L
      and proposal_row.ordinal = %s$q$, p_build, p_kind, p_ordinal))::uuid
$function$;
create function pg_temp.count_of(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;

create function pg_temp.sw(p_role integer, p_enabled boolean default true,
  p_key uuid default null, p_lock bigint default 0, p_member integer default 11)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.set_autonomous_sourcing(
    pg_temp.tid(p_member), pg_temp.au(p_member - 10), pg_temp.tid(p_role * 100),
    p_enabled, p_lock, coalesce(p_key, pg_catalog.gen_random_uuid()),
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || result.was_replayed::text;
end
$function$;
create function pg_temp.req(p_role integer, p_key uuid default null,
  p_member integer default 11, p_auth integer default null)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.request_autonomous_sourcing_target_list_build(
    pg_temp.tid(p_member), pg_temp.au(coalesce(p_auth, p_member - 10)),
    pg_temp.tid(p_role * 100), coalesce(p_key, pg_catalog.gen_random_uuid()),
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || result.was_replayed::text;
end
$function$;

create function pg_temp.claim(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.claim_autonomous_sourcing_target_list_build(p_build);
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'claimed' then
    insert into bd_tokens (build_id, claim_token) values (p_build, result.claim_token)
    on conflict (build_id) do update set claim_token = excluded.claim_token;
  end if;
  return result.outcome || ':' || coalesce(result.research_state, '-') || ':'
    || coalesce(result.build_status, '-') || ':'
    || pg_catalog.jsonb_array_length(coalesce(result.pending_proposals_json, '[]'::jsonb))::text;
end
$function$;
create function pg_temp.tok(p_build uuid) returns uuid language sql as $function$
  select claim_token from bd_tokens where build_id = p_build
$function$;
create function pg_temp.beginr(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.begin_autonomous_sourcing_target_list_research(
    p_build, pg_temp.tok(p_build));
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'admitted' then
    insert into bd_runs (build_id, ai_run_id, context_json, model, effort)
    values (p_build, result.ai_run_id, result.context_json, result.model,
      result.reasoning_effort)
    on conflict (build_id) do update set ai_run_id = excluded.ai_run_id,
      context_json = excluded.context_json;
  end if;
  return result.outcome;
end
$function$;
-- The agent's answer: lists of [name, domain, reason or relation or key].
create function pg_temp.answer(p_recommended jsonb default '[]', p_affiliates jsonb default '[]',
  p_anti jsonb default '[]', p_dropped jsonb default '[]') returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_build_object('recommended', p_recommended,
    'clientAffiliates', p_affiliates, 'antiPatternExclusions', p_anti,
    'droppedAntiPatterns', p_dropped)
$function$;
create function pg_temp.rec(p_build uuid, p_outcome text, p_answer jsonb default null,
  p_error text default null, p_cost bigint default 20000)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.record_autonomous_sourcing_target_list_proposals(
    p_build, (select ai_run_id from bd_runs where build_id = p_build), p_outcome, p_answer,
    p_error, 1200, 800, p_cost,
    case when p_cost is null then 'unknown' else 'calculated' end);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || coalesce(result.recommended_count::text, '-') || ':'
    || coalesce(result.exclusions_added::text, '-') || ':'
    || coalesce(result.exclusions_skipped::text, '-');
end
$function$;
create function pg_temp.note(p_build uuid, p_detail jsonb, p_run uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.note_autonomous_sourcing_target_list_answer(
    p_build, coalesce(p_run, (select ai_run_id from bd_runs where build_id = p_build)),
    p_detail);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.bpl(p_build uuid, p_proposal uuid, p_skip text default null)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.begin_autonomous_sourcing_proposal_lookup(
    p_build, pg_temp.tok(p_build), p_proposal, p_skip);
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'admitted' then
    insert into bd_lookups (proposal_id, lookup_id) values (p_proposal, result.lookup_id)
    on conflict (proposal_id) do update set lookup_id = excluded.lookup_id;
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.lrec(p_proposal uuid, p_outcome text, p_provider text default null,
  p_name text default null, p_domain text default null, p_cost bigint default 7000,
  p_error text default null)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.record_autonomous_sourcing_target_lookup(
    (select lookup_id from bd_lookups where proposal_id = p_proposal), p_outcome,
    p_provider, p_name, p_domain, p_cost, false, p_error);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.rel(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.release_autonomous_sourcing_target_list_build(
    p_build, pg_temp.tok(p_build));
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.cmp(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.complete_autonomous_sourcing_target_list_build(
    p_build, pg_temp.tok(p_build));
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || coalesce(result.cycle_start_outcome, '-');
end
$function$;
create function pg_temp.fl(p_build uuid, p_code text) returns text language plpgsql
as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.fail_autonomous_sourcing_target_list_build(
    p_build, pg_temp.tok(p_build), p_code);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || coalesce(result.cycle_start_outcome, '-');
end
$function$;
create function pg_temp.dl(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.dead_letter_autonomous_sourcing_target_list_build(p_build);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
-- Lets the job's lease lapse, as a crashed claimant leaves it.
create function pg_temp.lapse(p_build uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
    pg_catalog.transaction_timestamp() - interval '1 second'
    where id = %L and claim_token is not null$q$, pg_temp.job_of(p_build)))
$function$;
create function pg_temp.spend(p_role integer) returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format(
    $q$select private.autonomous_sourcing_month_spend_micro_usd(%L)::text$q$,
    pg_temp.tid(p_role * 100)))::bigint
$function$;
-- The agent's whole path up to the proposals, for a Role that has a build.
create function pg_temp.research(p_build uuid, p_answer jsonb) returns text
language plpgsql as $function$
declare claimed text; begun text; recorded text;
begin
  claimed := pg_temp.claim(p_build);
  begun := pg_temp.beginr(p_build);
  recorded := pg_temp.rec(p_build, 'succeeded', p_answer);
  perform pg_temp.rel(p_build);
  return claimed || '|' || begun || '|' || recorded;
end
$function$;
grant execute on all functions in schema pg_temp to public;

-- ---------------------------------------------------------------------------
-- Switching on writes a build in the same transaction
-- ---------------------------------------------------------------------------

select is(pg_temp.req(1), 'not_enabled:false', 'a Role whose engine is off cannot ask for a build');
select is(pg_temp.count_of(pg_catalog.format(
  $q$select pg_catalog.count(*)::text from app.autonomous_sourcing_target_list_builds
    where role_id = %L$q$, pg_temp.tid(100))), 0, 'and nothing was written');

select is(pg_temp.sw(1, true, '00000000-0000-4000-8000-000032790001'),
  'enabled:false', 'a Member switches the engine on');
select is(pg_temp.bs(pg_temp.bld(1)), 'queued:-:0:-',
  'switching on wrote one queued build with no cost and no cycle outcome');
select is(pg_temp.q(pg_catalog.format($q$select build_row.trigger_kind || ':'
    || build_row.open_cycle_on_finish::text || ':'
    || (build_row.requested_by_member_id = %L)::text || ':'
    || (build_row.role_brain_version_id = (select latest_approved_version_id
        from app.role_brains where role_id = build_row.role_id))::text || ':'
    || (build_row.company_brain_version_id = %L)::text || ':'
    || (build_row.job_description_version_id = (select current_job_description_id
        from app.roles where id = build_row.role_id))::text
  from app.autonomous_sourcing_target_list_builds as build_row where build_row.id = %L$q$,
  pg_temp.tid(11), pg_temp.tid(51), pg_temp.bld(1))),
  'switch_on:true:true:true:true:true',
  'it is a switch_on build that opens the cycle, pinned to the approved Role Brain, the Company Brain and the job description');
select is(pg_temp.q(pg_catalog.format($q$select job_row.job_type || ':' || job_row.workload_lane
    || ':' || job_row.subject_type || ':' || (job_row.subject_id = %L)::text || ':'
    || job_row.status::text || ':' || job_row.attempt_number::text || ':'
    || (job_row.workflow_outbox_event_id is not null)::text
  from app.job_runs as job_row where job_row.id = %L$q$,
  pg_temp.bld(1), pg_temp.job_of(pg_temp.bld(1)))),
  'build-autonomous-sourcing-target-list-v1:bulk:autonomous_sourcing_target_list_build:true:pending:1:true',
  'its job run is a pending bulk job of the build');
select is(pg_temp.q(pg_catalog.format($q$select outbox_row.event_type || ':'
    || outbox_row.aggregate_type || ':' || (outbox_row.aggregate_id = %L)::text || ':'
    || (outbox_row.payload_json ->> 'recordId' = %L)::text || ':'
    || (select pg_catalog.string_agg(payload_key, ',' order by payload_key)
      from pg_catalog.jsonb_object_keys(outbox_row.payload_json) as payload_key)
  from app.outbox_events as outbox_row
  where outbox_row.id = (select workflow_outbox_event_id from app.job_runs where id = %L)$q$,
  pg_temp.bld(1), pg_temp.bld(1), pg_temp.job_of(pg_temp.bld(1)))),
  'provena/autonomous-sourcing-target-list.build.requested.v1:autonomous_sourcing_target_list_build:true:true:candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion',
  'its one outbox event carries identifiers only, under the envelope the registry names');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.audit_events where action = 'autonomous_sourcing.target_list_build_requested'
    and after_json ->> 'roleId' = %L and after_json ->> 'triggerKind' = 'switch_on'$q$,
  pg_temp.tid(100))), 1, 'and one audit row names the build and its kind');
select is(pg_temp.sw(1, true, '00000000-0000-4000-8000-000032790001'),
  'replayed:true', 'a repeated switch-on request is a replay');
select is(pg_temp.sw(1, true, null, 1), 'unchanged:false',
  'switching on a Role that is on changes nothing');
select is(pg_temp.count_of(pg_catalog.format($q$select
    (select pg_catalog.count(*) from app.autonomous_sourcing_target_list_builds
      where role_id = %1$L)
    + (select pg_catalog.count(*) from app.job_runs
      where job_type = 'build-autonomous-sourcing-target-list-v1'
        and input_json ->> 'roleId' = %1$L)
    + (select pg_catalog.count(*) from app.outbox_events
      where event_type = 'provena/autonomous-sourcing-target-list.build.requested.v1'
        and payload_json ->> 'roleId' = %1$L)$q$, pg_temp.tid(100))), 3,
  'a replay and an unchanged request wrote no second build, job or event');

-- A build a Member asked for is told to open the cycle when a switch-on adopts it.
select is(pg_temp.req(2), 'requested:false', 'a Member asks for a build for a Role that is on');
select is(pg_temp.q(pg_catalog.format($q$select build_row.trigger_kind || ':'
    || build_row.open_cycle_on_finish::text from app.autonomous_sourcing_target_list_builds
    as build_row where build_row.id = %L$q$, pg_temp.bld(2))), 'member_refresh:false',
  'it is a refresh that opens no cycle');
select is(pg_temp.sw(2, false, null, 0), 'disabled:false', 'the Member switches it off');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_list_builds where role_id = %L$q$, pg_temp.tid(200))),
  1, 'switching off wrote no build');
select is(pg_temp.sw(2, true, null, 1), 'enabled:false', 'and on again while the refresh runs');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || bool_and(open_cycle_on_finish)::text
  from app.autonomous_sourcing_target_list_builds where role_id = %L$q$, pg_temp.tid(200))),
  '1:true', 'no second build was added and the running one will open the cycle');

-- ---------------------------------------------------------------------------
-- The request door
-- ---------------------------------------------------------------------------

select is(pg_temp.req(2, null, 12), 'actor_forbidden:false', 'a revoked Member is refused');
set local role provena_web;
select is((select outcome from private.request_autonomous_sourcing_target_list_build(
  pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(200), null, pg_catalog.gen_random_uuid())),
  'invalid_request', 'a request with no idempotency key is invalid');
reset role;
select is(pg_temp.req(99), 'role_not_found:false', 'an unknown Role is not found');
select is(pg_temp.req(3), 'role_inactive:false', 'a Role that is not active is refused');
select is(pg_temp.req(4), 'paused:false', 'a paused engine is refused');
select is(pg_temp.req(5), 'role_brain_not_approved:false', 'an unapproved Role Brain is refused');
select is(pg_temp.req(6), 'company_brain_missing:false', 'a Company with no Brain is refused');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 400000 where role_id = %L$q$, pg_temp.tid(700)));
select is(pg_temp.req(7), 'monthly_cap_reached:false',
  'a cap below the build reserve refuses before anything is written');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_list_builds where role_id = %L$q$, pg_temp.tid(700))),
  0, 'and no build exists for it');

select is(pg_temp.req(9, '00000000-0000-4000-8000-000032790009'), 'requested:false',
  'a request for a Role that is ready writes a build');
select is(pg_temp.req(9, '00000000-0000-4000-8000-000032790009'), 'replayed:true',
  'a repeat of it is a replay');
select is(pg_temp.req(9, '00000000-0000-4000-8000-000032790009', 13), 'idempotency_conflict:false',
  'the same key from another Member conflicts');
select is(pg_temp.req(9, '00000000-0000-4000-8000-000032790019'), 'running:false',
  'a second request while one runs answers with the running build');
select is(pg_temp.count_of(pg_catalog.format($q$select
    (select pg_catalog.count(*) from app.autonomous_sourcing_target_list_builds
      where role_id = %1$L)
    + (select pg_catalog.count(*) from app.outbox_events
      where event_type = 'provena/autonomous-sourcing-target-list.build.requested.v1'
        and payload_json ->> 'roleId' = %1$L)$q$, pg_temp.tid(900))), 2,
  'and wrote no second build or event');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*)
  from app.idempotency_records where scope = %L)::text$q$,
  'autonomous_sourcing.target_list:' || pg_temp.tid(900)::text)), '2',
  'both requests are remembered, so a retry of the second finds the same answer');
select is(pg_temp.req(9, '00000000-0000-4000-8000-000032790019'), 'replayed:true',
  'a retried second request is a replay of the running answer');

-- ---------------------------------------------------------------------------
-- Research: the one paid agent call is written before it is made
-- ---------------------------------------------------------------------------

select is(pg_temp.req(8), 'requested:false', 'Role 8 asks for a build');
select is(pg_temp.claim(pg_temp.bld(8)), 'claimed:not_begun:researching:0',
  'the worker claims it, and research has not begun');
select is(pg_temp.claim(pg_temp.bld(8)), 'busy:-:researching:0',
  'a second claim under a live lease is busy');
select is(pg_temp.beginr(pg_temp.bld(8)), 'prompt_unavailable',
  'the prompt as seeded is inactive, so no research begins');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.ai_runs where capability = 'autonomous_sourcing_target_companies'
    and idempotency_key = 'autonomous-sourcing-target-list:' || %L$q$, pg_temp.bld(8))), 0,
  'and no AI run was written');
select is(pg_temp.spend(8), 0::bigint, 'and nothing was spent');
select pg_temp.prompt(true);
set local role provena_worker;
select is((select outcome from private.begin_autonomous_sourcing_target_list_research(
  pg_temp.bld(8), pg_catalog.gen_random_uuid())), 'stale',
  'a claim token that is not the job''s is stale');
reset role;
select is(pg_temp.beginr(pg_temp.bld(8)), 'admitted', 'with the prompt on, research begins');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text
    from app.ai_runs as run_row where run_row.id = %L$q$,
  (select ai_run_id from bd_runs where build_id = pg_temp.bld(8)))), 'processing',
  'the AI run is processing before the agent is called');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.idempotency_key = 'autonomous-sourcing-target-list:' || %L)::text
    || ':' || (run_row.input_manifest_json ? 'buildId')::text || ':'
    || (run_row.input_manifest_json::text !~ 'Gull|Aurora|Heron|Build payment')::text
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.bld(8),
  (select ai_run_id from bd_runs where build_id = pg_temp.bld(8)))), 'true:true:true',
  'under the build''s own key, with a manifest of identifiers and no text');
select is(pg_temp.q(pg_catalog.format($q$select build_row.status || ':'
    || (build_row.ai_run_id = %L)::text || ':' || (build_row.prompt_version_id
      = 'a8000000-0000-4000-8000-000000000001')::text
  from app.autonomous_sourcing_target_list_builds as build_row where build_row.id = %L$q$,
  (select ai_run_id from bd_runs where build_id = pg_temp.bld(8)), pg_temp.bld(8))),
  'researching:true:true', 'the build points at the run and the prompt version');
select is(pg_temp.beginr(pg_temp.bld(8)), 'already_begun',
  'a second begin never starts a second call');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.ai_runs (capability,
  prompt_version_id, provider, model, status, idempotency_key, input_manifest_json)
  values ('autonomous_sourcing_target_companies',
    'a8000000-0000-4000-8000-000000000001', 'openai', 'gpt-6-sol', 'processing',
    'autonomous-sourcing-target-list:' || %L, '{}'::jsonb)$q$, pg_temp.bld(8))),
  'ai_runs_capability_idempotency_key', 'no second run can be inserted for a build');
select is(pg_temp.q(format($q$select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$,
  pg_temp.tid(800))), '500000', 'a research run in flight holds the build reserve against the cap');

-- What the model is given: bounded text, the anti-patterns with their keys, and none
-- of the sections it must not read.
select is((select context_json #>> '{client,name}' || ':' || (context_json #>> '{client,domain}')
    || ':' || (context_json ->> 'roleTitle')
  from bd_runs where build_id = pg_temp.bld(8)), 'Bd Alpha:bdalpha.example.test:Bd Role 8',
  'the context names the client and the Role');
select is((select pg_catalog.string_agg(item ->> 'stableKey', ',' order by item ->> 'stableKey')
  from bd_runs, pg_catalog.jsonb_array_elements(context_json #> '{roleBrain,antiPatterns}') as item
  where build_id = pg_temp.bld(8)), 'anti-1,anti-2',
  'the anti-patterns carry the stable key the answer is mapped back to');
select is((select context_json #>> '{roleBrain,targetCompanies,0,text}' || ':'
    || (context_json ->> 'jobDescription')
  from bd_runs where build_id = pg_temp.bld(8)), 'Gull Cards:Build payment rails.',
  'the Role Brain companies and the job description are in it');
select is((select pg_catalog.string_agg(item ->> 'section', ',' order by item ->> 'section')
  from bd_runs, pg_catalog.jsonb_array_elements(context_json -> 'companyBrain') as item
  where build_id = pg_temp.bld(8)), 'talent_source,what_they_do',
  'only the Company Brain sections the agent reads are in it, never a selling point');
select is(pg_temp.q($q$select private.autonomous_sourcing_whole_words('short text', 1256)$q$),
  'short text',
  'a short text is delivered whole');
select is(pg_temp.q($q$select private.autonomous_sourcing_whole_words(
  pg_catalog.repeat('word ', 400), 1256)$q$),
  pg_catalog.rtrim(pg_catalog.repeat('word ', 251)),
  'a long text is cut on a word boundary');
select is(pg_temp.q($q$select private.autonomous_sourcing_whole_words(
  pg_catalog.repeat('x', 1300), 1256)$q$), pg_catalog.repeat('x', 1256), 'a text with no word break is cut at the limit');

-- What became of the answer is written once the call has settled, never before.
create temporary table bd_note (label text primary key, value text) on commit drop;
grant all on bd_note to public;
insert into bd_note values ('detail', '{"schemaVersion": 1, "result": "kept", "reason": null,
  "received": {"recommended": 7, "clientAffiliates": 1, "antiPatternExclusions": 2},
  "kept": {"recommended": 7, "clientAffiliates": 1, "antiPatternExclusions": 1},
  "drops": {"anti_pattern_ref_unknown": 1, "domain_cleared": 0, "entry_malformed": 0,
    "name_unusable": 0, "over_limit": 0, "reason_unusable": 0, "relation_invalid": 0,
    "repeated_company": 0},
  "issues": [{"code": "anti_pattern_ref_unknown", "path": "antiPatternExclusions.1"}]}');
select is(pg_temp.note(pg_temp.bld(8), (select value::jsonb from bd_note where label = 'detail')),
  'invalid_request', 'the detail of a call that is still processing is refused');

-- The proposals and their cost are saved before any Exa call.
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_company_lookups where role_id = %L$q$, pg_temp.tid(800))), 0,
  'no lookup row exists before the agent answers');
select is(pg_temp.rec(pg_temp.bld(8), 'succeeded', pg_temp.answer(
  '[{"name": "Acme Payments", "domain": "acme-pay.example.test", "reason": "Builds card rails."},
    {"name": "Beta Pay", "domain": null, "reason": "Runs a payments network."},
    {"name": "Gamma Labs", "domain": "gamma.example.test", "reason": "Fraud tooling."},
    {"name": "Delta Quest", "domain": null, "reason": "Acquirer."},
    {"name": "Echo Pay", "domain": null, "reason": "Wallets."},
    {"name": "Foxtrot Co", "domain": null, "reason": "Terminals."},
    {"name": "Golf Pay", "domain": null, "reason": "Billing."}]',
  '[{"name": "Alpha Parent", "domain": "alphaparent.example.test", "relation": "parent"}]',
  '[{"name": "Heron Competitor", "domain": null, "antiPatternStableKey": "anti-1"}]',
  '[{"name": "Made Up Rival", "domain": null}]')),
  'recorded:7:2:1', 'the agent''s answer is recorded: seven recommendations, two exclusions, one dropped');
select is(pg_temp.bs(pg_temp.bld(8)), 'confirming:-:20000:-',
  'the build moved on and the call''s cost is on it');
select is(pg_temp.spend(8), 20000::bigint,
  'the cost counts in the month spend before any lookup row exists');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_company_lookups where role_id = %L$q$, pg_temp.tid(800))), 0,
  'and still no lookup row exists');
select is(pg_temp.ps(pg_temp.bld(8)),
  'a1:-/-/- a2:-/-/unknown_anti_pattern c1:-/-/- r1:pending/-/- r2:pending/-/- r3:pending/-/- r4:pending/-/- r5:pending/-/- r6:pending/-/- r7:pending/-/-',
  'every proposal is stored, the unknown anti-pattern dropped and the recommended ones pending');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':'
    || run_row.cost_calculation_status || ':' || run_row.cost_micro_usd::text
  from app.ai_runs as run_row where run_row.id = %L$q$,
  (select ai_run_id from bd_runs where build_id = pg_temp.bld(8)))),
  'succeeded:calculated:20000', 'the AI run is settled with its calculated cost');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    exclusion_row.kind || ':' || exclusion_row.origin || ':'
    || (exclusion_row.created_by_member_id is null)::text, ',' order by exclusion_row.kind)
  from app.autonomous_sourcing_exclusions as exclusion_row where exclusion_row.role_id = %L$q$,
  pg_temp.tid(800))), 'client_affiliate:agent:true,role_brain_anti_pattern:agent:true',
  'the affiliate and the anti-pattern company are agent exclusions with no Member');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.audit_events where action = 'autonomous_sourcing.exclusion_added'
    and after_json ->> 'buildId' = %L$q$, pg_temp.bld(8))), 2,
  'each one has an audit row of identifiers');
select is(pg_temp.rec(pg_temp.bld(8), 'succeeded', pg_temp.answer()), 'replayed:-:-:-',
  'a second record of the same call is a replay');
insert into bd_note values ('before', (select build_row.lock_version::text || ':'
    || build_row.updated_at::text || ':' || build_row.status || ':'
    || build_row.ai_cost_micro_usd::text
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = pg_temp.bld(8)));
select is(pg_temp.note(pg_temp.bld(8), (select value::jsonb from bd_note where label = 'detail')),
  'recorded', 'once the call settled, what became of its answer is recorded');
select is(pg_temp.q(pg_catalog.format($q$select (build_row.answer_detail_json
    = (select value::jsonb from bd_note where label = 'detail'))::text
  from app.autonomous_sourcing_target_list_builds as build_row where build_row.id = %L$q$,
  pg_temp.bld(8))), 'true', 'and it is stored as it was sent');
select is(pg_temp.note(pg_temp.bld(8), '{"schemaVersion": 1}'::jsonb), 'invalid_request',
  'a second note that is not a detail is refused');
select is(pg_temp.note(pg_temp.bld(8), replace((select value from bd_note where label = 'detail'),
  '"over_limit": 0', '"over_limit": 3')::jsonb), 'replayed', 'a second detail is a replay');
select is(pg_temp.q(pg_catalog.format($q$select (build_row.answer_detail_json #>> '{drops,over_limit}')
  from app.autonomous_sourcing_target_list_builds as build_row where build_row.id = %L$q$,
  pg_temp.bld(8))), '0', 'and the first write wins');
select is(pg_temp.note(pg_temp.bld(8), (select value::jsonb from bd_note where label = 'detail'),
  pg_catalog.gen_random_uuid()), 'not_found', 'a run that is not the build''s is not found');
select is(pg_temp.note(pg_catalog.gen_random_uuid(),
  (select value::jsonb from bd_note where label = 'detail'), pg_catalog.gen_random_uuid()),
  'not_found', 'neither is a build that does not exist');
select is(pg_temp.note(pg_temp.bld(8), replace((select value from bd_note where label = 'detail'),
  'antiPatternExclusions.1', 'anti pattern exclusions 1')::jsonb), 'invalid_request',
  'an issue path that is not made of list names, indexes and field names is refused');
select is(pg_temp.note(pg_temp.bld(8), ((select value::jsonb from bd_note where label = 'detail')
  || '{"company": "Acme Payments"}'::jsonb)), 'invalid_request',
  'a detail with a key of its own is refused, so no text can travel in one');
select is(pg_temp.note(pg_temp.bld(8), null), 'invalid_request', 'and so is no detail');
select is(pg_temp.q(pg_catalog.format($q$select build_row.lock_version::text || ':'
    || build_row.updated_at::text || ':' || build_row.status || ':'
    || build_row.ai_cost_micro_usd::text
  from app.autonomous_sourcing_target_list_builds as build_row where build_row.id = %L$q$,
  pg_temp.bld(8))), (select value from bd_note where label = 'before'),
  'writing the detail changes no other column of the build');
select is(pg_temp.rel(pg_temp.bld(8)), 'released', 'the claim is released');
select is(pg_temp.claim(pg_temp.bld(8)), 'claimed:settled:confirming:7',
  'the next claim finds research settled and the seven names to confirm');

-- ---------------------------------------------------------------------------
-- Confirmations: one lookup a proposal, never a target until Exa confirms it
-- ---------------------------------------------------------------------------

select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 1)),
  'admitted', 'the first proposal''s lookup is admitted');
select is(pg_temp.q(pg_catalog.format($q$select lookup_row.status || ':'
    || (lookup_row.cycle_id is null)::text || ':' || (lookup_row.target_company_id is null)::text
    || ':' || (lookup_row.proposal_id = %L)::text
  from app.autonomous_sourcing_company_lookups as lookup_row where lookup_row.id = %L$q$,
  pg_temp.pid(pg_temp.bld(8), 'recommended', 1),
  (select lookup_id from bd_lookups where proposal_id
    = pg_temp.pid(pg_temp.bld(8), 'recommended', 1)))), 'dispatching:true:true:true',
  'it is written dispatching before the call, with a proposal and no cycle or target');
select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 1)),
  'already_dispatched', 'a proposal is never admitted twice');
select is(pg_temp.lrec(pg_temp.pid(pg_temp.bld(8), 'recommended', 1), 'resolved', 'exa-acme',
  'Acme Payments Inc', 'acme-pay.example.test'), 'recorded', 'the answer is recorded');
select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 2)),
  'admitted', 'the second is admitted');
select is(pg_temp.lrec(pg_temp.pid(pg_temp.bld(8), 'recommended', 2), 'unresolved'),
  'recorded', 'Exa knows no such company');
select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 3)),
  'admitted', 'the third is admitted');
select is(pg_temp.lrec(pg_temp.pid(pg_temp.bld(8), 'recommended', 3), 'ambiguous', null, null,
  null, 7000, 'provider_unavailable'), 'recorded', 'its answer is unknown');
select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 4),
  'query_refused'), 'skipped', 'a name the protected attribute check refuses is skipped');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
  (role_id, kind, origin, display_name, name_key, created_by_member_id)
  values (%L, 'member_added', 'member', 'Echo Pay', 'echo pay', %L)$q$,
  pg_temp.tid(800), pg_temp.tid(11)));
select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 5)),
  'company_excluded', 'a name an exclusion covers since is never sent');
select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 6)),
  'admitted', 'the sixth is admitted');
select is(pg_temp.lrec(pg_temp.pid(pg_temp.bld(8), 'recommended', 6), 'failed', null, null,
  null, 7000, 'provider_timeout'), 'recorded', 'its lookup failed');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = %s where role_id = %L$q$, pg_temp.spend(8) + 1000,
  pg_temp.tid(800)));
select is(pg_temp.bpl(pg_temp.bld(8), pg_temp.pid(pg_temp.bld(8), 'recommended', 7)),
  'monthly_cap_reached', 'a lookup that would pass the monthly cap is refused');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_company_lookups where proposal_id = %L$q$,
  pg_temp.pid(pg_temp.bld(8), 'recommended', 7))), 0, 'and no row was written for it');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = null where role_id = %L$q$, pg_temp.tid(800)));
select is(pg_temp.ps(pg_temp.bld(8)),
  'a1:-/-/- a2:-/-/unknown_anti_pattern c1:-/-/- r1:confirmed/-/- r2:not_confirmed/-/no_match r3:uncertain/-/lookup_ambiguous r4:not_confirmed/-/query_refused r5:not_checked/-/company_excluded r6:uncertain/-/lookup_failed r7:pending/-/-',
  'a name Exa did not match is not confirmed, an unknown answer is uncertain, and each carries its code');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_companies where role_id = %L$q$, pg_temp.tid(800))), 0,
  'no proposal is a target before the merge, confirmed or not');
select is(pg_temp.spend(8), 48000::bigint, 'the month spend counts the agent and the four lookups');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_company_lookups
  (role_id, query_text, status) values (%L, 'x', 'dispatching')$q$, pg_temp.tid(800))),
  'autonomous_sourcing_company_lookups_subject_check',
  'a lookup with neither a target nor a proposal is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_company_lookups
  (role_id, query_text, status, proposal_id) values (%L, 'x', 'dispatching', %L)$q$,
  pg_temp.tid(800), pg_temp.pid(pg_temp.bld(8), 'recommended', 1))),
  'autonomous_sourcing_company_lookups_proposal_key',
  'a proposal has one lookup that was sent, ever');

-- The build ends: the unanswered name is not checked, and only the confirmed one lists.
select is(pg_temp.cmp(pg_temp.bld(8)), 'completed:-', 'the build completes and opens no cycle');
select is(pg_temp.ps(pg_temp.bld(8)),
  'a1:-/-/- a2:-/-/unknown_anti_pattern c1:-/-/- r1:confirmed/added/- r2:not_confirmed/-/no_match r3:uncertain/-/lookup_ambiguous r4:not_confirmed/-/query_refused r5:not_checked/-/company_excluded r6:uncertain/-/lookup_failed r7:not_checked/-/not_checked',
  'the confirmed company was added and the pending one was not checked');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || min(target_row.name) || ':' || min(target_row.status) || ':'
    || min(target_row.source_group) || ':' || min(target_row.provider_company_id) || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_target_company_sources
        where role_id = %1$L and source_group = 'recommended' and ordinal = 1
          and reason = 'Builds card rails.' and ai_run_id = %2$L)::text
  from app.autonomous_sourcing_target_companies as target_row where target_row.role_id = %1$L$q$,
  pg_temp.tid(800), (select ai_run_id from bd_runs where build_id = pg_temp.bld(8)))),
  '1:Acme Payments Inc:queued:recommended:exa-acme:1',
  'the list holds only the confirmed company, queued, with its source and the run that suggested it');
select is(pg_temp.bs(pg_temp.bld(8)), 'completed:-:20000:-', 'the build ended with its cost');
select is(pg_temp.js(pg_temp.job_of(pg_temp.bld(8))), 'succeeded:-:false',
  'and its job run succeeded with no claim');
select is(pg_temp.cmp(pg_temp.bld(8)), 'replayed:-', 'completing again is a replay');
select is(pg_temp.claim(pg_temp.bld(8)), 'stale:-:completed:0', 'a finished build cannot be claimed');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.audit_events where action = 'autonomous_sourcing.target_list_built'
    and after_json ->> 'buildId' = %L and (after_json ->> 'added')::integer = 1
    and (after_json ->> 'notChecked')::integer = 2$q$, pg_temp.bld(8))), 1,
  'one audit row records the counts and no name');

-- A call that failed ends the build, paid for either way.
select is(pg_temp.claim(pg_temp.bld(9)), 'claimed:not_begun:researching:0', 'Role 9''s build is claimed');
select is(pg_temp.beginr(pg_temp.bld(9)), 'admitted', 'research begins');
select is(pg_temp.rec(pg_temp.bld(9), 'provider_failed', null, 'provider_timeout', null),
  'recorded:0:0:0', 'a call that timed out is recorded');
select is(pg_temp.bs(pg_temp.bld(9)), 'failed:provider_timeout:500000:-',
  'the build failed and the unknown cost was charged the reserve');
select is(pg_temp.js(pg_temp.job_of(pg_temp.bld(9))), 'failed:provider_timeout:false',
  'its job run failed with the same code');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_proposals where build_id = %L$q$, pg_temp.bld(9))), 0,
  'no proposals exist');
select is(pg_temp.spend(9), 500000::bigint, 'the reserve counts in the month spend');
select is(pg_temp.req(10), 'requested:false', 'Role 10 asks for a build');
select pg_temp.claim(pg_temp.bld(10));
select pg_temp.beginr(pg_temp.bld(10));
select is(pg_temp.rec(pg_temp.bld(10), 'agent_unavailable', null, 'configuration_unavailable', null),
  'recorded:0:0:0', 'an agent that is not configured is recorded');
select is(pg_temp.bs(pg_temp.bld(10)), 'failed:configuration_unavailable:0:-',
  'it failed at no cost: nothing was sent');
select is(pg_temp.req(11), 'requested:false', 'Role 11 asks for a build');
select pg_temp.claim(pg_temp.bld(11));
select pg_temp.beginr(pg_temp.bld(11));
select is(pg_temp.rec(pg_temp.bld(11), 'succeeded', '{"recommended": 5}'::jsonb),
  'invalid_request:-:-:-', 'an answer that is not the agent''s shape is refused');
select is(pg_temp.bs(pg_temp.bld(11)), 'researching:-:0:-', 'and the build and its run are untouched');
select is(pg_temp.rec(pg_temp.bld(11), 'output_invalid', null), 'recorded:0:0:0',
  'invalid output is recorded');
select is(pg_temp.bs(pg_temp.bld(11)), 'failed:output_invalid:20000:-',
  'it failed with the code and was charged what the call cost');

-- ---------------------------------------------------------------------------
-- A retry repeats neither the agent call nor a lookup already sent
-- ---------------------------------------------------------------------------

select is(pg_temp.req(12), 'requested:false', 'Role 12 asks for a build');
select pg_temp.claim(pg_temp.bld(12));
select is(pg_temp.beginr(pg_temp.bld(12)), 'admitted', 'research begins and the worker crashes');
select pg_temp.lapse(pg_temp.bld(12));
select is(pg_temp.claim(pg_temp.bld(12)), 'claimed:interrupted:researching:0',
  'the next claim after the lease finds the research interrupted');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.error_code
  from app.ai_runs as run_row where run_row.id = %L$q$,
  (select ai_run_id from bd_runs where build_id = pg_temp.bld(12)))),
  'failed:workflow_interrupted', 'the run it left is failed as interrupted');
select is(pg_temp.bs(pg_temp.bld(12)), 'researching:-:500000:-',
  'and charged the reserve, because the provider may have been paid');
select is(pg_temp.q(format($q$select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$,
  pg_temp.tid(1200))), '0', 'a settled run no longer holds the reserve in flight');
select is(pg_temp.beginr(pg_temp.bld(12)), 'already_begun', 'research is never begun again');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.ai_runs (capability,
  prompt_version_id, provider, model, status, idempotency_key, input_manifest_json)
  values ('autonomous_sourcing_target_companies',
    'a8000000-0000-4000-8000-000000000001', 'openai', 'gpt-6-sol', 'processing',
    'autonomous-sourcing-target-list:' || %L, '{}'::jsonb)$q$, pg_temp.bld(12))),
  'ai_runs_capability_idempotency_key', 'no second run can be inserted');
select is(pg_temp.fl(pg_temp.bld(12), 'research_interrupted'), 'failed:-',
  'the worker ends the build with the reason');
select is(pg_temp.bs(pg_temp.bld(12)), 'failed:research_interrupted:500000:-',
  'it failed with the reason and the charge');

select pg_temp.x($q$select pg_temp.mk_role(26, array['Cinder Pay'], 21, true)$q$);
select is(pg_temp.req(26), 'requested:false', 'Role 26 asks for a build');
select pg_temp.research(pg_temp.bld(26), pg_temp.answer(
  '[{"name": "Dawn Pay", "domain": null, "reason": "One."}, {"name": "Elm Pay", "domain": null, "reason": "Two."}]'));
select is(pg_temp.claim(pg_temp.bld(26)), 'claimed:settled:confirming:2', 'two names to confirm');
select is(pg_temp.bpl(pg_temp.bld(26), pg_temp.pid(pg_temp.bld(26), 'recommended', 1)), 'admitted',
  'the first lookup is written dispatching and the worker crashes before it records');
select pg_temp.lapse(pg_temp.bld(26));
select is(pg_temp.claim(pg_temp.bld(26)), 'claimed:settled:confirming:1',
  'the next claim settles it and offers only the other name');
select is(pg_temp.q(pg_catalog.format($q$select lookup_row.status || ':' || lookup_row.error_code
    || ':' || lookup_row.cost_micro_usd::text
  from app.autonomous_sourcing_company_lookups as lookup_row where lookup_row.id = %L$q$,
  (select lookup_id from bd_lookups where proposal_id
    = pg_temp.pid(pg_temp.bld(26), 'recommended', 1)))),
  'interrupted:lookup_interrupted:7000', 'the lookup is interrupted at the standard price');
select is(pg_temp.ps(pg_temp.bld(26)), 'r1:uncertain/-/lookup_interrupted r2:pending/-/-',
  'its proposal is uncertain and never sent again');
select is(pg_temp.bpl(pg_temp.bld(26), pg_temp.pid(pg_temp.bld(26), 'recommended', 1)),
  'already_dispatched', 'no second lookup is admitted');
select is(pg_temp.lrec(pg_temp.pid(pg_temp.bld(26), 'recommended', 1), 'resolved', 'exa-dawn',
  'Dawn Pay', null), 'unchanged', 'a late answer changes nothing');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_company_lookups where proposal_id = %L$q$,
  pg_temp.pid(pg_temp.bld(26), 'recommended', 1))), 1, 'the proposal has one lookup');
select is(pg_temp.spend(26), 7000::bigint + 20000, 'the interrupted lookup is charged to the month');

-- ---------------------------------------------------------------------------
-- The merge
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, source_group, source_text, source_key,
    mentioned_in_role_brain_version_id, rank, status)
  select pg_temp.tid(1301), %1$L, 'exa', 'exa-nile', 'Nile Pay', 'mentioned', 'Nile Pay',
    repeat('a', 64), brain_row.latest_approved_version_id, 1, 'queued'
  from app.role_brains as brain_row where brain_row.role_id = %1$L;
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id,
    source_group, reason, ordinal, role_brain_item_id)
  select %1$L, pg_temp.tid(1301), 'mentioned', 'Nile Pay', 1, item_row.id
  from app.role_brain_items as item_row
  where item_row.stable_key = 'target-1' and item_row.role_brain_version_id
    = (select latest_approved_version_id from app.role_brains where role_id = %1$L);
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, source_group, status, pinned, pinned_at, pinned_by_member_id)
  values (pg_temp.tid(1302), %1$L, 'exa', 'exa-pinned', 'Pinned Co', 'recommended', 'queued',
    true, pg_catalog.now(), pg_temp.tid(11));
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id,
    source_group, reason, ordinal) values (%1$L, pg_temp.tid(1302), 'recommended', 'Old reason', 5);
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, source_group, status, added_by_member_id)
  values (pg_temp.tid(1303), %1$L, 'exa', 'exa-member', 'Member Co', 'member', 'queued',
    pg_temp.tid(11));
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id,
    source_group, reason, ordinal) values (%1$L, pg_temp.tid(1303), 'member', 'Member Co', 1);
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, source_group, status, excluded, removed_at,
    removed_by_member_id)
  values (pg_temp.tid(1304), %1$L, 'exa', 'exa-removed', 'Removed Co', 'market', 'queued',
    true, pg_catalog.now(), pg_temp.tid(11));
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, source_group, status)
  values (pg_temp.tid(1305), %1$L, 'exa', 'exa-old', 'Old Co', 'recommended', 'queued');
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id,
    source_group, reason, ordinal) values (%1$L, pg_temp.tid(1305), 'recommended', 'Older build', 1);
  insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name,
    name_key, provider, provider_company_id, created_by_member_id)
  values (%1$L, 'member_added', 'member', 'Zorb Rival', 'zorb rival', 'exa', 'exa-excl',
    pg_temp.tid(11));$q$, pg_temp.tid(1300)));
create function pg_temp.snapshot(p_role integer, p_ids text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.row_to_json(target_row)::text, '|' order by target_row.id), ''))
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.id in (%s)$q$, pg_temp.tid(p_role * 100), p_ids))
$function$;
grant execute on function pg_temp.snapshot(integer, text) to public;
create temporary table bd_snap (label text primary key, value text) on commit drop;
grant all on bd_snap to public;
insert into bd_snap values ('before', pg_temp.snapshot(13, pg_catalog.format('%L,%L,%L,%L',
  pg_temp.tid(1301), pg_temp.tid(1302), pg_temp.tid(1303), pg_temp.tid(1304))));
select is(pg_temp.req(13), 'requested:false', 'Role 13 asks for a build');
select pg_temp.research(pg_temp.bld(13), pg_temp.answer(
  '[{"name": "Nile Pay Inc", "domain": null, "reason": "Mentioned and recommended."},
    {"name": "New Co", "domain": null, "reason": "A new company."},
    {"name": "New Company Ltd", "domain": null, "reason": "The same company again."},
    {"name": "Removed Co", "domain": null, "reason": "A removed company."},
    {"name": "Pinned Co", "domain": null, "reason": "A pinned company."},
    {"name": "Member Co", "domain": null, "reason": "A Member''s company."},
    {"name": "Excluded Brand", "domain": null, "reason": "Covered by provider id."}]'));
select pg_temp.claim(pg_temp.bld(13));
create function pg_temp.confirm_all(p_build uuid, p_providers text[], p_names text[])
returns void language plpgsql as $function$
declare i integer;
begin
  for i in 1 .. cardinality(p_providers) loop
    perform pg_temp.bpl(p_build, pg_temp.pid(p_build, 'recommended', i));
    perform pg_temp.lrec(pg_temp.pid(p_build, 'recommended', i),
      case when p_providers[i] is null then 'unresolved' else 'resolved' end,
      p_providers[i], p_names[i], null);
  end loop;
end
$function$;
grant execute on function pg_temp.confirm_all(uuid, text[], text[]) to public;
select pg_temp.confirm_all(pg_temp.bld(13),
  array['exa-nile', 'exa-new', 'exa-new', 'exa-removed', 'exa-pinned', 'exa-member', 'exa-excl'],
  array['Nile Pay', 'New Co', 'New Company Ltd', 'Removed Co', 'Pinned Co', 'Member Co',
    'Excluded Brand']);
select pg_temp.rel(pg_temp.bld(13));
select pg_temp.claim(pg_temp.bld(13));
select is(pg_temp.cmp(pg_temp.bld(13)), 'completed:-', 'Role 13''s build completes');
select is(pg_temp.ps(pg_temp.bld(13)),
  'r1:confirmed/merged/- r2:confirmed/added/- r3:confirmed/-/duplicate_in_build r4:confirmed/-/target_removed r5:confirmed/merged/- r6:confirmed/merged/- r7:confirmed/-/company_excluded',
  'a company on the list is merged, a new one added, a repeat dropped, a removed one left removed and an excluded one dropped');
select is(pg_temp.snapshot(13, pg_catalog.format('%L,%L,%L,%L', pg_temp.tid(1301),
  pg_temp.tid(1302), pg_temp.tid(1303), pg_temp.tid(1304))),
  (select value from bd_snap where label = 'before'),
  'the mentioned, pinned, Member and removed companies are unchanged, whole rows and updated_at included');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(source_row.source_group, ','
    order by private.autonomous_sourcing_target_group_rank(source_row.source_group))
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.target_company_id = %L$q$, pg_temp.tid(1301))), 'mentioned,recommended',
  'a company that is both mentioned and recommended is one entry with both reasons');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from
    app.autonomous_sourcing_target_companies where role_id = %1$L)::text || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_target_company_sources
      where target_company_id = %2$L)::text$q$, pg_temp.tid(1300), pg_temp.tid(1304))),
  '6:0', 'six companies exist and the removed one gained no source');
select is(pg_temp.q(pg_catalog.format($q$select
    (select ordered.list_position from private.autonomous_sourcing_target_order(%1$L) as ordered
      where ordered.target_company_id = %2$L) <
    (select ordered.list_position from private.autonomous_sourcing_target_order(%1$L) as ordered
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.id = ordered.target_company_id where target_row.name = 'New Co')$q$,
  pg_temp.tid(1300), pg_temp.tid(1301))), 'true',
  'the company is ranked as mentioned, ahead of a company only recommended');
select is(pg_temp.q(pg_catalog.format($q$select target_row.status || ':' || target_row.source_group
    || ':' || target_row.name || ':' || target_row.provider_company_id
    || ':' || (target_row.added_by_member_id is null)::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = %L and target_row.name = 'New Co'$q$, pg_temp.tid(1300))),
  'queued:recommended:New Co:exa-new:true', 'the added company is a queued recommended company');
select is(pg_temp.q(pg_catalog.format($q$select source_row.ordinal::text || ':'
    || (source_row.ai_run_id is null)::text
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.target_company_id = %L and source_row.source_group = 'recommended'$q$,
  pg_temp.tid(1305))), '7:true',
  'an earlier recommendation this build did not repeat follows this build''s and is kept');
select is(pg_temp.q(pg_catalog.format($q$select source_row.reason || ':' || source_row.ordinal::text
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.target_company_id = %L and source_row.source_group = 'recommended'$q$,
  pg_temp.tid(1302))), 'A pinned company.:5', 'a pinned company''s recommended reason is refreshed');
insert into bd_snap values ('after', pg_temp.q(pg_catalog.format($q$select pg_catalog.md5(
    (select coalesce(pg_catalog.string_agg(pg_catalog.row_to_json(target_row)::text, '|'
      order by target_row.id), '') from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = %1$L)
    || (select coalesce(pg_catalog.string_agg(pg_catalog.row_to_json(source_row)::text, '|'
      order by source_row.id), '') from app.autonomous_sourcing_target_company_sources
      as source_row where source_row.role_id = %1$L)
    || (select coalesce(pg_catalog.string_agg(pg_catalog.row_to_json(proposal_row)::text, '|'
      order by proposal_row.id), '') from app.autonomous_sourcing_target_proposals
      as proposal_row where proposal_row.build_id = %2$L))$q$,
  pg_temp.tid(1300), pg_temp.bld(13))));
select pg_temp.x(pg_catalog.format(
  $q$select private.merge_autonomous_sourcing_target_list_build(%L)$q$, pg_temp.bld(13)));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.md5(
    (select coalesce(pg_catalog.string_agg(pg_catalog.row_to_json(target_row)::text, '|'
      order by target_row.id), '') from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = %1$L)
    || (select coalesce(pg_catalog.string_agg(pg_catalog.row_to_json(source_row)::text, '|'
      order by source_row.id), '') from app.autonomous_sourcing_target_company_sources
      as source_row where source_row.role_id = %1$L)
    || (select coalesce(pg_catalog.string_agg(pg_catalog.row_to_json(proposal_row)::text, '|'
      order by proposal_row.id), '') from app.autonomous_sourcing_target_proposals
      as proposal_row where proposal_row.build_id = %2$L))$q$,
  pg_temp.tid(1300), pg_temp.bld(13))), (select value from bd_snap where label = 'after'),
  'merging again changes nothing');

-- ---------------------------------------------------------------------------
-- The reverse order: recommended first, then a cycle's mentioned lookup
-- ---------------------------------------------------------------------------

create temporary table bd_cycles (role_n integer primary key, cycle_id uuid, claim_token uuid)
  on commit drop;
grant all on bd_cycles to public;
create function pg_temp.reqc(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'requested' then
    insert into bd_cycles (role_n, cycle_id) values (p_role, result.cycle_id)
    on conflict (role_n) do update set cycle_id = excluded.cycle_id;
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.claimc(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.claim_autonomous_sourcing_cycle(
    (select cycle_id from bd_cycles where role_n = p_role));
  execute pg_catalog.format('set local role %I', caller);
  update bd_cycles set claim_token = result.claim_token where role_n = p_role;
  return result.outcome || ':' || pg_catalog.jsonb_array_length(
    coalesce(result.pending_lookups_json, '[]'::jsonb))::text;
end
$function$;
create function pg_temp.listed(p_role integer) returns jsonb language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.load_autonomous_sourcing_target_list(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return result.companies_json;
end
$function$;
grant execute on function pg_temp.reqc(integer), pg_temp.claimc(integer),
  pg_temp.listed(integer) to public;

select is(pg_temp.req(14), 'requested:false', 'Role 14 asks for a build');
select pg_temp.research(pg_temp.bld(14), pg_temp.answer(
  '[{"name": "Quartz Pay", "domain": null, "reason": "Recommended first."},
    {"name": "Zeta Co", "domain": null, "reason": "Only recommended."}]'));
select pg_temp.claim(pg_temp.bld(14));
select pg_temp.confirm_all(pg_temp.bld(14), array['exa-quartz', 'exa-zeta'],
  array['Quartz Pay Inc', 'Zeta Co']);
select pg_temp.rel(pg_temp.bld(14));
select pg_temp.claim(pg_temp.bld(14));
select is(pg_temp.cmp(pg_temp.bld(14)), 'completed:-', 'the build lists both companies as recommended');
select is(pg_temp.reqc(14), 'requested', 'a Member then starts a cycle');
select is(pg_temp.claimc(14), 'claimed:1',
  'the cycle''s claim lists the Role Brain company, and queues no build because one already read these inputs');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_list_builds where role_id = %L$q$, pg_temp.tid(1400))),
  1, 'the Role has the one build');
create function pg_temp.mentioned_lookup(p_role integer, p_provider text, p_name text)
returns text language plpgsql as $function$
declare
  caller text := current_user; began record; recorded record; target uuid;
begin
  target := pg_temp.q(pg_catalog.format($q$select id::text
    from app.autonomous_sourcing_target_companies
    where role_id = %L and source_group = 'mentioned' and status = 'pending_lookup'$q$,
    pg_temp.tid(p_role * 100)))::uuid;
  set local role provena_worker;
  select * into began from private.begin_autonomous_sourcing_target_lookup(
    (select cycle_id from bd_cycles where role_n = p_role),
    (select claim_token from bd_cycles where role_n = p_role), target, null);
  select * into recorded from private.record_autonomous_sourcing_target_lookup(
    began.lookup_id, 'resolved', p_provider, p_name, null, 7000, false, null);
  execute pg_catalog.format('set local role %I', caller);
  return began.outcome || ':' || recorded.outcome;
end
$function$;
grant execute on function pg_temp.mentioned_lookup(integer, text, text) to public;
select is(pg_temp.mentioned_lookup(14, 'exa-quartz', 'Quartz Pay Inc'), 'admitted:recorded',
  'the cycle''s lookup of the Role Brain company resolves to the company the build listed');
select is(pg_temp.q(pg_catalog.format($q$select target_row.status || ':' || target_row.status_reason
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = %L and target_row.source_group = 'mentioned'$q$, pg_temp.tid(1400))),
  'dropped:duplicate_company', 'the mentioned company is dropped as a duplicate');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(source_row.source_group, ','
    order by private.autonomous_sourcing_target_group_rank(source_row.source_group))
  from app.autonomous_sourcing_target_company_sources as source_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = source_row.target_company_id
  where target_row.role_id = %L and target_row.provider_company_id = 'exa-quartz'$q$,
  pg_temp.tid(1400))), 'mentioned,recommended',
  'the company the build listed gained the mentioned source, so it keeps both reasons');
select is(pg_temp.q(pg_catalog.format($q$select cost_micro_usd::text
  from app.autonomous_sourcing_cycles where role_id = %L$q$, pg_temp.tid(1400))), '7000',
  'the cycle''s lookup cost still lands on the cycle');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.listed(14)) as entry
  where entry ->> 'name' = 'Quartz Pay Inc'), 1, 'the list shows the company once');
select is((select pg_catalog.string_agg(source ->> 'group', ',' order by ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.listed(14)) as entry,
    pg_catalog.jsonb_array_elements(entry -> 'sources') with ordinality as source(source, ordinality)
  where entry ->> 'name' = 'Quartz Pay Inc'), 'mentioned,recommended',
  'with both reasons, the mentioned one first');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.listed(14)) as entry
  where entry ->> 'status' = 'dropped'), 0, 'the duplicate has no row of its own');
select is((select (entry ->> 'position')::integer
  from pg_catalog.jsonb_array_elements(pg_temp.listed(14)) as entry
  where entry ->> 'name' = 'Quartz Pay Inc') < (select (entry ->> 'position')::integer
  from pg_catalog.jsonb_array_elements(pg_temp.listed(14)) as entry
  where entry ->> 'name' = 'Zeta Co'), true,
  'and it ranks as mentioned, ahead of the company only recommended');
-- The helper that settles a persona an exclusion no longer allows.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
  (id, role_id, cycle_id, target_company_id, rank, status)
  select pg_temp.tid(1490), %1$L, (select cycle_id from (values (%2$L::uuid)) as c(cycle_id)),
    target_row.id, 1, 'pending'
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = %1$L and target_row.provider_company_id = 'exa-zeta'$q$,
  pg_temp.tid(1400), (select cycle_id from bd_cycles where role_n = 14)));
select pg_temp.x(pg_catalog.format($q$select private.settle_autonomous_sourcing_exclusion_effects(
  %L, array(select id from app.autonomous_sourcing_target_companies
    where role_id = %L and provider_company_id = 'exa-zeta'))$q$,
  pg_temp.tid(1400), pg_temp.tid(1400)));
select is(pg_temp.q(pg_catalog.format($q$select status || ':' || (settled_at is not null)::text
  from app.autonomous_sourcing_cycle_personas where id = %L$q$, pg_temp.tid(1490))),
  'not_reached:true', 'a persona not yet drafted for an excluded company is settled as not reached');

-- ---------------------------------------------------------------------------
-- Inputs changed: a cycle queues a build only when no build read these inputs
-- ---------------------------------------------------------------------------

select is(pg_temp.reqc(15), 'requested', 'a Member starts a cycle for Role 15, which never had a build');
select is(pg_temp.claimc(15), 'claimed:1', 'its claim queues a build for inputs no build has read');
select is(pg_temp.q(pg_catalog.format($q$select build_row.trigger_kind || ':' || build_row.status
    || ':' || build_row.open_cycle_on_finish::text || ':'
    || (build_row.requested_by_member_id is null)::text
  from app.autonomous_sourcing_target_list_builds as build_row where build_row.role_id = %L$q$,
  pg_temp.tid(1500))), 'inputs_changed:queued:false:true',
  'it is an inputs_changed build with no Member that opens no cycle');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.outbox_events where payload_json ->> 'roleId' = %L
    and event_type = 'provena/autonomous-sourcing-target-list.build.requested.v1'$q$,
  pg_temp.tid(1500))), '1', 'with its own outbox event');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_target_list_build_inputs_stale(
  %1$L, (select latest_approved_version_id from app.role_brains where role_id = %1$L))::text$q$,
  pg_temp.tid(1500))), 'false', 'the inputs are no longer stale');
select is(pg_temp.q(pg_catalog.format($q$select created::text
  from private.queue_autonomous_sourcing_target_list_build(%L, 'inputs_changed', null,
    pg_catalog.gen_random_uuid(), false)$q$, pg_temp.tid(1500))), 'false',
  'and another request while the build is active returns that build');
select pg_temp.x(pg_catalog.format($q$
  insert into app.job_description_versions (id, role_id, version_number, source_kind,
    pasted_text, effective_text, fetch_status, content_checksum, fetched_at,
    created_by_member_id)
  values (pg_temp.tid(1590), %1$L, 1, 'pasted_text', 'A new posting.', 'A new posting.',
    'succeeded', 'bd-jd-15', pg_catalog.now(), pg_temp.tid(11));
  update app.roles set current_job_description_id = pg_temp.tid(1590) where id = %1$L$q$,
  pg_temp.tid(1500)));
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_target_list_build_inputs_stale(
  %1$L, (select latest_approved_version_id from app.role_brains where role_id = %1$L))::text$q$,
  pg_temp.tid(1500))), 'true', 'a new job description makes the inputs stale again');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_target_list_build_inputs_stale(
  %1$L, (select latest_approved_version_id from app.role_brains where role_id = %1$L))::text$q$,
  pg_temp.tid(2200))), 'false', 'a Role whose engine is off is never stale');

-- ---------------------------------------------------------------------------
-- Exclusions the agent writes, and the ones it never overrides
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$
  insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name,
    name_key, created_by_member_id, lifted_at, lifted_by_member_id)
  values (%1$L, 'member_added', 'member', 'Lifted Co', 'lifted', pg_temp.tid(11),
    pg_catalog.now(), pg_temp.tid(13));
  insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name,
    name_key, created_by_member_id)
  values (%1$L, 'member_added', 'member', 'Active Co', 'active', pg_temp.tid(11));
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, source_group, status, pinned, pinned_at, pinned_by_member_id)
  values (pg_temp.tid(1601), %1$L, 'exa', 'exa-listed', 'Listed Co', 'recommended', 'queued',
    true, pg_catalog.now(), pg_temp.tid(11))$q$, pg_temp.tid(1600)));
select is(pg_temp.req(16), 'requested:false', 'Role 16 asks for a build');
select pg_temp.claim(pg_temp.bld(16));
select pg_temp.beginr(pg_temp.bld(16));
select is(pg_temp.rec(pg_temp.bld(16), 'succeeded', pg_temp.answer(
  '[{"name": "Good Parent Labs", "domain": null, "reason": "A company the affiliate covers."},
    {"name": "Clean Co", "domain": null, "reason": "A clean company."}]',
  '[{"name": "Lifted Co", "domain": null, "relation": "parent"},
    {"name": "Active Co", "domain": null, "relation": "sister"},
    {"name": "Listed Co", "domain": null, "relation": "subsidiary"},
    {"name": "Sable Data", "domain": null, "relation": "sister"},
    {"name": "X", "domain": null, "relation": "sister"},
    {"name": "Good Parent", "domain": "goodparent.example.test", "relation": "parent"}]',
  '[{"name": "Tern Rival", "domain": null, "antiPatternStableKey": "anti-1"},
    {"name": "Ghost Rival", "domain": null, "antiPatternStableKey": "anti-9"}]',
  '[{"name": "Dropped Co", "domain": null}]')), 'recorded:2:2:7',
  'two exclusions are written and seven names are skipped');
select is(pg_temp.ps(pg_temp.bld(16)),
  'a1:-/-/- a2:-/-/unknown_anti_pattern a3:-/-/unknown_anti_pattern c1:-/-/exclusion_lifted c2:-/-/already_excluded c3:-/-/listed_by_member c4:-/-/listed_by_member c5:-/-/name_invalid c6:-/-/- r1:not_checked/-/company_excluded r2:pending/-/-',
  'each skip carries its code, and a recommendation an exclusion covers is never looked up');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_exclusions where role_id = %L and name_key = 'lifted'$q$,
  pg_temp.tid(1600))), 1, 'a Member''s lifted exclusion is never written again');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(display_name || ':' || kind
    || ':' || origin || ':' || (domain is not null)::text, ',' order by display_name)
  from app.autonomous_sourcing_exclusions
  where role_id = %L and origin = 'agent'$q$, pg_temp.tid(1600))),
  'Good Parent:client_affiliate:agent:true,Tern Rival:role_brain_anti_pattern:agent:false',
  'the affiliate and the anti-pattern company are the only agent exclusions');
select is(pg_temp.q(pg_catalog.format($q$select (pinned and not excluded)::text
  from app.autonomous_sourcing_target_companies where id = %L$q$, pg_temp.tid(1601))), 'true',
  'a pinned company is left listed');
select pg_temp.rel(pg_temp.bld(16));
select is(pg_temp.claim(pg_temp.bld(16)), 'claimed:settled:confirming:1',
  'only the company nothing covers is left to confirm');

-- ---------------------------------------------------------------------------
-- The first cycle opens when a switch-on build ends, whichever way it ends
-- ---------------------------------------------------------------------------

select is(pg_temp.sw(1, true, '00000000-0000-4000-8000-000032790001'), 'replayed:true',
  'Role 1 was switched on earlier and its build waits');
select pg_temp.research(pg_temp.bld(1), pg_temp.answer(
  '[{"name": "Zinc Pay", "domain": null, "reason": "A payments company."}]',
  '[]', '[{"name": "Anti Corp Labs", "domain": null, "antiPatternStableKey": "anti-1"}]'));
select pg_temp.claim(pg_temp.bld(1));
select pg_temp.confirm_all(pg_temp.bld(1), array['exa-zinc'], array['Zinc Pay']);
select pg_temp.rel(pg_temp.bld(1));
select pg_temp.claim(pg_temp.bld(1));
select is(pg_temp.cmp(pg_temp.bld(1)), 'completed:opened', 'the switch-on build completes and opens the cycle');
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.trigger || ':' || cycle_row.status
    || ':' || cycle_row.cycle_number::text || ':'
    || (cycle_row.requested_by_member_id = %L)::text || ':'
    || (cycle_row.id = build_row.opened_cycle_id)::text
  from app.autonomous_sourcing_cycles as cycle_row
  join app.autonomous_sourcing_target_list_builds as build_row
    on build_row.role_id = cycle_row.role_id
  where cycle_row.role_id = %L and build_row.id = %L$q$, pg_temp.tid(11), pg_temp.tid(100),
  pg_temp.bld(1))), 'switch_on:queued:1:true:true',
  'a queued switch_on cycle, attributed to the Member who switched on, and recorded on the build');
select is(pg_temp.bs(pg_temp.bld(1)), 'completed:-:20000:opened', 'the build records that it opened');
select is(pg_temp.q(pg_catalog.format($q$select job_row.job_type || ':' || job_row.workload_lane
    || ':' || job_row.subject_type || ':' || job_row.status::text || ':'
    || (select pg_catalog.string_agg(payload_key, ',' order by payload_key)
      from pg_catalog.jsonb_object_keys(outbox_row.payload_json) as payload_key) || ':'
    || (outbox_row.payload_json ->> 'recordId' = cycle_row.id::text)::text
  from app.autonomous_sourcing_cycles as cycle_row
  join app.job_runs as job_row on job_row.id = cycle_row.job_run_id
  join app.outbox_events as outbox_row on outbox_row.id = job_row.workflow_outbox_event_id
  where cycle_row.role_id = %L$q$, pg_temp.tid(100))),
  'run-autonomous-sourcing-cycle-v1:bulk:autonomous_sourcing_cycle:pending:candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion:true',
  'the cycle has its job run and one event under the cycle''s own envelope');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.audit_events where action = 'autonomous_sourcing.cycle_requested'
    and after_json ->> 'roleId' = %L and after_json ->> 'trigger' = 'switch_on'
    and actor_kind = 'system'$q$, pg_temp.tid(100))), 1, 'and one audit row names the system as the actor');

select is(pg_temp.sw(19), 'enabled:false', 'Role 19 is switched on');
select pg_temp.claim(pg_temp.bld(19));
select is(pg_temp.fl(pg_temp.bld(19), 'prompt_unavailable'), 'failed:opened',
  'a build that failed still opens the cycle from the list that exists');
select is(pg_temp.bs(pg_temp.bld(19)), 'failed:prompt_unavailable:0:opened',
  'at no cost');
select is(pg_temp.js(pg_temp.job_of(pg_temp.bld(19))), 'failed:prompt_unavailable:false',
  'and its job run failed with the reason');

select is(pg_temp.sw(20), 'enabled:false', 'Role 20 is switched on');
select pg_temp.claim(pg_temp.bld(20));
select is(pg_temp.dl(pg_temp.bld(20)), 'busy', 'a build under a live lease is not dead-lettered');
select pg_temp.lapse(pg_temp.bld(20));
select is(pg_temp.dl(pg_temp.bld(20)), 'dead_lettered', 'once the lease lapses it is');
select is(pg_temp.bs(pg_temp.bld(20)), 'failed:workflow_retries_exhausted:0:opened',
  'it failed with retries exhausted and still opened the cycle');
select is(pg_temp.js(pg_temp.job_of(pg_temp.bld(20))), 'dead_lettered:workflow_retries_exhausted:false',
  'its job run is dead-lettered');
select is(pg_temp.dl(pg_temp.bld(20)), 'replayed', 'dead-lettering again is a replay');
select is(pg_temp.dl(pg_temp.bld(21)), 'not_found', 'a build that does not exist is not found');

select is(pg_temp.sw(21), 'enabled:false', 'Role 21 is switched on');
select is(pg_temp.reqc(21), 'requested', 'a Member starts a cycle before its build ends');
select pg_temp.claim(pg_temp.bld(21));
select is(pg_temp.fl(pg_temp.bld(21), 'prompt_unavailable'), 'failed:cycle_active',
  'the refusal is recorded: a cycle is already open');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_cycles where role_id = %L$q$, pg_temp.tid(2100))), 1,
  'and no second cycle was opened');

select is(pg_temp.sw(22), 'enabled:false', 'Role 22 is switched on');
select is(pg_temp.sw(22, false, null, 1), 'disabled:false', 'and off again before its build ends');
select pg_temp.claim(pg_temp.bld(22));
select is(pg_temp.fl(pg_temp.bld(22), 'prompt_unavailable'), 'failed:not_enabled',
  'the refusal is recorded: the engine is off');

select is(pg_temp.sw(23), 'enabled:false', 'Role 23 is switched on');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 1000 where role_id = %L$q$, pg_temp.tid(2300)));
select pg_temp.claim(pg_temp.bld(23));
select is(pg_temp.fl(pg_temp.bld(23), 'prompt_unavailable'), 'failed:monthly_cap_reached',
  'the refusal is recorded: the cap leaves no room for a lookup');

select is(pg_temp.sw(24), 'enabled:false', 'Role 24, whose Role Brain names no company, is switched on');
select pg_temp.claim(pg_temp.bld(24));
select is(pg_temp.fl(pg_temp.bld(24), 'prompt_unavailable'), 'failed:no_target_companies',
  'a failed build with an empty list records that no cycle can start');
select is(pg_temp.bs(pg_temp.bld(24)), 'failed:prompt_unavailable:0:no_target_companies',
  'and the build says so');
select is(pg_temp.sw(25), 'enabled:false', 'Role 25, whose Role Brain names no company, is switched on');
select pg_temp.research(pg_temp.bld(25), pg_temp.answer(
  '[{"name": "Yew Pay", "domain": null, "reason": "A payments company."}]'));
select pg_temp.claim(pg_temp.bld(25));
select pg_temp.confirm_all(pg_temp.bld(25), array['exa-yew'], array['Yew Pay']);
select pg_temp.rel(pg_temp.bld(25));
select pg_temp.claim(pg_temp.bld(25));
select is(pg_temp.cmp(pg_temp.bld(25)), 'completed:opened',
  'a Role with no Role Brain company gets a cycle once its build adds a confirmed one');

-- A Role Brain whose band was cleared and approved while the build ran: the build ends, and the
-- gate refuses the cycle it was asked to open.
select is(pg_temp.sw(27), 'enabled:false', 'Role 27 is switched on while its Role Brain has a band');
select pg_temp.set_band(27, null);
select pg_temp.claim(pg_temp.bld(27));
select is(pg_temp.fl(pg_temp.bld(27), 'prompt_unavailable'), 'failed:company_brain_missing',
  'a deployed worker is told the nearest refusal it knows: the approved Role Brain has no band');
select is(pg_temp.bs(pg_temp.bld(27)), 'failed:prompt_unavailable:0:seniority_band_missing',
  'and the build says so');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_cycles where role_id = %L$q$, pg_temp.tid(2700))), 0,
  'no cycle was opened');

-- The gate: a list of any group is enough.
select is(pg_temp.reqc(17), 'no_target_companies', 'a Role with no company at all cannot start a cycle');
select is(pg_temp.req(17), 'requested:false', 'its Member asks for a build');
select pg_temp.research(pg_temp.bld(17), pg_temp.answer(
  '[{"name": "Hex Pay", "domain": null, "reason": "A payments company."}]'));
select pg_temp.claim(pg_temp.bld(17));
select pg_temp.confirm_all(pg_temp.bld(17), array['exa-hex'], array['Hex Pay']);
select pg_temp.rel(pg_temp.bld(17));
select pg_temp.claim(pg_temp.bld(17));
select is(pg_temp.cmp(pg_temp.bld(17)), 'completed:-', 'the build adds a confirmed company');
select is(pg_temp.reqc(17), 'requested', 'and now a cycle can start');

-- ---------------------------------------------------------------------------
-- The monthly cap counts the build, before a cycle exists as well as after
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 30000 where role_id = %L$q$, pg_temp.tid(1800)));
select is(pg_temp.req(18), 'monthly_cap_reached:false',
  'a cap that cannot hold the reserve refuses the request');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 600000 where role_id = %L$q$, pg_temp.tid(1800)));
select is(pg_temp.req(18), 'requested:false', 'a cap that holds it accepts the request');
select pg_temp.claim(pg_temp.bld(18));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 30000 where role_id = %L$q$, pg_temp.tid(1800)));
select is(pg_temp.beginr(pg_temp.bld(18)), 'monthly_cap_reached',
  'research is refused when the cap changed since, with no run written');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.ai_runs where idempotency_key = 'autonomous-sourcing-target-list:' || %L$q$,
  pg_temp.bld(18))), 0, 'no AI run exists');
select is(pg_temp.spend(18), 0::bigint, 'and nothing was spent');
select is(pg_temp.fl(pg_temp.bld(18), 'monthly_cap_reached'), 'failed:-',
  'the build fails with the reason and opens no cycle');

select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set created_at = created_at - interval '40 days' where role_id = %L$q$, pg_temp.tid(900)));
select is(pg_temp.spend(9), 0::bigint, 'a build of last month is not counted in this month''s spend');
select is(pg_temp.spend(10), 0::bigint, 'and another Role''s spend is its own');
select is(pg_temp.spend(8), 48000::bigint, 'Role 8''s spend is its agent call and its four lookups');

-- ---------------------------------------------------------------------------
-- The doors refuse what they should
-- ---------------------------------------------------------------------------

select is(pg_temp.req(26, null, 11), 'running:false' , 'Role 26''s build is still running');
set local role provena_worker;
select is((select outcome from private.complete_autonomous_sourcing_target_list_build(
  pg_temp.bld(26), pg_catalog.gen_random_uuid())), 'stale',
  'a build is not completed by a token that is not its job''s');
select is((select outcome from private.complete_autonomous_sourcing_target_list_build(
  null, null)), 'stale', 'nor with no arguments');
select is((select outcome from private.fail_autonomous_sourcing_target_list_build(
  pg_temp.bld(26), pg_catalog.gen_random_uuid(), 'provider_timeout')), 'stale',
  'nor failed by one');
select is((select outcome from private.fail_autonomous_sourcing_target_list_build(
  pg_temp.bld(26), pg_catalog.gen_random_uuid(), 'something_else')), 'invalid_request',
  'a reason outside the closed list is invalid');
select is((select outcome from private.release_autonomous_sourcing_target_list_build(
  pg_temp.bld(26), pg_catalog.gen_random_uuid())), 'stale', 'nor released by one');
select is((select outcome from private.begin_autonomous_sourcing_proposal_lookup(
  pg_temp.bld(26), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), null)), 'stale',
  'nor a lookup begun by one');
select is((select outcome from private.begin_autonomous_sourcing_proposal_lookup(
  pg_temp.bld(26), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'other')),
  'invalid_request', 'a skip reason that is not query_refused is invalid');
select is((select outcome from private.claim_autonomous_sourcing_target_list_build(
  pg_catalog.gen_random_uuid())), 'not_found', 'an unknown build is not found');
select is((select outcome from private.record_autonomous_sourcing_target_list_proposals(
  pg_temp.bld(26), pg_catalog.gen_random_uuid(), 'succeeded', pg_temp.answer(), null, 0, 0,
  0, 'calculated')), 'not_found', 'a record for a run that is not the build''s is not found');
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set status = 'researching' where id = %L$q$, pg_temp.bld(26)));
select is(pg_temp.cmp(pg_temp.bld(26)), 'invalid_state:-',
  'a build whose research has not settled cannot be completed');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set status = 'confirming' where id = %L$q$, pg_temp.bld(26)));

-- ---------------------------------------------------------------------------
-- The read: counts, cost and whether Refresh is allowed
-- ---------------------------------------------------------------------------

create function pg_temp.loadb(p_role integer, p_member integer default 11)
returns record language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.load_autonomous_sourcing_target_list_build(
    pg_temp.tid(p_member), pg_temp.au(p_member - 10), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
grant execute on function pg_temp.loadb(integer, integer) to public;
select is((select outcome from pg_temp.loadb(8) as r(outcome text, build_json jsonb,
  refresh_json jsonb)), 'loaded', 'the read loads');
select is((select build_json -> 'counts' from pg_temp.loadb(8) as r(outcome text,
  build_json jsonb, refresh_json jsonb)),
  '{"added": 1, "merged": 0, "confirmed": 1, "notChecked": 2, "uncertain": 2, "recommended": 7, "notConfirmed": 2, "exclusionsAdded": 2, "exclusionsSkipped": 1}'::jsonb,
  'it counts the proposals and what became of them');
select is((select build_json ->> 'status' || ':' || (build_json ->> 'aiCostMicroUsd')
    || ':' || (build_json ->> 'exaCostMicroUsd') || ':' || (build_json ->> 'triggerKind')
    || ':' || (build_json ->> 'errorCode' is null)::text
  from pg_temp.loadb(8) as r(outcome text, build_json jsonb, refresh_json jsonb)),
  'completed:20000:28000:member_refresh:true', 'with the agent''s cost and the lookups'' cost');
select is((select refresh_json from pg_temp.loadb(8) as r(outcome text, build_json jsonb,
  refresh_json jsonb)), '{"allowed": true, "blocker": null}'::jsonb, 'Refresh is allowed');
select is((select refresh_json ->> 'blocker' from pg_temp.loadb(3) as r(outcome text,
  build_json jsonb, refresh_json jsonb)), 'role_inactive', 'it names why it is not');
select is((select build_json is null from pg_temp.loadb(3) as r(outcome text,
  build_json jsonb, refresh_json jsonb)), true, 'a Role with no build has none to show');
select is((select outcome from pg_temp.loadb(8, 12) as r(outcome text, build_json jsonb,
  refresh_json jsonb)), 'actor_forbidden', 'a revoked Member is refused');
select is((select outcome from pg_temp.loadb(99) as r(outcome text, build_json jsonb,
  refresh_json jsonb)), 'role_not_found', 'an unknown Role is not found');
select is((select (build_json ->> 'status') || ':' || (build_json ->> 'errorCode')
    || ':' || (build_json ->> 'cycleStartOutcome')
  from pg_temp.loadb(19) as r(outcome text, build_json jsonb, refresh_json jsonb)),
  'failed:prompt_unavailable:opened', 'a failed build shows its reason and what the cycle did');
select is((select build_json::text !~ 'Acme|Quartz|Heron|Gull'
  from pg_temp.loadb(8) as r(outcome text, build_json jsonb, refresh_json jsonb)), true,
  'the read holds no company text');

-- Refresh and a cycle are refused for an enabled Role whose approved Role Brain has no band.
select pg_temp.set_band(28, null);
select is(pg_temp.req(28), 'seniority_band_missing:false',
  'a Member cannot ask for a build for a Role without a band');
select is(pg_temp.count_of(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_list_builds where role_id = %L$q$, pg_temp.tid(2800))), 0,
  'and the refusal wrote no build');
select is((select r.refresh_json ->> 'blocker' || ':' || (r.refresh_json ->> 'allowed')
    from pg_temp.loadb(28) as r(outcome text, build_json jsonb, refresh_json jsonb)),
  'company_brain_missing:false',
  'Refresh reads as blocked for a deployed build, with the nearest refusal it knows');
create function pg_temp.loadb2(p_role integer) returns record language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.load_autonomous_sourcing_target_list_build_v2(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
select is((select r.refresh_json ->> 'blocker' || ':' || (r.refresh_json ->> 'allowed')
    from pg_temp.loadb2(28) as r(outcome text, build_json jsonb, refresh_json jsonb)),
  'seniority_band_missing:false', 'and for the new build, with the real one');
select is(pg_temp.reqc(28), 'seniority_band_missing', 'and so is a cycle');
select pg_temp.set_band(28, '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb);
select is(pg_temp.req(28), 'requested:false', 'a version with a band lets the Member ask again');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set cycle_start_outcome = 'seniority_band_missing' where id = %L$q$, pg_temp.bld(8))),
  'ok', 'the builds table accepts the band refusal as the outcome of the first cycle');

-- ---------------------------------------------------------------------------
-- Constraints
-- ---------------------------------------------------------------------------

select is(pg_temp.req(20), 'requested:false', 'Role 20, whose first build ended, asks for another');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set status = 'queued', completed_at = null, error_code = null, cycle_start_outcome = null,
    opened_cycle_id = null
  where id = (select id from app.autonomous_sourcing_target_list_builds
    where role_id = %L and status = 'failed')$q$, pg_temp.tid(2000))),
  'autonomous_sourcing_target_list_builds_one_active_key',
  'a second active build for a Role is refused by the database');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set trigger_kind = 'other' where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_trigger_check', 'the trigger kinds are closed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set status = 'other', completed_at = null where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_status_check', 'the statuses are closed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set error_code = 'other' where id = %L$q$, pg_temp.bld(19))),
  'autonomous_sourcing_target_list_builds_error_check', 'the error codes are closed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set error_code = 'output_invalid' where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_failed_check', 'a completed build has no error code');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set completed_at = null where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_ended_check', 'a build ends exactly when it has an end time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set cycle_start_outcome = 'opened', opened_cycle_id = null where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_opened_check', 'a cycle opened is a cycle named');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set cycle_start_outcome = 'other' where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_outcome_check', 'the cycle outcomes are closed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set ai_cost_micro_usd = -1 where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_cost_check', 'the cost is not negative');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
  set requested_by_member_id = null where id = %L$q$, pg_temp.bld(8))),
  'autonomous_sourcing_target_list_builds_requester_check', 'a refresh names its Member');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set confirmation_status = 'confirmed', drop_code = null where id = %L$q$,
  pg_temp.pid(pg_temp.bld(8), 'recommended', 2))),
  'autonomous_sourcing_target_proposals_identity_check', 'a confirmed proposal names its Exa company');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set drop_code = 'target_removed' where id = %L$q$,
  pg_temp.pid(pg_temp.bld(8), 'recommended', 1))),
  'autonomous_sourcing_target_proposals_merge_check', 'a merged proposal has no drop code');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set drop_code = 'listed_by_member' where id = %L$q$, pg_temp.pid(pg_temp.bld(8), 'recommended', 2))),
  'autonomous_sourcing_target_proposals_drop_check', 'a code belongs to its own kind and status');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set reason = null where id = %L$q$, pg_temp.pid(pg_temp.bld(8), 'recommended', 2))),
  'autonomous_sourcing_target_proposals_reason_check', 'only a recommended proposal has a reason');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set relation = 'cousin' where id = %L$q$, pg_temp.pid(pg_temp.bld(8), 'client_affiliate', 1))),
  'autonomous_sourcing_target_proposals_relation_check', 'the relations are closed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set exclusion_id = null where id = %L$q$, pg_temp.pid(pg_temp.bld(8), 'client_affiliate', 1))),
  'autonomous_sourcing_target_proposals_outcome_check',
  'an exclusion proposal was written or dropped, never neither');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set name = ' padded ' where id = %L$q$, pg_temp.pid(pg_temp.bld(8), 'recommended', 2))),
  'autonomous_sourcing_target_proposals_name_check', 'a name is trimmed');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_proposals
  set ordinal = 1 where id = %L$q$, pg_temp.pid(pg_temp.bld(8), 'recommended', 2))),
  'autonomous_sourcing_target_proposals_slot_key', 'a build has one proposal in each slot');
select is(pg_temp.trap(pg_catalog.format($q$update app.job_runs set workload_lane = 'interactive'
  where id = %L$q$, pg_temp.job_of(pg_temp.bld(8)))),
  'job_runs_autonomous_sourcing_target_list_shape_check', 'a build''s job run is a bulk job');

select * from finish();
rollback;
