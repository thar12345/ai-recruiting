-- PRO-642. A Member adds a company to a Role's target list by name and website, and
-- the engine confirms it with Exa before it is ever searched. One door writes the
-- company, why it is listed, the outbox event, the job run, an audit row and the
-- idempotency record; four worker doors claim the check, fence its one paid lookup,
-- settle it and dead-letter it. The lookup belongs to no cycle, so its cost is counted
-- in the Role's month spend through its own row, and a lookup a crash left behind is
-- never sent again.
begin;
select plan(235);

create temporary table mc_doors (signature text primary key, runtime_role text) on commit drop;
insert into mc_doors (signature, runtime_role) values
  ('private.add_autonomous_sourcing_target_company(uuid, uuid, uuid, text, text, uuid, uuid)', 'provena_web'),
  ('private.claim_autonomous_sourcing_target_confirmation(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_target_confirmation(uuid, uuid, text)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_target_confirmation(uuid, uuid, uuid, text, text, text, text, bigint, boolean, text, text, boolean)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_target_confirmation(uuid)', 'provena_worker'),
  ('private.record_autonomous_sourcing_target_lookup(uuid, text, text, text, text, bigint, boolean, text)', 'provena_worker'),
  ('private.load_autonomous_sourcing_target_list(uuid, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_role_inflight_micro_usd(uuid)', null),
  ('private.interrupt_autonomous_sourcing_confirmation(uuid)', null),
  ('private.autonomous_sourcing_month_spend_micro_usd(uuid)', null),
  ('private.autonomous_sourcing_listed_target_ids(uuid)', null),
  ('private.autonomous_sourcing_target_group_rank(text)', null),
  ('private.autonomous_sourcing_target_order(uuid)', null);
grant select on mc_doors to public;

-- Objects, ledger and grants.
select has_function('private', 'add_autonomous_sourcing_target_company',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid'], 'the add door exists');
select has_function('private', 'claim_autonomous_sourcing_target_confirmation',
  array['uuid'], 'the claim door exists');
select has_function('private', 'begin_autonomous_sourcing_target_confirmation',
  array['uuid', 'uuid', 'text'], 'the begin door exists');
select has_function('private', 'settle_autonomous_sourcing_target_confirmation',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'text', 'text', 'bigint', 'boolean', 'text',
    'text', 'boolean'], 'the settle door exists');
select has_function('private', 'dead_letter_autonomous_sourcing_target_confirmation',
  array['uuid'], 'the dead-letter door exists');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('autonomous_sourcing_role_inflight_micro_usd',
      'interrupt_autonomous_sourcing_confirmation')),
  2, 'the two helpers exist');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261121004532'
    and revision.minimum_runtime_revision = '20261117030958'),
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from mc_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the add door runs only as the web runtime, the check and record doors only as the worker and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_target_companies_member_added_check',
      'job_runs_autonomous_sourcing_confirmation_shape_check')
    and pg_catalog.char_length(constraint_row.conname) < 59),
  2, 'neither constraint this change adds is near the 63 character cut');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname like '%autonomous\_sourcing\_%'
    and pg_catalog.char_length(proc_row.proname) >= 59),
  0, 'no autonomous sourcing function name is near the 63 character cut');
select ok((select proc_row.prosrc from pg_catalog.pg_proc as proc_row
    where proc_row.oid = 'private.autonomous_sourcing_month_spend_micro_usd(uuid)'::pg_catalog.regprocedure)
  like '%cycle_id is null%', 'month spend names the lookups with no cycle');
select ok(not (select attribute_row.attnotnull from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass
    and attribute_row.attname = 'cycle_id'), 'a lookup needs no cycle');

-- Fixtures: ids 325xxxx. Auth users 01-03 (au), Members 11-13, Companies 21-24, Company
-- Brains 41-44/51-54, policy 91, and a Role n has id 325(n*100).
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000032501'),
  ('00000000-0000-4000-8000-000000032502'),
  ('00000000-0000-4000-8000-000000032503');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000325' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000325' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'mc-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'mc-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'mc-second@example.test', 'Second Member', 'active', null);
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
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Mc Alpha', 'mc-alpha', 'mcalpha.example.test', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Mc Beta', 'mc-beta', 'mcbeta.example.test', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Mc Gamma', 'mc-gamma', 'mcgamma.example.test', pg_temp.tid(11)),
  (pg_temp.tid(24), 'Mc Delta', 'mc-delta', 'mcdelta.example.test', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22)), (pg_temp.tid(43), pg_temp.tid(23)),
  (pg_temp.tid(44), pg_temp.tid(24));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'mc-fixture-1', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'mc-fixture-2', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(53), pg_temp.tid(43), 1, 'human_edit', 1, 'mc-fixture-3', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(54), pg_temp.tid(44), 1, 'human_edit', 1, 'mc-fixture-4', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);
update app.company_brains set current_version_id = pg_temp.tid(53) where id = pg_temp.tid(43);
update app.company_brains set current_version_id = pg_temp.tid(54) where id = pg_temp.tid(44);
-- Four companies a cycle and twelve profiles a company.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 12, 4);

-- A Role with an approved Role Brain, the given target companies, and a switched-on
-- settings row written directly, so no client exclusion exists for it until a test
-- writes one.
create function pg_temp.mk_role(p_n integer, p_targets text[], p_company integer default 21)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Mc Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'mc-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[], integer) to public;

-- Role 1: the add door and what it writes. Role 2: a Company that stopped being
-- active. Role 3: a Role that is not active. Role 4: exclusions. Role 5: companies
-- already on the list. Role 6: caps. Role 7: in-flight work. Role 8: the check doors.
-- Role 9: interrupted and dead-lettered checks. Role 10: the planner and the order.
-- Role 11: a Role that has never run a cycle. Role 12: the spend.
select pg_temp.mk_role(1, array['Aurora Pay'], 21);
select pg_temp.mk_role(2, array['Borealis Bank'], 22);
select pg_temp.mk_role(3, array['Cobalt Cards'], 23);
select pg_temp.mk_role(4, array['Dune Data'], 24);
select pg_temp.mk_role(5, array['Delta Dynamics', 'Echo Energy', 'Foxtrot Freight']);
select pg_temp.mk_role(6, array['Gull Cards']);
select pg_temp.mk_role(7, array['Heron Pay', 'Ibis Bank']);
select pg_temp.mk_role(8, array['Jay Pay']);
select pg_temp.mk_role(9, array['Kestrel Bank']);
select pg_temp.mk_role(10, array['Lark Cards']);
select pg_temp.mk_role(11, array['Mesa Data']);
select pg_temp.mk_role(12, array['Nile Pay']);
update app.companies set status = 'archived', archived_at = pg_catalog.now()
  where id = pg_temp.tid(22);
update app.roles set status = 'paused' where id = pg_temp.tid(300);
reset role;

-- ---------------------------------------------------------------------------
-- The calls: a Member adds a company, the worker checks it.
-- ---------------------------------------------------------------------------

create temporary table add_calls (n serial primary key, outcome text, target_company_id uuid,
  job_run_id uuid, outbox_event_id uuid, existing_id uuid, was_replayed boolean)
  on commit drop;
grant all on add_calls to public;
grant usage on sequence add_calls_n_seq to public;
create temporary table job_tokens (job_run_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on job_tokens to public;

-- The door as the web calls it, as a readable result. The ids are kept.
create function pg_temp.add(p_role integer, p_name text, p_domain text default null,
  p_key uuid default null, p_member integer default 11, p_auth integer default null)
returns text language plpgsql as $function$
declare
  caller text := current_user;
  result record;
begin
  set local role provena_web;
  select * into result from private.add_autonomous_sourcing_target_company(
    pg_temp.tid(p_member), pg_temp.au(coalesce(p_auth, p_member - 10)),
    pg_temp.tid(p_role * 100), p_name, p_domain,
    coalesce(p_key, pg_catalog.gen_random_uuid()), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into add_calls (outcome, target_company_id, job_run_id, outbox_event_id,
    existing_id, was_replayed)
  values (result.outcome, result.target_company_id, result.job_run_id,
    result.outbox_event_id, result.existing_target_company_id, result.was_replayed);
  return result.outcome || ':' || result.was_replayed::text;
end
$function$;
create function pg_temp.last_target() returns uuid language sql as $function$
  select target_company_id from add_calls where target_company_id is not null
  order by n desc limit 1
$function$;
create function pg_temp.last_job() returns uuid language sql as $function$
  select job_run_id from add_calls where job_run_id is not null order by n desc limit 1
$function$;
create function pg_temp.last_existing() returns uuid language sql as $function$
  select existing_id from add_calls order by n desc limit 1
$function$;
-- The company of a Role by its typed name, whatever it was made canonical as.
create function pg_temp.tgn(p_role integer, p_name text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.name = %L$q$,
    pg_temp.tid(p_role * 100), p_name))::uuid
$function$;
create function pg_temp.job_of(p_target uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.id::text from app.job_runs as job_row
    where job_row.subject_id = %L and job_row.job_type =
      'confirm-autonomous-sourcing-target-company-v1'$q$, p_target))::uuid
