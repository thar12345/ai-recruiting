-- PRO-632. Starting one autonomous sourcing cycle and building its target list:
-- the request door refuses by outcome and writes nothing, the worker doors fence a
-- paid lookup so a crash never sends it twice, and no application login reaches a
-- table directly.
begin;
select plan(316);

-- Objects, ledger and grants.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261119192931'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor because the change is additive');

create temporary table cycle_doors (signature text primary key, runtime_role text) on commit drop;
insert into cycle_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_role(uuid, uuid, uuid)', 'provena_web'),
  ('private.request_autonomous_sourcing_cycle(uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.claim_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_target_lookup(uuid, uuid, uuid, text)', 'provena_worker'),
  ('private.record_autonomous_sourcing_target_lookup(uuid, text, text, text, text, bigint, boolean, text)', 'provena_worker'),
  ('private.release_autonomous_sourcing_cycle(uuid, uuid)', 'provena_worker'),
  ('private.finalize_autonomous_sourcing_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.autonomous_sourcing_company_text(text)', null),
  ('private.autonomous_sourcing_month_spend_micro_usd(uuid)', null),
  ('private.autonomous_sourcing_cycle_blocker(uuid)', null),
  ('private.interrupt_autonomous_sourcing_lookups(uuid)', null);
grant select on cycle_doors to public;

select has_function('private', 'load_autonomous_sourcing_role',
  array['uuid', 'uuid', 'uuid'], 'the Role read door exists');
select has_function('private', 'request_autonomous_sourcing_cycle',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'], 'the cycle request door exists');
select has_function('private', 'claim_autonomous_sourcing_cycle',
  array['uuid'], 'the claim door exists');
select has_function('private', 'begin_autonomous_sourcing_target_lookup',
  array['uuid', 'uuid', 'uuid', 'text'], 'the lookup begin door exists');
select has_function('private', 'record_autonomous_sourcing_target_lookup',
  array['uuid', 'text', 'text', 'text', 'text', 'bigint', 'boolean', 'text'],
  'the lookup record door exists');
select has_function('private', 'release_autonomous_sourcing_cycle',
  array['uuid', 'uuid'], 'the release door exists');
select has_function('private', 'finalize_autonomous_sourcing_cycle',
  array['uuid', 'uuid', 'text'], 'the finalize door exists');
select has_function('private', 'fail_autonomous_sourcing_cycle',
  array['uuid', 'uuid', 'text'], 'the fail door exists');
select has_function('private', 'dead_letter_autonomous_sourcing_cycle',
  array['uuid'], 'the dead-letter door exists');
select has_function('private', 'autonomous_sourcing_cycle_blocker',
  array['uuid'], 'the blocker helper exists');

select is((select pg_catalog.count(*)::integer
  from cycle_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'web doors run only as the web runtime, worker doors only as the worker runtime, helpers as no role');

-- The new table: no application login reaches it.
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass),
  'row-level security is enabled on the lookups table');
select is((
  select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_company_lookups', privilege.privilege_name)),
  0, 'the web and worker runtimes hold no privilege on the lookups table');
select ok(pg_catalog.has_table_privilege('provena_backup',
  'app.autonomous_sourcing_company_lookups', 'select'),
  'the backup role can read the lookups table');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname)
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the lookups table');

-- Fixtures: ids 3140xx. 01-03 auth users, 11-13 Members, 21-23 Companies, 41 Company
-- Brain, 51 its version, 31-69 Roles (a Role n has id 3140n).
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000031401'),
  ('00000000-0000-4000-8000-000000031402'),
  ('00000000-0000-4000-8000-000000031403');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000314' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000031401',
   'cycle-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000031402',
   'cycle-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000031403',
   'cycle-second@example.test', 'Second Member', 'active', null);
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Cycle Alpha', 'cycle-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Cycle Beta', 'cycle-beta', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Cycle Gamma', 'cycle-gamma', pg_temp.tid(11));
-- A cycle needs the client's own stage, so each Company has one.
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider'), (pg_temp.tid(22), 50, 'provider'),
  (pg_temp.tid(23), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'cycle-fixture', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51)
where id = pg_temp.tid(41);

-- A Role with an approved Role Brain holding the given target companies, one
-- must_have item that is never a target, and the switch in the given state.
create function pg_temp.mk_role(p_n integer, p_company uuid, p_title text,
  p_targets text[], p_switch text default 'on')
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n), p_company, p_title, 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1, 'cycle-fixture-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values (new_version_id, 'must-1', 'must_have', 'Must Have Company Text', 0,
    'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  if p_switch <> 'none' then
    insert into app.autonomous_sourcing_settings (role_id, enabled, pause_reason, paused_at,
      enabled_changed_by_member_id, enabled_changed_at)
    values (pg_temp.tid(p_n), p_switch <> 'off', case when p_switch = 'paused'
      then 'queue_full' end, case when p_switch = 'paused' then pg_catalog.now() end,
      pg_temp.tid(11), pg_catalog.now());
  end if;
end
$function$;
grant execute on function pg_temp.mk_role(integer, uuid, text, text[], text) to public;

-- A new version of the Role's Role Brain with the same items and the given band (none when
-- null), current and approved, as an edit followed by an approval leaves it. Run as the owner.
create function pg_temp.set_band(p_role integer, p_band jsonb) returns void
language plpgsql as $function$
declare
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.role_brain_versions (id, role_brain_id, version_number, parent_version_id,
    source, schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  select new_version_id, brain_row.id,
    (select pg_catalog.max(any_version.version_number) + 1
      from app.role_brain_versions as any_version where any_version.role_brain_id = brain_row.id),
    brain_row.latest_approved_version_id, 'human_edit', 1,
    'band-fixture-' || new_version_id::text, '{}'::jsonb, pg_temp.tid(11), p_band
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id)
  select new_version_id, item_row.stable_key, item_row.section, item_row.display_text,
    item_row.ordinal, item_row.origin_kind, item_row.created_by_member_id
  from app.role_brains as brain_row
  join app.role_brain_items as item_row
    on item_row.role_brain_version_id = brain_row.latest_approved_version_id
  where brain_row.role_id = pg_temp.tid(p_role);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id
  where role_id = pg_temp.tid(p_role);
end
$function$;
grant execute on function pg_temp.set_band(integer, jsonb) to public;

-- A finished cycle of a Role, with its own job run, to spend or age the month.
create function pg_temp.seed_cycle(p_role integer, p_number integer, p_cost bigint,
  p_created_at timestamptz, p_status text default 'completed',
  p_stop_reason text default null) returns void language plpgsql as $function$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_catalog.gen_random_uuid(), 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, cost_micro_usd, stop_reason,
    failure_reason, completed_at, created_at)
  select pg_temp.tid(p_role), p_number, p_status, 'manual',
    'a5000000-0000-4000-8000-000000000001', brain_row.latest_approved_version_id,
    new_job_id, p_cost, p_stop_reason, case when p_status = 'failed' then 'fixture' end,
    p_created_at, p_created_at
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role);
end
$function$;
grant execute on function pg_temp.seed_cycle(integer, integer, bigint, timestamptz, text, text) to public;

select pg_temp.mk_role(31, pg_temp.tid(21), 'Ready Role',
  array['Stripe', '  Acme   Robotics, Inc. ', 'stripe', '   ', 'Quill Data']);
select pg_temp.mk_role(32, pg_temp.tid(21), 'Switch Never Set Role', array['Stripe'], 'none');
select pg_temp.mk_role(33, pg_temp.tid(21), 'Switched Off Role', array['Stripe'], 'off');
select pg_temp.mk_role(34, pg_temp.tid(21), 'Paused Engine Role', array['Stripe'], 'paused');
select pg_temp.mk_role(35, pg_temp.tid(21), 'Archived Role', array['Stripe']);
select pg_temp.mk_role(36, pg_temp.tid(23), 'Archived Company Role', array['Stripe']);
select pg_temp.mk_role(37, pg_temp.tid(21), 'Unapproved Brain Role', array['Stripe']);
select pg_temp.mk_role(38, pg_temp.tid(22), 'No Company Brain Role', array['Stripe']);
select pg_temp.mk_role(39, pg_temp.tid(21), 'No Targets Role', array['   ', ' ']);
select pg_temp.mk_role(40, pg_temp.tid(21), 'Search Active Role', array['Stripe']);
select pg_temp.mk_role(41, pg_temp.tid(21), 'Spent Role', array['Stripe']);
select pg_temp.mk_role(42, pg_temp.tid(21), 'Last Month Role', array['Stripe']);
select pg_temp.mk_role(43, pg_temp.tid(21), 'Cap Override Role', array['Stripe']);
select pg_temp.mk_role(44, pg_temp.tid(21), 'Inactive Role', array['Stripe']);
select pg_temp.mk_role(45, pg_temp.tid(21), 'Outcomes Role',
  array['Alpha One', 'Beta Two', 'Gamma Three', 'Delta Four', 'Epsilon Five', 'Zeta Six']);
select pg_temp.mk_role(46, pg_temp.tid(21), 'Crash Role', array['Crash Co', 'Next Co']);
select pg_temp.mk_role(47, pg_temp.tid(21), 'Cycle Cap Role', array['Cap One', 'Cap Two']);
select pg_temp.mk_role(48, pg_temp.tid(21), 'Reserved Cap Role',
  array['Reserve One', 'Reserve Two', 'Reserve Three']);
select pg_temp.mk_role(49, pg_temp.tid(21), 'Switch Off Role', array['Off One']);
select pg_temp.mk_role(50, pg_temp.tid(21), 'Role Stops Role', array['Stop One']);
select pg_temp.mk_role(51, pg_temp.tid(21), 'Many Targets Role',
  (select pg_catalog.array_agg('Company ' || pg_catalog.lpad(n::text, 2, '0') order by n)
   from pg_catalog.generate_series(1, 60) as n));
select pg_temp.mk_role(52, pg_temp.tid(21), 'Reuse Role', array['Reuse One', 'Reuse Two']);
select pg_temp.mk_role(53, pg_temp.tid(21), 'Settle Role', array['Settle One', 'Settle Two']);
select pg_temp.mk_role(54, pg_temp.tid(21), 'Dead Letter Role', array['Dead One']);
select pg_temp.mk_role(55, pg_temp.tid(21), 'Failing Role', array['Fail One']);
update app.roles set status = 'archived', archived_at = pg_catalog.now()
where id = pg_temp.tid(35);
update app.roles set status = 'paused', paused_at = pg_catalog.now()
where id = pg_temp.tid(44);
update app.companies set status = 'archived', archived_at = pg_catalog.now()
where id = pg_temp.tid(23);
update app.role_brains set latest_approved_version_id = null
where role_id = pg_temp.tid(37);
update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 10000
where role_id = pg_temp.tid(43);
update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 13999
where role_id = pg_temp.tid(48);
reset role;

-- Test helpers. pg_temp.q reads and pg_temp.x writes as the table owner role, so an
-- assertion can look at a table while the session is the web or worker runtime.
-- Each hands the caller's role back; a security definer function created here would
-- run as the connecting role, which holds no table privileges.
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
grant execute on function pg_temp.q(text), pg_temp.x(text) to public;

create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null,
  role_id uuid, company_id uuid, lease_expires_at timestamptz, pending_json jsonb)
  on commit drop;
