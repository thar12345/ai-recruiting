begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-751. The talent role brief: one way for talent intelligence to read a Role's function, level,
-- stage and must-haves. Nothing deployed calls these doors yet.
--
-- The brief itself is computed on read from the approved Role Brain, the Role, its Company and the
-- client's stage, and is never stored. The only stored fact is a Member's correction of a Role's
-- function: app.talent_role_function_assignments holds one row per Role a Member has corrected. The
-- title rules that give a function otherwise live in the domain package, so a rule change needs no
-- migration and shows up through the brief's fingerprint. Rows are Member corrections only: a Role with
-- no row, or a row whose function is null (a cleared correction), has the function its title gives, or
-- none. A cleared correction keeps its row so the version only ever rises.
--
-- private.talent_role_brief_inputs is the one place that reads the Brain tables for this module. It
-- returns the approved version only (never the current draft) and only the sections a brief carries:
-- must_have, target_company and location_rule. It takes no lock, writes nothing and never returns a
-- Member id. Two read doors sit in front of it, one per runtime, so that a second source of briefs
-- later adds one more door and one more adapter.
--
-- Doors:
--   worker: private.load_talent_role_brief_inputs
--   web (active Member): private.load_talent_role_brief_inputs_for_member, private.set_talent_role_function

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.role_brain_versions') is null
    or pg_catalog.to_regclass('app.role_brain_items') is null
    or pg_catalog.to_regclass('app.role_brain_approvals') is null
    or pg_catalog.to_regclass('app.client_company_stages') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.role_brain_versions'::pg_catalog.regclass
        and attribute_row.attname = 'seniority_band_json' and not attribute_row.attisdropped)
  then
    raise exception 'The talent role brief prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.talent_role_function_assignments') is not null
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'talent_role_function_is_known', 'talent_role_brief_inputs',
          'load_talent_role_brief_inputs', 'load_talent_role_brief_inputs_for_member',
          'set_talent_role_function'))
  then
    raise exception 'A talent role brief object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The functions a Role may have
-- ---------------------------------------------------------------------------

-- The closed list of functions. Later tickets replace this body to widen the list and add the key to
-- the domain's talentFunctionKeys in the same change, and
-- scripts/database/talent-intelligence-role-function-catalogue.test.ts fails when the two differ.
-- Never narrow it: the assignment table's check reads it and a restore checks every stored row again.
create function private.talent_role_function_is_known(p_function_key text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    p_function_key in (
      'sales', 'engineering', 'product', 'marketing', 'customer_success', 'operations', 'finance',
      'people', 'design', 'legal', 'research', 'consulting', 'other'), false);
$function$;

-- ---------------------------------------------------------------------------
-- 2. A Member's correction of a Role's function
-- ---------------------------------------------------------------------------

create table app.talent_role_function_assignments (
  role_id uuid not null,
  function_key text,
  assigned_by_member_id uuid not null,
  lock_version bigint not null default 1,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint talent_role_function_assignments_pkey primary key (role_id),
  constraint talent_role_function_assignments_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint talent_role_function_assignments_member_fkey
    foreign key (assigned_by_member_id) references app.members (id) on delete restrict,
  constraint talent_role_function_assignments_function_check check (
    function_key is null or private.talent_role_function_is_known(function_key)),
  constraint talent_role_function_assignments_lock_version_check check (lock_version >= 1)
);

comment on table app.talent_role_function_assignments is
  'PRO-751. A Member''s correction of the function of one Role, which wins over the function the Role''s title gives. Only corrections are stored: the title rules run on read, so a Role with no row has the function its title gives, or none. A row whose function is null is a cleared correction: it is kept so the version never restarts. Holds no personal data beyond the id of the Member who set it. Written only by private.set_talent_role_function.';
comment on column app.talent_role_function_assignments.function_key is
  'One of the closed list in private.talent_role_function_is_known, which the domain package''s talentFunctionKeys repeats, or null once a Member cleared the correction. other is only ever chosen by a Member.';
