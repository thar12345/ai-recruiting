begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-790. A Role of the role_personas persona mode starts sourcing by itself, and a Member can start
-- it from /v2 by the same path.
--
-- 1. A start row, one for each time a Role was started, which is the only place that says what a
--    start is waiting for. A Role has at most one pending start. A start ends opened (its first round
--    is open), superseded (another round was already open) or cancelled (sourcing was switched off,
--    the mode is not role_personas, the Role is gone, or a newer start replaced it).
-- 2. The waits helper: every reason a Role is not running, each one its own check with the helper or
--    predicate the gates use, in the order the application shows them.
-- 3. The start core: the Beta switch's side effects for a role_personas Role, called by the same
--    helpers, except that the build is queued without the flag that opens a per-company cycle when it
--    ends. A refusal of the gate every target list build passes undoes the settings write.
-- 4. Four worker doors (the Roles to enrol, enrol one Role, the starts whose build has ended, the
--    record of a first round attempt) and two web doors (a Member's start and the read of a Role's
--    start state).
--
-- Nothing here opens a round: the sweep calls the persona round's own open door when a start's build
-- has ended. Nothing here edits the Beta switch, the per-company open door or the build's finish.
--
-- Locks. Every door that writes takes the Company for share, the Role for no key update, the Role
-- Brain and the Company Brain for share and then the settings row for update, the order of the
-- switch and of the doors that open a round. The enrol door takes each with skip locked and answers
-- busy; the Role lock alone serializes the insert of the settings row, so that door never locks a row
-- that does not exist. Below those the core takes the exclusion, the build rows, the start row and,
-- last, the market rows, which the market helper requires.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_table text;
  required_function text;
  required_column text;
  definition text;
  needle text;