grant all on cycle_tokens to public;
create temporary table cycle_lookups (target_id uuid not null, lookup_id uuid not null,
  made serial) on commit drop;
grant all on cycle_lookups to public;
grant all on sequence cycle_lookups_made_seq to public;

-- The latest cycle of a Role, and a target of a cycle by its rank.
create function pg_temp.cyc(p_role integer) returns uuid language sql security definer
as $function$
  select cycle_row.id from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = pg_temp.tid(p_role)
  order by cycle_row.cycle_number desc limit 1
$function$;
create function pg_temp.tgt(p_cycle uuid, p_rank integer) returns uuid
language sql security definer as $function$
  select target_row.id from app.autonomous_sourcing_target_companies as target_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = p_cycle
  where target_row.role_id = cycle_row.role_id
    and target_row.mentioned_in_role_brain_version_id = cycle_row.role_brain_version_id
    and target_row.rank = p_rank
$function$;
create function pg_temp.tstate(p_target uuid) returns text language sql security definer
as $function$
  select target_row.status || ':' || coalesce(target_row.status_reason, '-')
  from app.autonomous_sourcing_target_companies as target_row where target_row.id = p_target
$function$;
create function pg_temp.lstate(p_lookup uuid) returns text language sql security definer
as $function$
  select lookup_row.status || ':' || coalesce(lookup_row.error_code, '-') || ':'
    || coalesce(lookup_row.cost_micro_usd::text, '-') || ':'
    || coalesce(lookup_row.cost_reported::text, '-')
  from app.autonomous_sourcing_company_lookups as lookup_row where lookup_row.id = p_lookup
$function$;
create function pg_temp.lk(p_target uuid) returns uuid language sql security definer
as $function$
  select entry.lookup_id from pg_temp.cycle_lookups as entry
  where entry.target_id = p_target order by entry.made desc limit 1
$function$;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
grant execute on function pg_temp.cyc(integer), pg_temp.tgt(uuid, integer),
  pg_temp.tstate(uuid), pg_temp.lstate(uuid), pg_temp.lk(uuid), pg_temp.tok(uuid) to public;

create function pg_temp.claim(p_cycle uuid) returns text language plpgsql as $function$
declare claimed record;
begin
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token, role_id, company_id,
      lease_expires_at, pending_json)
    values (p_cycle, claimed.claim_token, claimed.role_id, claimed.company_id,
      claimed.lease_expires_at, claimed.pending_lookups_json)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token,
      role_id = excluded.role_id, company_id = excluded.company_id,
      lease_expires_at = excluded.lease_expires_at, pending_json = excluded.pending_json;
  end if;
  return claimed.outcome;
end
$function$;
create function pg_temp.begin_lookup(p_cycle uuid, p_target uuid, p_skip text default null,
  p_token uuid default null) returns text language plpgsql as $function$
declare begun record;
begin
  select * into begun from private.begin_autonomous_sourcing_target_lookup(
    p_cycle, coalesce(p_token, pg_temp.tok(p_cycle)), p_target, p_skip);
  if begun.lookup_id is not null then
    insert into pg_temp.cycle_lookups (target_id, lookup_id) values (p_target, begun.lookup_id);
  end if;
  return begun.outcome;
end
$function$;
create function pg_temp.rec(p_target uuid, p_outcome text, p_provider text default null,
  p_name text default null, p_domain text default null, p_cost bigint default 7000,
  p_reported boolean default false, p_error text default null)
returns text language sql as $function$
  select recorded.outcome from private.record_autonomous_sourcing_target_lookup(
    pg_temp.lk(p_target), p_outcome, p_provider, p_name, p_domain, p_cost, p_reported,
    p_error) as recorded
$function$;
grant execute on function pg_temp.claim(uuid), pg_temp.begin_lookup(uuid, uuid, text, uuid),
  pg_temp.rec(uuid, text, text, text, text, bigint, boolean, text) to public;

-- Constraints, as the owner. Role 44 holds a finished cycle and the targets below.
set local role provena_migrator;
select pg_temp.seed_cycle(44, 1, 0, pg_catalog.now());
insert into app.autonomous_sourcing_target_companies (id, role_id, name, source_group,
  source_text, source_key, mentioned_in_role_brain_version_id, status, status_reason) values
  (pg_temp.tid(61), pg_temp.tid(44), 'Unknown Co', 'mentioned', 'Unknown Co',
   pg_catalog.repeat('a', 64),
   (select brain.latest_approved_version_id from app.role_brains as brain
    where brain.role_id = pg_temp.tid(44)), 'not_found', 'no_match'),
  (pg_temp.tid(62), pg_temp.tid(44), 'Waiting Co', 'mentioned', 'Waiting Co',
   pg_catalog.repeat('b', 64),
   (select brain.latest_approved_version_id from app.role_brains as brain
    where brain.role_id = pg_temp.tid(44)), 'pending_lookup', null),
  (pg_temp.tid(63), pg_temp.tid(44), 'Third Co', 'mentioned', 'Third Co',
   pg_catalog.repeat('c', 64),
   (select brain.latest_approved_version_id from app.role_brains as brain
    where brain.role_id = pg_temp.tid(44)), 'pending_lookup', null);

select throws_ok($$update app.autonomous_sourcing_target_companies set status = 'queued',
  status_reason = null where id = pg_temp.tid(61)$$, '23514', null,
  'a company without a provider id cannot become queued');
select throws_ok($$update app.autonomous_sourcing_target_companies set status = 'searching',
  status_reason = null where id = pg_temp.tid(61)$$, '23514', null,
  'a company without a provider id cannot be searched');
select throws_ok($$update app.autonomous_sourcing_target_companies set status = 'exhausted',
  status_reason = null where id = pg_temp.tid(61)$$, '23514', null,
  'a company without a provider id cannot be exhausted');
select throws_ok($$update app.autonomous_sourcing_target_companies set status = 'queued',
  provider_company_id = 'exa-1' where id = pg_temp.tid(61)$$, '23514', null,
  'a status reason belongs only to a company that is not found or dropped');
select lives_ok($$update app.autonomous_sourcing_target_companies set status = 'queued',
  status_reason = null, provider_company_id = 'exa-1' where id = pg_temp.tid(61)$$,
  'a company with a provider id can become queued');
select throws_ok($$update app.autonomous_sourcing_target_companies
  set status_reason = 'unknown_reason', status = 'dropped' where id = pg_temp.tid(63)$$,
  '23514', null, 'a status reason outside the closed set is refused');
select throws_ok($$update app.autonomous_sourcing_target_companies
  set provider_company_id = pg_catalog.repeat('x', 65) where id = pg_temp.tid(63)$$,
  '23514', null, 'a provider company id is at most 64 characters');
select throws_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group) values (pg_temp.tid(44), 'Sourceless Co', 'mentioned')$$, '23514', null,
  'a mentioned company must carry its Role Brain item and version');
select throws_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group, source_text, source_key, mentioned_in_role_brain_version_id) values (
  pg_temp.tid(44), 'Recommended Co', 'recommended', 'Recommended Co',
  pg_catalog.repeat('d', 64), (select brain.latest_approved_version_id
  from app.role_brains as brain where brain.role_id = pg_temp.tid(44)))$$, '23514', null,
  'a recommended company carries no Role Brain source');
select throws_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group, source_text, source_key, mentioned_in_role_brain_version_id) values (
  pg_temp.tid(44), 'Upper Co', 'mentioned', 'Upper Co', pg_catalog.repeat('A', 64),
  (select brain.latest_approved_version_id from app.role_brains as brain
   where brain.role_id = pg_temp.tid(44)))$$, '23514', null,
  'a source key is 64 lower-case hex characters');
select throws_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group, source_text, source_key, mentioned_in_role_brain_version_id) values (
  pg_temp.tid(44), 'Twin Co', 'mentioned', 'Twin Co', pg_catalog.repeat('a', 64),
  (select brain.latest_approved_version_id from app.role_brains as brain
   where brain.role_id = pg_temp.tid(44)))$$, '23505', null,
  'a mentioned company is one target per Role and source key');
select lives_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group, source_text, source_key, mentioned_in_role_brain_version_id) values (
  pg_temp.tid(53), 'Twin Co', 'mentioned', 'Twin Co', pg_catalog.repeat('a', 64),
  (select brain.latest_approved_version_id from app.role_brains as brain
   where brain.role_id = pg_temp.tid(53)))$$,
  'another Role may hold the same source key');

-- Lookups: one paid lookup per target, ever.
insert into app.autonomous_sourcing_company_lookups (id, role_id, cycle_id,
  target_company_id, query_text, status) values
  (pg_temp.tid(71), pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(62), 'Waiting Co',
   'dispatching');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status) values (pg_temp.tid(44), pg_temp.cyc(44),
  pg_temp.tid(62), 'Waiting Co', 'dispatching')$$, '23505', null,
  'a target has at most one live lookup');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, cost_micro_usd, cost_reported, settled_at) values (
  pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(62), 'Waiting Co', 'resolved', 7000,
  false, pg_catalog.now())$$, '23505', null,
  'a target has at most one lookup that was sent, whatever its outcome');
select lives_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, cost_micro_usd, cost_reported, settled_at) values
  (pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(63), 'Third Co', 'not_sent', 0, false,
   pg_catalog.now()),
  (pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(63), 'Third Co', 'not_sent', 0, false,
   pg_catalog.now())$$, 'a target may have any number of lookups that were never sent');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, cost_micro_usd, cost_reported) values (
  pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co', 'dispatching', 0,
  false)$$, '23514', null, 'a lookup that is still dispatching has no cost yet');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, settled_at) values (pg_temp.tid(44),
  pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co', 'dispatching', pg_catalog.now())$$,
  '23514', null, 'a dispatching lookup is not settled');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, settled_at) values (pg_temp.tid(44),
  pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co', 'resolved', pg_catalog.now())$$,
  '23514', null, 'a lookup that was sent records its cost when it settles');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, cost_micro_usd, cost_reported, settled_at) values (
  pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co', 'failed', 0, false,
  pg_catalog.now())$$, '23514', null, 'a failed lookup names its error code');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, error_code, cost_micro_usd, cost_reported,
  settled_at) values (pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co',
  'failed', 'made_up_code', 0, false, pg_catalog.now())$$, '23514', null,
  'a lookup error code outside the closed set is refused');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, error_code, cost_micro_usd, cost_reported,
  settled_at) values (pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co',
  'interrupted', 'provider_timeout', 7000, false, pg_catalog.now())$$, '23514', null,
  'an interrupted lookup carries the interruption code');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, error_code, cost_micro_usd, cost_reported,
  settled_at) values (pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co',
  'resolved', 'provider_timeout', 7000, false, pg_catalog.now())$$, '23514', null,
  'a resolved lookup has no error code');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, cost_micro_usd, cost_reported, settled_at) values (
  pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co', 'unresolved',
  1000000001, false, pg_catalog.now())$$, '23514', null,
  'a lookup cost is at most $1,000');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status, cost_micro_usd, settled_at) values (
  pg_temp.tid(44), pg_temp.cyc(44), pg_temp.tid(61), 'Unknown Co', 'unresolved', 7000,
  pg_catalog.now())$$, '23514', null, 'a cost says whether the provider reported it');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status) values (pg_temp.tid(44), pg_temp.cyc(44),
  pg_temp.tid(61), '', 'dispatching')$$, '23514', null,
  'a lookup sends at least one character');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status) values (pg_temp.tid(44), pg_temp.cyc(44),
  pg_temp.tid(61), pg_catalog.repeat('q', 201), 'dispatching')$$, '23514', null,
  'a lookup sends at most 200 characters');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text, status) values (pg_temp.tid(45), pg_temp.cyc(44),
  pg_temp.tid(61), 'Unknown Co', 'dispatching')$$, '23503', null,
  'a lookup cannot mix the cycle of one Role with the target of another');