$function$;
create function pg_temp.lk(p_target uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select lookup_row.id::text
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.target_company_id = %L
    order by (lookup_row.status = 'not_sent'), lookup_row.created_at desc, lookup_row.id
    limit 1$q$, p_target))::uuid
$function$;
-- A company's state: status, reason, lock version.
create function pg_temp.ts(p_target uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.status || ':'
    || coalesce(target_row.status_reason, '-') || ':' || target_row.lock_version::text
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    p_target))
$function$;
-- A lookup's state: status, error, cost, whether the provider reported it, and whether
-- it has a cycle.
create function pg_temp.ls(p_lookup uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select lookup_row.status || ':'
    || coalesce(lookup_row.error_code, '-') || ':' || coalesce(lookup_row.cost_micro_usd::text, '-')
    || ':' || coalesce(lookup_row.cost_reported::text, '-') || ':'
    || (lookup_row.cycle_id is not null)::text
    from app.autonomous_sourcing_company_lookups as lookup_row where lookup_row.id = %L$q$,
    p_lookup))
$function$;
-- A job run's state: status, error code, whether it holds a claim, and its summary.
create function pg_temp.js(p_job uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':'
    || coalesce(job_row.error_code, '-') || ':' || (job_row.claim_token is not null)::text
    || ':' || coalesce(job_row.output_summary_json::text, '-')
    from app.job_runs as job_row where job_row.id = %L$q$, p_job))
$function$;
create function pg_temp.lookups_of(p_target uuid) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.target_company_id = %L$q$, p_target))::integer
$function$;
create function pg_temp.audit_count(p_role integer, p_action text) returns integer
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.audit_events as audit_row
    where audit_row.action = %L and audit_row.after_json ->> 'roleId' = %L$q$,
    p_action, pg_temp.tid(p_role * 100)))::integer
$function$;
-- What an add wrote for a Role, as counts: companies, member sources, jobs, outbox
-- events and idempotency records.
create function pg_temp.written(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select
    (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies
      where role_id = %1$L and source_group = 'member')::text || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_target_company_sources
      where role_id = %1$L and source_group = 'member')::text || ':'
    || (select pg_catalog.count(*) from app.job_runs
      where job_type = 'confirm-autonomous-sourcing-target-company-v1'
      and input_json ->> 'roleId' = %2$L)::text || ':'
    || (select pg_catalog.count(*) from app.outbox_events
      where event_type = 'provena/autonomous-sourcing-target-company.confirm.requested.v1'
      and payload_json ->> 'roleId' = %2$L)::text || ':'
    || (select pg_catalog.count(*) from app.idempotency_records
      where scope = 'autonomous_sourcing.target_list:' || %2$L
      and resource_type = 'autonomous_sourcing_target_company')::text$q$,
    pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100)::text))
$function$;
grant execute on function pg_temp.add(integer, text, text, uuid, integer, integer),
  pg_temp.last_target(), pg_temp.last_job(), pg_temp.last_existing(),
  pg_temp.tgn(integer, text), pg_temp.job_of(uuid), pg_temp.lk(uuid), pg_temp.ts(uuid),
  pg_temp.ls(uuid), pg_temp.js(uuid), pg_temp.lookups_of(uuid),
  pg_temp.audit_count(integer, text), pg_temp.written(integer) to public;

-- The worker's calls, as readable results. The claim token of a job is kept.
create function pg_temp.mclaim(p_job uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_target_confirmation(p_job);
  execute pg_catalog.format('set local role %I', caller);
  if claimed.claim_token is not null then
    insert into job_tokens (job_run_id, claim_token) values (p_job, claimed.claim_token)
    on conflict (job_run_id) do update set claim_token = excluded.claim_token;
  end if;
  return claimed.outcome || ':' || coalesce(claimed.target_status, '-') || ':'
    || coalesce(claimed.target_status_reason, '-') || ':' || coalesce(claimed.query_text, '-');
end
$function$;
create function pg_temp.tok(p_job uuid) returns uuid language sql as $function$
  select claim_token from job_tokens where job_run_id = p_job
$function$;
create function pg_temp.mbegin(p_job uuid, p_skip text default null, p_token uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user; begun record;
begin
  set local role provena_worker;
  select * into begun from private.begin_autonomous_sourcing_target_confirmation(
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_skip);
  execute pg_catalog.format('set local role %I', caller);
  return begun.outcome || ':' || (begun.lookup_id is not null)::text;
end
$function$;
create function pg_temp.msettle(p_job uuid, p_lookup uuid, p_outcome text, p_provider text,
  p_name text, p_domain text, p_cost bigint, p_reported boolean, p_error text, p_result text,
  p_release boolean default false, p_token uuid default null) returns text
language plpgsql as $function$
declare caller text := current_user; settled record;
begin
  set local role provena_worker;
  select * into settled from private.settle_autonomous_sourcing_target_confirmation(
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_lookup, p_outcome, p_provider, p_name,
    p_domain, p_cost, p_reported, p_error, p_result, p_release);
  execute pg_catalog.format('set local role %I', caller);
  return settled.outcome;
end
$function$;
create function pg_temp.mdead(p_job uuid) returns text language plpgsql as $function$
declare caller text := current_user; dead record;
begin
  set local role provena_worker;
  select * into dead from private.dead_letter_autonomous_sourcing_target_confirmation(p_job);
  execute pg_catalog.format('set local role %I', caller);
  return dead.outcome || ':' || (dead.retry_at is not null)::text;
end
$function$;
-- The claim is lapsed by moving its lease into the past, as a crashed worker's would be.
create function pg_temp.lapse(p_job uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs
    set lease_expires_at = pg_catalog.now() - interval '1 second' where id = %L$q$, p_job))
$function$;
grant execute on function pg_temp.mclaim(uuid), pg_temp.tok(uuid),
  pg_temp.mbegin(uuid, text, uuid),
  pg_temp.msettle(uuid, uuid, text, text, text, text, bigint, boolean, text, text, boolean, uuid),
  pg_temp.mdead(uuid), pg_temp.lapse(uuid) to public;

-- A company added, claimed and begun, ready for the provider's answer.
create function pg_temp.begun(p_role integer, p_name text, p_domain text default null)
returns uuid language plpgsql as $function$
declare
  target uuid;
  job uuid;
begin
  perform pg_temp.add(p_role, p_name, p_domain);
  target := pg_temp.last_target();
  job := pg_temp.last_job();
  perform pg_temp.mclaim(job);
  perform pg_temp.mbegin(job);
  return target;
end
$function$;
grant execute on function pg_temp.begun(integer, text, text) to public;

-- ---------------------------------------------------------------------------
-- The checks of the group and the job run. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
    (role_id, provider, name, source_group, added_by_member_id)
    values (%L, 'exa', 'Group Probe', 'member', %L)$q$, pg_temp.tid(100), pg_temp.tid(11))),
  'ok', 'a Member company is accepted');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
    (role_id, provider, name, source_group) values (%L, 'exa', 'Group Probe', 'other')$q$,
    pg_temp.tid(100))),
  'autonomous_sourcing_target_companies_source_group_check',
  'a group outside the four is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
    (role_id, provider, name, source_group) values (%L, 'exa', 'Group Probe', 'member')$q$,
    pg_temp.tid(100))),
  'autonomous_sourcing_target_companies_member_added_check',
  'a Member company names the Member who added it');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
    (role_id, provider, name, source_group, added_by_member_id)
    values (%L, 'exa', 'Group Probe', 'recommended', %L)$q$, pg_temp.tid(100), pg_temp.tid(11))),
  'autonomous_sourcing_target_companies_member_added_check',
  'a company that is not a Member company names no Member');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.job_runs
    (job_type, workload_lane, subject_type, subject_id, status, attempt_number,
     idempotency_key, input_json, correlation_id)
    values ('confirm-autonomous-sourcing-target-company-v1', 'bulk',
     'autonomous_sourcing_target_company', %L, 'pending', 1, 'probe', '{}'::jsonb, %L)$q$,
    pg_temp.tid(100), pg_temp.tid(100))),
  'job_runs_autonomous_sourcing_confirmation_shape_check',
  'a company check is an interactive job of a target company with its outbox event');