comment on column app.talent_role_function_assignments.assigned_by_member_id is
  'The Member who last set or cleared the correction. Never returned by a door; the audit row carries it.';
comment on column app.talent_role_function_assignments.lock_version is
  'Starts at 1 and rises by one with each set or clear, and never restarts, so a Member holding an old version is always refused.';

-- ---------------------------------------------------------------------------
-- 3. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['talent_role_function_assignments'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 4. The one read of a Role's brief inputs
-- ---------------------------------------------------------------------------

-- Null when the Role does not exist, is archived, or belongs to a Company that is not active, the
-- scope private.load_role_brain_approval_v2 reads a Role in. Otherwise a document of exactly the
-- Role's and Company's facts, the Member's function correction, the approved Role Brain version (null
-- when there is none, whatever draft exists) with its band and its must-have, target-company and
-- location items in ordinal order, and the client's stage (null while it is not known). No Member id
-- is read into the document. Takes no lock and writes nothing.
create function private.talent_role_brief_inputs(p_role_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record record;
  correction_record record;
  approved_json jsonb;
  stage_json jsonb;
begin
  select role_row.id as role_id, role_row.title as role_title, company_row.id as company_id,
    company_row.name as company_name, company_row.primary_domain::text as company_domain
  into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;
  if not found then
    return null;
  end if;

  select assignment_row.function_key, assignment_row.lock_version
  into correction_record
  from app.talent_role_function_assignments as assignment_row
  where assignment_row.role_id = p_role_id;

  select pg_catalog.jsonb_build_object(
    'versionId', version_row.id,
    'versionNumber', version_row.version_number,
    'approvedAt', approval_row.approved_at,
    'seniorityBand', version_row.seniority_band_json,
    'mustHaves', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', item_row.stable_key, 'text', item_row.display_text) order by item_row.ordinal)
      from app.role_brain_items as item_row
      where item_row.role_brain_version_id = version_row.id and item_row.section = 'must_have'
        and pg_catalog.btrim(item_row.display_text) <> ''), '[]'::jsonb),
    'targetCompanies', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', item_row.stable_key, 'text', item_row.display_text) order by item_row.ordinal)
      from app.role_brain_items as item_row
      where item_row.role_brain_version_id = version_row.id and item_row.section = 'target_company'
        and pg_catalog.btrim(item_row.display_text) <> ''), '[]'::jsonb),
    'locationRules', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', item_row.stable_key, 'text', item_row.display_text) order by item_row.ordinal)
      from app.role_brain_items as item_row
      where item_row.role_brain_version_id = version_row.id and item_row.section = 'location_rule'
        and pg_catalog.btrim(item_row.display_text) <> ''), '[]'::jsonb))
  into approved_json
  from app.role_brains as brain_row
  join app.role_brain_versions as version_row
    on version_row.id = brain_row.latest_approved_version_id
    and version_row.role_brain_id = brain_row.id
  join app.role_brain_approvals as approval_row on approval_row.role_brain_version_id = version_row.id
  where brain_row.role_id = p_role_id;

  select pg_catalog.jsonb_build_object(
    'headcount', stage_row.headcount,
    'growthBasisPoints', stage_row.growth_basis_points,
    'latestRound', stage_row.latest_round,
    'latestRoundOn', stage_row.latest_round_on,
    'fundingTotalUsd', stage_row.funding_total_usd,
    'source', stage_row.source)
  into stage_json
  from app.client_company_stages as stage_row
  where stage_row.company_id = role_record.company_id;

  return pg_catalog.jsonb_build_object(
    'roleId', role_record.role_id,
    'companyId', role_record.company_id,
    'companyName', role_record.company_name,
    'companyDomain', role_record.company_domain,
    'roleTitle', role_record.role_title,
    'functionCorrection', correction_record.function_key,
    'correctionLockVersion', coalesce(correction_record.lock_version, 0),
    'approved', approved_json,
    'clientStage', stage_json);
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Read doors, one per runtime
-- ---------------------------------------------------------------------------

