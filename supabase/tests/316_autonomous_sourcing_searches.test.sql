-- PRO-634. One capped Exa people search for each company with a persona: a search
-- is saved before any spend and marked before the one paid call, so a crash never
-- sends it twice; the caps and the wait for a normal search are checked twice, the
-- second time under the Role's lock; one door stores the people a search returned
-- and settles it, dropping a person the client's do-not-contact list covers (a count
-- only), anyone already in the Role's pipeline and anyone an earlier search found;
-- and the redaction job leaves a profile an autonomous result still references.
begin;
select plan(222);

-- Objects, ledger and grants.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261120005345'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor because the change is additive');

create temporary table search_doors (signature text primary key, runtime_role text) on commit drop;
insert into search_doors (signature, runtime_role) values
  ('private.claim_autonomous_sourcing_search_stage(uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_search(uuid, uuid, uuid, text)', 'provena_worker'),
  ('private.mark_autonomous_sourcing_search_dispatched(uuid, uuid, uuid, text, integer)', 'provena_worker'),
  ('private.persist_autonomous_sourcing_results(uuid, uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_search(uuid, text, bigint, boolean, text)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.release_autonomous_sourcing_cycle(uuid, uuid)', 'provena_worker'),
  ('private.finalize_autonomous_sourcing_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.redact_expired_filtered_profile_snapshots(integer, timestamptz)', 'provena_worker'),
  ('private.autonomous_sourcing_counts_are_valid(jsonb, text[])', null),
  ('private.autonomous_sourcing_search_reserve_micro_usd(integer)', null),
  ('private.autonomous_sourcing_search_blocker(uuid, bigint)', null),
  ('private.not_send_autonomous_sourcing_search(uuid, text)', null),
  ('private.interrupt_autonomous_sourcing_searches(uuid)', null);
grant select on search_doors to public;

select has_function('private', 'claim_autonomous_sourcing_search_stage',
  array['uuid'], 'the search stage claim door exists');
select has_function('private', 'claim_autonomous_sourcing_search',
  array['uuid', 'uuid', 'uuid', 'text'], 'the search claim door exists');
select has_function('private', 'mark_autonomous_sourcing_search_dispatched',
  array['uuid', 'uuid', 'uuid', 'text', 'integer'], 'the mark dispatched door exists');
select has_function('private', 'persist_autonomous_sourcing_results',
  array['uuid', 'uuid', 'uuid', 'uuid', 'jsonb', 'bigint', 'boolean', 'integer', 'jsonb'],
  'the persist door exists');
select has_function('private', 'settle_autonomous_sourcing_search',
  array['uuid', 'text', 'bigint', 'boolean', 'text'], 'the settle door exists');
select has_function('private', 'autonomous_sourcing_counts_are_valid',
  array['jsonb', 'text[]'], 'the counts helper exists');
select has_function('private', 'autonomous_sourcing_search_reserve_micro_usd',
  array['integer'], 'the reserve helper exists');
select has_function('private', 'autonomous_sourcing_search_blocker',
  array['uuid', 'bigint'], 'the blocker helper exists');
select has_function('private', 'not_send_autonomous_sourcing_search',
  array['uuid', 'text'], 'the not-sent helper exists');
select has_function('private', 'interrupt_autonomous_sourcing_searches',
  array['uuid'], 'the search interrupt helper exists');

select is((select pg_catalog.count(*)::integer
  from search_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the doors run only as the worker runtime, the helpers as no role, and redaction stays worker only');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  cross join (values ('app.autonomous_sourcing_searches'), ('app.autonomous_sourcing_results'),
    ('app.autonomous_sourcing_cycles')) as relation(name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, relation.name, privilege.privilege_name)),
  0, 'the runtimes still hold no privilege on the search, result and cycle tables');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in ('app.autonomous_sourcing_searches'::pg_catalog.regclass,
    'app.autonomous_sourcing_cycles'::pg_catalog.regclass)
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of the search or cycle table was cut at 63 characters');
select ok(exists (select 1 from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.autonomous_sourcing_results_snapshot_idx'::pg_catalog.regclass
    and index_row.indpred is not null),
  'the redaction job finds an autonomous result by its profile snapshot through a partial index');

-- The helpers belong to the migration owner, which no runtime role is.
set local role provena_migrator;
-- The reserve is the Exa price for the result count.
select is((select array[private.autonomous_sourcing_search_reserve_micro_usd(5),
    private.autonomous_sourcing_search_reserve_micro_usd(10),
    private.autonomous_sourcing_search_reserve_micro_usd(50),
    private.autonomous_sourcing_search_reserve_micro_usd(100)]),
  array[7000, 7000, 47000, 97000]::bigint[], 'a search holds the Exa price for the results it asks for');

-- The counts helper.
select is((select array[
    private.autonomous_sourcing_counts_are_valid('{"a":1,"b":0}'::jsonb, array['b', 'a']),
    private.autonomous_sourcing_counts_are_valid('{"a":1}'::jsonb, array['a', 'b']),
    private.autonomous_sourcing_counts_are_valid('{"a":1,"b":0,"c":2}'::jsonb, array['a', 'b']),
    private.autonomous_sourcing_counts_are_valid('{"a":-1,"b":0}'::jsonb, array['a', 'b']),
    private.autonomous_sourcing_counts_are_valid('{"a":1.5,"b":0}'::jsonb, array['a', 'b']),
    private.autonomous_sourcing_counts_are_valid('{"a":"1","b":0}'::jsonb, array['a', 'b']),
    private.autonomous_sourcing_counts_are_valid('[]'::jsonb, array['a', 'b']),
    private.autonomous_sourcing_counts_are_valid(null, array['a', 'b'])]),
  array[true, false, false, false, false, false, false, false],
  'a counts object has exactly its keys and whole, non-negative numbers');

reset role;

-- Fixtures: ids 316xxxx. Auth users 1-2, Members 11-12, Companies 21-23, Company
-- Brain 41/51, policy 91-92, and a Role n has id 316nn.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000031601'),
  ('00000000-0000-4000-8000-000000031602');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000316' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000031601',
   'search-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000031602',
   'search-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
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
  (pg_temp.tid(21), 'Search Alpha', 'search-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Search Other', 'search-other', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Search Archived', 'search-archived', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'search-fixture', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51)
where id = pg_temp.tid(41);
insert into app.company_brains (id, company_id) values (pg_temp.tid(42), pg_temp.tid(22)),
  (pg_temp.tid(43), pg_temp.tid(23));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'search-fixture-22', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(53), pg_temp.tid(43), 1, 'human_edit', 1, 'search-fixture-23', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);
update app.company_brains set current_version_id = pg_temp.tid(53) where id = pg_temp.tid(43);
-- Two companies a cycle and twelve profiles a company, so the plan cap and the row cap
-- are easy to see. The search reserve is 7000 at ten results and 9000 at twelve.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 12, 2);

-- A Role with an approved Role Brain and the given target companies.
create function pg_temp.mk_role(p_n integer, p_targets text[], p_company integer default 21)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Search Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'search-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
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

-- Roles 1-60 each have two targets, except where a test needs four.
select pg_temp.mk_role(1, array['Aurora Pay', 'Borealis Bank', 'Cobalt Cards', 'Dune Data']);
select pg_temp.mk_role(n, array['Pay ' || n::text, 'Bank ' || n::text])
from pg_catalog.generate_series(2, 60) as role_number(n);
-- Roles 61 and 62 belong to the Companies a test archives and the one it does not.
select pg_temp.mk_role(61, array['Pay 61', 'Bank 61'], 23);
select pg_temp.mk_role(62, array['Pay 62', 'Bank 62'], 22);
reset role;

-- A cycle the way production gets one up to its persona stage: the Member requests it,
-- the worker's target stage claims it and builds the target list, every identified
-- company is queued, the persona stage plans a ready persona for each, and the claim is
-- released so the search stage can take it.
create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on cycle_tokens to public;
create temporary table stage_pending (cycle_id uuid primary key, pending jsonb not null)
  on commit drop;
grant all on stage_pending to public;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
grant execute on function pg_temp.tok(uuid) to public;

-- A valid persona for a target.
create function pg_temp.pj(p_target uuid, p_employment text default 'current')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', p_employment,
    'titles', pg_catalog.jsonb_build_array('Staff Engineer', 'Engineering Manager'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
grant execute on function pg_temp.pj(uuid, text) to public;

-- Opens a cycle for the Role and leaves it ready for the search stage: every queued
-- target has a ready persona row, in target order.
create function pg_temp.ready_cycle(p_role integer, p_personas boolean default true)
returns uuid language plpgsql
as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
  target_row record;
  new_version_id uuid;
  position_value integer := 0;
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000031601', pg_temp.tid(p_role * 100),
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
  if p_personas then
    update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now()
    where id = requested.cycle_id;
  end if;
  for target_row in
    select target_select.id, target_select.rank
    from app.autonomous_sourcing_target_companies as target_select
    where p_personas and target_select.role_id = pg_temp.tid(p_role * 100)
      and target_select.status = 'queued'
    order by target_select.rank
  loop
    position_value := position_value + 1;
    new_version_id := pg_catalog.gen_random_uuid();
    insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
      version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
      role_brain_version_id)
    select new_version_id, target_row2.role_id, target_row2.id,
      coalesce((select pg_catalog.max(existing.version_number)
        from app.autonomous_sourcing_persona_versions as existing
        where existing.target_company_id = target_row2.id), 0) + 1,
      'human_edit', 1, pg_temp.pj(target_row.id),
      'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
      brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row2
    join app.role_brains as brain_row on brain_row.role_id = target_row2.role_id
    where target_row2.id = target_row.id;
    insert into app.autonomous_sourcing_cycle_personas (role_id, cycle_id, target_company_id,
      rank, status, persona_version_id, settled_at)
    values (pg_temp.tid(p_role * 100), requested.cycle_id, target_row.id, position_value,
      'ready', new_version_id, pg_catalog.now());
  end loop;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
grant execute on function pg_temp.ready_cycle(integer, boolean) to public;

-- The latest cycle of a Role, a target by rank, a search by cycle and target rank.
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.completed_at is not null, cycle_row.cycle_number desc
    limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.tgt(p_role integer, p_rank integer) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.rank = %s$q$,
    pg_temp.tid(p_role * 100), p_rank))::uuid
$function$;
create function pg_temp.srch(p_cycle uuid, p_target uuid) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select search_row.id::text
    from app.autonomous_sourcing_searches as search_row
    where search_row.cycle_id = %L and search_row.target_company_id = %L$q$,
    p_cycle, p_target))::uuid