select is(pg_temp.q($q$select pg_catalog.string_agg(
    coalesce(private.autonomous_sourcing_target_group_rank(listed.source_group)::text, '-'),
    ',' order by listed.n)
  from (values (1, 'mentioned'), (2, 'member'), (3, 'recommended'), (4, 'market'), (5, 'other'))
    as listed(n, source_group)$q$),
  '1,2,3,4,-', 'a Member company ranks after the Role Brain and before the agent');
select is(pg_temp.q(pg_catalog.format($q$select
    private.autonomous_sourcing_persona_json_is_valid(%L::jsonb, 1::smallint, %L)::text$q$,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1),
        'providerCompanyId', 'exa-1'),
      'employment', 'current', 'titles', pg_catalog.jsonb_build_array('Engineer'),
      'locations', '[]'::jsonb,
      'experienceYears', pg_catalog.jsonb_build_object('min', 1, 'max', null),
      'minTenureMonths', 12, 'education', null, 'sourceGroup', 'member',
      'rationale', 'A Member company.')::text, pg_temp.tid(1))),
  'true', 'a persona for a Member company is a stored persona');
select is(pg_temp.q(pg_catalog.format($q$select
    private.autonomous_sourcing_persona_json_is_valid(%L::jsonb, 1::smallint, %L)::text$q$,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1),
        'providerCompanyId', 'exa-1'),
      'employment', 'current', 'titles', pg_catalog.jsonb_build_array('Engineer'),
      'locations', '[]'::jsonb,
      'experienceYears', pg_catalog.jsonb_build_object('min', 1, 'max', null),
      'minTenureMonths', 12, 'education', null, 'sourceGroup', 'other',
      'rationale', 'A Member company.')::text, pg_temp.tid(1))),
  'false', 'a persona of a group outside the four is not');

-- ---------------------------------------------------------------------------
-- The add door: refusals that write nothing.
-- ---------------------------------------------------------------------------

select is(pg_temp.add(1, 'Probe Pay', null, null, 12), 'actor_forbidden:false',
  'a revoked Member cannot add a company');
select is(pg_temp.add(1, 'Probe Pay', null, null, 11, 3), 'actor_forbidden:false',
  'the Member and the signed-in user must be the same pair');
select is(pg_temp.add(1, null), 'invalid_request:false', 'a company needs a name');
select is(pg_temp.add(1, '   '), 'invalid_request:false', 'a blank name is no name');
select is(pg_temp.add(1, 'X'), 'invalid_request:false',
  'a name of one character is too short to confirm');
select is(pg_temp.add(1, ' , . '), 'invalid_request:false',
  'a name with no letter or digit is refused');
select is(pg_temp.add(1, pg_catalog.repeat('a', 301)), 'invalid_request:false',
  'a name over 300 characters is refused');
select is(pg_temp.add(1, pg_catalog.repeat('a', 1001)), 'invalid_request:false',
  'a name over 1,000 characters is refused before it is normalised');
select is(pg_temp.add(1, 'Probe Pay', 'WWW.Probe.example.test'), 'invalid_request:false',
  'a website is stored as its bare host, so the door refuses another spelling');
select is(pg_temp.add(1, 'Probe Pay', 'not a host'), 'invalid_request:false',
  'a website that is not a host is refused');
select is(pg_temp.add(99, 'Probe Pay'), 'role_not_found:false',
  'a Role that does not exist is not found');
select is(pg_temp.add(2, 'Probe Pay'), 'role_inactive:false',
  'a Role of an archived Company is not active');
select is(pg_temp.add(3, 'Probe Pay'), 'role_inactive:false', 'a paused Role is not active');
select is(pg_temp.written(1) || '|' || pg_temp.written(2) || '|' || pg_temp.written(3),
  '0:0:0:0:0|0:0:0:0:0|0:0:0:0:0', 'none of these wrote a company, a job, an event or a record');

-- ---------------------------------------------------------------------------
-- The add door: what an accepted request writes.
-- ---------------------------------------------------------------------------

select is(pg_temp.add(1, '  Stripe   Payments ', 'stripe.example.test',
  '00000000-0000-4000-8000-000000032599'), 'requested:false', 'a Member adds a company');
select is(pg_temp.ts(pg_temp.last_target()), 'pending_lookup:-:0',
  'it waits for its check and is not searchable');
select is(pg_temp.q(pg_catalog.format($q$select target_row.provider || ':' || target_row.name || ':'
    || coalesce(target_row.domain, '-') || ':' || target_row.source_group || ':'
    || (target_row.added_by_member_id = %L)::text || ':'
    || (target_row.rank is null)::text || ':' || (target_row.provider_company_id is null)::text
    || ':' || (target_row.excluded)::text || ':' || target_row.pinned::text
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    pg_temp.tid(11), pg_temp.last_target())),
  'exa:Stripe Payments:stripe.example.test:member:true:true:true:false:false',
  'it is an Exa member company with its name made canonical, its website and the Member, unranked and neither pinned nor removed');
select is(pg_temp.q(pg_catalog.format($q$select source_row.source_group || ':' || source_row.reason
    || ':' || source_row.ordinal::text || ':' || (source_row.role_brain_item_id is null)::text
    || ':' || (source_row.ai_run_id is null)::text
    from app.autonomous_sourcing_target_company_sources as source_row
    where source_row.target_company_id = %L$q$, pg_temp.last_target())),
  'member:Stripe Payments (stripe.example.test):1:true:true',
  'its source row keeps the typed request as the reason');
select is(pg_temp.q(pg_catalog.format($q$select job_row.job_type || ':' || job_row.workload_lane
    || ':' || job_row.subject_type || ':' || job_row.status::text || ':'
    || job_row.attempt_number::text || ':' || (job_row.workflow_outbox_event_id = %L)::text
    || ':' || job_row.idempotency_key || ':' || (job_row.claim_token is null)::text
    from app.job_runs as job_row where job_row.id = %L$q$,
    (select outbox_event_id from add_calls where outbox_event_id is not null order by n desc limit 1),
    pg_temp.last_job())),
  'confirm-autonomous-sourcing-target-company-v1:interactive:autonomous_sourcing_target_company:pending:1:true:'
    || pg_temp.last_target()::text || ':true',
  'its job run is pending, interactive and tied to the event and the company');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(key_name, ',' order by key_name)
    from app.job_runs as job_row, pg_catalog.jsonb_object_keys(job_row.input_json) as key_name
    where job_row.id = %L$q$, pg_temp.last_job())),
  'companyId,roleId,targetCompanyId', 'the job input holds identifiers only');
select is(pg_temp.q(pg_catalog.format($q$select outbox_row.aggregate_type || ':'
    || outbox_row.event_type || ':' || outbox_row.payload_schema_version::text || ':'
    || outbox_row.idempotency_key || ':' || outbox_row.status::text
    from app.outbox_events as outbox_row
    where outbox_row.id = (select outbox_event_id from add_calls
      where outbox_event_id is not null order by n desc limit 1)$q$)),
  'autonomous_sourcing_target_company:provena/autonomous-sourcing-target-company.confirm.requested.v1:1:'
    || 'autonomous-sourcing-target-company.confirm.requested.v1:' || pg_temp.last_target()::text
    || ':pending', 'the outbox event is pending and keyed by the company');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(key_name, ',' order by key_name)
    from app.outbox_events as outbox_row, pg_catalog.jsonb_object_keys(outbox_row.payload_json) as key_name
    where outbox_row.id = (select outbox_event_id from add_calls
      where outbox_event_id is not null order by n desc limit 1)$q$)),
  'candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion',
  'the event carries exactly the envelope''s keys');