-- Cycles and the job run.
select throws_ok($$update app.autonomous_sourcing_cycles set stop_reason = 'made_up'
  where id = pg_temp.cyc(44)$$, '23514', null,
  'a cycle stop reason outside the closed set is refused');
select lives_ok($$update app.autonomous_sourcing_cycles set stop_reason = 'monthly_cap_reached'
  where id = pg_temp.cyc(44)$$, 'a completed cycle may carry a stop reason');
select throws_ok($$select pg_temp.seed_cycle(44, 2, 0, pg_catalog.now(), 'failed',
  'not_enabled')$$, '23514', null, 'only a completed cycle carries a stop reason');
insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id) values
  (pg_temp.tid(91), 'fixture', pg_temp.tid(92), 'fixture', '{}'::jsonb, 1,
   'fixture-shape-key', pg_catalog.gen_random_uuid());
select throws_ok($$insert into app.job_runs (job_type, workload_lane, subject_type,
  subject_id, status, attempt_number, idempotency_key, input_json, correlation_id,
  workflow_outbox_event_id) values ('run-autonomous-sourcing-cycle-v1', 'interactive',
  'autonomous_sourcing_cycle', pg_catalog.gen_random_uuid(), 'pending', 1, 'shape-1',
  '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_temp.tid(91))$$, '23514', null,
  'a cycle job run is bulk work');
select throws_ok($$insert into app.job_runs (job_type, workload_lane, subject_type,
  subject_id, status, attempt_number, idempotency_key, input_json, correlation_id,
  workflow_outbox_event_id) values ('run-autonomous-sourcing-cycle-v1', 'bulk',
  'autonomous_sourcing_cycle', pg_catalog.gen_random_uuid(), 'pending', 2, 'shape-2',
  '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_temp.tid(91))$$, '23514', null,
  'a cycle job run is a single attempt');
select throws_ok($$insert into app.job_runs (job_type, workload_lane, subject_type,
  subject_id, status, attempt_number, idempotency_key, input_json, correlation_id)
  values ('run-autonomous-sourcing-cycle-v1', 'bulk', 'autonomous_sourcing_cycle',
  pg_catalog.gen_random_uuid(), 'pending', 1, 'shape-3', '{}'::jsonb,
  pg_catalog.gen_random_uuid())$$, '23514', null,
  'a cycle job run is started by an outbox event');
select throws_ok($$insert into app.job_runs (job_type, workload_lane, subject_type,
  subject_id, status, attempt_number, idempotency_key, input_json, correlation_id,
  workflow_outbox_event_id) values ('run-autonomous-sourcing-cycle-v1', 'bulk',
  'autonomous_sourcing_cycle', pg_catalog.gen_random_uuid(), 'processing', 1, 'shape-4',
  '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_temp.tid(91))$$, '23514', null,
  'a processing cycle job run holds a claim token');
reset role;

-- The request door, called as the web runtime.
create function pg_temp.counts() returns text language sql security definer as $function$
  select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles) || ':'
    || (select pg_catalog.count(*) from app.job_runs
      where job_type = 'run-autonomous-sourcing-cycle-v1') || ':'
    || (select pg_catalog.count(*) from app.outbox_events
      where event_type = 'provena/autonomous-sourcing-cycle.requested.v1') || ':'
    || (select pg_catalog.count(*) from app.audit_events
      where action like 'autonomous_sourcing.cycle_%') || ':'
    || (select pg_catalog.count(*) from app.idempotency_records
      where scope like 'autonomous_sourcing.cycle:%')
$function$;
create function pg_temp.req(p_role integer, p_key uuid default pg_catalog.gen_random_uuid(),
  p_member integer default 11, p_auth text default '00000000-0000-4000-8000-000000031401')
returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.cycle_number::text, '-') || ':'
    || door.was_replayed::text
  from private.request_autonomous_sourcing_cycle(pg_temp.tid(p_member), p_auth::uuid,
    pg_temp.tid(p_role), p_key, pg_catalog.gen_random_uuid()) as door
$function$;
create function pg_temp.blocker(p_role integer) returns text language plpgsql
as $function$
declare caller text := current_user; found_value text;
begin
  set local role provena_migrator;
  found_value := coalesce(
    private.autonomous_sourcing_cycle_blocker(pg_temp.tid(p_role)), 'none');
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.counts(), pg_temp.blocker(integer),
  pg_temp.req(integer, uuid, integer, text) to public;

-- A Role with a strategy and a search run, so the one-active-search rule applies.
set local role provena_migrator;
insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values (pg_temp.tid(81), pg_temp.tid(40), 'Cycle strategy', pg_temp.tid(82), pg_temp.tid(82));
insert into app.strategy_versions (id, strategy_id, version_number, source,
  role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
  change_reason, created_by_member_id) values (pg_temp.tid(82), pg_temp.tid(81), 1,
  'human_edit', (select brain.latest_approved_version_id from app.role_brains as brain
  where brain.role_id = pg_temp.tid(40)), '{"filters":[],"ranking":[],"sort":"stable"}',
  'No filters', 'No ranking criteria', 'PRO-632 synthetic', pg_temp.tid(11));
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id) values
  (pg_temp.tid(83), 'execute-sourcing-run-v1', 'bulk', 'sourcing_run', pg_temp.tid(84),
   'pending', 1, 'cycle-search-job', '{}'::jsonb, pg_catalog.gen_random_uuid());
insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
  strategy_version_id, role_brain_version_id, requested_batch_size, status,
  requested_by_member_id, job_run_id, correlation_id, cost_cap_micro_usd,
  query_variant_cap) values (pg_temp.tid(84), pg_temp.tid(40), pg_temp.tid(81), 1,
  'exa_search', pg_temp.tid(82), (select brain.latest_approved_version_id
  from app.role_brains as brain where brain.role_id = pg_temp.tid(40)), 100, 'queued',
  pg_temp.tid(11), pg_temp.tid(83), pg_catalog.gen_random_uuid(), 1000000, 5);
select pg_temp.seed_cycle(41, 1, 499995000, pg_catalog.now());
select pg_temp.seed_cycle(42, 1, 999000000,
  pg_catalog.timezone('UTC', pg_catalog.date_trunc('month',
    pg_catalog.timezone('UTC', pg_catalog.now()))) - interval '1 second');
select pg_temp.seed_cycle(43, 1, 4000, pg_catalog.now());
reset role;

create function pg_temp.probe_search(p_source text, p_status text) returns text
language plpgsql as $function$
declare caller text := current_user; found_value text;
begin
  set local role provena_migrator;
  update app.sourcing_runs set source = p_source::app.run_source,
    status = p_status::app.run_status,
    completed_at = case when p_status in ('completed', 'cancelled')
      then pg_catalog.now() end
  where id = pg_temp.tid(84);
  execute pg_catalog.format('set local role %I', caller);
  found_value := pg_temp.blocker(40);
  return found_value;
end
$function$;
grant execute on function pg_temp.probe_search(text, text) to public;

create temporary table baseline_counts (value text) on commit drop;
grant all on baseline_counts to public;
insert into baseline_counts values (pg_temp.counts());

set local role provena_web;
select is(pg_temp.req(32), 'not_enabled:-:false',
  'a Role whose switch was never set is refused');
select is(pg_temp.req(33), 'not_enabled:-:false', 'a Role switched off is refused');
select is(pg_temp.req(34), 'paused:-:false', 'a Role the engine paused is refused');
select is(pg_temp.req(35), 'role_inactive:-:false', 'an archived Role is refused');
select is(pg_temp.req(36), 'role_inactive:-:false',
  'a Role of an archived Company is refused');
select is(pg_temp.req(44), 'role_inactive:-:false', 'a paused Role is refused as inactive');
select is(pg_temp.req(37), 'role_brain_not_approved:-:false',
  'a Role whose Role Brain has no approved current version is refused');
select is(pg_temp.req(38), 'company_brain_missing:-:false',
  'a Company without a Company Brain is refused');
select is(pg_temp.req(39), 'no_target_companies:-:false',
  'a Role Brain whose target company items are blank is refused');
select is(pg_temp.req(41), 'monthly_cap_reached:-:false',
  'a Role that cannot pay for one more lookup this month is refused');
select is(pg_temp.req(43), 'monthly_cap_reached:-:false',
  'a Role with its own cap is held to it');
select is(pg_temp.probe_search('crust_search', 'queued'), 'sourcing_search_active',
  'a queued Crust search blocks a cycle');
select is((select pg_catalog.string_agg(pg_temp.probe_search(probe.source, probe.status),
    ',' order by probe.position)
  from (values (1, 'crust_search', 'running'), (2, 'crust_search', 'evaluating'),
    (3, 'crust_search', 'partially_completed'), (4, 'exa_search', 'queued'),
    (5, 'exa_search', 'running'), (6, 'exa_search', 'evaluating'),
    (7, 'exa_search', 'partially_completed')) as probe(position, source, status)),
  'sourcing_search_active,sourcing_search_active,sourcing_search_active,sourcing_search_active,sourcing_search_active,sourcing_search_active,sourcing_search_active',
  'every active status of a Crust or Exa search blocks a cycle');
select is(pg_temp.req(40), 'sourcing_search_active:-:false',
  'the request door refuses while a search is active');
select is((select pg_catalog.string_agg(pg_temp.probe_search(probe.source, probe.status),
    ',' order by probe.position)
  from (values (1, 'crust_search', 'completed'), (2, 'exa_search', 'cancelled'))
    as probe(position, source, status)),
  'none,none', 'a completed or cancelled search does not block a cycle');
select ok(not pg_temp.q($$select private.is_search_run_source('candidate_csv')::text$$)::boolean,
  'a candidate import is not a search run');
select is(pg_temp.req(42), 'requested:2:false',
  'spend from last month does not count against this month');
-- Raise the Role's own cap to exactly its spend plus one lookup.
select pg_temp.x($$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 11000
  where role_id = '00000000-0000-4000-8000-000000031443'::uuid$$);
select is(pg_temp.req(43), 'requested:2:false',
  'a Role whose spend plus one lookup equals its cap may start');
select is(pg_temp.req(31, '00000000-0000-4000-8000-0000000314a0', 12,
  '00000000-0000-4000-8000-000000031402'), 'actor_forbidden:-:false',
  'a revoked Member is forbidden');
select is(pg_temp.req(31, '00000000-0000-4000-8000-0000000314a0', 11,
  pg_catalog.gen_random_uuid()::text), 'actor_forbidden:-:false',
  'a mismatched Member pair is forbidden');