$function$;
create function pg_temp.sstate(p_search uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select search_row.status || ':'
    || coalesce(search_row.failure_reason, '-') || ':' || search_row.cost_micro_usd::text
    || ':' || coalesce(search_row.cost_reported::text, '-') || ':'
    || search_row.profiles_found::text
    from app.autonomous_sourcing_searches as search_row where search_row.id = %L$q$, p_search))
$function$;
create function pg_temp.cstate(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.status || ':'
    || coalesce(cycle_row.stop_reason, '-') || ':' || cycle_row.cost_micro_usd::text
    || ':' || cycle_row.searches_count::text || ':' || cycle_row.profiles_found::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, p_cycle))
$function$;
create function pg_temp.lapse(p_cycle uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
    pg_catalog.now() - interval '1 second' where id = (select job_run_id
    from app.autonomous_sourcing_cycles where id = %L)$q$, p_cycle))
$function$;
grant execute on function pg_temp.cyc(integer), pg_temp.tgt(integer, integer),
  pg_temp.srch(uuid, uuid), pg_temp.sstate(uuid), pg_temp.cstate(uuid),
  pg_temp.lapse(uuid) to public;

-- The doors, as the worker calls them. Each remembers the claim token it was given.
create function pg_temp.sclaim(p_cycle uuid) returns text language plpgsql as $function$
declare claimed record;
begin
  select * into claimed from private.claim_autonomous_sourcing_search_stage(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  if claimed.pending_json is not null then
    insert into pg_temp.stage_pending (cycle_id, pending) values (p_cycle, claimed.pending_json)
    on conflict (cycle_id) do update set pending = excluded.pending;
  end if;
  return claimed.outcome || ':' || coalesce(pg_catalog.jsonb_array_length(claimed.pending_json)::text, '-');
end
$function$;
create function pg_temp.sc(p_cycle uuid, p_search uuid, p_skip text default null,
  p_token uuid default null) returns text language sql as $function$
  select claimed.outcome || ':' || coalesce(claimed.num_results::text, '-') || ':'
    || coalesce(claimed.reserve_micro_usd::text, '-')
  from private.claim_autonomous_sourcing_search(p_cycle, coalesce(p_token, pg_temp.tok(p_cycle)),
    p_search, p_skip) as claimed
$function$;
create function pg_temp.mk(p_cycle uuid, p_search uuid, p_query text default 'Staff Engineer at Pay 1',
  p_results integer default 12, p_token uuid default null) returns text language sql
as $function$
  select marked.outcome from private.mark_autonomous_sourcing_search_dispatched(p_cycle,
    coalesce(p_token, pg_temp.tok(p_cycle)), p_search, p_query, p_results) as marked
$function$;
create function pg_temp.st(p_search uuid, p_outcome text, p_cost bigint, p_reported boolean,
  p_reason text) returns text language sql as $function$
  select settled.outcome from private.settle_autonomous_sourcing_search(p_search, p_outcome,
    p_cost, p_reported, p_reason) as settled
$function$;
grant execute on function pg_temp.sclaim(uuid), pg_temp.sc(uuid, uuid, text, uuid),
  pg_temp.mk(uuid, uuid, text, integer, uuid),
  pg_temp.st(uuid, text, bigint, boolean, text) to public;

-- A completed cycle with a cost, so a Role has spend this month or an earlier one.
create function pg_temp.seed_cycle(p_role integer, p_number integer, p_cost bigint,
  p_created_at timestamptz) returns void language plpgsql as $function$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_catalog.gen_random_uuid(), 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, cost_micro_usd,
    completed_at, created_at)
  select pg_temp.tid(p_role * 100), p_number, 'completed', 'manual',
    'a5000000-0000-4000-8000-000000000001', brain_row.latest_approved_version_id,
    new_job_id, p_cost, p_created_at, p_created_at
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
end
$function$;
grant execute on function pg_temp.seed_cycle(integer, integer, bigint, timestamptz) to public;

-- Release the claim a stage holds, so the next claim is not busy.
create function pg_temp.rel(p_cycle uuid) returns text language sql as $function$
  select released.outcome from private.release_autonomous_sourcing_cycle(p_cycle,
    pg_temp.tok(p_cycle)) as released
$function$;
grant execute on function pg_temp.rel(uuid) to public;

-- ---------------------------------------------------------------------------
-- The stage claim: which searches are planned, once, and what a claim settles.
-- ---------------------------------------------------------------------------

select pg_temp.ready_cycle(1);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
  set status = 'skipped', skip_reason = 'provider_failed', persona_version_id = null
  where cycle_id = %L and target_company_id = %L$q$, pg_temp.cyc(1), pg_temp.tgt(1, 1)));
select pg_temp.ready_cycle(2);
select pg_temp.ready_cycle(3, false);
select pg_temp.ready_cycle(4);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'completed',
  completed_at = pg_catalog.now() where id = %L$q$, pg_temp.cyc(4)));
select pg_temp.ready_cycle(5);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
  set status = 'pending', settled_at = null, persona_version_id = null
  where cycle_id = %L and target_company_id = %L$q$, pg_temp.cyc(5), pg_temp.tgt(5, 2)));

select is(pg_temp.cstate(pg_temp.cyc(1)), 'planning:-:0:0:0',
  'before the search stage the cycle is still planning');
set local role provena_worker;
select is(pg_temp.sclaim(pg_temp.cyc(1)), 'claimed:2',
  'the first claim plans a search for the first two ready personas and no more');
select is(pg_temp.sclaim(pg_temp.cyc(1)), 'busy:-', 'a live lease makes the next claim busy');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(1)), 'searching:-:0:0:0', 'the cycle is searching');
select ok(pg_temp.q(pg_catalog.format($q$select (cycle_row.searches_planned_at is not null)::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(1)))::boolean,
  'the plan time is recorded');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.rank::text || ':'
    || search_row.status, ',' order by target_row.rank)
  from app.autonomous_sourcing_searches as search_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = search_row.target_company_id
  where search_row.cycle_id = %L$q$, pg_temp.cyc(1))),
  '2:planned,3:planned', 'only ready personas are planned, in rank order, up to the companies a cycle may search');
select is((select (pending -> 0 ->> 'targetCompanyId')::uuid = pg_temp.tgt(1, 2)
    and (pending -> 1 ->> 'targetCompanyId')::uuid = pg_temp.tgt(1, 3)
  from pg_temp.stage_pending where cycle_id = pg_temp.cyc(1)),
  true, 'the planned searches come back in persona order');
select is((select (select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(pending -> 0) as key)
  from pg_temp.stage_pending where cycle_id = pg_temp.cyc(1)),
  array['companyDomain', 'companyName', 'numResults', 'persona', 'personaVersionId',
    'providerCompanyId', 'searchId', 'targetCompanyId'],
  'a planned search is the search, its company and its persona, and nothing else');
select is((select pending -> 0 ->> 'providerCompanyId' || ':' || (pending -> 0 ->> 'numResults')
    || ':' || (pending -> 0 -> 'persona' ->> 'employment')
  from pg_temp.stage_pending where cycle_id = pg_temp.cyc(1)),
  'exa-1-2:12:current', 'a planned search carries its company id, the result count and the stored persona');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_searches as search_row
  where search_row.cycle_id = %L and search_row.query_text is null
    and search_row.num_results is null and search_row.dispatched_at is null$q$, pg_temp.cyc(1))),
  '2', 'planning writes no query, no count and no time');

-- The plan is made once: a later claim finds the same two searches.

-- The plan is made once: a later claim finds the same two searches.
set local role provena_worker;
select is(pg_temp.rel(pg_temp.cyc(1)), 'released', 'the claim is released between steps');
select is(pg_temp.sclaim(pg_temp.cyc(1)), 'claimed:2',
  'the next claim lists the same two searches and plans nothing new');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_searches as search_row where search_row.cycle_id = %L$q$,
  pg_temp.cyc(1))), '2', 'there are still two searches');

-- A claim of a cycle that is not in a state to search.
set local role provena_worker;
select is(pg_temp.sclaim(pg_temp.cyc(2)), 'claimed:2', 'a cycle with two companies plans two searches');
select is(pg_temp.sclaim(pg_temp.cyc(3)), 'invalid_state:-',
  'a cycle whose personas were never planned plans no search');
select is(pg_temp.sclaim(pg_temp.cyc(4)), 'stale:-', 'a completed cycle is stale');
select is(pg_temp.sclaim(pg_catalog.gen_random_uuid()), 'not_found:-', 'an unknown cycle is not found');
select is((select claimed.outcome from private.claim_autonomous_sourcing_search_stage(null) as claimed),
  'not_found', 'a missing cycle id is not found');
select is(pg_temp.sclaim(pg_temp.cyc(5)), 'claimed:1',
  'a company whose persona is not ready is not planned');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select persona_row.status
  from app.autonomous_sourcing_cycle_personas as persona_row
  where persona_row.cycle_id = %L and persona_row.target_company_id = %L$q$,
  pg_temp.cyc(5), pg_temp.tgt(5, 2))), 'not_reached',
  'a persona the stage never reached is on record as not reached');
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.status from app.autonomous_sourcing_cycles
  as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(3))), 'planning',
  'a refused stage claim leaves the cycle as it was');

-- A queued or excluded company is not searched.
select pg_temp.ready_cycle(6);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now() where id = %L$q$, pg_temp.tgt(6, 1)));
set local role provena_worker;
select is(pg_temp.sclaim(pg_temp.cyc(6)), 'claimed:1',
  'a company ruled out after its persona was written is not searched');
reset role;

-- The checks of the search table. Each undone change violates exactly one.
create function pg_temp.mut(p_search uuid, p_set text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format(
    'update app.autonomous_sourcing_searches set %s where id = %L', p_set, p_search))