begin
  foreach required_table in array array[
    'app.roles', 'app.companies', 'app.members', 'app.job_runs', 'app.audit_events',
    'app.idempotency_records', 'app.role_brains', 'app.company_brains',
    'app.role_brain_versions', 'app.role_brain_items', 'app.client_company_stages',
    'app.autonomous_sourcing_settings', 'app.autonomous_sourcing_cycles',
    'app.autonomous_sourcing_policy_versions', 'app.autonomous_sourcing_target_list_builds',
    'app.autonomous_sourcing_target_companies', 'app.sourcing_runs',
    'app.schema_revisions']::text[] loop
    if pg_catalog.to_regclass(required_table) is null then
      raise exception 'The automatic start prerequisites are missing: %.', required_table;
    end if;
  end loop;
  foreach required_function in array array[
    'private.autonomous_sourcing_target_list_build_blocker(uuid)',
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.record_autonomous_sourcing_client_exclusion(uuid, uuid, uuid, uuid, uuid)',
    'private.queue_autonomous_sourcing_target_list_build(uuid, text, uuid, uuid, boolean, uuid)',
    'private.track_autonomous_sourcing_market_targets(uuid, uuid[])',
    'private.current_autonomous_sourcing_policy()',
    'private.client_company_stage_known(uuid)',
    'private.autonomous_sourcing_month_spend_micro_usd(uuid)',
    'private.exa_variant_price_micro_usd(jsonb)',
    'private.is_search_run_source(app.run_source)',
    'private.autonomous_sourcing_targets_awaiting_stage(uuid)',
    'private.autonomous_sourcing_market_candidates(uuid, uuid)',
    'private.autonomous_sourcing_target_is_excluded(uuid, uuid)',
    'private.autonomous_sourcing_company_text(text)',
    'private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid)',
    'private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The automatic start prerequisites are missing: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'app.autonomous_sourcing_settings.persona_mode',
    'app.autonomous_sourcing_settings.pause_override_reason',
    'app.autonomous_sourcing_settings.pause_override_cycle_number',
    'app.autonomous_sourcing_cycles.persona_mode',
    'app.autonomous_sourcing_policy_versions.autostart_roles_created_from']::text[] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = pg_catalog.to_regclass(
          pg_catalog.regexp_replace(required_column, '\.[^.]+$', ''))
        and attribute_row.attname = pg_catalog.regexp_replace(required_column, '^.*\.', '')
        and not attribute_row.attisdropped)
    then
      raise exception 'The automatic start prerequisites are missing: %.', required_column;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
      and constraint_row.conname = 'autonomous_sourcing_cycles_trigger_check'
      and pg_catalog.strpos(
        pg_catalog.pg_get_constraintdef(constraint_row.oid), 'auto_start') > 0)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass
        and constraint_row.conname = 'autonomous_sourcing_target_list_builds_id_role_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and constraint_row.conname = 'autonomous_sourcing_cycles_id_role_key')
  then
    raise exception 'The automatic start prerequisites are missing: a key or a trigger value.';
  end if;

  -- The waits helper evaluates each reason of the gates on its own, and the core is refused by the
  -- gate every build passes. A later change to a live body fails this migration instead of letting
  -- the helper or the core drift from it.
  definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure);
  foreach needle in array array[
    'private.client_company_stage_known(',
    'private.is_search_run_source(',
    'private.autonomous_sourcing_month_spend_micro_usd(',
    'private.exa_variant_price_micro_usd(',
    'private.autonomous_sourcing_targets_awaiting_stage(',
    'private.autonomous_sourcing_market_candidates(',
    'private.autonomous_sourcing_target_is_excluded(',
    'private.autonomous_sourcing_company_text(']::text[] loop
    if pg_catalog.strpos(definition, needle) = 0 then
      raise exception 'The cycle blocker no longer contains %.', needle;
    end if;
  end loop;
  definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_target_list_build_blocker(uuid)'::pg_catalog.regprocedure);
  foreach needle in array array[
    'seniority_band_missing', 'monthly_cap_reached', 'company_brain_missing']::text[] loop
    if pg_catalog.strpos(definition, needle) = 0 then
      raise exception 'The target list build blocker no longer contains %.', needle;
    end if;
  end loop;
  definition := pg_catalog.pg_get_functiondef(
    'private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid)'::pg_catalog.regprocedure);
  foreach needle in array array[
    'private.record_autonomous_sourcing_client_exclusion(',
    'private.queue_autonomous_sourcing_target_list_build(',
    'private.track_autonomous_sourcing_market_targets(',
    'pause_override_reason = null']::text[] loop
    if pg_catalog.strpos(definition, needle) = 0 then
      raise exception 'The Beta switch no longer contains %.', needle;
    end if;
  end loop;

  foreach required_function in array array[
    'private.autonomous_sourcing_start_waits(uuid)',
    'private.start_autonomous_sourcing_role_personas_core(uuid, uuid, text, uuid, uuid, uuid, uuid)',
    'private.list_autonomous_sourcing_roles_to_enrol(integer)',
    'private.enrol_autonomous_sourcing_role(uuid, uuid)',
    'private.start_autonomous_sourcing_role_personas(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.list_autonomous_sourcing_role_starts_to_open(integer)',
    'private.record_autonomous_sourcing_role_start_attempt(uuid, text, uuid, text[], uuid)',
    'private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[])']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is not null then
      raise exception 'The automatic start already exists: %.', required_function;
    end if;
  end loop;
  if pg_catalog.to_regclass('app.autonomous_sourcing_role_starts') is not null then
    raise exception 'The automatic start table already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The start row
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_role_starts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  start_kind text not null,
  requested_by_member_id uuid,
  build_id uuid not null,
  status text not null default 'pending',
  end_reason text,
  first_cycle_id uuid,
  last_outcome text,
  last_missing_parts text[] not null default '{}'::text[],
  attempt_count integer not null default 0,
  last_attempted_at timestamptz,
  correlation_id uuid not null,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  opened_at timestamptz,
  ended_at timestamptz,
  active_role_id uuid generated always as (
    case when status = 'pending' then role_id end) stored,
  constraint autonomous_sourcing_role_starts_pkey primary key (id),
  constraint autonomous_sourcing_role_starts_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_role_starts_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_role_starts_build_fkey
    foreign key (build_id, role_id)
    references app.autonomous_sourcing_target_list_builds (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_starts_cycle_fkey
    foreign key (first_cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_role_starts_kind_check check (
    start_kind in ('automatic', 'member')),
  constraint autonomous_sourcing_role_starts_requester_check check (
    (start_kind = 'member') = (requested_by_member_id is not null)),
  constraint autonomous_sourcing_role_starts_status_check check (
    status in ('pending', 'opened', 'superseded', 'cancelled')),
  constraint autonomous_sourcing_role_starts_end_reason_check check (
    (end_reason is null) = (status not in ('superseded', 'cancelled'))
    and (end_reason is null or end_reason in (
      'cycle_active', 'not_enabled', 'not_role_personas', 'role_not_found', 'restarted'))),
  constraint autonomous_sourcing_role_starts_opened_check check (
    (status = 'opened') = (first_cycle_id is not null and opened_at is not null)),
  constraint autonomous_sourcing_role_starts_ended_check check (
    (status in ('superseded', 'cancelled')) = (ended_at is not null)),
  constraint autonomous_sourcing_role_starts_last_outcome_check check (
    last_outcome is null or last_outcome in (
      'opened', 'replayed', 'idempotency_conflict', 'invalid_request', 'role_not_found',
      'not_role_personas', 'brief_stale', 'not_enabled', 'paused', 'role_inactive',
      'role_brain_not_approved', 'company_brain_missing', 'client_stage_unknown',
      'seniority_band_missing', 'cycle_active', 'sourcing_search_active',
      'monthly_cap_reached', 'no_target_companies', 'not_ready')),
  constraint autonomous_sourcing_role_starts_missing_check check (
    last_missing_parts <@ array[
      'role_brain_not_approved', 'company_brain_missing', 'seniority_band_missing',
      'client_stage_unknown', 'role_title_screened']::text[]),
  constraint autonomous_sourcing_role_starts_attempt_check check (attempt_count >= 0),
  constraint autonomous_sourcing_role_starts_lock_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_role_starts is
  'PRO-790. One row each time a Role of the role_personas persona mode was started, by the sweep for a new Role or by a Member. It says what the start is waiting for and is the notice Home reads. Written only by private.enrol_autonomous_sourcing_role, private.start_autonomous_sourcing_role_personas and private.record_autonomous_sourcing_role_start_attempt; read through private.load_autonomous_sourcing_start_state. Holds ids, codes and counts and no personal data.';
comment on column app.autonomous_sourcing_role_starts.role_id is
  'The Role that was started. A Role has at most one pending start.';
comment on column app.autonomous_sourcing_role_starts.start_kind is
  'automatic for a start by the sweep, with no Member; member for a start by a Member from /v2.';
comment on column app.autonomous_sourcing_role_starts.requested_by_member_id is
  'The Member of a member start; null for an automatic start. The settings row of an automatic start names the Role''s creator, so this column is the only record of who really asked.';
comment on column app.autonomous_sourcing_role_starts.build_id is
  'The target list build the start queued, or adopted when one was already active. The first round is attempted once this build has completed or failed.';
comment on column app.autonomous_sourcing_role_starts.status is
  'pending until the first round is open (opened), another round was open (superseded) or the start no longer applies (cancelled). A refusal for a reason that can pass keeps the start pending.';
comment on column app.autonomous_sourcing_role_starts.end_reason is
  'Why a superseded or cancelled start ended: cycle_active, not_enabled, not_role_personas, role_not_found or restarted (a newer start of the Role replaced it). Null otherwise.';
comment on column app.autonomous_sourcing_role_starts.first_cycle_id is
  'The round the start opened, set when the start is opened.';
comment on column app.autonomous_sourcing_role_starts.last_outcome is
  'The answer of the last attempt to open the first round, for a start still pending: a code of the door that opens a round or not_ready.';
comment on column app.autonomous_sourcing_role_starts.last_missing_parts is
  'The parts of the Role''s brief the last attempt found missing, when its answer was not_ready; empty otherwise.';
comment on column app.autonomous_sourcing_role_starts.attempt_count is
  'How many attempts to open the first round have been recorded for the start.';
comment on column app.autonomous_sourcing_role_starts.last_attempted_at is
  'When the last attempt was recorded; null before the first.';
comment on column app.autonomous_sourcing_role_starts.correlation_id is
  'The correlation id of the request that wrote the start.';
comment on column app.autonomous_sourcing_role_starts.lock_version is
  'Counts the writes of the row after its insert.';
comment on column app.autonomous_sourcing_role_starts.opened_at is
  'When the start was opened; null for a start in any other state.';
comment on column app.autonomous_sourcing_role_starts.ended_at is
  'When the start was superseded or cancelled; null otherwise.';
comment on column app.autonomous_sourcing_role_starts.active_role_id is
  'Generated: the Role while the start is pending, null afterwards. A unique index on it holds a Role to one pending start.';

create unique index autonomous_sourcing_role_starts_one_pending_key
  on app.autonomous_sourcing_role_starts (active_role_id);
create index autonomous_sourcing_role_starts_role_idx
  on app.autonomous_sourcing_role_starts (role_id, created_at desc);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['autonomous_sourcing_role_starts'] loop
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
-- 2. The waits helper
-- ---------------------------------------------------------------------------

-- Every reason a Role is not running, in the order of the application's list. The cycle gate answers
-- only the first reason it finds, so each reason is its own check here, with the same helper or
-- predicate the gates use. role_title_screened is the one reason SQL cannot judge: the title screen
-- is a TypeScript rule the web application adds. A Role with a settings row is past the go-live date.
create function private.autonomous_sourcing_start_waits(p_role_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  brain_approved boolean;
  effective_cap bigint;
  waits text[] := '{}'::text[];
begin
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return array['role_inactive']::text[];
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();

  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    waits := waits || 'role_inactive'::text;
  end if;
  brain_approved := brain_record.id is not null
    and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;
  if not brain_approved then
    waits := waits || 'role_brain_not_approved'::text;
  end if;
  if company_brain_record.id is null or company_brain_record.current_version_id is null then
    waits := waits || 'company_brain_missing'::text;
  end if;
  if brain_approved and not exists (
    select 1 from app.role_brain_versions as band_version
    where band_version.id = brain_record.current_version_id
      and band_version.seniority_band_json is not null
  ) then
    waits := waits || 'seniority_band_missing'::text;
  end if;
  if not private.client_company_stage_known(role_record.company_id) then
    waits := waits || 'client_stage_unknown'::text;
  end if;
  if settings_record.role_id is null and (
    policy_record.autostart_roles_created_from is null
    or role_record.created_at < pg_catalog.timezone(
      'UTC', policy_record.autostart_roles_created_from::timestamp)
  ) then
    waits := waits || 'before_go_live'::text;
  end if;
  -- The first build has not ended while one is active, so the list is not known to be empty yet.
  if brain_record.latest_approved_version_id is not null
    and not exists (
      select 1 from app.autonomous_sourcing_target_list_builds as build_row
      where build_row.role_id = p_role_id
        and build_row.status in ('queued', 'researching', 'confirming'))
    and not exists (
      select 1 from app.role_brain_items as item_row
      where item_row.role_brain_version_id = brain_record.latest_approved_version_id
        and item_row.section = 'target_company'
        and private.autonomous_sourcing_company_text(item_row.display_text) <> '')
    and not exists (
      select 1 from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = p_role_id
        and target_row.source_group <> 'mentioned'
        and target_row.status = 'queued'
        and not target_row.excluded
        and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id))
    and not private.autonomous_sourcing_targets_awaiting_stage(p_role_id)
    and not exists (
      select 1 from private.autonomous_sourcing_market_candidates(
        p_role_id, policy_record.id))
  then
    waits := waits || 'no_target_companies'::text;
  end if;
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(p_role_id)
    + private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)
    > effective_cap then
    waits := waits || 'monthly_cap_reached'::text;
  end if;
  if exists (
    select 1 from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status)
  ) then
    waits := waits || 'sourcing_search_active'::text;
  end if;
  return waits;
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. The start core
-- ---------------------------------------------------------------------------