select is((select door.outcome from private.request_autonomous_sourcing_cycle(
  pg_temp.tid(11), '00000000-0000-4000-8000-000000031401', null,
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as door),
  'invalid_request', 'a missing Role is an invalid request');
select is((select door.outcome from private.request_autonomous_sourcing_cycle(
  pg_temp.tid(11), '00000000-0000-4000-8000-000000031401', pg_temp.tid(31), null,
  pg_catalog.gen_random_uuid()) as door),
  'invalid_request', 'a missing idempotency key is an invalid request');
select is((select door.outcome from private.request_autonomous_sourcing_cycle(
  pg_temp.tid(11), '00000000-0000-4000-8000-000000031401', pg_temp.tid(31),
  pg_catalog.gen_random_uuid(), null) as door),
  'invalid_request', 'a missing correlation id is an invalid request');
select is(pg_temp.req(99), 'role_not_found:-:false', 'an unknown Role is not found');

-- Two more cycles were written (Roles 42 and 43); no refusal wrote anything.
select is(pg_temp.counts(),
  (select (split_part(baseline.value, ':', 1)::integer + 2)::text || ':'
    || (split_part(baseline.value, ':', 2)::integer + 2)::text || ':'
    || (split_part(baseline.value, ':', 3)::integer + 2)::text || ':'
    || (split_part(baseline.value, ':', 4)::integer + 2)::text || ':'
    || (split_part(baseline.value, ':', 5)::integer + 2)::text
   from baseline_counts as baseline),
  'every refusal wrote nothing: only the two accepted requests left rows');

-- The accepted request: one row each, pinned, and a repeat changes nothing.
select is(pg_temp.req(31, '00000000-0000-4000-8000-0000000314a1'), 'requested:1:false',
  'a ready Role starts its first cycle');
select is(pg_temp.counts(),
  (select (split_part(baseline.value, ':', 1)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 2)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 3)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 4)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 5)::integer + 3)::text
   from baseline_counts as baseline),
  'the request wrote exactly one cycle, job run, outbox event, audit row and idempotency record');
select is(pg_temp.req(31, '00000000-0000-4000-8000-0000000314a1'), 'replayed:1:true',
  'the same request again replays the first answer');
select is(pg_temp.req(31, '00000000-0000-4000-8000-0000000314a1', 13,
  '00000000-0000-4000-8000-000000031403'), 'idempotency_conflict:-:false',
  'the same key from another Member is a conflict');
select is(pg_temp.req(31, '00000000-0000-4000-8000-0000000314a2'), 'cycle_active:-:false',
  'a second cycle is refused while one is open');
select is(pg_temp.counts(),
  (select (split_part(baseline.value, ':', 1)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 2)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 3)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 4)::integer + 3)::text || ':'
    || (split_part(baseline.value, ':', 5)::integer + 3)::text
   from baseline_counts as baseline),
  'the replay, the conflict and the second request wrote nothing');

select is(pg_temp.q($$select cycle_row.status || ':' || cycle_row.trigger || ':'
    || (cycle_row.policy_version_id = 'a5000000-0000-4000-8000-000000000001')::text || ':'
    || (cycle_row.role_brain_version_id = brain_row.latest_approved_version_id)::text || ':'
    || (cycle_row.requested_by_member_id = '00000000-0000-4000-8000-000000031411')::text || ':'
    || cycle_row.cost_micro_usd::text || ':' || (cycle_row.started_at is null)::text
  from app.autonomous_sourcing_cycles as cycle_row
  join app.role_brains as brain_row on brain_row.role_id = cycle_row.role_id
  where cycle_row.role_id = '00000000-0000-4000-8000-000000031431'$$),
  'queued:manual:true:true:true:0:true',
  'the cycle is queued, manual and pinned to the policy and the approved Role Brain version');
select is(pg_temp.q($$select job_row.job_type || ':' || job_row.workload_lane || ':'
    || job_row.subject_type || ':' || job_row.status::text || ':' || job_row.attempt_number::text
    || ':' || (job_row.subject_id = cycle_row.id)::text
    || ':' || (job_row.id = cycle_row.job_run_id)::text
    || ':' || (job_row.idempotency_key = cycle_row.id::text)::text
    || ':' || (job_row.workflow_outbox_event_id is not null)::text
  from app.autonomous_sourcing_cycles as cycle_row
  join app.job_runs as job_row on job_row.id = cycle_row.job_run_id
  where cycle_row.role_id = '00000000-0000-4000-8000-000000031431'$$),
  'run-autonomous-sourcing-cycle-v1:bulk:autonomous_sourcing_cycle:pending:1:true:true:true:true',
  'the job run is the pending bulk run of the cycle');
select is(pg_temp.q($$select (select pg_catalog.array_agg(key order by key)
      from pg_catalog.jsonb_object_keys(event_row.payload_json) as key)::text
  from app.outbox_events as event_row
  where event_row.aggregate_id = pg_temp.cyc(31)$$),
  '{candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion}',
  'the event payload carries exactly the envelope keys');
select is(pg_temp.q($$select event_row.event_type || ':' || event_row.aggregate_type || ':'
    || event_row.payload_schema_version::text || ':'
    || (event_row.payload_json ->> 'recordId' = pg_temp.cyc(31)::text)::text || ':'
    || (event_row.payload_json ->> 'roleId' = '00000000-0000-4000-8000-000000031431')::text
    || ':' || (event_row.payload_json ->> 'companyId'
      = '00000000-0000-4000-8000-000000031421')::text
    || ':' || (event_row.payload_json ->> 'outboxEventId' = event_row.id::text)::text
    || ':' || (event_row.payload_json -> 'candidacyId' = 'null'::jsonb)::text
    || ':' || (event_row.payload_json -> 'causationId' = 'null'::jsonb)::text
    || ':' || (event_row.idempotency_key = 'autonomous-sourcing-cycle.requested.v1:'
      || pg_temp.cyc(31)::text)::text
  from app.outbox_events as event_row where event_row.aggregate_id = pg_temp.cyc(31)$$),
  'provena/autonomous-sourcing-cycle.requested.v1:autonomous_sourcing_cycle:1:true:true:true:true:true:true:true',
  'the event names the cycle, the Role and the Company and nothing else');
select is(pg_temp.q($$select audit_row.actor_kind::text || ':'
    || (audit_row.member_id = '00000000-0000-4000-8000-000000031411')::text || ':'
    || (audit_row.request_id = '00000000-0000-4000-8000-0000000314a1')::text || ':'
    || (audit_row.after_json ->> 'cycleNumber') || ':'
    || (audit_row.after_json ->> 'policyVersionId') || ':'
    || (audit_row.after_json ->> 'roleBrainVersionId' = brain_row.latest_approved_version_id::text)::text
  from app.audit_events as audit_row
  join app.role_brains as brain_row on brain_row.role_id = '00000000-0000-4000-8000-000000031431'
  where audit_row.action = 'autonomous_sourcing.cycle_requested'
    and audit_row.resource_id = pg_temp.cyc(31)$$),
  'member:true:true:1:a5000000-0000-4000-8000-000000000001:true',
  'the audit row names the Member, the key, the policy and the Role Brain version');
select is(pg_temp.q($$select record_row.status || ':' || record_row.resource_type || ':'
    || (record_row.resource_id = pg_temp.cyc(31))::text || ':'
    || (record_row.expires_at = record_row.started_at + interval '24 hours')::text
  from app.idempotency_records as record_row
  where record_row.scope = 'autonomous_sourcing.cycle:00000000-0000-4000-8000-000000031431'$$),
  'completed:autonomous_sourcing_cycle:true:true',
  'the idempotency record is completed for 24 hours');
reset role;

-- The claim. A newer draft of the Role Brain must not change what the cycle reads.
select pg_temp.x($$
  with new_version as (
    insert into app.role_brain_versions (id, role_brain_id, version_number, source,
      schema_version, content_checksum, section_coverage_json, created_by_member_id,
      seniority_band_json)
    select '00000000-0000-4000-8000-0000000314b1', brain.id, 2, 'human_edit', 1,
      'cycle-fixture-draft', '{}'::jsonb, '00000000-0000-4000-8000-000000031411',
      '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
    from app.role_brains as brain where brain.role_id = '00000000-0000-4000-8000-000000031431'
    returning id
  ), new_item as (
    insert into app.role_brain_items (role_brain_version_id, stable_key, section,
      display_text, ordinal, origin_kind, created_by_member_id)
    select new_version.id, 'target-1', 'target_company', 'Newer Co', 0, 'human_authored',
      '00000000-0000-4000-8000-000000031411' from new_version
    returning role_brain_version_id
  )
  update app.role_brains set current_version_id = '00000000-0000-4000-8000-0000000314b1'
  where role_id = '00000000-0000-4000-8000-000000031431'$$);

set local role provena_worker;
select is(pg_temp.claim(null), 'not_found', 'a missing cycle id is not found');
select is(pg_temp.claim(pg_catalog.gen_random_uuid()), 'not_found', 'an unknown cycle is not found');
select is(pg_temp.claim(pg_temp.cyc(31)), 'claimed', 'a queued cycle is claimed');
select is(pg_temp.q($$select (entry.role_id = '00000000-0000-4000-8000-000000031431')::text || ':'
    || (entry.company_id = '00000000-0000-4000-8000-000000031421')::text || ':'
    || (entry.lease_expires_at = pg_catalog.transaction_timestamp() + interval '660 seconds')::text
  from pg_temp.cycle_tokens as entry where entry.cycle_id = pg_temp.cyc(31)$$),
  'true:true:true', 'the claim names the Role and Company and holds a 660 second lease');
select is(pg_temp.q($$select (select pg_catalog.string_agg(item.value ->> 'queryText', '|'
      order by item.ordinality)
    from pg_catalog.jsonb_array_elements(entry.pending_json) with ordinality as item(value, ordinality))
  from pg_temp.cycle_tokens as entry where entry.cycle_id = pg_temp.cyc(31)$$),
  'Stripe|Acme Robotics, Inc.|Quill Data',
  'the claim lists the target company items of the pinned version once each, in order, with spaces collapsed');
select is(pg_temp.q($$select pg_catalog.string_agg(target_row.rank::text || '=' || target_row.name,
    '|' order by target_row.rank)
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000000031431'$$),
  '1=Stripe|2=Acme Robotics, Inc.|3=Quill Data',
  'the targets come only from the pinned version: no newer draft, no blank item, no other section');
select is(pg_temp.q($$select pg_catalog.count(*)::text || ':'
    || (pg_catalog.bool_and((target_row.source_group = 'mentioned'
      and target_row.provider = 'exa' and target_row.status = 'pending_lookup'
      and target_row.provider_company_id is null and target_row.status_reason is null
      and target_row.mentioned_in_role_brain_version_id
        = (select cycle_row.role_brain_version_id
          from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cyc(31))
      and target_row.source_key ~ '^[0-9a-f]{64}$')))::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000000031431'$$),
  '3:true', 'every target is a mentioned company waiting for its lookup, pinned to the cycle version');
select is(pg_temp.q($$select (target_row.source_key = pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to('stripe', 'UTF8'), 'sha256'), 'hex'))::text || ':'
    || target_row.source_text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000000031431' and target_row.rank = 1$$),
  'true:Stripe', 'the source key is the sha256 of the lower-cased item text');
select is(pg_temp.q($$select cycle_row.status || ':' || (cycle_row.started_at is not null)::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cyc(31)$$),
  'planning:true', 'the first claim moves the cycle to planning');
select is(pg_temp.q($$select job_row.status::text || ':' || job_row.execution_attempt_count::text
    || ':' || (job_row.claim_token = pg_temp.tok(pg_temp.cyc(31)))::text
  from app.job_runs as job_row join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.job_run_id = job_row.id where cycle_row.id = pg_temp.cyc(31)$$),
  'processing:1:true', 'the job run is processing under the claim token');
select is(pg_temp.claim(pg_temp.cyc(31)), 'busy',
  'a second claim during the lease is busy and mints no token');
select is(pg_temp.q($$select (job_row.claim_token = pg_temp.tok(pg_temp.cyc(31)))::text
  from app.job_runs as job_row join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.job_run_id = job_row.id where cycle_row.id = pg_temp.cyc(31)$$),
  'true', 'the busy claim left the first claimant''s token in place');

-- Begin: the fence in front of the provider.
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 1), null,
  pg_catalog.gen_random_uuid()), 'stale', 'a begin with another claim token is stale');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 1), 'other_reason'),
  'invalid_request', 'a skip reason other than query_refused is an invalid request');