select is(pg_temp.q(pg_catalog.format($q$select (outbox_row.payload_json ->> 'recordId' = %L)::text
    || ':' || (outbox_row.payload_json ->> 'roleId' = %L)::text || ':'
    || (outbox_row.payload_json ->> 'companyId' = %L)::text || ':'
    || (outbox_row.payload_json ->> 'candidacyId' is null)::text || ':'
    || (outbox_row.payload_json ->> 'causationId' is null)::text || ':'
    || (outbox_row.payload_json::text !~* 'stripe')::text
    from app.outbox_events as outbox_row
    where outbox_row.id = (select outbox_event_id from add_calls
      where outbox_event_id is not null order by n desc limit 1)$q$,
    pg_temp.last_job(), pg_temp.tid(100), pg_temp.tid(21))),
  'true:true:true:true:true:true',
  'its record is the job run, and it holds no company text');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':' || audit_row.resource_type
    || ':' || (audit_row.resource_id = %L)::text || ':' || (audit_row.member_id = %L)::text
    || ':' || (audit_row.request_id = '00000000-0000-4000-8000-000000032599')::text
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_company_added'
      and audit_row.resource_id = %L$q$, pg_temp.last_target(), pg_temp.tid(11),
    pg_temp.last_target())),
  'member:autonomous_sourcing_target_company:true:true:true', 'one audit row names the Member and the company');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(key_name, ',' order by key_name)
    from app.audit_events as audit_row, pg_catalog.jsonb_object_keys(audit_row.after_json) as key_name
    where audit_row.action = 'autonomous_sourcing.target_company_added'
      and audit_row.resource_id = %L$q$, pg_temp.last_target())),
  'hasDomain,jobRunId,roleId,targetCompanyId', 'the audit row holds identifiers and a flag');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json::text !~* 'stripe')::text
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_company_added'
      and audit_row.resource_id = %L$q$, pg_temp.last_target())),
  'true', 'and no company text');
select is(pg_temp.q($q$select record_row.status || ':' || record_row.resource_type || ':'
    || (record_row.expires_at - record_row.completed_at)::text
  from app.idempotency_records as record_row
  where record_row.idempotency_key = '00000000-0000-4000-8000-000000032599'$q$),
  'completed:autonomous_sourcing_target_company:1 day',
  'the idempotency record is complete and lasts a day');
select is(pg_temp.written(1), '1:1:1:1:1', 'one of each was written');
select is(pg_temp.audit_count(1, 'autonomous_sourcing.target_company_added'), 1,
  'and one audit row');

select is(pg_temp.add(1, 'Wise Payments'), 'requested:false',
  'a second company is added, with no website');
select is(pg_temp.q(pg_catalog.format($q$select source_row.reason || ':' || source_row.ordinal::text
    from app.autonomous_sourcing_target_company_sources as source_row
    where source_row.target_company_id = %L$q$, pg_temp.last_target())),
  'Wise Payments:2', 'its reason is its name and it follows the first in its group');

-- A repeat of a finished request reports what its first attempt did, writes nothing and
-- answers before any check of the list as it is now.
select is(pg_temp.add(1, 'Revolut', null, '00000000-0000-4000-8000-000000032598'),
  'requested:false', 'a request is made with a key');
select is(pg_temp.written(1), '3:3:3:3:3', 'three companies are on the Role');
select is(pg_temp.add(1, 'Revolut', null, '00000000-0000-4000-8000-000000032598'),
  'replayed:true', 'the same request again is a replay');
select is((select count(*)::integer from add_calls
  where outcome in ('requested', 'replayed') and target_company_id = pg_temp.last_target()
    and job_run_id = pg_temp.last_job()), 2,
  'the replay carries the company and the job of the first attempt');
select is((select pg_catalog.count(distinct outbox_event_id)::integer from add_calls
  where target_company_id = pg_temp.last_target()), 1,
  'and its outbox event');
select is(pg_temp.written(1), '3:3:3:3:3', 'the replay wrote nothing');
select is(pg_temp.add(1, 'Revolut Ltd', null, '00000000-0000-4000-8000-000000032598'),
  'idempotency_conflict:false', 'the same key with another name is a conflict');
select is(pg_temp.add(1, 'Revolut', 'revolut.example.test',
  '00000000-0000-4000-8000-000000032598'), 'idempotency_conflict:false',
  'and with a website');
select is(pg_temp.add(1, 'Revolut', null, '00000000-0000-4000-8000-000000032598', 13),
  'idempotency_conflict:false', 'and from another Member');
select is(pg_temp.add(4, 'Revolut', null, '00000000-0000-4000-8000-000000032598'),
  'requested:false', 'a key is scoped to its Role');
select is(pg_temp.add(1, 'Revolut', null), 'already_listed:false',
  'a new request for a company already added is refused');

-- ---------------------------------------------------------------------------
-- The add door: a company an exclusion covers, a company already listed.
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$select
  private.record_autonomous_sourcing_client_exclusion(%L, %L, null, null, null)$q$,
  pg_temp.tid(400), pg_temp.tid(24)));
select is(pg_temp.add(4, 'Mc Delta'), 'company_excluded:false',
  'the Role''s own Company is never added');
select is(pg_temp.add(4, 'The Mc Delta Group, Inc.'), 'company_excluded:false',
  'whatever its legal words');
select is(pg_temp.add(4, 'Delta Subsidiary', 'eu.mcdelta.example.test'),
  'company_excluded:false', 'nor a subdomain of its website');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
  (role_id, kind, origin, display_name, name_key, domain, created_by_member_id)
  values (%L, 'member_added', 'member', 'Acme', 'acme', 'acme.example.test', %L)$q$,
  pg_temp.tid(400), pg_temp.tid(11)));
select is(pg_temp.add(4, 'Acme Labs'), 'company_excluded:false',
  'a name an exclusion extends by whole words is refused');
select is(pg_temp.add(4, 'Some Name', 'acme.example.test'), 'company_excluded:false',
  'and a website an exclusion covers');
select is(pg_temp.add(4, 'Acmeco'), 'requested:false',
  'a name that only starts the same is not covered');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_exclusions
  set lifted_at = pg_catalog.now(), lifted_by_member_id = %L
  where role_id = %L and kind = 'member_added'$q$, pg_temp.tid(11), pg_temp.tid(400)));
select is(pg_temp.add(4, 'Acme Labs'), 'requested:false', 'a lifted exclusion covers nothing');
select is(pg_temp.written(4), '3:3:3:3:3', 'the three accepted adds wrote one of each, and the refusals nothing');

-- Role 5: companies the Role Brain named, built by a real cycle claim.
create function pg_temp.request_cycle(p_role integer) returns uuid language plpgsql
as $function$
declare caller text := current_user; requested record;
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
create function pg_temp.cclaim(p_cycle uuid, p_keep boolean default false) returns uuid
language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.claim_token is not null and not p_keep then
    perform 1 from private.release_autonomous_sourcing_cycle(p_cycle, claimed.claim_token);
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return claimed.claim_token;
end
$function$;
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
grant execute on function pg_temp.request_cycle(integer), pg_temp.cclaim(uuid, boolean),
  pg_temp.cyc(integer) to public;

select pg_temp.cclaim(pg_temp.request_cycle(5));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.source_group = 'mentioned'
      and target_row.status = 'pending_lookup'$q$, pg_temp.tid(500))), '3',
  'a cycle lists the three companies the Role Brain names');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set status = 'queued', provider_company_id = 'exa-delta', domain = 'delta.example.test'
  where id = %L$q$, pg_temp.tgn(5, 'Delta Dynamics')));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set domain = 'echo.example.test' where id = %L$q$, pg_temp.tgn(5, 'Echo Energy')));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set status = 'not_found', status_reason = 'no_match' where id = %L$q$,
  pg_temp.tgn(5, 'Foxtrot Freight')));
select is(pg_temp.add(5, 'delta dynamics'), 'already_listed:false',
  'a company the engine has queued is already listed, whatever its case');
select is(pg_temp.last_existing(), pg_temp.tgn(5, 'Delta Dynamics'), 'and the refusal names it');
select is(pg_temp.add(5, 'The Delta Dynamics Group'), 'already_listed:false',
  'and whatever its legal words');
select is(pg_temp.add(5, 'Echo Energy'), 'already_listed:false',
  'a company still waiting for its lookup is already listed');
select is(pg_temp.add(5, 'Something Else', 'echo.example.test'), 'already_listed:false',
  'a company is listed by its website too');
select is(pg_temp.last_existing(), pg_temp.tgn(5, 'Echo Energy'), 'and the refusal names it');
select is(pg_temp.add(5, 'Foxtrot Freight'), 'requested:false',
  'a company the provider did not find does not block adding it again');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set status = 'dropped', status_reason = 'duplicate_company'
  where id = %L$q$, pg_temp.last_target()));
select is(pg_temp.add(5, 'Foxtrot Freight'), 'requested:false',
  'nor does a dropped one');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now(), removed_by_member_id = %L
  where id = %L$q$, pg_temp.tid(11), pg_temp.tgn(5, 'Delta Dynamics')));
select is(pg_temp.add(5, 'Delta Dynamics'), 'target_removed:false',
  'a company a Member removed is refused, so it is restored from its row instead');