-- The side effects of the Beta switch for a role_personas Role, by the same helpers: the settings
-- write that clears any pause and its override, the client company's exclusion, a target list build
-- and the market tracking. The build is queued without the flag that opens a per-company cycle when
-- it ends, which the cycle pin trigger refuses for a role_personas Role; the sweep opens the first
-- round. The caller holds the Company, Role, Role Brain, Company Brain and settings rows. The
-- settings write is undone when the gate every target list build passes refuses, so a refused start
-- writes nothing.
create function private.start_autonomous_sourcing_role_personas_core(
  p_role_id uuid,
  p_company_id uuid,
  p_start_kind text,
  p_member_id uuid,
  p_settings_member_id uuid,
  p_request_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, start_id uuid, build_id uuid, lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  settings_record app.autonomous_sourcing_settings%rowtype;
  started_time timestamptz := pg_catalog.transaction_timestamp();
  created_start_id uuid := pg_catalog.gen_random_uuid();
  next_lock bigint;
  refusal text;
  queued_build_id uuid;
  replaced_start_id uuid;
begin
  if p_role_id is null or p_company_id is null or p_correlation_id is null
    or p_start_kind is null or p_start_kind not in ('automatic', 'member')
    or (p_start_kind = 'member') is distinct from (p_member_id is not null)
    or p_settings_member_id is null
  then
    raise exception using errcode = '55000',
      message = 'The automatic start was called with an invalid request.';
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;
  if settings_record.role_id is not null
    and (settings_record.persona_mode <> 'role_personas' or settings_record.enabled)
  then
    raise exception using errcode = '55000',
      message = 'Only a switched-off role_personas Role, or one with no settings, is started.';
  end if;

  begin
    if settings_record.role_id is null then
      insert into app.autonomous_sourcing_settings as setting_row (
        role_id, enabled, pause_reason, paused_at, enabled_changed_by_member_id,
        enabled_changed_at, persona_mode, lock_version, created_at, updated_at
      ) values (
        p_role_id, true, null, null, p_settings_member_id, started_time,
        'role_personas', 1, started_time, started_time
      )
      returning setting_row.lock_version into next_lock;
    else
      update app.autonomous_sourcing_settings as setting_row set
        enabled = true,
        pause_reason = null,
        paused_at = null,
        pause_override_reason = null,
        pause_override_cycle_number = null,
        enabled_changed_by_member_id = p_settings_member_id,
        enabled_changed_at = started_time,
        lock_version = setting_row.lock_version + 1,
        updated_at = started_time
      where setting_row.role_id = p_role_id
      returning setting_row.lock_version into next_lock;
    end if;
    refusal := private.autonomous_sourcing_target_list_build_blocker(p_role_id);
    if refusal is not null then
      raise exception using errcode = 'PA790', message = refusal;
    end if;
  exception when sqlstate 'PA790' then
    refusal := sqlerrm;
    if refusal not in (
      'role_inactive', 'role_brain_not_approved', 'company_brain_missing',
      'seniority_band_missing', 'monthly_cap_reached')
    then
      raise exception using errcode = '55000',
        message = 'The target list build gate refused a switched-on Role with an unexpected reason.';
    end if;
    return query select refusal, null::uuid, null::uuid, coalesce(settings_record.lock_version, 0);
    return;
  end;

  perform private.record_autonomous_sourcing_client_exclusion(
    p_role_id, p_company_id, p_member_id, p_request_id, p_correlation_id);
  select queued.build_id into queued_build_id
  from private.queue_autonomous_sourcing_target_list_build(
    p_role_id, 'switch_on', p_member_id, p_correlation_id, false) as queued;
  if queued_build_id is null then
    raise exception using errcode = '55000',
      message = 'A start passed the build gate but no target list build was queued.';
  end if;

  update app.autonomous_sourcing_role_starts as start_row set
    status = 'cancelled',
    end_reason = 'restarted',
    ended_at = started_time,
    lock_version = start_row.lock_version + 1,
    updated_at = started_time
  where start_row.role_id = p_role_id and start_row.status = 'pending'
  returning start_row.id into replaced_start_id;
  if replaced_start_id is not null then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
    ) values (
      'autonomous_sourcing.start_settled', 'autonomous_sourcing_role_start',
      replaced_start_id, 'system'::app.actor_kind, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'startId', replaced_start_id,
        'status', 'cancelled',
        'endReason', 'restarted'),
      started_time);
  end if;

  insert into app.autonomous_sourcing_role_starts (
    id, role_id, start_kind, requested_by_member_id, build_id, correlation_id,
    created_at, updated_at
  ) values (
    created_start_id, p_role_id, p_start_kind, p_member_id, queued_build_id,
    p_correlation_id, started_time, started_time);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.started', 'role', p_role_id,
    case when p_member_id is null
      then 'system'::app.actor_kind else 'member'::app.actor_kind end,
    p_member_id, p_request_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'startId', created_start_id,
      'startKind', p_start_kind,
      'buildId', queued_build_id,
      'personaMode', 'role_personas',
      'enabled', true,
      'lockVersion', next_lock),
    started_time);

  -- The market helper locks rows after the Role's own, so nothing is taken below this call.
  perform private.track_autonomous_sourcing_market_targets(p_role_id, null);

  return query select 'started'::text, created_start_id, queued_build_id, next_lock;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. Worker doors