$function$;
grant execute on function pg_temp.mut(uuid, text) to public;
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'status = $$dispatched$$, dispatched_at = pg_catalog.now()'),
  'autonomous_sourcing_searches_dispatched_check', 'a dispatched search needs its query');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'status = $$persisted$$, dispatched_at = pg_catalog.now(), query_text = $$q$$, settled_at = pg_catalog.now(), cost_reported = false'),
  'autonomous_sourcing_searches_persisted_check', 'a persisted search needs its counts');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'status = $$not_sent$$, cost_micro_usd = 0, settled_at = pg_catalog.now(), failure_reason = $$nope$$'),
  'autonomous_sourcing_searches_failure_reason_check', 'a failure reason outside the closed set is refused');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'status = $$persisted$$, dispatched_at = pg_catalog.now(), query_text = $$q$$, settled_at = pg_catalog.now(), cost_reported = false, returned_count = 0, failure_reason = $$query_refused$$, drop_counts_json = $j${"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}$j$'),
  'autonomous_sourcing_searches_reason_status_check', 'a persisted search has no failure reason');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'status = $$not_sent$$, failure_reason = $$query_refused$$, cost_micro_usd = 0'),
  'autonomous_sourcing_searches_settled_check', 'a not-sent search needs its settle time');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'status = $$not_sent$$, failure_reason = $$query_refused$$, settled_at = pg_catalog.now(), cost_micro_usd = 5'),
  'autonomous_sourcing_searches_not_sent_cost_check', 'a not-sent search costs nothing');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)), 'num_results = 101'),
  'autonomous_sourcing_searches_num_results_check', 'a search asks for at most 100 results');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)), 'num_results = 100'),
  'ok', 'a search may ask for exactly 100 results');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'drop_counts_json = $j${"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0,"extra":1}$j$'),
  'autonomous_sourcing_searches_drop_counts_check', 'the drop counts have exactly their keys');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'drop_counts_json = $j${"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":-1,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}$j$'),
  'autonomous_sourcing_searches_drop_counts_check', 'a drop count is never negative');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)), 'cost_reported = true'),
  'autonomous_sourcing_searches_cost_reported_check', 'a planned search has no cost report yet');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'query_text = pg_catalog.chr(97) || pg_catalog.chr(10) || pg_catalog.chr(98)'),
  'autonomous_sourcing_searches_query_check', 'a query is one line');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'query_text = pg_catalog.repeat($$a$$, 501)'),
  'autonomous_sourcing_searches_query_check', 'a query is at most 500 characters');
select is(pg_temp.mut(pg_temp.srch(pg_temp.cyc(1), pg_temp.tgt(1, 2)),
    'status = $$running$$, failure_reason = $$query_refused$$'),
  'autonomous_sourcing_searches_status_check', 'an unknown status is refused');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set status = 'completed', completed_at = pg_catalog.now(), stop_reason = 'made_up'
  where id = %L$q$, pg_temp.cyc(1))),
  'autonomous_sourcing_cycles_stop_reason_check', 'an unknown stop reason is refused');
select is((select pg_catalog.string_agg(pg_temp.trap(pg_catalog.format($q$update
    app.autonomous_sourcing_cycles set status = 'completed', completed_at = pg_catalog.now(),
    stop_reason = %L where id = %L$q$, reason.name, pg_temp.cyc(1))), ',' order by reason.name)
  from (values ('sourcing_search_active'), ('search_budget_exhausted'),
    ('persona_budget_exhausted')) as reason(name)),
  'ok,ok,ok', 'the two new stop reasons are accepted beside the old ones');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set personas_planned_at = null where id = %L$q$, pg_temp.cyc(1))),
  'autonomous_sourcing_cycles_searches_planned_check',
  'searches cannot have been planned before the personas were');

-- A Role's cycle past the stage claim: its searches are planned and the claim is held.
create function pg_temp.claimed_cycle(p_role integer, p_personas boolean default true)
returns uuid language plpgsql as $function$
declare caller text := current_user; opened uuid;
begin
  opened := pg_temp.ready_cycle(p_role, p_personas);
  set local role provena_worker;
  perform pg_temp.sclaim(opened);
  execute pg_catalog.format('set local role %I', caller);
  return opened;
end
$function$;
grant execute on function pg_temp.claimed_cycle(integer, boolean) to public;

-- ---------------------------------------------------------------------------
-- The claim: the cheap check before a gate slot is spent.
-- ---------------------------------------------------------------------------

select pg_temp.claimed_cycle(7);
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 1))),
  'claimed:12:9000', 'a search that passes every check is claimed with its result count and reserve');
select is(pg_temp.sc(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 1)), null,
    pg_catalog.gen_random_uuid()), 'stale:-:-', 'another claimant''s token is stale');
select is(pg_temp.sc(pg_temp.cyc(7), pg_catalog.gen_random_uuid()), 'not_found:-:-',
  'a search of no cycle is not found');
select is(pg_temp.sc(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 1)), 'made_up'),
  'invalid_request:-:-', 'a skip reason other than query_refused is invalid');
select is((select claimed.outcome from private.claim_autonomous_sourcing_search(
    pg_temp.cyc(7), null, pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 1)), null) as claimed),
  'invalid_request', 'a missing token is invalid');
select is((select claimed.outcome from private.claim_autonomous_sourcing_search(
    pg_catalog.gen_random_uuid(), pg_temp.tok(pg_temp.cyc(7)),
    pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 1)), null) as claimed),
  'not_found', 'an unknown cycle is not found');
select is(pg_temp.sc(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2)), 'query_refused'),
  'skipped:-:-', 'a query the engine refused is skipped');
select is(pg_temp.sc(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2))),
  'already_settled:-:-', 'a settled search is not claimed again');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2))),
  'not_sent:query_refused:0:-:0', 'a refused query is on record, costs nothing and was never sent');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 1))), 'planned:-:0:-:0',
  'a claim that passes writes nothing');
select pg_temp.lapse(pg_temp.cyc(7));
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 1))),
  'stale:-:-', 'an expired lease is stale');
reset role;

-- The switch, the Role and the Company, at the claim.
select pg_temp.claimed_cycle(8);
select pg_temp.claimed_cycle(9);
select pg_temp.claimed_cycle(10);
select pg_temp.claimed_cycle(61);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set enabled = false where role_id = %L$q$, pg_temp.tid(800)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = %L$q$,
  pg_temp.tid(900)));
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived',
  archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(1000)));
select pg_temp.x(pg_catalog.format($q$update app.companies set status = 'archived',
  archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(23)));
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(8), pg_temp.srch(pg_temp.cyc(8), pg_temp.tgt(8, 1))),
  'not_enabled:-:-', 'a switched-off Role is refused');
select is(pg_temp.sc(pg_temp.cyc(9), pg_temp.srch(pg_temp.cyc(9), pg_temp.tgt(9, 1))),
  'not_enabled:-:-', 'a paused engine is refused');
select is(pg_temp.sc(pg_temp.cyc(10), pg_temp.srch(pg_temp.cyc(10), pg_temp.tgt(10, 1))),
  'role_inactive:-:-', 'an archived Role is refused');
select is(pg_temp.sc(pg_temp.cyc(61), pg_temp.srch(pg_temp.cyc(61), pg_temp.tgt(61, 1))),
  'role_inactive:-:-', 'a Role of an archived Company is refused');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(8), pg_temp.tgt(8, 1))),
  'not_sent:not_enabled:0:-:0', 'the refusal for the switch is on record');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(10), pg_temp.tgt(10, 1))),
  'not_sent:role_inactive:0:-:0', 'the refusal for an inactive Role is on record');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(8), pg_temp.tgt(8, 2))), 'planned:-:0:-:0',
  'the Role''s other search is untouched');

-- The caps, with the reserve of every search in flight.
select pg_temp.claimed_cycle(11);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 74990000 where id = %L$q$, pg_temp.cyc(11)));
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(11), pg_temp.srch(pg_temp.cyc(11), pg_temp.tgt(11, 1))),
  'claimed:12:9000', 'a search that fits under the cycle cap is claimed');
select is(pg_temp.mk(pg_temp.cyc(11), pg_temp.srch(pg_temp.cyc(11), pg_temp.tgt(11, 1))),
  'dispatched', 'and dispatched');
select is(pg_temp.sc(pg_temp.cyc(11), pg_temp.srch(pg_temp.cyc(11), pg_temp.tgt(11, 2))),
  'cycle_cap_reached:-:-', 'the next does not fit once the first holds its reserve');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(11), pg_temp.tgt(11, 2))),
  'not_sent:cycle_cap_reached:0:-:0', 'the refused search is on record and costs nothing');

select pg_temp.claimed_cycle(12);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 74990000 where id = %L$q$, pg_temp.cyc(12)));
set local role provena_worker;
select is(pg_temp.mk(pg_temp.cyc(12), pg_temp.srch(pg_temp.cyc(12), pg_temp.tgt(12, 1))),
  'dispatched', 'the dispatch door admits a search that fits under the cycle cap');
select is(pg_temp.mk(pg_temp.cyc(12), pg_temp.srch(pg_temp.cyc(12), pg_temp.tgt(12, 2))),
  'cycle_cap_reached', 'and refuses the next once the first holds its reserve');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(12), pg_temp.tgt(12, 2))),
  'not_sent:cycle_cap_reached:0:-:0', 'the dispatch refusal is on record');

-- A cap is passed only when spend, reserves and the new reserve exceed it.
select pg_temp.claimed_cycle(13);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 74991000 where id = %L$q$, pg_temp.cyc(13)));
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(13), pg_temp.srch(pg_temp.cyc(13), pg_temp.tgt(13, 1))),
  'claimed:12:9000', 'a search whose reserve brings the cycle exactly to its cap is claimed');
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 74991001 where id = %L$q$, pg_temp.cyc(13)));
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(13), pg_temp.srch(pg_temp.cyc(13), pg_temp.tgt(13, 1))),
  'cycle_cap_reached:-:-', 'one micro-dollar over the cap is refused');
reset role;

-- The monthly cap: the Role's own, or the policy's, counting this UTC month only.
select pg_temp.claimed_cycle(14);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 15000 where role_id = %L$q$, pg_temp.tid(1400)));
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(14), pg_temp.srch(pg_temp.cyc(14), pg_temp.tgt(14, 1))),
  'claimed:12:9000', 'a search that fits under the Role''s own cap is claimed');
select is(pg_temp.mk(pg_temp.cyc(14), pg_temp.srch(pg_temp.cyc(14), pg_temp.tgt(14, 1))),
  'dispatched', 'and dispatched');
select is(pg_temp.sc(pg_temp.cyc(14), pg_temp.srch(pg_temp.cyc(14), pg_temp.tgt(14, 2))),
  'monthly_cap_reached:-:-', 'the next does not fit once the first holds its reserve');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(14), pg_temp.tgt(14, 2))),
  'not_sent:monthly_cap_reached:0:-:0', 'the monthly refusal is on record');

select pg_temp.claimed_cycle(15);
select pg_temp.claimed_cycle(16);
select pg_temp.claimed_cycle(17);
select pg_temp.claimed_cycle(18);
select pg_temp.claimed_cycle(19);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 15000 where role_id in (%L, %L)$q$, pg_temp.tid(1500),
  pg_temp.tid(1600)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set monthly_cap_micro_usd = 600000000 where role_id = %L$q$, pg_temp.tid(1800)));
set local role provena_migrator;
select pg_temp.seed_cycle(15, 50, 9000, pg_catalog.now());
select pg_temp.seed_cycle(16, 50, 9000, pg_catalog.timezone('UTC', pg_catalog.date_trunc('month',
  pg_catalog.timezone('UTC', pg_catalog.now()))) - interval '1 second');