select is(pg_temp.last_existing(), pg_temp.tgn(5, 'Delta Dynamics'), 'and the refusal names it');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now(), removed_by_member_id = %L,
    status = 'not_found', status_reason = 'no_match'
  where id = %L$q$, pg_temp.tid(11), pg_temp.tgn(5, 'Echo Energy')));
select is(pg_temp.add(5, 'Echo Energy'), 'target_removed:false',
  'a removed company is refused whatever its status');
select is(pg_temp.written(5), '2:2:2:2:2', 'only the two companies that were accepted wrote anything');

-- ---------------------------------------------------------------------------
-- The add door: the Role's monthly cap.
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 6999 where role_id = %L$q$, pg_temp.tid(600)));
select is(pg_temp.add(6, 'Capped Pay'), 'monthly_cap_reached:false',
  'a cap below the price of one lookup refuses the add');
select is(pg_temp.written(6), '0:0:0:0:0', 'and writes nothing');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 7000 where role_id = %L$q$, pg_temp.tid(600)));
select is(pg_temp.add(6, 'Capped Pay'), 'requested:false',
  'a cap of exactly one lookup lets one company in');
select is(pg_temp.add(6, 'Capped Bank'), 'requested:false',
  'a pending company holds nothing against the cap');
select pg_temp.mclaim(pg_temp.job_of(pg_temp.tgn(6, 'Capped Pay')));
select is(pg_temp.mbegin(pg_temp.job_of(pg_temp.tgn(6, 'Capped Pay'))), 'admitted:true',
  'the first company is looked up');
select is(pg_temp.add(6, 'Capped Cards'), 'monthly_cap_reached:false',
  'its dispatching lookup holds the price of one lookup, so no other company is added');
select pg_temp.mclaim(pg_temp.job_of(pg_temp.tgn(6, 'Capped Bank')));
select is(pg_temp.mbegin(pg_temp.job_of(pg_temp.tgn(6, 'Capped Bank'))),
  'monthly_cap_reached:false', 'and the second company is not looked up while it is held');
select is(pg_temp.lookups_of(pg_temp.tgn(6, 'Capped Bank')), 0,
  'the refused begin wrote no lookup row');
select is(pg_temp.written(6), '2:2:2:2:2', 'the Role holds the two companies that were accepted');

-- ---------------------------------------------------------------------------
-- The helpers' sums: what a Role holds in flight and what it has spent this month.
-- ---------------------------------------------------------------------------

select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(600))),
  '7000', 'a dispatching lookup with no cycle holds one lookup''s price');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(600))),
  '0', 'and it is not spend until its cost is recorded');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(100))),
  '0', 'a Role with nothing in flight holds nothing');

-- Role 7: a dispatching lookup of a cycle and a dispatched search are counted too.
select pg_temp.cclaim(pg_temp.request_cycle(7), true);
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.status = 'pending_lookup'$q$, pg_temp.tid(700))),
  '2', 'the cycle lists two companies');
create function pg_temp.cycle_begin(p_cycle uuid, p_token uuid, p_target uuid) returns text
language plpgsql as $function$
declare caller text := current_user; begun record;
begin
  set local role provena_worker;
  select * into begun from private.begin_autonomous_sourcing_target_lookup(
    p_cycle, p_token, p_target, null);
  execute pg_catalog.format('set local role %I', caller);
  return begun.outcome;
end
$function$;
grant execute on function pg_temp.cycle_begin(uuid, uuid, uuid) to public;
select is(pg_temp.cycle_begin(pg_temp.cyc(7),
  (select job_row.claim_token from app.job_runs as job_row
   join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
   where cycle_row.id = pg_temp.cyc(7)), pg_temp.tgn(7, 'Heron Pay')), 'admitted',
  'the cycle begins one lookup');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(700))),
  '7000', 'the cycle''s dispatching lookup holds one lookup''s price');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set status = 'queued', provider_company_id = 'exa-ibis', domain = 'ibis.example.test'
  where id = %L$q$, pg_temp.tgn(7, 'Ibis Bank')));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_versions
    (id, role_id, target_company_id, version_number, origin, schema_version, persona_json,
     rationale, created_by_member_id, role_brain_version_id)
  select '00000000-0000-4000-8000-000000032571', target_row.role_id, target_row.id, 1,
    'human_edit', 1, pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', target_row.id,
        'providerCompanyId', 'exa-ibis'),
      'employment', 'current', 'titles', pg_catalog.jsonb_build_array('Engineer'),
      'locations', '[]'::jsonb,
      'experienceYears', pg_catalog.jsonb_build_object('min', 1, 'max', null),
      'minTenureMonths', 12, 'education', null, 'sourceGroup', 'mentioned',
      'rationale', 'Engineers.'),
    'Engineers.', %L, brain_row.latest_approved_version_id
  from app.autonomous_sourcing_target_companies as target_row
  join app.role_brains as brain_row on brain_row.role_id = target_row.role_id
  where target_row.id = %L$q$, pg_temp.tid(11), pg_temp.tgn(7, 'Ibis Bank')));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_searches
    (role_id, cycle_id, target_company_id, persona_version_id, status, query_text, num_results,
     dispatched_at)
  values (%L, %L, %L, '00000000-0000-4000-8000-000000032571', 'dispatched',
    'Engineer at Ibis Bank', 12, pg_catalog.now())$q$, pg_temp.tid(700), pg_temp.cyc(7),
  pg_temp.tgn(7, 'Ibis Bank')));
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(700))),
  '16000', 'a dispatched search holds the price of its twelve results as well');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 22999 where role_id = %L$q$, pg_temp.tid(700)));
select is(pg_temp.add(7, 'Held Pay'), 'monthly_cap_reached:false',
  'the add counts the cycle''s lookup and the search in flight');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 23000 where role_id = %L$q$, pg_temp.tid(700)));
select is(pg_temp.add(7, 'Held Pay'), 'requested:false',
  'and accepts a company that fits under the cap with them');
select pg_temp.mclaim(pg_temp.last_job());
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 22999 where role_id = %L$q$, pg_temp.tid(700)));
select is(pg_temp.mbegin(pg_temp.last_job()), 'monthly_cap_reached:false',
  'the check''s own begin counts them too');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 23000 where role_id = %L$q$, pg_temp.tid(700)));
select is(pg_temp.mbegin(pg_temp.last_job()), 'admitted:true',
  'and begins once the company fits');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(700))),
  '23000', 'three kinds of work in flight are held together');

-- ---------------------------------------------------------------------------
-- The check doors: claim and begin.
-- ---------------------------------------------------------------------------

select is(pg_temp.add(8, 'Probe Cloud', 'probe.example.test'), 'requested:false',
  'a company is added for Role 8');
select is(pg_temp.mclaim(null), 'not_found:-:-:-', 'no job is no claim');
select is(pg_temp.mclaim('00000000-0000-4000-8000-000000032500'), 'not_found:-:-:-',
  'a job that does not exist is not found');
select is(pg_temp.mclaim(pg_temp.last_job()),
  'claimed:pending_lookup:-:Probe Cloud probe.example.test',
  'the claim reports the pending company and its query, the name and the website');
select is(pg_temp.js(pg_temp.last_job()), 'processing:-:true:-',
  'the job holds a lease');
select is(pg_temp.q(pg_catalog.format($q$select (job_row.lease_expires_at > pg_catalog.now()
      + interval '600 seconds')::text || ':' || job_row.execution_attempt_count::text
    from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.last_job())),
  'true:1', 'for over ten minutes, and counts the attempt');
select is(pg_temp.mclaim(pg_temp.last_job()), 'busy:-:-:-',
  'a second claim while the lease is live is busy');

select is(pg_temp.mbegin(null, null, null), 'invalid_request:false',
  'a begin with no job is invalid');
select is(pg_temp.mbegin(pg_temp.last_job(), 'other'), 'invalid_request:false',
  'and so is a skip reason that is not query_refused');
select is(pg_temp.mbegin(pg_temp.last_job(), null, '00000000-0000-4000-8000-000000032500'),
  'stale:false', 'a begin with another claim is stale');
select is(pg_temp.mbegin('00000000-0000-4000-8000-000000032500', null,
  '00000000-0000-4000-8000-000000032500'), 'stale:false', 'and a begin for no job');
select is(pg_temp.lookups_of(pg_temp.last_target()), 0, 'no refusal wrote a lookup');
select is(pg_temp.mbegin(pg_temp.last_job()), 'admitted:true',
  'a begin under the claim writes the dispatching lookup that fences the call');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())), 'dispatching:-:-:-:false',
  'the lookup is dispatching, unpriced and has no cycle');