-- ---------------------------------------------------------------------------

-- The Roles the sweep may enrol, oldest first: created on or after the policy's go-live date, active
-- in an active Company, with no settings row, and with nothing in the way that SQL can see before the
-- build gate decides. A Role whose month cap is reached is left out so that it cannot hold a place in
-- the batch pass after pass; the enrol door still refuses it by the build gate.
create function private.list_autonomous_sourcing_roles_to_enrol(p_limit integer)
returns table (role_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception using errcode = '22023',
      message = 'The enrol list limit is invalid.';
  end if;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  if policy_record.autostart_roles_created_from is null then
    return;
  end if;
  return query
  select role_row.id
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.created_at >= pg_catalog.timezone(
      'UTC', policy_record.autostart_roles_created_from::timestamp)
    and role_row.status = 'active'::app.role_status
    and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
    and not exists (
      select 1 from app.autonomous_sourcing_settings as setting_row
      where setting_row.role_id = role_row.id)
    and not (private.autonomous_sourcing_start_waits(role_row.id) && array[
      'role_inactive', 'role_brain_not_approved', 'company_brain_missing',
      'seniority_band_missing', 'client_stage_unknown', 'monthly_cap_reached']::text[])
  order by role_row.created_at, role_row.id
  limit p_limit;
end
$function$;

-- Starts one Role for the sweep. Each lock is taken with skip locked and a lock held by a Member
-- answers busy for the next pass. The settings row is never locked because it does not exist for a
-- Role this door can start: the Role lock alone serializes every insert of it, and a row seen after
-- that lock answers has_settings, so a Role that ever had settings, on or off, is never started again.
create function private.enrol_autonomous_sourcing_role(
  p_role_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, start_id uuid, build_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  core_outcome text;
  core_start_id uuid;
  core_build_id uuid;
begin
  if p_role_id is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid;
    return;
  end if;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_record.company_id
  for share skip locked;
  if not found then
    return query select 'busy'::text, null::uuid, null::uuid;
    return;
  end if;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id
  for no key update skip locked;
  if not found then
    return query select 'busy'::text, null::uuid, null::uuid;
    return;
  end if;
  perform 1 from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share skip locked;
  if not found and exists (
    select 1 from app.role_brains as brain_row where brain_row.role_id = p_role_id)
  then
    return query select 'busy'::text, null::uuid, null::uuid;
    return;
  end if;
  perform 1 from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id
  for share skip locked;
  if not found and exists (
    select 1 from app.company_brains as company_brain_row
    where company_brain_row.company_id = role_record.company_id)
  then
    return query select 'busy'::text, null::uuid, null::uuid;
    return;
  end if;

  if exists (
    select 1 from app.autonomous_sourcing_settings as setting_row
    where setting_row.role_id = p_role_id)
  then
    return query select 'has_settings'::text, null::uuid, null::uuid;
    return;
  end if;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  if policy_record.autostart_roles_created_from is null then
    return query select 'automatic_start_off'::text, null::uuid, null::uuid;
    return;
  end if;
  if role_record.created_at < pg_catalog.timezone(
    'UTC', policy_record.autostart_roles_created_from::timestamp)
  then
    return query select 'before_go_live'::text, null::uuid, null::uuid;
    return;
  end if;
  -- An automatic start needs the whole brief, the client's stage included. A Member's start does
  -- not, as the Beta switch does not.
  if not private.client_company_stage_known(role_record.company_id) then
    return query select 'client_stage_unknown'::text, null::uuid, null::uuid;
    return;
  end if;

  select core.outcome, core.start_id, core.build_id
  into core_outcome, core_start_id, core_build_id
  from private.start_autonomous_sourcing_role_personas_core(
    p_role_id, role_record.company_id, 'automatic', null,
    role_record.created_by_member_id, null, p_correlation_id) as core;
  return query select core_outcome, core_start_id, core_build_id;
end
$function$;

-- The starts whose build has ended, the ones the sweep attempts a first round for, the longest
-- waiting first.
create function private.list_autonomous_sourcing_role_starts_to_open(p_limit integer)
returns table (start_id uuid, role_id uuid, start_kind text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'The first round list limit is invalid.';
  end if;
  return query
  select start_row.id, start_row.role_id, start_row.start_kind
  from app.autonomous_sourcing_role_starts as start_row
  join app.autonomous_sourcing_target_list_builds as build_row
    on build_row.id = start_row.build_id and build_row.role_id = start_row.role_id
  where start_row.status = 'pending'
    and build_row.status in ('completed', 'failed')
  order by start_row.last_attempted_at nulls first, start_row.created_at, start_row.id
  limit p_limit;
end
$function$;

-- Records one attempt to open a start's first round. A round already opened under the start's key
-- settles the start as opened whatever the attempt answered, which heals a crash between the open
-- and this record. A refusal for a reason that can pass keeps the start pending.
create function private.record_autonomous_sourcing_role_start_attempt(
  p_start_id uuid,
  p_attempt_outcome text,
  p_cycle_id uuid,
  p_missing_parts text[],
  p_correlation_id uuid
)
returns table (outcome text, status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  start_record app.autonomous_sourcing_role_starts%rowtype;
  keyed_cycle_id uuid;
  settled_status text;
  settled_end_reason text;
  settled_cycle_id uuid;
  settled_outcome text := p_attempt_outcome;
  settled_parts text[] := coalesce(p_missing_parts, '{}'::text[]);
  recorded_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_start_id is null or p_attempt_outcome is null or p_correlation_id is null
    or p_attempt_outcome not in (
      'opened', 'replayed', 'idempotency_conflict', 'invalid_request', 'role_not_found',
      'not_role_personas', 'brief_stale', 'not_enabled', 'paused', 'role_inactive',
      'role_brain_not_approved', 'company_brain_missing', 'client_stage_unknown',
      'seniority_band_missing', 'cycle_active', 'sourcing_search_active',
      'monthly_cap_reached', 'no_target_companies', 'not_ready')
    or (p_attempt_outcome in ('opened', 'replayed')) is distinct from (p_cycle_id is not null)
    or (p_attempt_outcome = 'not_ready') is distinct from (
      pg_catalog.cardinality(settled_parts) > 0)
    or not settled_parts <@ array[
      'role_brain_not_approved', 'company_brain_missing', 'seniority_band_missing',
      'client_stage_unknown', 'role_title_screened']::text[]
  then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select start_row.* into start_record
  from app.autonomous_sourcing_role_starts as start_row
  where start_row.id = p_start_id
  for update;
  if start_record.id is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  if start_record.status <> 'pending' then
    return query select 'already_settled'::text, start_record.status;
    return;
  end if;

  select cycle_row.id into keyed_cycle_id
  from app.job_runs as job_run_row
  join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.id = job_run_row.subject_id and cycle_row.role_id = start_record.role_id
  where job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
    and job_run_row.idempotency_key = p_start_id::text
    and job_run_row.attempt_number = 1;
  if keyed_cycle_id is not null then
    settled_status := 'opened';
    settled_cycle_id := keyed_cycle_id;
    settled_outcome := 'opened';
    settled_parts := '{}'::text[];
  elsif p_attempt_outcome in ('opened', 'replayed') then
    if not exists (
      select 1 from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = p_cycle_id and cycle_row.role_id = start_record.role_id)
    then
      return query select 'invalid_request'::text, null::text;
      return;
    end if;
    settled_status := 'opened';
    settled_cycle_id := p_cycle_id;
    settled_outcome := 'opened';
  elsif p_attempt_outcome = 'cycle_active' then
    settled_status := 'superseded';
    settled_end_reason := 'cycle_active';
  elsif p_attempt_outcome in ('not_enabled', 'not_role_personas', 'role_not_found') then
    settled_status := 'cancelled';
    settled_end_reason := p_attempt_outcome;
  end if;

  if settled_status is null then
    update app.autonomous_sourcing_role_starts as start_row set
      last_outcome = p_attempt_outcome,
      last_missing_parts = settled_parts,
      attempt_count = start_row.attempt_count + 1,
      last_attempted_at = recorded_time,
      lock_version = start_row.lock_version + 1,
      updated_at = recorded_time
    where start_row.id = p_start_id;
    return query select 'recorded'::text, 'pending'::text;
    return;
  end if;

  update app.autonomous_sourcing_role_starts as start_row set
    status = settled_status,
    end_reason = settled_end_reason,
    first_cycle_id = settled_cycle_id,
    last_outcome = settled_outcome,
    last_missing_parts = settled_parts,
    attempt_count = start_row.attempt_count + 1,
    last_attempted_at = recorded_time,
    opened_at = case when settled_status = 'opened' then recorded_time end,
    ended_at = case when settled_status = 'opened' then null else recorded_time end,
    lock_version = start_row.lock_version + 1,
    updated_at = recorded_time
  where start_row.id = p_start_id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.start_settled', 'autonomous_sourcing_role_start',
    p_start_id, 'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', start_record.role_id,
      'startId', p_start_id,
      'status', settled_status,
      'endReason', settled_end_reason,
      'cycleId', settled_cycle_id),
    recorded_time);
  return query select 'recorded'::text, settled_status;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Web doors
-- ---------------------------------------------------------------------------

-- A Member starts a Role that has no settings or a role_personas Role that is switched off, by the
-- same core as the sweep. It is the switch's shape: the same lock order, the same idempotency scope
-- rules and a lock-version compare-and-set, and every refusal of the build gate passes through.
create function private.start_autonomous_sourcing_role_personas(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (outcome text, start_id uuid, lock_version bigint, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  current_lock bigint;
  started_time timestamptz := pg_catalog.transaction_timestamp();
  core_outcome text;
  core_start_id uuid;
  core_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint, false;
    return;
  end if;
  if p_role_id is null or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::bigint, false;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint, false;
    return;
  end if;
  perform 1 from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  perform 1 from app.company_brains as company_brain_row
  where company_brain_row.company_id = company_record.id
  for share;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;
  current_lock := coalesce(settings_record.lock_version, 0);

  request_scope := 'autonomous_sourcing.start_role_personas:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'start_autonomous_sourcing_role_personas',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type is distinct from 'autonomous_sourcing_settings'
      or idempotency_record.resource_id is distinct from p_role_id then
      return query select 'idempotency_conflict'::text, null::uuid, current_lock, false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'startId')::uuid,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  if settings_record.role_id is not null and settings_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::uuid, current_lock, false;
    return;
  end if;
  if settings_record.role_id is not null and settings_record.enabled then
    return query select 'unchanged'::text, null::uuid, current_lock, false;
    return;
  end if;
  if current_lock <> p_expected_lock_version then
    return query select 'state_conflict'::text, null::uuid, current_lock, false;
    return;
  end if;

  select core.outcome, core.start_id, core.lock_version
  into core_outcome, core_start_id, core_lock
  from private.start_autonomous_sourcing_role_personas_core(
    p_role_id, company_record.id, 'member', p_actor_member_id, p_actor_member_id,
    p_idempotency_key, p_correlation_id) as core;
  if core_outcome <> 'started' then
    return query select core_outcome, null::uuid, core_lock, false;
    return;
  end if;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_settings', p_role_id,
    pg_catalog.jsonb_build_object('startId', core_start_id, 'lockVersion', core_lock),
    started_time, started_time, started_time + interval '24 hours');
  return query select 'started'::text, core_start_id, core_lock, false;
end
$function$;

-- Where each listed Role stands: whether sourcing is running, every reason it is not, and its newest
-- start. It locks nothing and writes nothing.
create function private.load_autonomous_sourcing_start_state(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_ids uuid[]
)
returns table (outcome text, states_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  states_value jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status)
  then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if p_role_ids is null
    or pg_catalog.cardinality(p_role_ids) > 500
    or exists (select 1 from pg_catalog.unnest(p_role_ids) as listed(role_id)
      where listed.role_id is null)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(listed_state.state order by listed_state.position), '[]'::jsonb)
  into states_value
  from (
    select first_listed.position,
      pg_catalog.jsonb_build_object(
        'roleId', role_row.id,
        'roleTitle', role_row.title,
        'personaMode', setting_row.persona_mode,
        'enabled', coalesce(setting_row.enabled, false),
        'pauseReason', setting_row.pause_reason,
        'openCycleId', open_cycle.id,
        'running', open_cycle.id is not null
          or (coalesce(setting_row.enabled, false)
            and setting_row.pause_reason is null
            and pg_catalog.cardinality(waits.codes) = 0),
        'waits', pg_catalog.to_jsonb(waits.codes),
        'start', case when newest_start.id is null then null else
          pg_catalog.jsonb_build_object(
            'startId', newest_start.id,
            'kind', newest_start.start_kind,
            'status', newest_start.status,
            'endReason', newest_start.end_reason,
            'buildId', newest_start.build_id,
            'buildStatus', newest_start.build_status,
            'firstCycleId', newest_start.first_cycle_id,
            'lastOutcome', newest_start.last_outcome,
            'lastMissingParts', pg_catalog.to_jsonb(newest_start.last_missing_parts),
            'attemptCount', newest_start.attempt_count,
            'lastAttemptedAt', newest_start.last_attempted_at,
            'createdAt', newest_start.created_at,
            'openedAt', newest_start.opened_at) end) as state
    from (
      select listed.role_id, pg_catalog.min(listed.position) as position
      from pg_catalog.unnest(p_role_ids) with ordinality as listed(role_id, position)
      group by listed.role_id
    ) as first_listed
    join app.roles as role_row on role_row.id = first_listed.role_id
    left join app.autonomous_sourcing_settings as setting_row
      on setting_row.role_id = role_row.id
    left join lateral (
      select cycle_row.id from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.role_id = role_row.id
        and cycle_row.status not in ('completed', 'failed')
      limit 1
    ) as open_cycle on true
    cross join lateral (
      select private.autonomous_sourcing_start_waits(role_row.id) as codes
    ) as waits
    left join lateral (
      select start_row.id, start_row.start_kind, start_row.status, start_row.end_reason,
        start_row.build_id, build_row.status as build_status, start_row.first_cycle_id,
        start_row.last_outcome, start_row.last_missing_parts, start_row.attempt_count,
        start_row.last_attempted_at, start_row.created_at, start_row.opened_at
      from app.autonomous_sourcing_role_starts as start_row
      join app.autonomous_sourcing_target_list_builds as build_row
        on build_row.id = start_row.build_id and build_row.role_id = start_row.role_id
      where start_row.role_id = role_row.id
      order by start_row.created_at desc, start_row.id desc
      limit 1
    ) as newest_start on true
  ) as listed_state;
  return query select 'loaded'::text, states_value;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_start_waits(uuid) is
  'PRO-790. Helper, granted to no runtime. Every reason a Role is not running, one text each in this order: role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing (only for an approved Role Brain), client_stage_unknown, before_go_live (only while the Role has no settings row: the policy go-live date is unset or the Role was created before it), no_target_companies (only when no target list build is active and the cycle gate''s list is empty), monthly_cap_reached (the month''s spend and one five-result lookup are over the Role''s cap or the policy cap) and sourcing_search_active. Each reason is its own check with the helper or predicate the gates use, so a Role with several reasons returns all of them. The title screen is a TypeScript rule and is added by the application. Stable, writes nothing.';
comment on function private.start_autonomous_sourcing_role_personas_core(uuid, uuid, text, uuid, uuid, uuid, uuid) is
  'PRO-790. Helper, granted to no runtime. Starts sourcing for a Role the caller holds (Company, Role, Role Brain, Company Brain and settings rows): writes the settings row in the role_personas mode switched on, or switches a disabled role_personas row on and clears its pause and override; then asks the gate every target list build passes and undoes the write with a refusal (role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing or monthly_cap_reached) when it refuses. A start records the client company''s exclusion, queues a switch_on target list build that does not open a per-company cycle when it ends, cancels the Role''s pending start as restarted, writes the pending start row and an autonomous_sourcing.started audit row (a system row for an automatic start), and tracks the Role''s market companies last. Raises 55000 for a Role that is not a switched-off role_personas Role or has no settings.';
comment on function private.list_autonomous_sourcing_roles_to_enrol(integer) is
  'PRO-790. Worker only, stable. Up to p_limit (1 to 500, else 22023) Role ids the sweep may start, oldest first: created on or after the policy''s go-live date (none while it is unset), active and unarchived in an active Company, with no settings row and none of role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing, client_stage_unknown or monthly_cap_reached among its waits.';
comment on function private.enrol_autonomous_sourcing_role(uuid, uuid) is
  'PRO-790. Worker only. Starts one Role for the sweep: invalid_request for a null argument, role_not_found, busy when the Company, Role, Role Brain or Company Brain row is locked by another transaction (nothing is waited for), has_settings for a Role with a settings row of either mode, on or off, automatic_start_off while the go-live date is unset, before_go_live for a Role created before it, client_stage_unknown, then the start core with an automatic start, no Member, and the Role''s creator on the settings row. A refusal of the build gate (role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing, monthly_cap_reached) writes nothing. Closed outcomes: started, busy, invalid_request, role_not_found, has_settings, automatic_start_off, before_go_live, role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing, client_stage_unknown, monthly_cap_reached.';
comment on function private.start_autonomous_sourcing_role_personas(uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-790. Active-Member command that starts sourcing for a Role with no settings or a switched-off role_personas Role, by the start core and with no go-live check. A repeat of a finished request returns replayed with its start; a Role in the per_company mode is not_role_personas; one already switched on is unchanged; a lock version other than the Role''s (0 with no settings) is state_conflict; every refusal of the build gate passes through and writes nothing. Closed outcomes: started, unchanged, replayed, actor_forbidden, invalid_request, role_not_found, not_role_personas, state_conflict, idempotency_conflict, role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing, monthly_cap_reached. Web only.';
comment on function private.list_autonomous_sourcing_role_starts_to_open(integer) is
  'PRO-790. Worker only, stable. Up to p_limit (1 to 100, else 22023) pending starts whose target list build has completed or failed: the longest since an attempt first, a start never attempted before any, then the oldest.';
comment on function private.record_autonomous_sourcing_role_start_attempt(uuid, text, uuid, text[], uuid) is
  'PRO-790. Worker only. Records an attempt to open a pending start''s first round with the answer of the door that opens a round, or not_ready with the missing parts of the brief: invalid_request for a null argument, an answer outside that list, a round without opened or replayed or either without a round, not_ready without parts or parts with another answer, or a part outside the brief''s; not_found; already_settled for a start that is not pending. A round of this Role already opened under the start''s key settles the start opened whatever the attempt answered. Otherwise opened and replayed settle it opened with the round, cycle_active settles it superseded, not_enabled, not_role_personas and role_not_found settle it cancelled, and any other answer keeps it pending with the answer, the parts, one more attempt and the time. A settlement writes one autonomous_sourcing.start_settled audit row. Closed outcomes: recorded, already_settled, not_found, invalid_request.';
comment on function private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[]) is
  'PRO-790. Active-Member read, stable, locking nothing. One entry for each listed Role that exists (500 at most, in the order listed, a repeated id once): the Role''s title, persona mode (null with no settings), switch, pause reason, open cycle, whether sourcing is running (a cycle is open, or the Role is switched on, not paused and has no wait), every wait in order and its newest start with its target list build''s status. actor_forbidden unless the pair is an active Member; invalid_request for a null list, a null id or more than 500. Closed outcomes: loaded, actor_forbidden, invalid_request.';

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_start_waits(uuid),
  private.start_autonomous_sourcing_role_personas_core(uuid, uuid, text, uuid, uuid, uuid, uuid),
  private.list_autonomous_sourcing_roles_to_enrol(integer),
  private.enrol_autonomous_sourcing_role(uuid, uuid),
  private.start_autonomous_sourcing_role_personas(uuid, uuid, uuid, bigint, uuid, uuid),
  private.list_autonomous_sourcing_role_starts_to_open(integer),
  private.record_autonomous_sourcing_role_start_attempt(uuid, text, uuid, text[], uuid),
  private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.list_autonomous_sourcing_roles_to_enrol(integer),
  private.enrol_autonomous_sourcing_role(uuid, uuid),
  private.list_autonomous_sourcing_role_starts_to_open(integer),
  private.record_autonomous_sourcing_role_start_attempt(uuid, text, uuid, text[], uuid)
to provena_worker;
grant execute on function
  private.start_autonomous_sourcing_role_personas(uuid, uuid, uuid, bigint, uuid, uuid),
  private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[])