select pg_temp.seed_cycle(17, 50, 499995000, pg_catalog.now());
select pg_temp.seed_cycle(18, 50, 499995000, pg_catalog.now());
select pg_temp.seed_cycle(19, 50, 499990000, pg_catalog.now());
reset role;
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(15), pg_temp.srch(pg_temp.cyc(15), pg_temp.tgt(15, 1))),
  'monthly_cap_reached:-:-', 'an earlier cycle of this month counts against the cap');
select is(pg_temp.sc(pg_temp.cyc(16), pg_temp.srch(pg_temp.cyc(16), pg_temp.tgt(16, 1))),
  'claimed:12:9000', 'a cycle of last month does not');
select is(pg_temp.sc(pg_temp.cyc(17), pg_temp.srch(pg_temp.cyc(17), pg_temp.tgt(17, 1))),
  'monthly_cap_reached:-:-', 'the policy''s monthly cap holds a Role with no cap of its own');
select is(pg_temp.sc(pg_temp.cyc(18), pg_temp.srch(pg_temp.cyc(18), pg_temp.tgt(18, 1))),
  'claimed:12:9000', 'a Role''s own higher cap is honoured');
select is(pg_temp.sc(pg_temp.cyc(19), pg_temp.srch(pg_temp.cyc(19), pg_temp.tgt(19, 1))),
  'claimed:12:9000', 'a search that brings the Role exactly to the policy cap is claimed');
reset role;

-- A normal sourcing search active on the Role makes the engine wait and writes nothing.
select pg_temp.claimed_cycle(20);
-- A Role with a strategy and a normal search run, so the one-active-search rule applies.
create function pg_temp.mk_run(p_role integer, p_base integer) returns void
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
  values (pg_temp.tid(p_base + 1), pg_temp.tid(p_role * 100), 'Search strategy',
    pg_temp.tid(p_base + 2), pg_temp.tid(p_base + 2));
  insert into app.strategy_versions (id, strategy_id, version_number, source,
    role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
    change_reason, created_by_member_id) values (pg_temp.tid(p_base + 2),
    pg_temp.tid(p_base + 1), 1, 'human_edit',
    (select brain.latest_approved_version_id from app.role_brains as brain
      where brain.role_id = pg_temp.tid(p_role * 100)),
    '{"filters":[],"ranking":[],"sort":"stable"}', 'No filters', 'No ranking criteria',
    'PRO-634 synthetic', pg_temp.tid(11));
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id) values
    (pg_temp.tid(p_base + 3), 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
     pg_temp.tid(p_base + 4), 'pending', 1, 'search-wait-job-' || p_base::text, '{}'::jsonb,
     pg_catalog.gen_random_uuid());
  insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
    strategy_version_id, role_brain_version_id, requested_batch_size, status,
    requested_by_member_id, job_run_id, correlation_id, cost_cap_micro_usd,
    query_variant_cap) values (pg_temp.tid(p_base + 4), pg_temp.tid(p_role * 100),
    pg_temp.tid(p_base + 1), 1, 'exa_search', pg_temp.tid(p_base + 2),
    (select brain.latest_approved_version_id from app.role_brains as brain
      where brain.role_id = pg_temp.tid(p_role * 100)),
    100, 'queued', pg_temp.tid(11), pg_temp.tid(p_base + 3), pg_catalog.gen_random_uuid(),
    1000000, 5);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.mk_run(integer, integer) to public;
select pg_temp.mk_run(20, 2000);

create function pg_temp.probe_run(p_run uuid, p_source text, p_status text) returns void
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  update app.sourcing_runs set source = p_source::app.run_source,
    status = p_status::app.run_status,
    completed_at = case when p_status in ('completed', 'cancelled')
      then pg_catalog.now() end
  where id = p_run;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.probe_run(uuid, text, text) to public;
create function pg_temp.waits(p_source text, p_status text) returns text
language plpgsql as $function$
begin
  perform pg_temp.probe_run(pg_temp.tid(2004), p_source, p_status);
  return pg_temp.sc(pg_temp.cyc(20), pg_temp.srch(pg_temp.cyc(20), pg_temp.tgt(20, 1)))
    || '/' || pg_temp.mk(pg_temp.cyc(20), pg_temp.srch(pg_temp.cyc(20), pg_temp.tgt(20, 2)));
end
$function$;
grant execute on function pg_temp.waits(text, text) to public;
set local role provena_worker;
select is((select pg_catalog.string_agg(pg_temp.waits(probe.source, probe.status), ',' order by probe.position)
  from (values (1, 'crust_search', 'queued'), (2, 'crust_search', 'running'),
    (3, 'crust_search', 'evaluating'), (4, 'crust_search', 'partially_completed'),
    (5, 'exa_search', 'queued'), (6, 'exa_search', 'running'),
    (7, 'exa_search', 'evaluating'), (8, 'exa_search', 'partially_completed'))
    as probe(position, source, status)),
  'waiting:-:-/waiting,waiting:-:-/waiting,waiting:-:-/waiting,waiting:-:-/waiting,waiting:-:-/waiting,waiting:-:-/waiting,waiting:-:-/waiting,waiting:-:-/waiting',
  'every active status of a Crust or Exa search makes the claim and the dispatch wait');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(20), pg_temp.tgt(20, 1))) || '/'
    || pg_temp.sstate(pg_temp.srch(pg_temp.cyc(20), pg_temp.tgt(20, 2))),
  'planned:-:0:-:0/planned:-:0:-:0', 'waiting writes nothing: both searches are still planned');
set local role provena_worker;
select is((select pg_catalog.string_agg(pg_temp.waits(probe.source, probe.status), ',' order by probe.position)
  from (values (1, 'crust_search', 'completed'), (2, 'exa_search', 'cancelled'))
    as probe(position, source, status)),
  'claimed:12:9000/dispatched,claimed:12:9000/already_settled',
  'a completed or cancelled search does not block, and a dispatched search is not dispatched twice');
reset role;
select ok(not pg_temp.q($$select private.is_search_run_source('candidate_csv')::text$$)::boolean,
  'a candidate import is not a search run');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(20), pg_temp.tgt(20, 2))),
  'dispatched:-:0:-:0', 'the dispatched search is on record');

-- A cap reached while a normal search is active wins over waiting.
select pg_temp.claimed_cycle(21);
select pg_temp.mk_run(21, 2100);
select pg_temp.probe_run(pg_temp.tid(2104), 'exa_search', 'running');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 74999000 where id = %L$q$, pg_temp.cyc(21)));
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(21), pg_temp.srch(pg_temp.cyc(21), pg_temp.tgt(21, 1))),
  'cycle_cap_reached:-:-', 'a spent cycle stops for its cap, not for the wait');
reset role;

-- ---------------------------------------------------------------------------
-- The dispatch door
-- ---------------------------------------------------------------------------

select pg_temp.claimed_cycle(22);
set local role provena_worker;
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)),
    'Staff Engineer at Pay 22', 10), 'invalid_request',
  'a result count other than the cycle''s is invalid');
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)), '', 12),
  'invalid_request', 'an empty query is invalid');
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)),
    'a' || pg_catalog.chr(10) || 'b', 12), 'invalid_request', 'a query with a line break is invalid');
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)),
    pg_catalog.repeat('a', 501), 12), 'invalid_request', 'a query of 501 characters is invalid');
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)),
    'Staff Engineer at Pay 22', 0), 'invalid_request', 'no results is invalid');
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)),
    'Staff Engineer at Pay 22', 101), 'invalid_request', 'more than 100 results is invalid');
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)),
    'Staff Engineer at Pay 22', 12, pg_catalog.gen_random_uuid()), 'stale',
  'another claimant''s token is stale');
select is(pg_temp.mk(pg_temp.cyc(22), pg_catalog.gen_random_uuid()), 'not_found',
  'a search of no cycle is not found');
select is((select marked.outcome from private.mark_autonomous_sourcing_search_dispatched(
    pg_temp.cyc(22), pg_temp.tok(pg_temp.cyc(22)),
    pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)), null, 12) as marked),
  'invalid_request', 'a missing query is invalid');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1))), 'planned:-:0:-:0',
  'no refusal wrote anything');
set local role provena_worker;
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)),
    'Staff Engineer or Engineering Manager at Pay 22 in London', 12), 'dispatched',
  'the search is marked dispatched');
select is(pg_temp.mk(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1))),
  'already_settled', 'a dispatched search is never dispatched again');
select is(pg_temp.sc(pg_temp.cyc(22), pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1))),
  'already_settled:-:-', 'nor claimed again');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1))),
  'dispatched:-:0:-:0', 'the search is dispatched');
select is(pg_temp.q(pg_catalog.format($q$select search_row.query_text || ':' || search_row.num_results::text
    || ':' || (search_row.dispatched_at = pg_catalog.now())::text
  from app.autonomous_sourcing_searches as search_row where search_row.id = %L$q$,
  pg_temp.srch(pg_temp.cyc(22), pg_temp.tgt(22, 1)))),
  'Staff Engineer or Engineering Manager at Pay 22 in London:12:true',
  'the query, the result count and the time are on record');
select is(pg_temp.q(pg_catalog.format($q$select (job_row.lease_expires_at
    = pg_catalog.now() + interval '660 seconds')::text
  from app.job_runs as job_row join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.job_run_id = job_row.id where cycle_row.id = %L$q$, pg_temp.cyc(22))),
  'true', 'the dispatch renews the lease to a full one');

-- The switch and the Role at the dispatch door.
select pg_temp.claimed_cycle(23);
select pg_temp.claimed_cycle(24);
select pg_temp.claimed_cycle(62);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings
  set enabled = false where role_id = %L$q$, pg_temp.tid(2300)));
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived',
  archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(2400)));
set local role provena_worker;
select is(pg_temp.mk(pg_temp.cyc(23), pg_temp.srch(pg_temp.cyc(23), pg_temp.tgt(23, 1))),
  'not_enabled', 'a Role switched off after the claim is refused at dispatch');
select is(pg_temp.mk(pg_temp.cyc(24), pg_temp.srch(pg_temp.cyc(24), pg_temp.tgt(24, 1))),
  'role_inactive', 'a Role archived after the claim is refused at dispatch');
select is(pg_temp.mk(pg_temp.cyc(62), pg_temp.srch(pg_temp.cyc(62), pg_temp.tgt(62, 1))),
  'dispatched', 'a Role of another active Company dispatches');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(23), pg_temp.tgt(23, 1))),
  'not_sent:not_enabled:0:-:0', 'the refusal at dispatch is on record');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(24), pg_temp.tgt(24, 1))),
  'not_sent:role_inactive:0:-:0', 'so is the refusal for an inactive Role');