create function private.load_talent_role_brief_inputs(p_role_id uuid)
returns table (outcome text, inputs_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  inputs_document jsonb;
begin
  inputs_document := private.talent_role_brief_inputs(p_role_id);
  if inputs_document is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, inputs_document;
end
$function$;

create function private.load_talent_role_brief_inputs_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, inputs_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  inputs_document jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  inputs_document := private.talent_role_brief_inputs(p_role_id);
  if inputs_document is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, inputs_document;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Web door: correct or clear a Role's function
-- ---------------------------------------------------------------------------

-- Checks, in order: the active Member pair, the request's shape, the Role's scope, then the Role's
-- advisory lock (taken by this door alone) and the correction row for update. Asking for the state a
-- Role already has is unchanged whatever the expected version, so a retried request needs no
-- idempotency record. Otherwise the expected version must be the current one (0 while there is no
-- row). A null function clears the correction by setting the function to null, which raises the version
-- like any change, so the version never restarts and a writer holding an old one is refused. Writes one
-- audit row per set or clear, with the function and
-- version before and after. The correlation id is for the audit row only.
-- Outcomes: set, cleared, unchanged, version_conflict (with the current function and version),
-- invalid_request, role_not_found, actor_forbidden.
create function private.set_talent_role_function(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_function_key text,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (outcome text, function_key text, lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  assignment_record app.talent_role_function_assignments%rowtype;
  current_key text;
  current_version bigint;
  new_version bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text, null::bigint;
    return;
  end if;

  if p_role_id is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0
    or (p_function_key is not null and not private.talent_role_function_is_known(p_function_key))
  then
    return query select 'invalid_request'::text, null::text, null::bigint;
    return;
  end if;

  if private.talent_role_brief_inputs(p_role_id) is null then
    return query select 'role_not_found'::text, null::text, null::bigint;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('talent-role-function:' || p_role_id::text, 0));

  select assignment_row.* into assignment_record
  from app.talent_role_function_assignments as assignment_row
  where assignment_row.role_id = p_role_id
  for update;
  current_key := assignment_record.function_key;
  current_version := coalesce(assignment_record.lock_version, 0);

  if p_function_key is not distinct from current_key then
    return query select 'unchanged'::text, current_key, current_version;
    return;
  end if;

  if p_expected_lock_version <> current_version then
    return query select 'version_conflict'::text, current_key, current_version;
    return;
  end if;

  if assignment_record.role_id is null then
    insert into app.talent_role_function_assignments (
      role_id, function_key, assigned_by_member_id, lock_version, created_at, updated_at
    ) values (p_role_id, p_function_key, p_actor_member_id, 1, now_ts, now_ts);
    new_version := 1;
  else
    new_version := current_version + 1;
    update app.talent_role_function_assignments as assignment_row
    set function_key = p_function_key, assigned_by_member_id = p_actor_member_id,
      lock_version = new_version, updated_at = now_ts
    where assignment_row.role_id = p_role_id;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, before_json,
    after_json, occurred_at
  ) values (
    case when p_function_key is null then 'talent_intelligence.role_function_cleared'
      else 'talent_intelligence.role_function_set' end,
    'role', p_role_id, 'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    case when assignment_record.role_id is null then null
      else pg_catalog.jsonb_build_object(
        'functionKey', current_key, 'lockVersion', current_version) end,
    pg_catalog.jsonb_build_object(
      'functionKey', p_function_key, 'lockVersion', new_version),
    now_ts
  );

  return query select case when p_function_key is null then 'cleared' else 'set' end::text,
    p_function_key, new_version;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments and grants
-- ---------------------------------------------------------------------------

comment on function private.talent_role_function_is_known(text) is
  'PRO-751. True for a key in the closed list of Role functions, false for anything else including null. The assignment table''s check reads it, so it is never narrowed. Helper, granted to no runtime.';
comment on function private.talent_role_brief_inputs(uuid) is
  'PRO-751. The one read of a Role''s talent brief inputs: the Role and its Company, a Member''s function correction with its version (0 when the Role has no row), the approved Role Brain version with its seniority band and its must-have, target-company and location items in ordinal order (never the current draft, never any other section), and the client''s stage. Null when the Role is missing, archived, or its Company is not active. Takes no lock, writes nothing, returns no Member id. Helper, granted to no runtime.';
comment on function private.load_talent_role_brief_inputs(uuid) is
  'PRO-751. Worker only. Reads a Role''s brief inputs through private.talent_role_brief_inputs. Outcomes: loaded, role_not_found (also for a null id). Takes no lock and writes nothing.';
comment on function private.load_talent_role_brief_inputs_for_member(uuid, uuid, uuid) is
  'PRO-751. Web only. Active-Member read of a Role''s brief inputs, the same document as the worker door. Outcomes: loaded, role_not_found, actor_forbidden (checked first). Takes no lock and writes nothing.';
comment on function private.set_talent_role_function(uuid, uuid, uuid, text, bigint, uuid) is
  'PRO-751. Web only. Active-Member command that corrects a Role''s function (p_function_key, one of the closed list, other included) or clears the correction (null), against the version the Member read (0 when there is none). It takes the Role''s advisory lock, then the correction row, and writes the row (a clear sets its function to null and raises the version, so versions never restart) and one talent_intelligence.role_function_set or talent_intelligence.role_function_cleared audit row with the function and version before and after and the correlation id. Asking for the state the Role already has is unchanged whatever the expected version. Outcomes: set, cleared, unchanged, version_conflict (with the current function and version), invalid_request, role_not_found, actor_forbidden.';

revoke all privileges on function
  private.talent_role_function_is_known(text),
  private.talent_role_brief_inputs(uuid),
  private.load_talent_role_brief_inputs(uuid),
  private.load_talent_role_brief_inputs_for_member(uuid, uuid, uuid),
  private.set_talent_role_function(uuid, uuid, uuid, text, bigint, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.load_talent_role_brief_inputs(uuid) to provena_worker;

grant execute on function
  private.load_talent_role_brief_inputs_for_member(uuid, uuid, uuid),
  private.set_talent_role_function(uuid, uuid, uuid, text, bigint, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 8. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door record;
  role_name text;
begin
  if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
      where class_row.oid = 'app.talent_role_function_assignments'::pg_catalog.regclass)
    or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
      where policy_row.polrelid = 'app.talent_role_function_assignments'::pg_catalog.regclass
        and policy_row.polname = 'backup_select') <> 1
    or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
      where policy_row.polrelid = 'app.talent_role_function_assignments'::pg_catalog.regclass) <> 1
  then
    raise exception 'The talent role function table lacks row-level security.';
  end if;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'talent_role_function_is_known', 'talent_role_brief_inputs',
          'load_talent_role_brief_inputs', 'load_talent_role_brief_inputs_for_member',
          'set_talent_role_function')) <> 5
  then
    raise exception 'The talent role brief functions are incomplete.';
  end if;

  for door in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as door_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'talent_role_function_is_known', 'talent_role_brief_inputs',
        'load_talent_role_brief_inputs', 'load_talent_role_brief_inputs_for_member',
        'set_talent_role_function')
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, door.signature, 'EXECUTE') <> (
        (role_name = 'provena_worker' and door.door_name = 'load_talent_role_brief_inputs')
        or (role_name = 'provena_web' and door.door_name in (
          'load_talent_role_brief_inputs_for_member', 'set_talent_role_function')))
      then
        raise exception 'A talent role brief function grant is wrong: % for %',
          door.signature, role_name;
      end if;
    end loop;
  end loop;

  if exists (
    select 1 from pg_catalog.pg_class as class_row
    where class_row.relname like 'talent\_role\_%'
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname like 'talent\_role\_%'
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where (proc_row.proname like '%talent\_role\_%')
      and pg_catalog.char_length(proc_row.proname::text) >= 63
  ) then
    raise exception 'A talent role brief identifier is too long.';
  end if;
end
$check$;

-- Purely additive: one table, two helpers and three doors that nothing deployed calls. No runtime floor
-- moves, so the floor stays where the ledger's previous head left it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133853', '20261130074140', null);

reset search_path;
reset role;

commit;