to provena_web;

-- ---------------------------------------------------------------------------
-- 8. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door_signature text;
  helper_signature text;
  runtime_role text;
  worker_doors text[] := array[
    'private.list_autonomous_sourcing_roles_to_enrol(integer)',
    'private.enrol_autonomous_sourcing_role(uuid, uuid)',
    'private.list_autonomous_sourcing_role_starts_to_open(integer)',
    'private.record_autonomous_sourcing_role_start_attempt(uuid, text, uuid, text[], uuid)'];
  web_doors text[] := array[
    'private.start_autonomous_sourcing_role_personas(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[])'];
  helpers text[] := array[
    'private.autonomous_sourcing_start_waits(uuid)',
    'private.start_autonomous_sourcing_role_personas_core(uuid, uuid, text, uuid, uuid, uuid, uuid)'];
  core_text text;
  waits_text text;
begin
  if not exists (
    select 1 from pg_catalog.pg_class as class_row
    where class_row.oid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass
      and class_row.relrowsecurity)
    or not exists (
      select 1 from pg_catalog.pg_policy as policy_row
      where policy_row.polrelid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass
        and policy_row.polname = 'backup_select')
  then
    raise exception 'The start table lacks row level security or its backup policy.';
  end if;
  foreach runtime_role in array array['provena_web', 'provena_worker']::text[] loop
    if pg_catalog.has_table_privilege(
      runtime_role, 'app.autonomous_sourcing_role_starts',
      'SELECT, INSERT, UPDATE, DELETE')
    then
      raise exception 'The start table is granted to %.', runtime_role;
    end if;
  end loop;
  foreach door_signature in array worker_doors || web_doors loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, door_signature, 'EXECUTE')
        is distinct from (runtime_role = case
          when door_signature = any (web_doors) then 'provena_web' else 'provena_worker' end)
      then
        raise exception 'The start door % has the wrong grant for %.', door_signature, runtime_role;
      end if;
    end loop;
  end loop;
  foreach helper_signature in array helpers loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, helper_signature, 'EXECUTE') then
        raise exception 'The start helper % is granted to %.', helper_signature, runtime_role;
      end if;
    end loop;
  end loop;
  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.oid in (
        'private.list_autonomous_sourcing_roles_to_enrol(integer)'::pg_catalog.regprocedure,
        'private.list_autonomous_sourcing_role_starts_to_open(integer)'::pg_catalog.regprocedure,
        'private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[])'::pg_catalog.regprocedure,
        'private.autonomous_sourcing_start_waits(uuid)'::pg_catalog.regprocedure)
      and proc_row.provolatile <> 's')
  then
    raise exception 'A start read is not stable.';
  end if;
  core_text := pg_catalog.pg_get_functiondef(
    'private.start_autonomous_sourcing_role_personas_core(uuid, uuid, text, uuid, uuid, uuid, uuid)'::pg_catalog.regprocedure);
  waits_text := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_start_waits(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(core_text, 'private.autonomous_sourcing_target_list_build_blocker(') = 0
    or pg_catalog.strpos(core_text, 'p_role_id, ''switch_on'', p_member_id, p_correlation_id, false)') = 0
    or pg_catalog.strpos(core_text, 'private.open_autonomous_sourcing_cycle(') <> 0
    or pg_catalog.strpos(core_text, 'private.set_autonomous_sourcing(') <> 0
    or pg_catalog.strpos(waits_text, 'private.client_company_stage_known(') = 0
  then
    raise exception 'The start core or the waits helper lacks a call it relies on.';
  end if;
end
$check$;

-- Additive: a table, two helpers and six doors nothing calls until the new function and the web
-- command are deployed. Both runtimes call doors that exist only here, so the build raises the web
-- and worker minimums to this revision; the ledger floor stays where the previous head left it,
-- because an older build calls nothing that exists only here.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129235314', '20261127081500', null);

reset search_path;
reset role;

commit;