-- ---------------------------------------------------------------------------
-- Persist: the people of one dispatched search, and what is dropped before storage.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select private.ensure_global_provider_connection_id('exa') as exa_connection_id \gset
reset role;

create function pg_temp.exa_row(p_rank integer, p_person text, p_url text, p_name text)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'providerRank', p_rank, 'providerPersonId', p_person, 'linkedinUrl', p_url,
    'firstName', null, 'lastName', null, 'fullName', p_name, 'headline', null,
    'currentTitle', null, 'currentCompanyName', null, 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', p_name),
    'contentChecksum', 'c' || pg_catalog.lpad(p_rank::text, 63, '0'))
$function$;
grant execute on function pg_temp.exa_row(integer, text, text, text) to public;

create function pg_temp.zero_filters() returns jsonb language sql as $function$
  select '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0}'::jsonb
$function$;
grant execute on function pg_temp.zero_filters() to public;

-- The door's answer as outcome:persisted:suppressed:pipeline:duplicate:conflict:redacted.
create function pg_temp.pr(p_cycle uuid, p_search uuid, p_rows jsonb, p_cost bigint default null,
  p_reported boolean default false, p_returned integer default null,
  p_filters jsonb default pg_temp.zero_filters(), p_connection uuid default null,
  p_token uuid default null) returns text language sql as $function$
  select coalesce(persisted.outcome, '-') || ':' || coalesce(persisted.persisted_count::text, '-')
    || ':' || coalesce(persisted.suppressed_count::text, '-') || ':'
    || coalesce(persisted.pipeline_count::text, '-') || ':'
    || coalesce(persisted.duplicate_count::text, '-') || ':'
    || coalesce(persisted.identity_conflict_count::text, '-') || ':'
    || coalesce(persisted.redacted_profile_count::text, '-')
  from private.persist_autonomous_sourcing_results(p_cycle,
    coalesce(p_token, pg_temp.tok(p_cycle)), p_search,
    coalesce(p_connection, pg_temp.q('select private.ensure_global_provider_connection_id($$exa$$)::text')::uuid),
    p_rows, p_cost, p_reported, coalesce(p_returned, pg_catalog.jsonb_array_length(p_rows)),
    p_filters) as persisted
$function$;
grant execute on function pg_temp.pr(uuid, uuid, jsonb, bigint, boolean, integer, jsonb, uuid, uuid) to public;

-- A cycle whose first search is dispatched, with the search's id.
create function pg_temp.dsp(p_role integer) returns uuid language plpgsql as $function$
declare caller text := current_user; opened uuid;
begin
  opened := pg_temp.claimed_cycle(p_role);
  set local role provena_worker;
  perform pg_temp.mk(opened, pg_temp.srch(opened, pg_temp.tgt(p_role, 1)));
  execute pg_catalog.format('set local role %I', caller);
  return opened;
end
$function$;
create function pg_temp.s1(p_role integer) returns uuid language sql as $function$
  select pg_temp.srch(pg_temp.cyc(p_role), pg_temp.tgt(p_role, 1))
$function$;
grant execute on function pg_temp.dsp(integer), pg_temp.s1(integer) to public;

create function pg_temp.seed_person(p_person uuid, p_name text, p_provider_id text, p_url text)
returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.people (id, full_name) values (%L, %L);
    insert into app.person_identifiers (person_id, kind, provider_connection_id, raw_value,
      normalized_value, is_primary, first_seen_at, last_seen_at) values
      (%L, 'provider_person_id', (select id from app.provider_connections
         where provider = 'exa' and scope_type = 'global'), %L, %L, true, pg_catalog.now(), pg_catalog.now()),
      (%L, 'linkedin_url', null, %L, %L, true, pg_catalog.now(), pg_catalog.now())$q$,
    p_person, p_name, p_person, p_provider_id, p_provider_id, p_person, p_url, p_url));
end
$function$;
grant execute on function pg_temp.seed_person(uuid, text, text, text) to public;

-- Fixtures for the suppression matrix, the same cases the Exa persist door is held to.
select pg_temp.seed_person(pg_temp.tid(9101), 'Known Early', 'exa-early', 'https://www.linkedin.com/in/known-early');
select pg_temp.seed_person(pg_temp.tid(9102), 'Known Suppressed', 'exa-s1', 'https://www.linkedin.com/in/known-suppressed');
select pg_temp.seed_person(pg_temp.tid(9103), 'Known Email', 'exa-s2', 'https://www.linkedin.com/in/known-email');
select pg_temp.seed_person(pg_temp.tid(9104), 'Known Two Urls', 'exa-s3', 'https://www.linkedin.com/in/multi-one');
select pg_temp.seed_person(pg_temp.tid(9105), 'Provider Only', 'exa-s4', 'https://www.linkedin.com/in/s4-old');
select pg_temp.seed_person(pg_temp.tid(9106), 'Known Clear', 'exa-k1', 'https://www.linkedin.com/in/known-clear');
select pg_temp.x(pg_catalog.format($q$
  insert into app.person_identifiers (person_id, kind, provider_connection_id, raw_value,
    normalized_value, is_primary, first_seen_at, last_seen_at) values
    (%L, 'linkedin_url', null, 'https://www.linkedin.com/in/Multi-Two/',
     'https://www.linkedin.com/in/multi-two', false, pg_catalog.now(), pg_catalog.now());
  insert into app.contact_methods (person_id, classification, value, normalized_value,
    first_seen_at, last_seen_at) values (%L, 'personal', 'Known.Email+tag@Example.test',
    'known.email+tag@example.test', pg_catalog.now(), pg_catalog.now());
  insert into app.company_suppressions (id, company_id, person_id, reason, source_type,
    is_active, created_by_actor_kind, created_by_member_id) values
    (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L),
    (%L, %L, null, 'client_dnc', 'cpl_manual', true, 'member', %L),
    (%L, %L, null, 'client_dnc', 'cpl_manual', true, 'member', %L),
    (%L, %L, null, 'client_dnc', 'cpl_manual', true, 'member', %L),
    (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L),
    (%L, %L, null, 'client_dnc', 'cpl_manual', true, 'member', %L);
  insert into app.company_suppressions (id, company_id, person_id, reason, source_type,
    is_active, created_by_actor_kind, created_by_member_id, revoked_at, revoked_by_member_id)
    values (%L, %L, %L, 'client_dnc', 'cpl_manual', false, 'member', %L, pg_catalog.now(), %L),
      (%L, %L, null, 'client_dnc', 'cpl_manual', false, 'member', %L, pg_catalog.now(), %L);
  insert into app.company_suppression_identifiers (suppression_id, company_id, kind, raw_value,
    normalized_value) values
    (%L, %L, 'linkedin_url', 'https://www.linkedin.com/in/only-equal-after-normalization',
     'linkedin.com/in/only-equal-after-normalization'),
    (%L, %L, 'email', 'known.email@example.test', private.normalize_email('known.email@example.test')),
    (%L, %L, 'linkedin_url', 'https://www.linkedin.com/in/multi-two', 'linkedin.com/in/multi-two'),
    (%L, %L, 'linkedin_url', 'https://www.linkedin.com/in/other-company-only',
     'linkedin.com/in/other-company-only'),
    (%L, %L, 'linkedin_url', 'https://www.linkedin.com/in/revoked-url', 'linkedin.com/in/revoked-url')$q$,
  pg_temp.tid(9104), pg_temp.tid(9103),
  pg_temp.tid(9201), pg_temp.tid(21), pg_temp.tid(9102), pg_temp.tid(11),
  pg_temp.tid(9202), pg_temp.tid(21), pg_temp.tid(11),
  pg_temp.tid(9203), pg_temp.tid(21), pg_temp.tid(11),
  pg_temp.tid(9204), pg_temp.tid(21), pg_temp.tid(11),
  pg_temp.tid(9205), pg_temp.tid(21), pg_temp.tid(9105), pg_temp.tid(11),
  pg_temp.tid(9206), pg_temp.tid(22), pg_temp.tid(11),
  pg_temp.tid(9207), pg_temp.tid(21), pg_temp.tid(9106), pg_temp.tid(11), pg_temp.tid(11),
  pg_temp.tid(9208), pg_temp.tid(21), pg_temp.tid(11), pg_temp.tid(11),
  pg_temp.tid(9202), pg_temp.tid(21), pg_temp.tid(9203), pg_temp.tid(21),
  pg_temp.tid(9204), pg_temp.tid(21), pg_temp.tid(9206), pg_temp.tid(22),
  pg_temp.tid(9208), pg_temp.tid(21)));

-- The main chunk: twelve rows, six of them suppressed.
select pg_temp.dsp(30);
create temporary table chunk_rows (provider_rank integer primary key, provider_id text,
  url text, full_name text) on commit drop;
insert into chunk_rows (provider_rank, provider_id, url, full_name) values
  (1, 'exa-n1', 'https://www.linkedin.com/in/new-clear', 'New Clear'),
  (2, 'exa-n2', 'HTTPS://WWW.LinkedIn.com/in/Only-Equal-After-Normalization/', 'Normalized Suppressed'),
  (3, 'exa-n3', 'https://linkedin.com/in/only-equal-after-normalization?trk=x', 'Normalized Again'),
  (4, 'exa-s1', 'https://www.linkedin.com/in/known-suppressed', 'Known Suppressed'),
  (5, 'exa-s2', 'https://www.linkedin.com/in/KNOWN-EMAIL/', 'Known Email'),
  (6, 'exa-s3', 'https://www.linkedin.com/in/multi-one', 'Known Two Urls'),
  (7, 'exa-s4', 'https://www.linkedin.com/in/s4-new', 'Provider Only'),
  (8, 'exa-k1', 'https://www.linkedin.com/in/known-clear', 'Known Clear'),
  (9, 'exa-n4', 'https://www.linkedin.com/in/revoked-url', 'Revoked Url'),
  (10, 'exa-n5', 'https://www.linkedin.com/in/other-company-only', 'Other Company Only'),
  (11, 'exa-n6', 'https://www.linkedin.com/in/same-twice', 'Same Twice'),
  (12, 'exa-n7', 'https://www.linkedin.com/in/Same-Twice/', 'Same Twice Again');
grant select on chunk_rows to public;
create temporary table persist_baseline on commit drop as select
  pg_temp.q('select pg_catalog.count(*)::text from app.people')::bigint as people_count,
  pg_temp.q('select pg_catalog.count(*)::text from app.person_profile_snapshots')::bigint as snapshot_count;
grant select on persist_baseline to public;