select is(pg_temp.q(pg_catalog.format($q$select lookup_row.query_text || ':' || lookup_row.role_id::text
    from app.autonomous_sourcing_company_lookups as lookup_row where lookup_row.id = %L$q$,
    pg_temp.lk(pg_temp.last_target()))),
  'Probe Cloud probe.example.test:' || pg_temp.tid(800)::text,
  'it carries the query the claim reported');
select is(pg_temp.mbegin(pg_temp.last_job()), 'already_dispatched:false',
  'a second begin finds the company already sent');
select is(pg_temp.lookups_of(pg_temp.last_target()), 1, 'and wrote no second lookup');
select is(pg_temp.ts(pg_temp.last_target()), 'pending_lookup:-:0',
  'the company is still pending while the lookup is out');

-- A refused begin: query_refused, a removed company, an exclusion, an inactive Role.
select pg_temp.add(8, 'Refused Pay');
select pg_temp.mclaim(pg_temp.last_job());
select is(pg_temp.mbegin(pg_temp.last_job(), 'query_refused'), 'skipped:false',
  'a query that mentions a protected attribute is skipped');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:query_refused:1',
  'and its company is not found, unsent');
select is(pg_temp.lookups_of(pg_temp.last_target()), 0, 'with no lookup');

select pg_temp.add(8, 'Removed Pay');
select pg_temp.mclaim(pg_temp.last_job());
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now(), removed_by_member_id = %L
  where id = %L$q$, pg_temp.tid(11), pg_temp.last_target()));
select is(pg_temp.mbegin(pg_temp.last_job()), 'target_removed:false',
  'a company a Member removed after it was added is never looked up');
select is(pg_temp.lookups_of(pg_temp.last_target()), 0, 'and has no lookup');

select pg_temp.add(8, 'Barred Pay');
select pg_temp.mclaim(pg_temp.last_job());
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
  (role_id, kind, origin, display_name, name_key, created_by_member_id)
  values (%L, 'member_added', 'member', 'Barred Pay', 'barred pay', %L)$q$,
  pg_temp.tid(800), pg_temp.tid(11)));
select is(pg_temp.mbegin(pg_temp.last_job()), 'company_excluded:false',
  'a company an exclusion covers since it was added is never looked up');
select is(pg_temp.lookups_of(pg_temp.last_target()), 0, 'and has no lookup');

select pg_temp.add(8, 'Idle Pay');
select pg_temp.mclaim(pg_temp.last_job());
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'paused' where id = %L$q$,
  pg_temp.tid(800)));
select is(pg_temp.mbegin(pg_temp.last_job()), 'role_inactive:false',
  'a Role that stopped being active pays for no lookup');
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'active' where id = %L$q$,
  pg_temp.tid(800)));
select is(pg_temp.mbegin(pg_temp.last_job()), 'admitted:true',
  'and the company is looked up once it is active again');

-- Two lookups are in flight: a third would pass a cap of two lookups.
select pg_temp.add(8, 'Third Pay');
select pg_temp.mclaim(pg_temp.last_job());
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 14000 where role_id = %L$q$, pg_temp.tid(800)));
select is(pg_temp.mbegin(pg_temp.last_job()), 'monthly_cap_reached:false',
  'two lookups in flight and one more would pass a cap of two');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 21000 where role_id = %L$q$, pg_temp.tid(800)));
select is(pg_temp.mbegin(pg_temp.last_job()), 'admitted:true',
  'and fits under a cap of three');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = null where role_id = %L$q$, pg_temp.tid(800)));

-- ---------------------------------------------------------------------------
-- The check doors: settle.
-- ---------------------------------------------------------------------------

-- Probe Cloud: the provider confirms it.
select is(pg_temp.msettle(pg_temp.job_of(pg_temp.tgn(8, 'Probe Cloud')),
  pg_temp.lk(pg_temp.tgn(8, 'Probe Cloud')), 'resolved', 'exa-probe', 'Probe Cloud, Inc.',
  'probe.example.test', 7000, false, null, 'confirmed'), 'settled',
  'a confirmed lookup settles');
select is(pg_temp.ts(pg_temp.tgn(8, 'Probe Cloud, Inc.')), 'queued:-:1',
  'its company is queued under the provider''s canonical name');
select is(pg_temp.q(pg_catalog.format($q$select target_row.provider_company_id || ':' || target_row.name
    || ':' || target_row.domain || ':' || target_row.source_group
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.name = 'Probe Cloud, Inc.' and target_row.role_id = %L$q$, pg_temp.tid(800))),
  'exa-probe:Probe Cloud, Inc.:probe.example.test:member',
  'with the provider''s id and website and still a Member company');
select is(pg_temp.q(pg_catalog.format($q$select source_row.reason
    from app.autonomous_sourcing_target_company_sources as source_row
    where source_row.target_company_id = %L$q$, pg_temp.tgn(8, 'Probe Cloud, Inc.'))),
  'Probe Cloud (probe.example.test)', 'the reason still reads as the Member typed it');
select is(pg_temp.ls(pg_temp.lk(pg_temp.tgn(8, 'Probe Cloud, Inc.'))),
  'resolved:-:7000:false:false', 'the lookup is resolved at its cost, with no cycle');
select is(pg_temp.js(pg_temp.job_of(pg_temp.tgn(8, 'Probe Cloud, Inc.'))),
  'succeeded:-:false:{"resultCode": "confirmed", "targetStatus": "queued"}',
  'the job succeeded and says what became of the company');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':' || audit_row.resource_type
    || ':' || (audit_row.after_json ->> 'resultCode') || ':' || (audit_row.after_json ->> 'targetStatus')
    || ':' || (audit_row.after_json::text !~* 'probe cloud')::text || ':'
    || (select pg_catalog.string_agg(key_name, ',' order by key_name)
      from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_name)
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_company_checked'
      and audit_row.resource_id = %L$q$, pg_temp.tgn(8, 'Probe Cloud, Inc.'))),
  'system:autonomous_sourcing_target_company:confirmed:queued:true:jobRunId,resultCode,roleId,targetCompanyId,targetStatus',
  'one audit row holds identifiers and codes, and no company text');

-- Refused Pay, Removed Pay, Barred Pay and Idle Pay: a company the check never reached.
select is(pg_temp.msettle(pg_temp.job_of(pg_temp.tgn(8, 'Removed Pay')), null, null, null, null,
  null, null, null, null, 'target_removed', false, '00000000-0000-4000-8000-000000032500'),
  'stale', 'a settle with a claim that is not the job''s own is stale');
select is(pg_temp.msettle(pg_temp.job_of(pg_temp.tgn(8, 'Removed Pay')), null, null, null, null,
  null, null, null, null, 'target_removed'), 'settled',
  'a company the begin refused is settled with its reason');
select is(pg_temp.ts(pg_temp.tgn(8, 'Removed Pay')), 'not_found:lookup_failed:1',
  'and is never left pending');
select is(pg_temp.js(pg_temp.job_of(pg_temp.tgn(8, 'Removed Pay'))),
  'succeeded:-:false:{"resultCode": "target_removed", "targetStatus": "not_found"}',
  'the job succeeded with the reason');
select is(pg_temp.msettle(pg_temp.job_of(pg_temp.tgn(8, 'Removed Pay')), null, null, null, null,
  null, null, null, null, 'target_removed'), 'stale', 'a settled job cannot be settled again');
select pg_temp.mclaim(pg_temp.job_of(pg_temp.tgn(8, 'Refused Pay')));
select is(pg_temp.msettle(pg_temp.job_of(pg_temp.tgn(8, 'Refused Pay')), null, null, null, null,
  null, null, null, null, 'refused'), 'settled', 'a skipped company is settled as refused');
select is(pg_temp.ts(pg_temp.tgn(8, 'Refused Pay')), 'not_found:query_refused:1',
  'and keeps its reason');
select is(pg_temp.mclaim(pg_temp.job_of(pg_temp.tgn(8, 'Refused Pay'))), 'stale:-:-:-',
  'a claim of a finished job is stale');

-- Unresolved, ambiguous and not sent.
select pg_temp.begun(8, 'Unknown Pay');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'unresolved', null, null, null, 7000, true, null, 'not_confirmed'), 'settled',
  'a lookup that returned no match settles');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:no_match:1',
  'its company is not found, with no match');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())), 'unresolved:-:7000:true:false',
  'at the cost the provider reported');
select is(pg_temp.js(pg_temp.last_job()),
  'succeeded:-:false:{"resultCode": "not_confirmed", "targetStatus": "not_found"}',
  'the job succeeded as not confirmed');