select is((select door.outcome from private.begin_autonomous_sourcing_target_lookup(
  null, pg_temp.tok(pg_temp.cyc(31)), pg_temp.tgt(pg_temp.cyc(31), 1), null) as door),
  'invalid_request', 'a begin without a cycle is an invalid request');
select is((select door.outcome from private.begin_autonomous_sourcing_target_lookup(
  pg_catalog.gen_random_uuid(), pg_temp.tok(pg_temp.cyc(31)),
  pg_temp.tgt(pg_temp.cyc(31), 1), null) as door),
  'not_found', 'a begin for an unknown cycle is not found');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_catalog.gen_random_uuid()), 'not_found',
  'a begin for a company that is not a target of the cycle is not found');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 1)), 'admitted',
  'a waiting company is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 1)),
  'already_dispatched', 'a company with a live lookup is never admitted twice');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(31), 1))), 'dispatching:-:-:-',
  'the admitted lookup is dispatching with no cost yet');
select is(pg_temp.q($$select lookup_row.query_text || ':' || (lookup_row.role_id
    = '00000000-0000-4000-8000-000000031431')::text from app.autonomous_sourcing_company_lookups
  as lookup_row where lookup_row.target_company_id = pg_temp.tgt(pg_temp.cyc(31), 1)$$),
  'Stripe:true', 'the lookup records the text it sends');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 2), 'query_refused'),
  'skipped', 'a refused query is skipped');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(31), 2)), 'not_found:query_refused',
  'a skipped company is not found with its reason');
select is(pg_temp.q($$select pg_catalog.count(*)::text from app.autonomous_sourcing_company_lookups
  as lookup_row where lookup_row.target_company_id = pg_temp.tgt(pg_temp.cyc(31), 2)$$),
  '0', 'a skipped company has no lookup row');

-- Release is refused while a lookup is dispatching.
select is((select door.outcome from private.release_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_temp.tok(pg_temp.cyc(31))) as door), 'invalid_state',
  'a claim is not released while a lookup is dispatching');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_temp.tok(pg_temp.cyc(31)), null) as door), 'invalid_state',
  'a cycle is not finalized while a lookup is dispatching');

-- Record the first lookup: resolved, with a cost the provider reported.
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 1), 'resolved', 'exa-stripe', 'Stripe',
  'stripe.com', 6800, true), 'recorded', 'a resolved lookup is recorded');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(31), 1)), 'queued:-',
  'a resolved company is queued');
select is(pg_temp.q($$select target_row.provider_company_id || ':' || target_row.name || ':'
    || target_row.domain from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = pg_temp.tgt(pg_temp.cyc(31), 1)$$), 'exa-stripe:Stripe:stripe.com',
  'a resolved company keeps the provider id, name and domain');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(31), 1))), 'resolved:-:6800:true',
  'the lookup records the reported cost');
select is(pg_temp.q($$select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles
  as cycle_row where cycle_row.id = pg_temp.cyc(31)$$), '6800',
  'the lookup cost is added to the cycle');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 1), 'resolved', 'exa-stripe', 'Stripe',
  'stripe.com', 6800, true), 'unchanged', 'recording the same lookup again changes nothing');
select is(pg_temp.q($$select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles
  as cycle_row where cycle_row.id = pg_temp.cyc(31)$$), '6800',
  'the repeat added no cost');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 1)),
  'already_dispatched', 'a company that was looked up is never admitted again');

-- Invalid records change nothing.
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 3)), 'admitted',
  'the third company is admitted');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'unknown'), 'invalid_request',
  'an outcome outside the closed set is an invalid request');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'resolved'), 'invalid_request',
  'a resolved lookup without a provider company is an invalid request');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'resolved', pg_catalog.repeat('x', 65),
  'Quill Data'), 'invalid_request', 'a provider company id past 64 characters is invalid');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'unresolved', 'exa-x'),
  'invalid_request', 'an unresolved lookup names no company');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'unresolved', null, null, null, -1),
  'invalid_request', 'a negative cost is an invalid request');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'unresolved', null, null, null,
  1000000001), 'invalid_request', 'a cost past $1,000 is an invalid request');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'failed'), 'invalid_request',
  'a failed lookup without an error code is an invalid request');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'failed', null, null, null, 0, false,
  'lookup_interrupted'), 'invalid_request', 'only the doors set the interruption code');
select is((select door.outcome from private.record_autonomous_sourcing_target_lookup(
  pg_catalog.gen_random_uuid(), 'unresolved', null, null, null, 7000, false, null) as door),
  'not_found', 'recording an unknown lookup is not found');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(31), 3))), 'dispatching:-:-:-',
  'no invalid record settled the lookup');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(31), 3), 'unresolved'), 'recorded',
  'an unresolved lookup is recorded with the standard cost');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(31), 3)), 'not_found:no_match',
  'an unresolved company is not found and is never searched');

-- Release, then claim again: a new token, and the old one is stale.
select is((select door.outcome from private.release_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_catalog.gen_random_uuid()) as door), 'stale',
  'a release with another token is stale');
select is((select door.outcome from private.release_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_temp.tok(pg_temp.cyc(31))) as door), 'released',
  'a claim is released once no lookup is dispatching');
select is(pg_temp.q($$select job_row.status::text || ':' || (job_row.claim_token is null)::text
    || ':' || (job_row.lease_expires_at is null)::text from app.job_runs as job_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
  where cycle_row.id = pg_temp.cyc(31)$$), 'pending:true:true',
  'a released job run is pending with no token or lease');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 3)), 'stale',
  'a released claim fences every later begin');
select is((select door.outcome from private.release_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_temp.tok(pg_temp.cyc(31))) as door), 'stale',
  'a claim is released once');
select is(pg_temp.claim(pg_temp.cyc(31)), 'claimed', 'the next step claims cleanly');
select is(pg_temp.q($$select coalesce((select pg_catalog.jsonb_array_length(entry.pending_json)::text
  from pg_temp.cycle_tokens as entry where entry.cycle_id = pg_temp.cyc(31)), '-')$$), '0',
  'every company is settled, so the claim lists no lookup');

-- Finalize.
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_temp.tok(pg_temp.cyc(31)), 'made_up') as door), 'invalid_request',
  'a stop reason outside the closed set is an invalid request');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_catalog.gen_random_uuid(), null) as door), 'stale',
  'a finalize with another token is stale');
select is((select door.targets_count::text || ':' || door.resolved_count::text || ':'
    || door.unresolved_count::text || ':' || door.pending_count::text || ':' || door.outcome
  from private.finalize_autonomous_sourcing_cycle(pg_temp.cyc(31),
    pg_temp.tok(pg_temp.cyc(31)), null) as door), '3:1:2:0:completed',
  'a finalize counts the identified, not identified and waiting companies');
select is(pg_temp.q($$select cycle_row.status || ':' || cycle_row.companies_planned::text || ':'
    || coalesce(cycle_row.stop_reason, '-') || ':' || (cycle_row.completed_at is not null)::text
    || ':' || cycle_row.cost_micro_usd::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cyc(31)$$),
  'completed:0:-:true:13800',
  'the cycle is completed with no company planned before a persona is ready, and its cost');
select is(pg_temp.q($$select job_row.status::text || ':' || (job_row.claim_token is null)::text
    || ':' || (job_row.output_summary_json ->> 'targetsCount') || ':'
    || (job_row.output_summary_json ->> 'resolvedCount') || ':'
    || (job_row.output_summary_json ->> 'unresolvedCount') || ':'
    || (job_row.output_summary_json ->> 'pendingCount')
  from app.job_runs as job_row join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.job_run_id = job_row.id where cycle_row.id = pg_temp.cyc(31)$$),
  'succeeded:true:3:1:2:0', 'the job run succeeded with the counts');
select is(pg_temp.q($$select audit_row.actor_kind::text || ':' || (audit_row.after_json ->> 'costMicroUsd')
    || ':' || (audit_row.after_json ->> 'targetsCount')
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.cycle_completed'
    and audit_row.resource_id = pg_temp.cyc(31)$$), 'system:13800:3',
  'the completion wrote one audit row with the counts and the cost');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(31), pg_temp.tok(pg_temp.cyc(31)), null) as door), 'replayed',
  'finalizing a completed cycle again is a replay');
select is(pg_temp.claim(pg_temp.cyc(31)), 'stale', 'a completed cycle cannot be claimed');
select is(pg_temp.begin_lookup(pg_temp.cyc(31), pg_temp.tgt(pg_temp.cyc(31), 3)), 'stale',
  'a completed cycle admits no lookup');
reset role;

-- Every lookup outcome and its effect on the company, on Role 45.
set local role provena_web;
select is(pg_temp.req(45), 'requested:1:false', 'the outcomes Role starts a cycle');
set local role provena_worker;
select is(pg_temp.claim(pg_temp.cyc(45)), 'claimed', 'the outcomes cycle is claimed');
select is(pg_temp.begin_lookup(pg_temp.cyc(45), pg_temp.tgt(pg_temp.cyc(45), 1)), 'admitted',
  'company one is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(45), pg_temp.tgt(pg_temp.cyc(45), 2)), 'admitted',
  'company two is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(45), pg_temp.tgt(pg_temp.cyc(45), 3)), 'admitted',
  'company three is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(45), pg_temp.tgt(pg_temp.cyc(45), 4)), 'admitted',
  'company four is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(45), pg_temp.tgt(pg_temp.cyc(45), 5)), 'admitted',
  'company five is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(45), pg_temp.tgt(pg_temp.cyc(45), 6)), 'admitted',
  'company six is admitted');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 1), 'resolved', 'exa-alpha', 'Alpha One Inc',
  'alpha.example'), 'recorded', 'company one resolves');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 2), 'resolved', 'exa-alpha', 'Alpha One Inc',
  null), 'recorded', 'company two resolves to the same provider company');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 3), 'unresolved'), 'recorded',
  'company three has no match');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 4), 'failed', null, null, null, 0, false,
  'provider_response_malformed'), 'recorded', 'company four fails');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 5), 'ambiguous', null, null, null, 7000,
  false, 'provider_timeout'), 'recorded', 'company five is ambiguous');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 6), 'not_sent', null, null, null, 0, false,
  'provider_rate_limited'), 'recorded', 'company six was never sent');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(45), 1)), 'queued:-', 'a resolved company is queued');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(45), 2)), 'dropped:duplicate_company',
  'a company the Role already holds is dropped as a duplicate');