set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(30), pg_temp.s1(30),
    (select pg_catalog.jsonb_agg(pg_temp.exa_row(chunk.provider_rank, chunk.provider_id,
      chunk.url, chunk.full_name) order by chunk.provider_rank) from chunk_rows as chunk),
    5000, true, 12),
  'persisted:5:6:0:1:0:0',
  'the chunk stores the unsuppressed rows, counts the six suppressed ones and the repeat of one person');
reset role;
select is(pg_temp.sstate(pg_temp.s1(30)), 'persisted:-:5000:true:5', 'the search is persisted with its reported cost');
select is(pg_temp.cstate(pg_temp.cyc(30)), 'searching:-:5000:1:5', 'the cycle carries the cost, the search and the people');
select is(pg_temp.q(pg_catalog.format($q$select search_row.returned_count::text || ':'
    || (search_row.drop_counts_json ->> 'suppressed') || ':' || (search_row.drop_counts_json ->> 'duplicate')
  from app.autonomous_sourcing_searches as search_row where search_row.id = %L$q$, pg_temp.s1(30))),
  '12:6:1', 'the search keeps the returned count and the drop counts');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(person_row.full_name, ',' order by person_row.full_name)
  from app.autonomous_sourcing_results as result_row join app.people as person_row
    on person_row.id = result_row.person_id where result_row.search_id = %L$q$, pg_temp.s1(30))),
  'Known Clear,New Clear,Other Company Only,Revoked Url,Same Twice',
  'only the unsuppressed rows have a result');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_results as result_row
  where result_row.search_id = %L and result_row.status = 'awaiting_judgement'
    and result_row.first_cycle_id = %L and result_row.profile_snapshot_id is not null$q$,
  pg_temp.s1(30), pg_temp.cyc(30))), '5', 'each result awaits judgement and points at its profile snapshot');
select is((select pg_temp.q('select pg_catalog.count(*)::text from app.people')::bigint - baseline.people_count
    from persist_baseline as baseline), 4::bigint,
  'only the four new people were created, and no suppressed row created one');
select is(pg_temp.q($q$select ((select pg_catalog.count(*) from app.person_profile_snapshots
      where person_id in (select id from app.people where full_name in ('Known Suppressed',
        'Known Email', 'Known Two Urls', 'Provider Only', 'Normalized Suppressed', 'Normalized Again',
        'Same Twice Again')))
    + (select pg_catalog.count(*) from app.person_identifiers
      where normalized_value in ('exa-n2', 'exa-n3', 'https://www.linkedin.com/in/s4-new')))::text$q$),
  '0', 'a suppressed row writes no person, snapshot or identifier and a known suppressed person gains nothing');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.person_profile_snapshots as snapshot_row
  where snapshot_row.evidence_scope = 'exa_search' and snapshot_row.provider = 'exa'
    and snapshot_row.profile_schema_version = 5
    and snapshot_row.person_id in (select person_id from app.autonomous_sourcing_results)$q$), '5',
  'each stored profile is an Exa search profile of schema 5');

-- A person reached through an identifier another transaction committed after the pass.
select pg_temp.seed_person(pg_temp.tid(9107), 'Late Identifier', 'exa-late', 'https://www.linkedin.com/in/late-old');
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (id, company_id,
  person_id, reason, source_type, is_active, created_by_actor_kind, created_by_member_id)
  values (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L)$q$,
  pg_temp.tid(9209), pg_temp.tid(21), pg_temp.tid(9107), pg_temp.tid(11)));
create function pg_temp.late_identifier() returns trigger language plpgsql as $function$
begin
  if new.kind = 'linkedin_url' and new.normalized_value = 'https://www.linkedin.com/in/trigger-url' then
    insert into app.person_identifiers (person_id, kind, provider_connection_id, raw_value,
      normalized_value, is_primary, first_seen_at, last_seen_at) values (pg_temp.tid(9107),
      'linkedin_url', null, 'https://www.linkedin.com/in/late-new',
      'https://www.linkedin.com/in/late-new', false, pg_catalog.now(), pg_catalog.now());
  end if;
  return new;
end
$function$;
select pg_temp.dsp(31);
select pg_temp.x($q$create trigger late_identifier after insert on app.person_identifiers
  for each row execute function pg_temp.late_identifier()$q$);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(31), pg_temp.s1(31), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(400, 'exa-trigger', 'https://www.linkedin.com/in/trigger-url', 'Trigger Row'),
    pg_temp.exa_row(401, 'exa-late-second', 'https://www.linkedin.com/in/late-new', 'Late Second'))),
  'persisted:1:1:0:0:0:0',
  'a person reached through an identifier committed after the pass is evaluated inline and dropped');
reset role;
select pg_temp.x('drop trigger late_identifier on app.person_identifiers');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.person_profile_snapshots
    where person_id = %L)::text || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_results
    where person_id = %L)::text$q$, pg_temp.tid(9107), pg_temp.tid(9107))), '0:0',
  'the person reached late gains no snapshot and no result');

-- An unreadable URL stops the whole search from storing anything.
select pg_temp.dsp(32);
create temporary table unreadable_baseline on commit drop as select
  pg_temp.q('select pg_catalog.count(*)::text from app.people')::bigint as people_count,
  pg_temp.q('select pg_catalog.count(*)::text from app.autonomous_sourcing_results')::bigint as result_count;
grant select on unreadable_baseline to public;
set local role provena_worker;
select throws_ok(pg_catalog.format($q$select * from private.persist_autonomous_sourcing_results(
    %L, %L, %L, %L, %L::jsonb, null, false, 2, %L::jsonb)$q$, pg_temp.cyc(32),
    pg_temp.tok(pg_temp.cyc(32)), pg_temp.s1(32), :'exa_connection_id',
    pg_catalog.jsonb_build_array(pg_temp.exa_row(1, 'exa-ok', 'https://www.linkedin.com/in/fine-one', 'Fine One'),
      pg_temp.exa_row(2, 'exa-bad', 'https://example.com/in/not-linkedin', 'Not Linkedin'))::text,
    pg_temp.zero_filters()::text), '22023', null, 'an unreadable URL is refused');
reset role;
select is((select pg_temp.q('select pg_catalog.count(*)::text from app.people')::bigint - baseline.people_count
    + pg_temp.q('select pg_catalog.count(*)::text from app.autonomous_sourcing_results')::bigint - baseline.result_count
  from unreadable_baseline as baseline), 0::bigint, 'an unreadable URL stores nothing, not even the rows before it');
select is(pg_temp.sstate(pg_temp.s1(32)), 'dispatched:-:0:-:0', 'and the search is still dispatched');

-- Rows missing a required field, or from the wrong profile schema, store nothing.
select pg_temp.dsp(33);
set local role provena_worker;
select throws_ok(pg_catalog.format($q$select * from private.persist_autonomous_sourcing_results(
    %L, %L, %L, %L, %L::jsonb, null, false, 1, %L::jsonb)$q$, pg_temp.cyc(33),
    pg_temp.tok(pg_temp.cyc(33)), pg_temp.s1(33), :'exa_connection_id',
    pg_catalog.jsonb_build_array(pg_temp.exa_row(1, 'exa-v4', 'https://www.linkedin.com/in/v-four', 'V Four')
      || '{"profileJson":{"schemaVersion":4}}'::jsonb)::text, pg_temp.zero_filters()::text),
  '22023', null, 'a profile of another schema version is refused');
select throws_ok(pg_catalog.format($q$select * from private.persist_autonomous_sourcing_results(
    %L, %L, %L, %L, %L::jsonb, null, false, 1, %L::jsonb)$q$, pg_temp.cyc(33),
    pg_temp.tok(pg_temp.cyc(33)), pg_temp.s1(33), :'exa_connection_id',
    pg_catalog.jsonb_build_array(pg_temp.exa_row(1, null, 'https://www.linkedin.com/in/no-id', 'No Id'))::text,
    pg_temp.zero_filters()::text), '22023', null, 'a row with no provider person id is refused');
reset role;

-- Somebody already in the Role's pipeline, or found by an earlier cycle, is not stored again.
select pg_temp.seed_person(pg_temp.tid(9110), 'In Pipeline', 'exa-pipe', 'https://www.linkedin.com/in/in-pipeline');
select pg_temp.seed_person(pg_temp.tid(9111), 'Found Before', 'exa-before', 'https://www.linkedin.com/in/found-before');
select pg_temp.x(pg_catalog.format($q$
  insert into app.candidacies (id, role_id, person_id, current_state_event_id, surfaced_at)
  values (%L, %L, %L, %L, pg_catalog.now());
  insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id, company_id,
    to_state, actor_kind, source_type, occurred_at)
  values (%L, %L, 1, %L, %L, 'surfaced', 'system', 'pgtap-search', pg_catalog.now())$q$,
  pg_temp.tid(9301), pg_temp.tid(3400), pg_temp.tid(9110), pg_temp.tid(9302),
  pg_temp.tid(9302), pg_temp.tid(9301), pg_temp.tid(3400), pg_temp.tid(21)));
select pg_temp.dsp(34);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(34), pg_temp.s1(34), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-pipe', 'https://www.linkedin.com/in/in-pipeline', 'In Pipeline'),
    pg_temp.exa_row(2, 'exa-before', 'https://www.linkedin.com/in/found-before', 'Found Before'),
    pg_temp.exa_row(3, 'exa-fresh', 'https://www.linkedin.com/in/fresh-one', 'Fresh One'))),
  'persisted:2:0:1:0:0:0', 'a person with a candidacy is counted as pipeline and never stored');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.person_profile_snapshots
    where person_id = %L)::text || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_results
    where person_id = %L)::text$q$, pg_temp.tid(9110), pg_temp.tid(9110))), '0:0',
  'nothing is written for the person already in the pipeline, not even a snapshot');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'completed',
  completed_at = pg_catalog.now() where id = %L$q$, pg_temp.cyc(34)));
select pg_temp.dsp(34);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(34), pg_temp.s1(34), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-pipe', 'https://www.linkedin.com/in/in-pipeline', 'In Pipeline'),
    pg_temp.exa_row(2, 'exa-before', 'https://www.linkedin.com/in/found-before', 'Found Before'),
    pg_temp.exa_row(3, 'exa-fresh', 'https://www.linkedin.com/in/fresh-one', 'Fresh One'),
    pg_temp.exa_row(4, 'exa-fresh-2', 'https://www.linkedin.com/in/fresh-two', 'Fresh Two'))),
  'persisted:1:0:1:2:0:0',
  'a later cycle drops the pipeline person and both people an earlier search of the Role found');
reset role;