select pg_temp.begun(8, 'Unclear Pay');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'ambiguous', null, null, null, 7000, false, 'provider_timeout', 'uncertain'), 'settled',
  'a lookup whose answer is unknown settles');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_ambiguous:1',
  'its company is marked uncertain');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())),
  'ambiguous:provider_timeout:7000:false:false', 'and charged the standard price');
select pg_temp.begun(8, 'Keyless Pay');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'not_sent', null, null, null, 0, false, 'provider_not_configured',
  'provider_not_configured'), 'settled', 'a lookup that never reached the provider settles');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())),
  'not_sent:provider_not_configured:0:false:false', 'at no cost');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_failed:1',
  'its company is not found, unchecked, and not left pending');
select is(pg_temp.js(pg_temp.last_job()),
  'failed:provider_not_configured:false:{"resultCode": "provider_not_configured", "targetStatus": "not_found"}',
  'the job failed with a named reason');
select pg_temp.begun(8, 'Failing Pay');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'failed', null, null, null, 0, false, 'provider_unavailable', 'provider_unavailable'),
  'settled', 'a lookup the provider failed settles');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_failed:1',
  'its company is not found');
select is(pg_temp.js(pg_temp.last_job()),
  'failed:provider_unavailable:false:{"resultCode": "provider_unavailable", "targetStatus": "not_found"}',
  'and the job names the provider''s failure');

-- A rate-limited attempt hands the job back, and the company stays pending.
select pg_temp.begun(8, 'Limited Pay');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'not_sent', null, null, null, 0, false, 'provider_rate_limited', null, true), 'released',
  'a rate-limited lookup is recorded and the job is released');
select is(pg_temp.js(pg_temp.last_job()), 'pending:-:false:-', 'the job is pending again');
select is(pg_temp.ts(pg_temp.last_target()), 'pending_lookup:-:0', 'and the company is still pending');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())),
  'not_sent:provider_rate_limited:0:false:false', 'the lookup was not sent');
select is(pg_temp.mclaim(pg_temp.last_job()), 'claimed:pending_lookup:-:Limited Pay',
  'the next round claims it again');
select is(pg_temp.mbegin(pg_temp.last_job()), 'admitted:true',
  'and a not-sent lookup does not stop a second one');
select is(pg_temp.lookups_of(pg_temp.last_target()), 2, 'the company has both rows');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'resolved', 'exa-limited', 'Limited Pay', null, 7000, false, null, 'confirmed'), 'settled',
  'and the second settles the company');
select is(pg_temp.ts(pg_temp.last_target()), 'queued:-:1',
  'a company confirmed by name alone keeps the website the Member typed, which was none');

-- A duplicate provider company is dropped.
select pg_temp.begun(8, 'Probe Cloud Again');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'resolved', 'exa-probe', 'Probe Cloud, Inc.', 'probe.example.test', 7000, false, null,
  'confirmed'), 'settled', 'a company the provider already gave the Role settles');
select is(pg_temp.ts(pg_temp.last_target()), 'dropped:duplicate_company:1',
  'and is dropped as a duplicate');
select is(pg_temp.js(pg_temp.last_job()),
  'succeeded:-:false:{"resultCode": "confirmed", "targetStatus": "dropped"}',
  'the job says what became of it');

-- A stale claim still keeps what the provider charged.
select pg_temp.begun(8, 'Late Pay');
select pg_temp.lapse(pg_temp.last_job());
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'resolved', 'exa-late', 'Late Pay', null, 7500, true, null, 'confirmed'), 'stale',
  'a settle after the lease lapsed is stale');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())), 'resolved:-:7500:true:false',
  'but the lookup keeps its answer and cost');
select is(pg_temp.ts(pg_temp.last_target()), 'queued:-:1', 'and the company its identity');
select is(pg_temp.js(pg_temp.last_job()), 'processing:-:true:-',
  'the job is left for the next claim to end');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()),
  'resolved', 'exa-late', 'Late Pay', null, 7500, true, null, 'confirmed',
  false, '00000000-0000-4000-8000-000000032500'), 'stale',
  'a settle with another claim is stale as well');

-- Arguments that make no sense, and a lookup that is not the job's own.
select pg_temp.add(8, 'Odd Pay');
select pg_temp.mclaim(pg_temp.last_job());
select is(pg_temp.msettle(pg_temp.last_job(), null, null, null, null, null, null, null, null,
  null), 'invalid_request', 'a terminal settle names its result');
select is(pg_temp.msettle(pg_temp.last_job(), null, null, null, null, null, null, null, null,
  'made_up'), 'invalid_request', 'and the result is one of a closed list');
select is(pg_temp.msettle(pg_temp.last_job(), null, null, null, null, null, null, null, null,
  'confirmed', true), 'invalid_request', 'a release carries no result');
select is(pg_temp.msettle(pg_temp.last_job(), null, 'resolved', null, null, null, null, null,
  null, 'confirmed'), 'invalid_request', 'an outcome needs its lookup');
select is(pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.tgn(8, 'Probe Cloud, Inc.')),
  'unresolved', null, null, null, 0, false, null, 'not_confirmed'), 'invalid_request',
  'a lookup of another company is refused');
select is(pg_temp.ls(pg_temp.lk(pg_temp.tgn(8, 'Probe Cloud, Inc.'))), 'resolved:-:7000:false:false',
  'and left as it was');
select is(pg_temp.js(pg_temp.last_job()), 'processing:-:true:-', 'none of them ended the job');
select is(pg_temp.msettle(pg_temp.last_job(), null, null, null, null, null, null, null, null,
  'already_settled'), 'settled', 'the job ends with a result of the closed list');

-- ---------------------------------------------------------------------------
-- A lookup a crash left behind is never sent again.
-- ---------------------------------------------------------------------------

select pg_temp.begun(9, 'Crash Pay', 'crash.example.test');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())), 'dispatching:-:-:-:false',
  'the lookup is out and the worker crashes');
select is(pg_temp.mclaim(pg_temp.last_job()), 'busy:-:-:-',
  'while its lease is live no one else claims it');
select is(pg_temp.mdead(pg_temp.last_job()), 'busy:true', 'and it is not dead-lettered either');
select pg_temp.lapse(pg_temp.last_job());
select is(pg_temp.mclaim(pg_temp.last_job()),
  'claimed:not_found:lookup_interrupted:Crash Pay crash.example.test',
  'the next claim settles the lookup and says the company is uncertain');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())),
  'interrupted:lookup_interrupted:7000:false:false', 'charged the standard price');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_interrupted:1',
  'the company is not found and uncertain');
select is(pg_temp.mbegin(pg_temp.last_job()), 'already_dispatched:false',
  'no second lookup can be written');
select is(pg_temp.lookups_of(pg_temp.last_target()), 1, 'there is one lookup row');
select is(pg_temp.msettle(pg_temp.last_job(), null, null, null, null, null, null, null, null,
  'uncertain'), 'settled', 'the job ends as uncertain');
select is(pg_temp.js(pg_temp.last_job()),
  'succeeded:-:false:{"resultCode": "uncertain", "targetStatus": "not_found"}',
  'it succeeded and says the company is not found');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_interrupted:1',
  'and the reason stays interrupted');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(900))),
  '7000', 'the interrupted lookup is spend');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L$q$,
    pg_temp.tid(900))), '0', 'and no cycle was needed or touched');

-- A late cost the provider did report replaces the standard price, on the lookup.
select is(pg_temp.q(pg_catalog.format($q$select recorded.outcome
    from private.record_autonomous_sourcing_target_lookup(%L, 'unresolved', null, null, null,
      4000, true, null) as recorded$q$, pg_temp.lk(pg_temp.last_target()))),
  'late_cost_recorded', 'a cost reported late is recorded');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())),
  'interrupted:lookup_interrupted:4000:true:false', 'on the lookup');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(900))),
  '4000', 'and in the month''s spend');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_interrupted:1',
  'the company stays uncertain and is never sent again');

-- Dead-lettering does the same, and waits for a live lease.
select pg_temp.begun(9, 'Dead Pay');
select is(pg_temp.mdead(pg_temp.last_job()), 'busy:true', 'a live lease is waited out');
select pg_temp.lapse(pg_temp.last_job());
select is(pg_temp.mdead(pg_temp.last_job()), 'dead_lettered:false',
  'a lapsed one is dead-lettered');
select is(pg_temp.ls(pg_temp.lk(pg_temp.last_target())),
  'interrupted:lookup_interrupted:7000:false:false', 'its lookup is interrupted at the standard price');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_interrupted:1',
  'its company is uncertain');