select is(pg_temp.q($$select coalesce(target_row.provider_company_id, '-') || ':' || target_row.name
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.id = pg_temp.tgt(pg_temp.cyc(45), 2)$$), '-:Beta Two',
  'the duplicate keeps its own name and takes no provider id');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(45), 3)), 'not_found:no_match',
  'an unresolved company has no match');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(45), 4)), 'not_found:lookup_failed',
  'a failed lookup leaves the company not found');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(45), 5)), 'not_found:lookup_ambiguous',
  'an ambiguous lookup leaves the company not found');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(45), 6)), 'pending_lookup:-',
  'a lookup that was never sent leaves the company waiting');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(45), 4))),
  'failed:provider_response_malformed:0:false', 'the failed lookup keeps its code and zero cost');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(45), 5))),
  'ambiguous:provider_timeout:7000:false', 'an ambiguous lookup is charged the standard price');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(45), 6))),
  'not_sent:provider_rate_limited:0:false', 'a lookup never sent costs nothing');
select is(pg_temp.q($$select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles
  as cycle_row where cycle_row.id = pg_temp.cyc(45)$$), '28000',
  'the cycle cost is the sum of what the lookups cost');
select is(pg_temp.q($$select (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies
  as target_row where target_row.role_id = '00000000-0000-4000-8000-000000031445'
    and target_row.status in ('queued', 'searching', 'exhausted')
    and target_row.provider_company_id is null)::text$$), '0',
  'no company without a provider id is searchable');
select is(pg_temp.begin_lookup(pg_temp.cyc(45), pg_temp.tgt(pg_temp.cyc(45), 6)), 'admitted',
  'a company whose lookup was never sent is admitted again');
select is(pg_temp.q($$select pg_catalog.count(*)::text from app.autonomous_sourcing_company_lookups
  as lookup_row where lookup_row.target_company_id = pg_temp.tgt(pg_temp.cyc(45), 6)$$), '2',
  'the second attempt is a new lookup beside the one never sent');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 6), 'unresolved'), 'recorded',
  'the retried company settles');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(45), 6), 'resolved', 'exa-zeta', 'Zeta', null),
  'unchanged', 'a settled lookup keeps its first outcome');

-- A cycle that stopped early is completed with its reason, not failed.
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(45), pg_temp.tok(pg_temp.cyc(45)), 'provider_rate_limited') as door), 'completed',
  'a cycle stopped by the provider is finalized with its reason');
select is(pg_temp.q($$select cycle_row.status || ':' || cycle_row.stop_reason
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cyc(45)$$),
  'completed:provider_rate_limited', 'the stop reason is kept on the completed cycle');
reset role;

-- Caps: the cycle cap, then the monthly cap with a lookup already reserved.
set local role provena_web;
select is(pg_temp.req(47), 'requested:1:false', 'the cycle cap Role starts a cycle');
select is(pg_temp.req(48), 'requested:1:false', 'the reserved cap Role starts a cycle');
select is(pg_temp.req(49), 'requested:1:false', 'the switch-off Role starts a cycle');
select is(pg_temp.req(50), 'requested:1:false', 'the role-stops Role starts a cycle');
set local role provena_worker;
select is(pg_temp.claim(pg_temp.cyc(47)), 'claimed', 'the cycle cap cycle is claimed');
select pg_temp.x($$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 - 13999
  where id = pg_temp.cyc(47)$$);
select is(pg_temp.begin_lookup(pg_temp.cyc(47), pg_temp.tgt(pg_temp.cyc(47), 1)), 'admitted',
  'a lookup that fits under the cycle cap is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(47), pg_temp.tgt(pg_temp.cyc(47), 2)),
  'cycle_cap_reached', 'a second lookup is refused once the reserved lookup would pass the cycle cap');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(47), 2)), 'pending_lookup:-',
  'the refused company is left waiting for a later cycle');

select is(pg_temp.claim(pg_temp.cyc(48)), 'claimed', 'the reserved cap cycle is claimed');
select is(pg_temp.begin_lookup(pg_temp.cyc(48), pg_temp.tgt(pg_temp.cyc(48), 1)), 'admitted',
  'a lookup that fits under the monthly cap is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(48), pg_temp.tgt(pg_temp.cyc(48), 2)),
  'monthly_cap_reached', 'the monthly cap counts the lookup already dispatching');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(48), 1), 'unresolved'), 'recorded',
  'the reserved lookup settles');
select is(pg_temp.q($$select pg_catalog.count(*)::text from app.autonomous_sourcing_company_lookups
  as lookup_row where lookup_row.cycle_id = pg_temp.cyc(48)$$), '1',
  'the refused company has no lookup');

-- The switch and the Role are checked before every paid call.
select is(pg_temp.claim(pg_temp.cyc(49)), 'claimed', 'the switch-off cycle is claimed');
select pg_temp.x($$update app.autonomous_sourcing_settings set enabled = false
  where role_id = '00000000-0000-4000-8000-000000031449'$$);
select is(pg_temp.begin_lookup(pg_temp.cyc(49), pg_temp.tgt(pg_temp.cyc(49), 1)), 'not_enabled',
  'a lookup is refused after the switch is turned off');
select is(pg_temp.claim(pg_temp.cyc(50)), 'claimed', 'the role-stops cycle is claimed');
select pg_temp.x($$update app.roles set status = 'paused', paused_at = pg_catalog.now()
  where id = '00000000-0000-4000-8000-000000031450'$$);
select is(pg_temp.begin_lookup(pg_temp.cyc(50), pg_temp.tgt(pg_temp.cyc(50), 1)), 'role_inactive',
  'a lookup is refused once the Role is no longer active');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(49), pg_temp.tok(pg_temp.cyc(49)), 'not_enabled') as door), 'completed',
  'a cycle the switch stopped completes with that reason');
select is(pg_temp.q($$select cycle_row.status || ':' || cycle_row.stop_reason || ':'
    || cycle_row.companies_planned::text from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = pg_temp.cyc(49)$$), 'completed:not_enabled:0',
  'the stopped cycle plans no company');
reset role;

-- At most 50 companies, one per item text.
set local role provena_web;
select is(pg_temp.req(51), 'requested:1:false', 'the many-targets Role starts a cycle');
set local role provena_worker;
select is(pg_temp.claim(pg_temp.cyc(51)), 'claimed', 'the many-targets cycle is claimed');
select is(pg_temp.q($$select pg_catalog.count(*)::text || ':' || pg_catalog.min(target_row.rank)::text
    || ':' || pg_catalog.max(target_row.rank)::text || ':' || pg_catalog.max(target_row.name)
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000000031451'$$),
  '50:1:50:Company 50', 'a cycle reads the first 50 target companies and no more');
select is(pg_temp.q($$select pg_catalog.jsonb_array_length(entry.pending_json)::text
  from pg_temp.cycle_tokens as entry where entry.cycle_id = pg_temp.cyc(51)$$), '50',
  'the claim lists all 50 for lookup');
reset role;

-- A crash: a lookup left dispatching is never sent again.
create temporary table crash_token (value uuid) on commit drop;
grant all on crash_token to public;
set local role provena_web;
select is(pg_temp.req(46), 'requested:1:false', 'the crash Role starts a cycle');
set local role provena_worker;
select is(pg_temp.claim(pg_temp.cyc(46)), 'claimed', 'the crash cycle is claimed');
select is(pg_temp.begin_lookup(pg_temp.cyc(46), pg_temp.tgt(pg_temp.cyc(46), 1)), 'admitted',
  'the first company is dispatched');
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  pg_temp.cyc(46)) as door), 'busy', 'a live lease holds off dead-lettering');
select is((select door.retry_at is not null from private.dead_letter_autonomous_sourcing_cycle(
  pg_temp.cyc(46)) as door), true, 'a busy dead-letter names when the lease ends');
select pg_temp.x($$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
  where id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = pg_temp.cyc(46))$$);
select is(pg_temp.begin_lookup(pg_temp.cyc(46), pg_temp.tgt(pg_temp.cyc(46), 2)), 'stale',
  'a begin under an expired lease is stale');
select is((select door.outcome from private.release_autonomous_sourcing_cycle(
  pg_temp.cyc(46), pg_temp.tok(pg_temp.cyc(46))) as door), 'stale',
  'a release under an expired lease is stale');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(46), 1))), 'dispatching:-:-:-',
  'the lookup is still dispatching until the next claim');
insert into crash_token (value)
  select entry.claim_token from pg_temp.cycle_tokens as entry
  where entry.cycle_id = pg_temp.cyc(46);
select is(pg_temp.claim(pg_temp.cyc(46)), 'claimed', 'the next claim takes over the cycle');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(46), 1))),
  'interrupted:lookup_interrupted:7000:false',
  'the lookup the crash left is interrupted and charged the standard price');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(46), 1)), 'not_found:lookup_interrupted',
  'its company is not found, with the interruption as the reason');
select is(pg_temp.q($$select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles
  as cycle_row where cycle_row.id = pg_temp.cyc(46)$$), '7000',
  'the charge is added to the cycle');
select is(pg_temp.q($$select pg_catalog.string_agg(item.value ->> 'queryText', '|')
  from pg_temp.cycle_tokens as entry, pg_catalog.jsonb_array_elements(entry.pending_json)
    as item(value) where entry.cycle_id = pg_temp.cyc(46)$$), 'Next Co',
  'the new claim never offers the interrupted company again');
select is(pg_temp.begin_lookup(pg_temp.cyc(46), pg_temp.tgt(pg_temp.cyc(46), 1)),
  'already_dispatched', 'the interrupted company is not admitted again');
select is(pg_temp.q($$select pg_catalog.count(*)::text from app.autonomous_sourcing_company_lookups
  as lookup_row where lookup_row.target_company_id = pg_temp.tgt(pg_temp.cyc(46), 1)$$), '1',
  'no second lookup was written for it');
select is(pg_temp.begin_lookup(pg_temp.cyc(46), pg_temp.tgt(pg_temp.cyc(46), 1), null,
  (select crash.value from crash_token as crash)), 'stale',
  'the crashed claimant''s token is fenced out');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(46), 1), 'unresolved', null, null, null, 7000,
  false), 'unchanged', 'a late answer without a reported cost leaves the estimate');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(46), 1), 'unresolved', null, null, null, 6500,
  true), 'late_cost_recorded', 'a late answer with a reported cost replaces the estimate');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(46), 1))),
  'interrupted:lookup_interrupted:6500:true', 'the lookup keeps its interrupted status');
select is(pg_temp.q($$select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles
  as cycle_row where cycle_row.id = pg_temp.cyc(46)$$), '6500',
  'the cycle holds the difference, not both charges');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(46), 1), 'unresolved', null, null, null, 6500,
  true), 'unchanged', 'the same late cost again changes nothing');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(46), 1)), 'not_found:lookup_interrupted',
  'a late answer never revives the company');

-- A result is kept even after the lease that dispatched it ended.
select is(pg_temp.begin_lookup(pg_temp.cyc(46), pg_temp.tgt(pg_temp.cyc(46), 2)), 'admitted',
  'the second company is dispatched under the new claim');
select pg_temp.x($$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
  where id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = pg_temp.cyc(46))$$);
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(46), 2), 'resolved', 'exa-next', 'Next Co', null,
  6000, true), 'recorded', 'the record door is not fenced by the claim');