-- A provider id and a URL that belong to two different people are skipped.
select pg_temp.seed_person(pg_temp.tid(9120), 'Conflict A', 'exa-ic-a', 'https://www.linkedin.com/in/ic-a');
select pg_temp.seed_person(pg_temp.tid(9121), 'Conflict B', 'exa-ic-b', 'https://www.linkedin.com/in/ic-b');
select pg_temp.dsp(35);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(35), pg_temp.s1(35), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-ic-a', 'https://www.linkedin.com/in/ic-b', 'Conflict Row'))),
  'persisted:0:0:0:0:1:0', 'an identity conflict is skipped and counted');
reset role;

-- A profile redacted before it was found again is never stored as a result.
select pg_temp.dsp(36);
select pg_temp.dsp(37);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(36), pg_temp.s1(36), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-red', 'https://www.linkedin.com/in/red-one', 'Red One'),
    pg_temp.exa_row(2, 'exa-keep', 'https://www.linkedin.com/in/keep-one', 'Keep One'))),
  'persisted:2:0:0:0:0:0', 'the first search stores both profiles');
reset role;
select pg_temp.x($q$update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_catalog.now() where external_profile_id = 'exa-red'$q$);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(37), pg_temp.s1(37), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-red', 'https://www.linkedin.com/in/red-one', 'Red One'),
    pg_temp.exa_row(2, 'exa-keep', 'https://www.linkedin.com/in/keep-one', 'Keep One'))),
  'persisted:1:0:0:0:0:1', 'an identical profile that was redacted is counted and gets no result');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_results
  as result_row where result_row.role_id = %L$q$, pg_temp.tid(3700))), '1',
  'the redacted profile has no result for the second Role');

-- Counts, zero rows and the connection.
select pg_temp.dsp(38);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(38), pg_temp.s1(38), '[]'::jsonb, null, false, 0),
  'persisted:0:0:0:0:0:0', 'a search that returned nobody settles persisted with zero');
reset role;
select is(pg_temp.sstate(pg_temp.s1(38)), 'persisted:-:9000:false:0',
  'a cost the provider did not report is charged the reserve');
select is(pg_temp.cstate(pg_temp.cyc(38)), 'searching:-:9000:1:0', 'and the cycle carries it');

select pg_temp.dsp(39);
select pg_temp.dsp(40);
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), (select pg_catalog.jsonb_agg(pg_temp.exa_row(
    n, 'exa-cap-' || n::text, 'https://www.linkedin.com/in/cap-' || n::text, 'Cap ' || n::text))
  from pg_catalog.generate_series(1, 13) as rows(n)), null, false, 13),
  'invalid_request:-:-:-:-:-:-', 'more rows than the search asked for are invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, -1, true, 0), 'invalid_request:-:-:-:-:-:-', 'a negative cost is invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, 1000000001, true, 0), 'invalid_request:-:-:-:-:-:-', 'a cost over a thousand dollars is invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, null, true, 0), 'invalid_request:-:-:-:-:-:-', 'a reported cost with no amount is invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-r1', 'https://www.linkedin.com/in/r-one', 'R One')), null, false, 0),
  'invalid_request:-:-:-:-:-:-', 'fewer returned results than stored rows is invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, null, false, 0,
    '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0}'::jsonb),
  'invalid_request:-:-:-:-:-:-', 'filter counts missing a key are invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, null, false, 0,
    '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0}'::jsonb),
  'invalid_request:-:-:-:-:-:-', 'filter counts with the door''s own keys are invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, null, false, 0,
    '{"quarantined":-1,"employer":0,"title":0,"location":0,"experience":0,"tenure":0}'::jsonb),
  'invalid_request:-:-:-:-:-:-', 'a negative filter count is invalid');
select is((select persisted.outcome from private.persist_autonomous_sourcing_results(
    pg_temp.cyc(39), pg_temp.tok(pg_temp.cyc(39)), pg_temp.s1(39), :'exa_connection_id'::uuid,
    '{}'::jsonb, null, false, 0, pg_temp.zero_filters()) as persisted),
  'invalid_request', 'rows that are not an array are invalid');
select is(pg_temp.pr(pg_temp.cyc(39), pg_catalog.gen_random_uuid(), '[]'::jsonb, null, false, 0), 'not_found:-:-:-:-:-:-', 'a search of no cycle is not found');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, null, false, 0, pg_temp.zero_filters(), null,
  pg_catalog.gen_random_uuid()), 'stale:-:-:-:-:-:-', 'another claimant''s token is stale');
select is(pg_temp.pr(pg_temp.cyc(39), pg_temp.s1(39), '[]'::jsonb, null, false, 0, pg_temp.zero_filters(),
  pg_catalog.gen_random_uuid()), 'connection_unavailable:-:-:-:-:-:-', 'an unknown connection is unavailable');
reset role;
select is(pg_temp.sstate(pg_temp.s1(39)), 'dispatched:-:0:-:0', 'no refusal wrote anything');
select pg_temp.lapse(pg_temp.cyc(40));
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(40), pg_temp.s1(40), '[]'::jsonb, null, false, 0), 'lease_expired:-:-:-:-:-:-', 'an expired lease is refused');
reset role;
select is(pg_temp.sstate(pg_temp.s1(40)), 'dispatched:-:0:-:0', 'and writes nothing');
create function pg_temp.revoked_connection_call(p_cycle uuid, p_search uuid, p_connection uuid)
returns text language plpgsql as $function$
declare result text;
begin
  begin
    set local role provena_migrator;
    update app.provider_connections set status = 'revoked', revoked_at = pg_catalog.now()
    where id = p_connection;
    set local role provena_worker;
    result := pg_temp.pr(p_cycle, p_search, '[]'::jsonb, null, false, 0, pg_temp.zero_filters(),
      p_connection);
    raise exception using errcode = 'PT999', message = 'undo';
  exception when sqlstate 'PT999' then null;
  end;
  return result;
end
$function$;
grant execute on function pg_temp.revoked_connection_call(uuid, uuid, uuid) to public;
select is(pg_temp.revoked_connection_call(pg_temp.cyc(39), pg_temp.s1(39), :'exa_connection_id'::uuid),
  'connection_unavailable:-:-:-:-:-:-', 'a revoked connection is unavailable');

-- A repeat answers with what the first stored and writes nothing.
set local role provena_worker;
select is(pg_temp.pr(pg_temp.cyc(38), pg_temp.s1(38), '[]'::jsonb, null, false, 0), 'replayed:0:0:0:0:0:0',
  'a persisted search replays');
select is(pg_temp.pr(pg_temp.cyc(34), pg_temp.s1(34), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-pipe', 'https://www.linkedin.com/in/in-pipeline', 'In Pipeline'),
    pg_temp.exa_row(2, 'exa-before', 'https://www.linkedin.com/in/found-before', 'Found Before'),
    pg_temp.exa_row(3, 'exa-fresh', 'https://www.linkedin.com/in/fresh-one', 'Fresh One'),
    pg_temp.exa_row(4, 'exa-fresh-2', 'https://www.linkedin.com/in/fresh-two', 'Fresh Two'))),
  'replayed:1:0:1:2:0:0', 'a replay returns the stored counts');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(38)), 'searching:-:9000:1:0', 'a replay charges nothing more');

-- The redaction job leaves a profile an autonomous result references.
select pg_temp.mk_run(41, 4100);
select pg_temp.x(pg_catalog.format($q$insert into app.sourcing_run_results (id, sourcing_run_id,
    role_id, strategy_version_id, person_id, candidacy_id, profile_snapshot_id, provider_rank,
    match_rank, match_score, signal_scores_json, band, is_net_new, eligibility, exclusion_reason,
    review_disposition, created_at)
  select pg_catalog.gen_random_uuid(), %L, %L, %L, snapshot_row.person_id, null, snapshot_row.id,
    row_number() over (order by snapshot_row.id), null, 0, '{"schemaVersion":1,"criteria":[]}'::jsonb,
    'hidden', false, 'filtered', 'checklist_hidden', 'not_reviewable', pg_catalog.now()
  from app.person_profile_snapshots as snapshot_row
  where snapshot_row.external_profile_id in ('exa-keep', 'exa-n1')$q$,
  pg_temp.tid(4104), pg_temp.tid(4100), pg_temp.tid(4102)));
select pg_temp.x($q$delete from app.autonomous_sourcing_results where person_id in (
  select person_id from app.person_profile_snapshots where external_profile_id = 'exa-n1')$q$);
set local role provena_worker;
select is((select redacted.redacted_count from private.redact_expired_filtered_profile_snapshots(
    100, pg_catalog.now() + interval '31 days') as redacted),
  1, 'thirty-one days on, only the profile no autonomous result references is redacted');
reset role;
select is(pg_temp.q($q$select (snapshot_row.profile_redacted_at is null)::text
  from app.person_profile_snapshots as snapshot_row where snapshot_row.external_profile_id = 'exa-keep'$q$),
  'true', 'a profile an autonomous result references is not redacted');
select is(pg_temp.q($q$select snapshot_row.profile_redacted_at is not null
  from app.person_profile_snapshots as snapshot_row where snapshot_row.external_profile_id = 'exa-n1'$q$)::boolean,
  true, 'the same kind of profile without the autonomous result is redacted');

-- ---------------------------------------------------------------------------
-- Settle: how a dispatched search ended when its people were not stored.
-- ---------------------------------------------------------------------------

select pg_temp.claimed_cycle(42);
set local role provena_worker;
select pg_temp.mk(pg_temp.cyc(42), pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)));
select pg_temp.mk(pg_temp.cyc(42), pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 2)));
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'persisted', 0, false, 'x'),
  'invalid_request', 'only failed, ambiguous and not_sent are settled here');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'failed', 0, false, 'search_interrupted'),
  'invalid_request', 'a failed search has a provider or storage reason');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'ambiguous', 0, false, 'provider_timeout'),
  'invalid_request', 'an ambiguous search is search_outcome_unknown');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'not_sent', 5, true, 'provider_rate_limited'),
  'invalid_request', 'a not-sent search costs nothing');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'failed', null, true, 'provider_unavailable'),
  'invalid_request', 'a reported cost has an amount');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'failed', 1000000001, true, 'provider_unavailable'),
  'invalid_request', 'a cost over a thousand dollars is invalid');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'failed', 0, false, null),
  'invalid_request', 'a reason is required');