select is(pg_temp.js(pg_temp.last_job()), 'dead_lettered:workflow_retries_exhausted:false:-',
  'and the job is dead-lettered');
select is(pg_temp.mdead(pg_temp.last_job()), 'replayed:false', 'a second dead-letter is a replay');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_company_dead_lettered'
      and audit_row.resource_id = %L$q$, pg_temp.last_target())), '1',
  'one audit row records the dead letter');
select pg_temp.add(9, 'Idle Dead Pay');
select is(pg_temp.mdead(pg_temp.last_job()), 'dead_lettered:false',
  'a job that never started can be dead-lettered');
select is(pg_temp.ts(pg_temp.last_target()), 'not_found:lookup_failed:1',
  'and its company is not found, unchecked');
select is(pg_temp.lookups_of(pg_temp.last_target()), 0, 'having had no lookup');
select is(pg_temp.mdead(null), 'not_found:false', 'no job is not found');
select is(pg_temp.mdead('00000000-0000-4000-8000-000000032500'), 'not_found:false',
  'and neither is one that does not exist');

-- ---------------------------------------------------------------------------
-- The month's spend, and the record door for a lookup with a cycle.
-- ---------------------------------------------------------------------------

select pg_temp.cclaim(pg_temp.request_cycle(12));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 5000 where id = %L$q$, pg_temp.cyc(12)));
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(1200))),
  '5000', 'a Role''s spend is its cycles''');
select pg_temp.begun(12, 'Spend Pay');
select pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()), 'resolved',
  'exa-spend', 'Spend Pay', null, 7000, false, null, 'confirmed');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(1200))),
  '12000', 'plus what its Member checks cost');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_company_lookups
  set created_at = pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')
    at time zone 'UTC' - interval '1 second'
  where target_company_id = %L$q$, pg_temp.last_target()));
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(1200))),
  '5000', 'a check from last month is not this month''s');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_company_lookups
  set created_at = pg_catalog.now() where target_company_id = %L$q$, pg_temp.last_target()));
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(1100))),
  '0', 'a Role that never spent anything has no spend');

-- The record door still adds a cycle's lookup to the cycle.
select pg_temp.cclaim(pg_temp.request_cycle(11), true);
select is(pg_temp.cycle_begin(pg_temp.cyc(11),
  (select job_row.claim_token from app.job_runs as job_row
   join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
   where cycle_row.id = pg_temp.cyc(11)), pg_temp.tgn(11, 'Mesa Data')), 'admitted',
  'a cycle begins its lookup');
select is(pg_temp.q(pg_catalog.format($q$select recorded.outcome
    from private.record_autonomous_sourcing_target_lookup(%L, 'resolved', 'exa-mesa',
      'Mesa Data', 'mesa.example.test', 7000, false, null) as recorded$q$,
    pg_temp.lk(pg_temp.tgn(11, 'Mesa Data')))), 'recorded', 'and records its answer');
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.cost_micro_usd::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(11))),
  '7000', 'the cost is the cycle''s');
select is(pg_temp.ls(pg_temp.lk(pg_temp.tgn(11, 'Mesa Data'))), 'resolved:-:7000:false:true',
  'on a lookup that has its cycle');
select is(pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(1100))),
  '7000', 'and counted once in the month''s spend');
select is(pg_temp.q($q$select recorded.outcome
    from private.record_autonomous_sourcing_target_lookup(
      '00000000-0000-4000-8000-000000032500', 'unresolved', null, null, null, 0, false, null)
      as recorded$q$), 'not_found', 'a lookup that does not exist is not found');

-- ---------------------------------------------------------------------------
-- Where a Member company stands in the list, and the planner.
-- ---------------------------------------------------------------------------

select pg_temp.cclaim(pg_temp.request_cycle(10));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set status = 'queued', provider_company_id = 'exa-lark', domain = 'lark.example.test'
  where role_id = %L and source_group = 'mentioned'$q$, pg_temp.tid(1000)));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
    (role_id, provider, provider_company_id, name, source_group, status)
  values (%1$L, 'exa', 'exa-rec', 'Recommended Co', 'recommended', 'queued'),
    (%1$L, 'exa', 'exa-mkt', 'Market Co', 'market', 'queued')$q$, pg_temp.tid(1000)));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_company_sources
    (role_id, target_company_id, source_group, reason, ordinal)
  select target_row.role_id, target_row.id, target_row.source_group, 'Agent', 1
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = %L and target_row.source_group in ('recommended', 'market')$q$,
  pg_temp.tid(1000)));
select pg_temp.begun(10, 'Queued Member', 'queuedmember.example.test');
select pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()), 'resolved',
  'exa-qm', 'Queued Member', 'queuedmember.example.test', 7000, false, null, 'confirmed');
select pg_temp.add(10, 'Pending Member');
select pg_temp.begun(10, 'Unfound Member');
select pg_temp.msettle(pg_temp.last_job(), pg_temp.lk(pg_temp.last_target()), 'unresolved',
  null, null, null, 7000, false, null, 'not_confirmed');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.name, ','
      order by ordered.list_position)
    from private.autonomous_sourcing_target_order(%L) as ordered
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = ordered.target_company_id$q$, pg_temp.tid(1000))),
  (select pg_catalog.string_agg(listed.name, ',' order by listed.n)
   from (values (1, 'Lark Cards'), (2, 'Queued Member'), (3, 'Pending Member'),
     (4, 'Unfound Member'), (5, 'Recommended Co'), (6, 'Market Co')) as listed(n, name)),
  'the list ranks the Role Brain, then Members in the order they were added, then the agent, then the market');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned = true, pinned_at = pg_catalog.now(), pinned_by_member_id = %L
  where role_id = %L and name = 'Market Co'$q$, pg_temp.tid(11), pg_temp.tid(1000)));
select is(pg_temp.q(pg_catalog.format($q$select ordered.list_position::text
    from private.autonomous_sourcing_target_order(%L) as ordered
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = ordered.target_company_id where target_row.name = 'Market Co'$q$,
    pg_temp.tid(1000))), '1', 'a pinned company still comes first');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned = false, pinned_at = null, pinned_by_member_id = null
  where role_id = %L and name = 'Market Co'$q$, pg_temp.tid(1000)));

create function pg_temp.pclaim(p_cycle uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_persona_stage(p_cycle);
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome;
end
$function$;
create function pg_temp.plan(p_cycle uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.name, ','
      order by persona_row.rank)
    from app.autonomous_sourcing_cycle_personas as persona_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = persona_row.target_company_id
    where persona_row.cycle_id = %L$q$, p_cycle)), '-')
$function$;
grant execute on function pg_temp.pclaim(uuid), pg_temp.plan(uuid) to public;
select is(pg_temp.pclaim(pg_temp.cyc(10)), 'claimed',
  'the persona stage claims the cycle');
select is(pg_temp.plan(pg_temp.cyc(10)),
  'Lark Cards,Queued Member,Recommended Co,Market Co',
  'it plans the confirmed Member company in its place, and not the one still pending or the one not found');

-- ---------------------------------------------------------------------------
-- A Role that has never run a cycle lists its Member companies.
-- ---------------------------------------------------------------------------

select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L$q$,
    pg_temp.tid(100))), '0', 'Role 1 has never run a cycle');
create function pg_temp.list_names(p_role integer) returns text language plpgsql
as $function$
declare caller text := current_user; listed record;
begin
  set local role provena_web;
  select * into listed from private.load_autonomous_sourcing_target_list(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return listed.outcome || ':' || coalesce((select pg_catalog.string_agg(
      entry.value ->> 'name' || '/' || (entry.value -> 'sources' -> 0 ->> 'group') || '/'
      || (entry.value ->> 'status'), ',' order by (entry.value ->> 'position')::integer)
    from pg_catalog.jsonb_array_elements(listed.companies_json) as entry(value)), '-');
end
$function$;
grant execute on function pg_temp.list_names(integer) to public;
select is(pg_temp.list_names(1),
  'loaded:Stripe Payments/member/pending_lookup,Wise Payments/member/pending_lookup,Revolut/member/pending_lookup',
  'the Role lists its three Member companies in the order they were added');
select is(pg_temp.list_names(99), 'role_not_found:-', 'a Role that does not exist is not found');
select ok(pg_temp.list_names(5) like 'loaded:%', 'a Role with a cycle lists as before');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from private.autonomous_sourcing_listed_target_ids(%L)$q$, pg_temp.tid(100))), '3',
  'the screen''s scope holds the three companies of a Role with no cycle');

select * from finish();
rollback;