select is(pg_temp.tstate(pg_temp.tgt(pg_temp.cyc(46), 2)), 'queued:-',
  'the company that answered after the lease is queued');
select is(pg_temp.claim(pg_temp.cyc(46)), 'claimed', 'the cycle can be claimed again');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(46), pg_temp.tok(pg_temp.cyc(46)), null) as door), 'completed',
  'the recovered cycle completes');
reset role;

-- A Role Brain change: only companies of the cycle's version are re-pinned, and a
-- company that was already looked up is never looked up again.
set local role provena_web;
select is(pg_temp.req(52), 'requested:1:false', 'the reuse Role starts a cycle');
set local role provena_worker;
select is(pg_temp.claim(pg_temp.cyc(52)), 'claimed', 'the first reuse cycle is claimed');
select is(pg_temp.begin_lookup(pg_temp.cyc(52), pg_temp.tgt(pg_temp.cyc(52), 1)), 'admitted',
  'reuse company one is dispatched');
select is(pg_temp.begin_lookup(pg_temp.cyc(52), pg_temp.tgt(pg_temp.cyc(52), 2)), 'admitted',
  'reuse company two is dispatched');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(52), 1), 'resolved', 'exa-reuse', 'Reuse One',
  'reuse.example'), 'recorded', 'reuse company one resolves');
select is(pg_temp.rec(pg_temp.tgt(pg_temp.cyc(52), 2), 'not_sent', null, null, null, 0, false,
  'provider_unavailable'), 'recorded', 'reuse company two is never sent');
select is((select door.outcome from private.finalize_autonomous_sourcing_cycle(
  pg_temp.cyc(52), pg_temp.tok(pg_temp.cyc(52)), 'provider_unavailable') as door), 'completed',
  'the first reuse cycle completes with the provider unavailable');
reset role;
select pg_temp.x($$
  with new_version as (
    insert into app.role_brain_versions (id, role_brain_id, version_number, source,
      schema_version, content_checksum, section_coverage_json, created_by_member_id,
      seniority_band_json)
    select '00000000-0000-4000-8000-0000000314b2', brain.id, 2, 'human_edit', 1,
      'cycle-fixture-reuse-2', '{}'::jsonb, '00000000-0000-4000-8000-000000031411',
      '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
    from app.role_brains as brain where brain.role_id = '00000000-0000-4000-8000-000000031452'
    returning id
  ), new_items as (
    insert into app.role_brain_items (role_brain_version_id, stable_key, section,
      display_text, ordinal, origin_kind, created_by_member_id)
    select new_version.id, 'target-' || item.ordinality::text, 'target_company', item.name,
      (item.ordinality - 1)::integer, 'human_authored', '00000000-0000-4000-8000-000000031411'
    from new_version, (values ('reuse one', 1), ('Reuse Three', 2)) as item(name, ordinality)
    returning role_brain_version_id
  )
  update app.role_brains set current_version_id = '00000000-0000-4000-8000-0000000314b2',
    latest_approved_version_id = '00000000-0000-4000-8000-0000000314b2'
  where role_id = '00000000-0000-4000-8000-000000031452'$$);
set local role provena_web;
select is(pg_temp.req(52), 'requested:2:false', 'the reuse Role starts a second cycle');
set local role provena_worker;
select is(pg_temp.claim(pg_temp.cyc(52)), 'claimed', 'the second reuse cycle is claimed');
select is(pg_temp.q($$select (select pg_catalog.string_agg(item.value ->> 'queryText', '|'
      order by item.ordinality)
    from pg_catalog.jsonb_array_elements(entry.pending_json) with ordinality as item(value, ordinality))
  from pg_temp.cycle_tokens as entry where entry.cycle_id = pg_temp.cyc(52)$$), 'Reuse Three',
  'only the new company is looked up: one the Role already resolved is reused');
select is(pg_temp.q($$select pg_catalog.count(*)::text from app.autonomous_sourcing_target_companies
  as target_row where target_row.role_id = '00000000-0000-4000-8000-000000031452'$$), '3',
  'a company with the same text in another case is the same company');
select is(pg_temp.q($$select (target_row.mentioned_in_role_brain_version_id
    = '00000000-0000-4000-8000-0000000314b2')::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000000031452'
    and target_row.name = 'Reuse One'$$), 'true',
  'the reused company is pinned to the newer version');
select is(pg_temp.q($$select (target_row.mentioned_in_role_brain_version_id
    = (select brain.latest_approved_version_id from app.role_brains as brain
      where brain.role_id = '00000000-0000-4000-8000-000000031452'))::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000000031452'
    and target_row.name = 'Reuse Two'$$), 'false',
  'a company the newer version no longer lists stays with the older one');
select is(pg_temp.begin_lookup(pg_temp.cyc(52), pg_temp.tgt(pg_temp.cyc(52), 2)), 'admitted',
  'the new company is admitted');
select is(pg_temp.begin_lookup(pg_temp.cyc(52), pg_temp.tgt(pg_temp.cyc(52), 1)),
  'already_dispatched', 'the reused company is not looked up again');
select is(pg_temp.q($$select pg_catalog.count(*)::text from app.autonomous_sourcing_company_lookups
  as lookup_row where lookup_row.role_id = '00000000-0000-4000-8000-000000031452'$$), '3',
  'the Role has three lookup rows: one resolved, one never sent and one dispatching');
reset role;

-- Fail and dead-letter end a cycle without a later claim finding work.
set local role provena_web;
select is(pg_temp.req(55), 'requested:1:false', 'the failing Role starts a cycle');
set local role provena_worker;
select is(pg_temp.claim(pg_temp.cyc(55)), 'claimed', 'the failing cycle is claimed');
select is(pg_temp.begin_lookup(pg_temp.cyc(55), pg_temp.tgt(pg_temp.cyc(55), 1)), 'admitted',
  'the failing cycle dispatches a lookup');
select is((select door.outcome from private.fail_autonomous_sourcing_cycle(
  pg_temp.cyc(55), pg_temp.tok(pg_temp.cyc(55)), 'made_up') as door), 'invalid_request',
  'a failure code outside the closed set is an invalid request');
select is((select door.outcome from private.fail_autonomous_sourcing_cycle(
  pg_temp.cyc(55), pg_catalog.gen_random_uuid(), 'provider_credits_exhausted') as door), 'stale',
  'a failure under another token is stale');
select is((select door.outcome from private.fail_autonomous_sourcing_cycle(
  pg_temp.cyc(55), pg_temp.tok(pg_temp.cyc(55)), 'provider_credits_exhausted') as door), 'failed',
  'a claimed cycle fails when the provider refuses the engine');
select is(pg_temp.q($$select cycle_row.status || ':' || cycle_row.failure_reason || ':'
    || (cycle_row.completed_at is not null)::text || ':' || cycle_row.cost_micro_usd::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cyc(55)$$),
  'failed:provider_credits_exhausted:true:7000',
  'the failed cycle keeps its reason and is charged for the lookup that was dispatching');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(55), 1))),
  'interrupted:lookup_interrupted:7000:false', 'the dispatching lookup was interrupted');
select is(pg_temp.q($$select job_row.status::text || ':' || job_row.error_code || ':'
    || (job_row.claim_token is null)::text from app.job_runs as job_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
  where cycle_row.id = pg_temp.cyc(55)$$), 'failed:provider_credits_exhausted:true',
  'the job run failed with the code and released its token');
select is(pg_temp.q($$select count(*)::text from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.cycle_failed'
    and audit_row.resource_id = pg_temp.cyc(55)$$), '1', 'the failure wrote one audit row');
select is(pg_temp.claim(pg_temp.cyc(55)), 'stale', 'a failed cycle cannot be claimed');
select is((select door.outcome from private.fail_autonomous_sourcing_cycle(
  pg_temp.cyc(55), pg_temp.tok(pg_temp.cyc(55)), 'provider_credits_exhausted') as door), 'stale',
  'a cycle fails once');
reset role;

set local role provena_web;
select is(pg_temp.req(54), 'requested:1:false', 'the dead-letter Role starts a cycle');
set local role provena_worker;
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  null) as door), 'not_found', 'dead-lettering without a cycle is not found');
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  pg_catalog.gen_random_uuid()) as door), 'not_found',
  'dead-lettering an unknown cycle is not found');
select is(pg_temp.claim(pg_temp.cyc(54)), 'claimed', 'the dead-letter cycle is claimed');
select is(pg_temp.begin_lookup(pg_temp.cyc(54), pg_temp.tgt(pg_temp.cyc(54), 1)), 'admitted',
  'the dead-letter cycle dispatches a lookup');
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  pg_temp.cyc(54)) as door), 'busy', 'a live lease holds off dead-lettering');
select pg_temp.x($$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
  where id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = pg_temp.cyc(54))$$);
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  pg_temp.cyc(54)) as door), 'dead_lettered', 'an abandoned cycle is dead-lettered');
select is(pg_temp.q($$select cycle_row.status || ':' || cycle_row.failure_reason || ':'
    || cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = pg_temp.cyc(54)$$), 'failed:workflow_retries_exhausted:7000',
  'the dead-lettered cycle failed and was charged for the lookup it abandoned');
select is(pg_temp.q($$select job_row.status::text || ':' || job_row.error_code || ':'
    || (job_row.claim_token is null)::text from app.job_runs as job_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
  where cycle_row.id = pg_temp.cyc(54)$$), 'dead_lettered:workflow_retries_exhausted:true',
  'the job run is dead-lettered');
select is(pg_temp.lstate(pg_temp.lk(pg_temp.tgt(pg_temp.cyc(54), 1))),
  'interrupted:lookup_interrupted:7000:false', 'its lookup is interrupted, not sent again');
select is((select door.outcome from private.dead_letter_autonomous_sourcing_cycle(
  pg_temp.cyc(54)) as door), 'replayed', 'dead-lettering again is a replay');
reset role;

-- The Role read.
select pg_temp.x($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group, source_text, source_key, mentioned_in_role_brain_version_id, rank)
  select '00000000-0000-4000-8000-000000031444', 'Bulk Co ' || bulk.n, 'mentioned',
    'Bulk Co ' || bulk.n, pg_catalog.lpad(bulk.n::text, 64, '0'),
    (select brain.latest_approved_version_id from app.role_brains as brain
     where brain.role_id = '00000000-0000-4000-8000-000000031444'), bulk.n + 10
  from pg_catalog.generate_series(1, 198) as bulk(n)$$);
create function pg_temp.load_role(p_role integer, p_member integer default 11,
  p_auth text default '00000000-0000-4000-8000-000000031401')
returns table (outcome text, role_json jsonb, cycle_json jsonb, spend_json jsonb,
  targets_json jsonb, targets_truncated boolean) language sql as $function$
  select * from private.load_autonomous_sourcing_role(pg_temp.tid(p_member), p_auth::uuid,
    pg_temp.tid(p_role))
$function$;
grant execute on function pg_temp.load_role(integer, integer, text) to public;
create temporary table load_baseline (value text) on commit drop;
grant all on load_baseline to public;
insert into load_baseline values (pg_temp.counts());
set local role provena_web;

select is((select loaded.outcome || ':' || loaded.targets_truncated::text
  from pg_temp.load_role(31) as loaded), 'loaded:false', 'an active Member loads a Role');