select is(pg_temp.st(pg_catalog.gen_random_uuid(), 'failed', 0, false, 'provider_unavailable'),
  'not_found', 'an unknown search is not found');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'failed', 5000, true, 'provider_unavailable'),
  'settled', 'a failed search is settled');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 2)), 'ambiguous', null, false, 'search_outcome_unknown'),
  'settled', 'an ambiguous search is settled');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1)), 'failed', 7, true, 'provider_unavailable'),
  'unchanged', 'a settled search is not settled twice');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 1))),
  'failed:provider_unavailable:5000:true:0', 'a failed search is charged the cost the provider reported');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(42), pg_temp.tgt(42, 2))),
  'ambiguous:search_outcome_unknown:9000:false:0', 'an ambiguous search with no reported cost is charged the reserve');
select is(pg_temp.cstate(pg_temp.cyc(42)), 'searching:-:14000:2:0', 'the cycle carries both charges and counts both calls');

select pg_temp.claimed_cycle(43);
set local role provena_worker;
select pg_temp.mk(pg_temp.cyc(43), pg_temp.srch(pg_temp.cyc(43), pg_temp.tgt(43, 1)));
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(43), pg_temp.tgt(43, 2)), 'failed', 0, false, 'provider_unavailable'),
  'unchanged', 'a search that was never dispatched is not settled here');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(43), pg_temp.tgt(43, 1)), 'not_sent', null, false, 'provider_rate_limited'),
  'settled', 'a dispatched search the provider rate-limited is settled as not sent');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(43), pg_temp.tgt(43, 1))),
  'not_sent:provider_rate_limited:0:-:0', 'it costs nothing');
select is(pg_temp.cstate(pg_temp.cyc(43)), 'searching:-:0:0:0', 'and is not counted as a search');

-- Recovery: a lapsed lease settles the search in flight as interrupted, charged and never sent again.
select pg_temp.claimed_cycle(44);
set local role provena_worker;
select pg_temp.mk(pg_temp.cyc(44), pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1)));
select is(pg_temp.rel(pg_temp.cyc(44)), 'invalid_state', 'a claim with a search in flight cannot be released');
reset role;
select pg_temp.lapse(pg_temp.cyc(44));
set local role provena_worker;
select is(pg_temp.sclaim(pg_temp.cyc(44)), 'claimed:1',
  'a new claimant takes over and finds only the search that was never sent');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1))),
  'ambiguous:search_interrupted:9000:false:0', 'the interrupted search is uncertain and charged the reserve');
select is(pg_temp.cstate(pg_temp.cyc(44)), 'searching:-:9000:1:0', 'the cycle carries the reserve');
select is((select (stage.pending -> 0 ->> 'searchId')::uuid = pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 2))
  from pg_temp.stage_pending as stage where stage.cycle_id = pg_temp.cyc(44)), true,
  'the interrupted search never comes back as pending');
set local role provena_worker;
select is(pg_temp.sc(pg_temp.cyc(44), pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1))),
  'already_settled:-:-', 'it cannot be claimed again');
select is(pg_temp.mk(pg_temp.cyc(44), pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1))),
  'already_settled', 'nor dispatched again');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1)), 'ambiguous', 3000, true, 'search_outcome_unknown'),
  'late_cost_recorded', 'a cost the provider reports late replaces the reserve');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1)), 'ambiguous', 3000, true, 'search_outcome_unknown'),
  'unchanged', 'the same late cost twice changes nothing');
select is(pg_temp.st(pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1)), 'ambiguous', null, false, 'search_outcome_unknown'),
  'unchanged', 'an unreported late answer keeps the reserve');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(44), pg_temp.tgt(44, 1))),
  'ambiguous:search_interrupted:3000:true:0', 'the search keeps its reason and its reported cost');
select is(pg_temp.cstate(pg_temp.cyc(44)), 'searching:-:3000:1:0', 'and the cycle was adjusted by the difference');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycle_personas
  where cycle_id = %L and status = 'ready'$q$, pg_temp.cyc(44))), '2', 'recovery leaves the ready personas as they were');

-- The search a cap or a wait kept back is not charged by a takeover.
select pg_temp.claimed_cycle(45);
select pg_temp.lapse(pg_temp.cyc(45));
set local role provena_worker;
select is(pg_temp.sclaim(pg_temp.cyc(45)), 'claimed:2', 'a takeover with nothing in flight changes nothing');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(45)), 'searching:-:0:0:0', 'and charges nothing');

-- ---------------------------------------------------------------------------
-- The cycle doors: release, finalize, dead-letter and the lookup claim.
-- ---------------------------------------------------------------------------

create function pg_temp.jtok(p_cycle uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.claim_token::text from app.job_runs as job_row
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
    where cycle_row.id = %L$q$, p_cycle))::uuid
$function$;
grant execute on function pg_temp.jtok(uuid) to public;

-- Finalize refuses while a search is dispatched, then settles the plan.
select pg_temp.claimed_cycle(46);
set local role provena_worker;
select pg_temp.mk(pg_temp.cyc(46), pg_temp.srch(pg_temp.cyc(46), pg_temp.tgt(46, 1)));
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(
    pg_temp.cyc(46), pg_temp.tok(pg_temp.cyc(46)), null) as finalized),
  'invalid_state', 'a cycle with a search in flight is not finalized');
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(
    pg_temp.cyc(46), pg_temp.tok(pg_temp.cyc(46)), 'made_up') as finalized),
  'invalid_request', 'an unknown stop reason is invalid');
select is(pg_temp.pr(pg_temp.cyc(46), pg_temp.s1(46), pg_catalog.jsonb_build_array(
    pg_temp.exa_row(1, 'exa-fin-1', 'https://www.linkedin.com/in/fin-one', 'Fin One'),
    pg_temp.exa_row(2, 'exa-s1', 'https://www.linkedin.com/in/known-suppressed', 'Known Suppressed')),
    4000, true, 5, '{"quarantined":1,"employer":1,"title":1,"location":0,"experience":0,"tenure":0}'::jsonb),
  'persisted:1:1:0:0:0:0', 'the search is persisted');
select is(pg_temp.rel(pg_temp.cyc(46)), 'released', 'a claim with every search settled is released');
select is(pg_temp.sclaim(pg_temp.cyc(46)), 'claimed:1', 'and the next claim lists the search still planned');
select is((select finalized.outcome || ':' || finalized.targets_count::text || ':' || finalized.pending_count::text
  from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(46), pg_temp.tok(pg_temp.cyc(46)),
    'sourcing_search_active') as finalized), 'completed:2:0',
  'a searching cycle is finalized with the new stop reason');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(46)), 'completed:sourcing_search_active:4000:1:1',
  'the cycle completed with its stop reason, cost and counts');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(46), pg_temp.tgt(46, 2))),
  'not_sent:not_reached:0:-:0', 'a search never sent is on record as not reached');
select is(pg_temp.q(pg_catalog.format($q$select (job_row.output_summary_json ->> 'searchesPersisted') || ':'
    || (job_row.output_summary_json ->> 'searchesFailed') || ':'
    || (job_row.output_summary_json ->> 'searchesAmbiguous') || ':'
    || (job_row.output_summary_json ->> 'searchesNotSent') || ':'
    || (job_row.output_summary_json ->> 'profilesStored') || ':'
    || (job_row.output_summary_json ->> 'suppressedCount') || ':'
    || (job_row.output_summary_json ->> 'stopReason')
  from app.job_runs as job_row join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.job_run_id = job_row.id where cycle_row.id = %L$q$, pg_temp.cyc(46))),
  '1:0:0:1:1:1:sourcing_search_active', 'the job run summary carries the search counts and nothing personal');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'searchesPersisted') || ':'
    || (audit_row.after_json ->> 'profilesStored') || ':' || (audit_row.after_json ->> 'suppressedCount')
  from app.audit_events as audit_row where audit_row.resource_id = %L
    and audit_row.action = 'autonomous_sourcing.cycle_completed'$q$, pg_temp.cyc(46))),
  '1:1:1', 'the completion audit row carries the same counts');
set local role provena_worker;
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(
    pg_temp.cyc(46), pg_temp.tok(pg_temp.cyc(46)), null) as finalized), 'replayed',
  'a finalized cycle replays');
reset role;

-- The lookup claim takes a cycle in searching, so the cycle can be finalized after its searches.
select pg_temp.claimed_cycle(47);
set local role provena_worker;
select is(pg_temp.rel(pg_temp.cyc(47)), 'released', 'the search stage''s claim is released');
select is((select claimed.outcome from private.claim_autonomous_sourcing_cycle(pg_temp.cyc(47)) as claimed),
  'claimed', 'the cycle claim takes a searching cycle');
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(47),
    pg_temp.jtok(pg_temp.cyc(47)), 'search_budget_exhausted') as finalized), 'completed',
  'and finalizes it with the search budget stop reason');
reset role;
select is(pg_temp.cstate(pg_temp.cyc(47)), 'completed:search_budget_exhausted:0:0:0', 'the cycle completed');

-- A cycle that never searched is still finalized from planning.
select pg_temp.ready_cycle(48);
set local role provena_worker;
select is((select finalized.outcome from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(48),
    (select claimed.claim_token from private.claim_autonomous_sourcing_cycle(pg_temp.cyc(48)) as claimed),
    'persona_prompt_unavailable') as finalized), 'completed', 'a planning cycle finalizes with no searches');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select (job_row.output_summary_json ->> 'searchesPersisted') || ':'
    || (job_row.output_summary_json ->> 'searchesNotSent') from app.job_runs as job_row
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
    where cycle_row.id = %L$q$, pg_temp.cyc(48))), '0:0', 'with zero search counts');

-- The release door still refuses a stale token and takes a planning cycle.
select pg_temp.claimed_cycle(49);
set local role provena_worker;
select is((select released.outcome from private.release_autonomous_sourcing_cycle(
    pg_temp.cyc(49), pg_catalog.gen_random_uuid()) as released), 'stale', 'another claimant''s token cannot release');
reset role;

-- Dead-lettering settles a search in flight.
select pg_temp.claimed_cycle(50);
set local role provena_worker;
select pg_temp.mk(pg_temp.cyc(50), pg_temp.srch(pg_temp.cyc(50), pg_temp.tgt(50, 1)));
select is((select dead.outcome from private.dead_letter_autonomous_sourcing_cycle(pg_temp.cyc(50)) as dead),
  'busy', 'a live lease holds the dead-lettering back');
reset role;
select pg_temp.lapse(pg_temp.cyc(50));
set local role provena_worker;
select is((select dead.outcome from private.dead_letter_autonomous_sourcing_cycle(pg_temp.cyc(50)) as dead),
  'dead_lettered', 'a lapsed lease is dead-lettered');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(50), pg_temp.tgt(50, 1))),
  'ambiguous:search_interrupted:9000:false:0', 'the search in flight was interrupted and charged');
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.status || ':' || cycle_row.cost_micro_usd::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(50))),
  'failed:9000', 'the cycle failed and carries the charge');

select * from finish();
rollback;