select is((select loaded.role_json from pg_temp.load_role(31) as loaded),
  '{"roleId": "00000000-0000-4000-8000-000000031431", "roleTitle": "Ready Role",
    "companyId": "00000000-0000-4000-8000-000000031421", "companyName": "Cycle Alpha",
    "enabled": true, "pauseReason": null, "startBlocker": "role_brain_not_approved"}'::jsonb,
  'the Role read names the Role, its Company, the switch and why a cycle cannot start');
select is((select loaded.cycle_json - 'startedAt' - 'completedAt' - 'cycleId' - 'roleBrainVersionId'
  from pg_temp.load_role(31) as loaded),
  '{"cycleNumber": 1, "status": "completed", "trigger": "manual", "stopReason": null,
    "failureReason": null, "costMicroUsd": 13800}'::jsonb,
  'the latest cycle is reported with its state, cost and no stop reason');
select is((select (loaded.cycle_json ->> 'cycleId') = pg_temp.cyc(31)::text
    and (loaded.cycle_json ->> 'startedAt') is not null
    and (loaded.cycle_json ->> 'completedAt') is not null
  from pg_temp.load_role(31) as loaded), true,
  'the latest cycle carries its id and its start and end times');
select is((select loaded.spend_json from pg_temp.load_role(31) as loaded),
  '{"monthSpendMicroUsd": 13800, "monthlyCapMicroUsd": 500000000, "cycleCapMicroUsd": 75000000,
    "policyVersionId": "a5000000-0000-4000-8000-000000000001"}'::jsonb,
  'the spend is this month''s cycle cost against the cap and the policy cycle cap');
select is((select pg_catalog.string_agg(item.value ->> 'name' || '/' || (item.value ->> 'status')
    || '/' || coalesce(item.value ->> 'statusReason', '-') || '/'
    || coalesce(item.value ->> 'lookupCostMicroUsd', '-'), '|' order by item.ordinality)
  from pg_temp.load_role(31) as loaded,
    pg_catalog.jsonb_array_elements(loaded.targets_json) with ordinality as item(value, ordinality)),
  'Stripe/queued/-/6800|Acme Robotics, Inc./not_found/query_refused/-|Quill Data/not_found/no_match/7000',
  'the company list is the latest cycle''s companies in rank order, with reason and lookup cost');
select is((select (item.value ->> 'domain') || ':' || (item.value ->> 'sourceText')
  from pg_temp.load_role(31) as loaded,
    pg_catalog.jsonb_array_elements(loaded.targets_json) as item(value)
  where item.value ->> 'name' = 'Stripe'), 'stripe.com:Stripe',
  'an identified company shows its domain and the item it came from');
select is((select pg_catalog.array_agg(key order by key)::text
  from pg_temp.load_role(31) as loaded,
    pg_catalog.jsonb_array_elements(loaded.targets_json) as item(value),
    pg_catalog.jsonb_object_keys(item.value) as key
  where item.value ->> 'name' = 'Stripe'),
  '{domain,lookupCostMicroUsd,name,sourceText,status,statusReason,targetCompanyId}',
  'a company item carries exactly the fields the page shows');

select is((select loaded.cycle_json is null and loaded.targets_json = '[]'::jsonb
    and loaded.role_json ->> 'startBlocker' = 'not_enabled'
  from pg_temp.load_role(32) as loaded), true,
  'a Role with no cycle has no cycle and no companies, and says its switch is off');
select is((select loaded.role_json ->> 'startBlocker' from pg_temp.load_role(42) as loaded),
  'cycle_active', 'a Role with an open cycle cannot start another');
select is((select loaded.cycle_json ->> 'status' from pg_temp.load_role(42) as loaded), 'queued',
  'an open cycle shows as queued');
select is((select loaded.role_json ->> 'startBlocker' from pg_temp.load_role(41) as loaded),
  'monthly_cap_reached', 'the Role read gives the same blocker as the request door');
select is((select loaded.role_json ->> 'startBlocker' from pg_temp.load_role(39) as loaded),
  'no_target_companies', 'the Role read says when there are no target companies');
select is((select loaded.role_json ->> 'startBlocker' from pg_temp.load_role(34) as loaded) || ':'
    || (select loaded.role_json ->> 'pauseReason' from pg_temp.load_role(34) as loaded),
  'paused:queue_full', 'a paused Role reports why');
select is((select loaded.cycle_json ->> 'stopReason' from pg_temp.load_role(45) as loaded),
  'provider_rate_limited', 'a cycle that stopped early reports its stop reason');
select is((select pg_catalog.string_agg(item.value ->> 'name' || '/' || (item.value ->> 'status')
    || '/' || coalesce(item.value ->> 'statusReason', '-'), '|' order by item.ordinality)
  from pg_temp.load_role(45) as loaded,
    pg_catalog.jsonb_array_elements(loaded.targets_json) with ordinality as item(value, ordinality)),
  'Alpha One Inc/queued/-|Beta Two/dropped/duplicate_company|Gamma Three/not_found/no_match|Delta Four/not_found/lookup_failed|Epsilon Five/not_found/lookup_ambiguous|Zeta Six/not_found/no_match',
  'every company outcome is listed with its reason');
select is((select pg_catalog.string_agg(item.value ->> 'name', '|' order by item.ordinality)
  from pg_temp.load_role(52) as loaded,
    pg_catalog.jsonb_array_elements(loaded.targets_json) with ordinality as item(value, ordinality)),
  'Reuse One|Reuse Three', 'the list shows only the companies of the latest cycle''s Role Brain version');
select is((select loaded.targets_truncated::text || ':' || pg_catalog.jsonb_array_length(loaded.targets_json)::text
  from pg_temp.load_role(44) as loaded), 'true:200',
  'a list past 200 companies is cut and says so');
select is((select loaded.outcome from pg_temp.load_role(31, 12,
  '00000000-0000-4000-8000-000000031402') as loaded), 'actor_forbidden',
  'a revoked Member cannot read a Role');
select is((select loaded.outcome from pg_temp.load_role(31, 11, pg_catalog.gen_random_uuid()::text)
  as loaded), 'actor_forbidden', 'a mismatched Member pair cannot read a Role');
select is((select loaded.outcome from pg_temp.load_role(99) as loaded), 'role_not_found',
  'an unknown Role is not found');
select is((select loaded.outcome from private.load_autonomous_sourcing_role(pg_temp.tid(11),
  '00000000-0000-4000-8000-000000031401', null) as loaded), 'role_not_found',
  'a missing Role id is not found');
select is(pg_temp.counts(), (select baseline.value from load_baseline as baseline),
  'reading a Role writes nothing');

-- No application login reaches a table, and each runtime has its own doors.
select throws_ok($$select * from app.autonomous_sourcing_company_lookups$$, '42501', null,
  'the web runtime cannot read the lookups table');
select throws_ok($$select * from app.autonomous_sourcing_cycles$$, '42501', null,
  'the web runtime cannot read the cycles table');
select throws_ok($$select * from private.claim_autonomous_sourcing_cycle(pg_catalog.gen_random_uuid())$$,
  '42501', null, 'the web runtime cannot claim a cycle');
select throws_ok($$select private.autonomous_sourcing_cycle_blocker(pg_catalog.gen_random_uuid())$$,
  '42501', null, 'the web runtime cannot call the blocker helper');
set local role provena_worker;
select throws_ok($$select * from app.autonomous_sourcing_company_lookups$$, '42501', null,
  'the worker runtime cannot read the lookups table');
select throws_ok($$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
  target_company_id, query_text) values (pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'x')$$, '42501', null,
  'the worker runtime cannot write the lookups table');
select throws_ok($$select * from private.request_autonomous_sourcing_cycle(
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())$$, '42501', null,
  'the worker runtime cannot start a cycle');
reset role;

-- ---------------------------------------------------------------------------
-- The seniority band: no cycle is requested for a Role whose approved Role Brain has none
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select pg_temp.mk_role(56, pg_temp.tid(21), 'No Band Role', array['Stripe']);
select pg_temp.set_band(56, null);
select pg_temp.mk_role(57, pg_temp.tid(22), 'No Band No Company Brain Role', array['Stripe']);
select pg_temp.set_band(57, null);
select pg_temp.mk_role(58, pg_temp.tid(21), 'No Band Capped Role', array['Stripe']);
select pg_temp.set_band(58, null);
update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 10000
where role_id = pg_temp.tid(58);
select pg_temp.mk_role(59, pg_temp.tid(21), 'No Band No Targets Role', array['   ', ' ']);
select pg_temp.set_band(59, null);
select pg_temp.mk_role(60, pg_temp.tid(21), 'No Band Open Cycle Role', array['Stripe']);
select pg_temp.mk_role(61, pg_temp.tid(21), 'Cleared Band Role', array['Stripe']);
reset role;

-- Role 60 starts a cycle while it still has a band, then loses it with the cycle open.
set local role provena_web;
select is(pg_temp.req(60), 'requested:1:false', 'a banded Role starts a cycle');
set local role provena_migrator;
select pg_temp.set_band(60, null);
reset role;

create temporary table band_baseline (value text) on commit drop;
grant all on band_baseline to public;
insert into band_baseline values (pg_temp.counts());
set local role provena_web;

select is(pg_temp.blocker(56), 'seniority_band_missing',
  'the gate names a missing band for a switched-on Role that is ready in every other way');
select is(pg_temp.req(56), 'seniority_band_missing:-:false', 'the request door refuses it');
select is((select loaded.role_json ->> 'startBlocker'
  from private.load_autonomous_sourcing_role_v2(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000031401'::uuid, pg_temp.tid(56)) as loaded),
  'seniority_band_missing', 'and the Role read the new build calls says why a cycle cannot start');
select is((select loaded.role_json ->> 'startBlocker' from pg_temp.load_role(56) as loaded),
  'company_brain_missing',
  'while the Role read a deployed build calls reads it as the nearest refusal that build knows');
select is(pg_temp.req(57), 'company_brain_missing:-:false',
  'a missing Company Brain is named before a missing band');
select is(pg_temp.req(58), 'seniority_band_missing:-:false',
  'a missing band is named before a spent monthly cap');
select is(pg_temp.req(59), 'seniority_band_missing:-:false',
  'a missing band is named before a company list with no company');
select is(pg_temp.blocker(60), 'seniority_band_missing',
  'a missing band is named before a cycle that is already open');
select is(pg_temp.counts(), (select value from band_baseline),
  'every one of those refusals wrote no cycle, job run, outbox event, audit row or idempotency record');

-- A band cleared after the engine was switched on closes the gate, and a band closes it again.
select is(pg_temp.blocker(61), 'none', 'a banded Role that is switched on may start a cycle');
set local role provena_migrator;
select pg_temp.set_band(61, null);
set local role provena_web;
select is(pg_temp.req(61), 'seniority_band_missing:-:false',
  'once its band is cleared and the version approved it may not');
select is(pg_temp.counts(), (select value from band_baseline), 'and the refusal wrote nothing');
set local role provena_migrator;
select pg_temp.set_band(61, '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb);
set local role provena_web;
select is(pg_temp.blocker(61), 'none', 'a version with a band opens the gate again');
select is(pg_temp.req(61), 'requested:1:false', 'and the request is accepted');
reset role;

select * from finish();
rollback;
