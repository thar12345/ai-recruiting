begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-800. The next round of a Role is held by a weekly approval target and by a Member's pause.
--
-- 1. Two holds, kept apart from pause_reason. Every round door and the learning sweep stop on any
--    stored pause reason, so a stored hold would stop lessons and a round in flight. A Member's pause
--    is a pair of settings columns; the weekly target is computed from the Role's target and the
--    review decisions of the week; a Member's extra round is three more columns. The week runs from
--    Monday 00:00 to the next Monday 00:00 on the clock of the sending time zone.
-- 2. Helpers: the week and its approvals, the hold decision, the displayed pause, what happens next,
--    and the hold of one Role. A trigger refuses a cycle row while a Member's pause is on, as the last
--    backstop of a race.
-- 3. The cycle gate, which every door that opens a round asks, learns both holds and answers paused
--    for them, so the per-company cron, a Member's manual round, the first round of a finished build,
--    the persona round and the first round of a start all refuse without raising. A Role's lessons,
--    its review queue and a round in flight are never asked.
-- 4. Three worker doors for the persona sweep: the Roles to visit, one visit and the door that opens
--    the next round. A visit opens nothing; the next-round door opens through the persona round's own
--    open door.
-- 5. Seven web doors: a Member's pause, Resume (which lifts a Member's pause, or passes the Resume of
--    a stored pause through), one more round, the weekly approval target, the summary of a Role, the
--    Role page's advance read with the holds overlaid, and the week's time zone.
--
-- Nothing here edits a shipped door; the cycle gate is replaced whole with each earlier term kept.
--
-- Locks. The web doors that write take the actor's Member row for share, the Company for share, the
-- Role for no key update and then the settings row for update, the order of Resume. The persona
-- visit takes each with skip locked and answers busy; the next-round door takes the Brains for share
-- and waits for the settings row, so a Member's pause committed first is seen, and a pause that
-- arrives after waits for the round to be open.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_function text;
  required_column text;
  definition text;
  needle text;
begin
  foreach required_function in array array[
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.autonomous_sourcing_advance_state(uuid)',
    'private.autonomous_sourcing_waiting_results(uuid, uuid)',
    'private.autonomous_sourcing_month_spend_micro_usd(uuid)',
    'private.current_autonomous_sourcing_policy()',
    'private.pause_autonomous_sourcing_role(uuid, text, integer, integer, uuid)',
    'private.load_autonomous_sourcing_advance_v2(uuid, uuid, uuid)',
    'private.resume_autonomous_sourcing(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid)',
    'private.autonomous_sourcing_start_waits(uuid)',
    'private.list_autonomous_sourcing_role_starts_to_open(integer)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The next round prerequisites are missing: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'app.autonomous_sourcing_settings.persona_mode',
    'app.autonomous_sourcing_settings.pause_override_reason',
    'app.autonomous_sourcing_review_decisions.supersedes_decision_id',
    'app.autonomous_sourcing_review_decisions.decided_at',
    'app.autonomous_sourcing_cycles.judged_count',
    'app.autonomous_sourcing_cycles.queued_count',
    'app.roles.weekly_approval_target',
    'app.sending_policy.send_time_zone']::text[] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = pg_catalog.to_regclass(
          pg_catalog.regexp_replace(required_column, '\.[^.]+$', ''))
        and attribute_row.attname = pg_catalog.regexp_replace(required_column, '^.*\.', '')
        and not attribute_row.attisdropped)
    then
      raise exception 'The next round prerequisites are missing: %.', required_column;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
      and constraint_row.conname = 'autonomous_sourcing_settings_pause_reason_check'
      and pg_catalog.strpos(
        pg_catalog.pg_get_constraintdef(constraint_row.oid), 'member_paused') > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_constraintdef(constraint_row.oid), 'weekly_target_met') > 0)
  then
    raise exception 'The settings pause reason check does not name both holds.';
  end if;

  -- The cycle gate is replaced whole below; a later change to its live body fails this migration
  -- instead of letting the replacement drop a term.
  definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure);
  foreach needle in array array[
    'private.client_company_stage_known(', 'seniority_band_missing', 'cycle_active',
    'sourcing_search_active', 'private.autonomous_sourcing_month_spend_micro_usd(',
    'private.autonomous_sourcing_targets_awaiting_stage(',
    'private.autonomous_sourcing_market_candidates(', 'no_target_companies']::text[] loop
    if pg_catalog.strpos(definition, needle) = 0 then
      raise exception 'The cycle blocker no longer contains %.', needle;
    end if;
  end loop;

  -- A persona round is judged one profile at a time, and the settle door adds the judged and queued
  -- counts to the cycle, which the 80 percent rule reads for both persona modes.
  foreach needle in array array['judged_count', 'queued_count']::text[] loop
    if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.settle_autonomous_sourcing_fit_judgement(uuid, uuid, uuid, text, jsonb, jsonb, text, integer, integer, bigint, text)'::pg_catalog.regprocedure),
      needle) = 0
    then
      raise exception 'The fit judgement settle door no longer maintains %.', needle;
    end if;
  end loop;

  foreach required_function in array array[
    'private.autonomous_sourcing_week_time_zone()',
    'private.autonomous_sourcing_week_start(timestamp with time zone, text)',
    'private.autonomous_sourcing_week_resets_at(date, text)',
    'private.autonomous_sourcing_week_approvals(uuid, date, text)',
    'private.autonomous_sourcing_hold_decision(boolean, integer, integer, boolean)',
    'private.autonomous_sourcing_displayed_pause(text, text)',
    'private.autonomous_sourcing_next_round_kind(boolean, text, text)',
    'private.autonomous_sourcing_next_round_hold(uuid)',
    'private.request_autonomous_sourcing_persona_advance(uuid, uuid, uuid)',
    'private.refuse_member_paused_autonomous_sourcing_cycle()',
    'private.list_autonomous_sourcing_persona_roles_to_advance(integer)',
    'private.advance_autonomous_sourcing_persona_role(uuid, uuid)',
    'private.open_autonomous_sourcing_next_persona_cycle(uuid, uuid, text, uuid, uuid)',
    'private.pause_autonomous_sourcing_by_member(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.resume_autonomous_sourcing_v2(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.request_autonomous_sourcing_extra_round(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.update_role_weekly_approval_target(uuid, uuid, uuid, smallint, smallint, uuid)',
    'private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid)',
    'private.load_autonomous_sourcing_advance_v3(uuid, uuid, uuid)',
    'private.load_autonomous_sourcing_week_rule(uuid, uuid)']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is not null then
      raise exception 'The next round already exists: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'member_paused_at', 'member_paused_by_member_id', 'extra_round_week_start',
    'extra_round_requested_at', 'extra_round_requested_by_member_id']::text[] loop
    if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
        and attribute_row.attname = required_column and not attribute_row.attisdropped)
    then
      raise exception 'The next round column already exists: %.', required_column;
    end if;
  end loop;
  if pg_catalog.to_regclass('app.autonomous_sourcing_review_decisions_role_decided_idx') is not null then
    raise exception 'The next round decisions index already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Settings columns and the decisions index
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_settings
  add column member_paused_at timestamptz,
  add column member_paused_by_member_id uuid,
  add column extra_round_week_start date,
  add column extra_round_requested_at timestamptz,
  add column extra_round_requested_by_member_id uuid,
  add constraint autonomous_sourcing_settings_member_paused_by_fkey
    foreign key (member_paused_by_member_id) references app.members (id) on delete restrict,
  add constraint autonomous_sourcing_settings_extra_round_by_fkey
    foreign key (extra_round_requested_by_member_id) references app.members (id) on delete restrict,
  add constraint autonomous_sourcing_settings_member_pause_pair_check check (
    (member_paused_at is null) = (member_paused_by_member_id is null)),
  add constraint autonomous_sourcing_settings_extra_round_check check (
    (extra_round_week_start is null) = (extra_round_requested_at is null)
    and (extra_round_requested_at is null) = (extra_round_requested_by_member_id is null));

comment on column app.autonomous_sourcing_settings.member_paused_at is
  'PRO-800. When a Member paused the Role; null when it is not paused. A pause is not a pause reason: it is never written to pause_reason, so it stops no round in flight, no review decision and no lesson. Only the cycle gate and the sweeps read it. It survives switching sourcing off and on, and only a Resume clears it.';
comment on column app.autonomous_sourcing_settings.member_paused_by_member_id is
  'PRO-800. The Member who paused the Role; set exactly when member_paused_at is.';
comment on column app.autonomous_sourcing_settings.extra_round_week_start is
  'PRO-800. The Monday, in the sending time zone, of the week a Member asked for one more round; null when no request is recorded. The request lifts the weekly approval target for one round created after it in that week.';
comment on column app.autonomous_sourcing_settings.extra_round_requested_at is
  'PRO-800. When a Member asked for the extra round. The request is used up by the first cycle of the Role created at or after this time.';
comment on column app.autonomous_sourcing_settings.extra_round_requested_by_member_id is
  'PRO-800. The Member who asked for the extra round; set exactly when the other two extra round columns are.';
comment on table app.autonomous_sourcing_settings is
  'PRO-632, PRO-649, PRO-676, PRO-800. One row per Role that has ever had autonomous sourcing switched on: the switch, the pause the engine wrote (never one of the holds), the Role''s own monthly cap, the persona mode, a Member''s pause and a Member''s extra round for the week. A Member''s pause and the weekly approval target are holds the gates compute; they are not stored as the pause reason.';

create index autonomous_sourcing_review_decisions_role_decided_idx
  on app.autonomous_sourcing_review_decisions (role_id, decided_at);
comment on index app.autonomous_sourcing_review_decisions_role_decided_idx is
  'PRO-800. Counts the approvals of a Role in a week without reading its older decisions.';

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------

-- The workspace's sending time zone, the clock the approval week runs on.
create function private.autonomous_sourcing_week_time_zone()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  zone text;
begin
  select policy_row.send_time_zone into zone
  from app.sending_policy as policy_row
  where policy_row.id;
  if zone is null then
    raise exception using errcode = '55000',
      message = 'The sending policy has no time zone, so the approval week is unknown.';
  end if;
  return zone;
end
$function$;

-- The Monday of the week that holds p_at, as the date on the clock of p_time_zone.
create function private.autonomous_sourcing_week_start(p_at timestamptz, p_time_zone text)
returns date
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.date_trunc('week', pg_catalog.timezone(p_time_zone, p_at))::pg_catalog.date
$function$;

-- The instant the week after the one starting on p_week_start begins.
create function private.autonomous_sourcing_week_resets_at(p_week_start date, p_time_zone text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.timezone(p_time_zone, (p_week_start + 7)::timestamp)
$function$;

-- The approvals that count in a week: the Members' current decisions, an approval no later decision
-- replaced, made inside the week. An approval of a rejected sample counts.
create function private.autonomous_sourcing_week_approvals(
  p_role_id uuid, p_week_start date, p_time_zone text)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.count(*)::pg_catalog.int4
  from app.autonomous_sourcing_review_decisions as decision_row
  where decision_row.role_id = p_role_id
    and decision_row.decision = 'approved'
    and decision_row.decided_at >= pg_catalog.timezone(p_time_zone, p_week_start::timestamp)
    and decision_row.decided_at < private.autonomous_sourcing_week_resets_at(p_week_start, p_time_zone)
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)
$function$;

-- A pause wins; the target holds once the week's approvals reach it, unless an extra round is open.
create function private.autonomous_sourcing_hold_decision(
  p_member_paused boolean, p_approved integer, p_target integer, p_extra_round_open boolean)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_member_paused then 'member_paused'
    when p_approved >= p_target and not p_extra_round_open then 'weekly_target_met'
    else null end
$function$;

-- The pause a Member sees: the stored reason or the hold, whichever is first in precedence order.
create function private.autonomous_sourcing_displayed_pause(p_stored text, p_hold text)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_hold is null then p_stored
    when p_stored is null then p_hold
    when pg_catalog.array_position(array[
        'role_inactive', 'role_brain_not_approved', 'member_paused', 'monthly_cap_reached',
        'weekly_target_met', 'targets_exhausted', 'queue_full', 'low_approval']::text[], p_hold)
      < pg_catalog.array_position(array[
        'role_inactive', 'role_brain_not_approved', 'member_paused', 'monthly_cap_reached',
        'weekly_target_met', 'targets_exhausted', 'queue_full', 'low_approval']::text[], p_stored)
      then p_hold
    else p_stored end
$function$;

-- What happens next for a Role, from whether it is switched on, the displayed pause and the state
-- of the advance read.
create function private.autonomous_sourcing_next_round_kind(
  p_enabled boolean, p_pause_reason text, p_state text)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when not coalesce(p_enabled, false) or p_state = 'not_enabled' then 'not_scheduled'
    when p_pause_reason = 'weekly_target_met' then 'held_until_next_week'
    when p_pause_reason is not null or p_state = 'paused' then 'paused'
    when p_state in ('waiting_for_cycle', 'waiting_for_decisions') then 'when_reviewed'
    when p_state in ('starting', 'waiting_for_learning', 'waiting_for_target_list_build',
      'waiting_for_sourcing_run') then 'starting_shortly'
    else 'not_scheduled' end
$function$;

-- The hold on one Role's next round and the week it was computed for. No row for a Role with no
-- settings. An extra round is open while it was asked for in the current week and no cycle of the
-- Role has been created at or after the request. The hold is since the Member's pause, or since the
-- approval that reached the target.
create function private.autonomous_sourcing_next_round_hold(p_role_id uuid)
returns table (
  hold text,
  held_since timestamptz,
  week_starts_on date,
  week_resets_at timestamptz,
  approved integer,
  target integer,
  extra_round_open boolean)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_target smallint;
  zone text;
  current_week date;
  approved_count integer;
  grant_open boolean;
  found_hold text;
  since_time timestamptz;
begin
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select role_row.weekly_approval_target into role_target
  from app.roles as role_row
  where role_row.id = p_role_id;
  if settings_record.role_id is null or role_target is null then
    return;
  end if;
  zone := private.autonomous_sourcing_week_time_zone();
  current_week := private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), zone);
  approved_count := private.autonomous_sourcing_week_approvals(p_role_id, current_week, zone);
  grant_open := settings_record.extra_round_week_start is not distinct from current_week
    and not exists (
      select 1 from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.role_id = p_role_id
        and cycle_row.created_at >= settings_record.extra_round_requested_at);
  found_hold := private.autonomous_sourcing_hold_decision(
    settings_record.member_paused_at is not null, approved_count, role_target::pg_catalog.int4,
    grant_open);
  if found_hold = 'member_paused' then
    since_time := settings_record.member_paused_at;
  elsif found_hold = 'weekly_target_met' then
    select reached.decided_at into since_time
    from (
      select decision_row.decided_at
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.role_id = p_role_id
        and decision_row.decision = 'approved'
        and decision_row.decided_at >= pg_catalog.timezone(zone, current_week::timestamp)
        and decision_row.decided_at < private.autonomous_sourcing_week_resets_at(current_week, zone)
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id)
      order by decision_row.decided_at, decision_row.id
      offset role_target - 1
      limit 1
    ) as reached;
  end if;
  return query select found_hold, since_time, current_week,
    private.autonomous_sourcing_week_resets_at(current_week, zone), approved_count,
    role_target::pg_catalog.int4, grant_open;
end
$function$;

-- Writes the request that asks the persona sweep to visit one Role at once. The caller holds the
-- Role's rows. Nothing but the Company and the Role travels.
create function private.request_autonomous_sourcing_persona_advance(
  p_role_id uuid, p_company_id uuid, p_correlation_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'autonomous_sourcing_settings', p_role_id,
    'provena/autonomous-sourcing-persona-advance.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_outbox_id,
      'companyId', p_company_id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', p_role_id),
    1,
    'autonomous-sourcing-persona-advance.requested.v1:' || created_outbox_id::text,
    p_correlation_id,
    null);
  return created_outbox_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. The last backstop: no cycle row while a Member's pause is on
-- ---------------------------------------------------------------------------

-- The cycle gate refuses first. This reads the settings row for share when a cycle row is inserted,
-- so a pause that commits between the gate's read and the insert is seen, and a pause being written
-- waits for the insert. It looks at nothing but the Member's pause.
create function private.refuse_member_paused_autonomous_sourcing_cycle()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  paused_time timestamptz;
begin
  select setting_row.member_paused_at into paused_time
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = new.role_id
  for share;
  if paused_time is not null then
    raise exception using errcode = '55000',
      message = 'A Member paused autonomous sourcing for this Role, so no cycle opens.';
  end if;
  return new;
end
$function$;

create trigger autonomous_sourcing_cycles_member_pause_guard
  before insert on app.autonomous_sourcing_cycles
  for each row execute function private.refuse_member_paused_autonomous_sourcing_cycle();

-- ---------------------------------------------------------------------------
-- 4. The cycle gate
-- ---------------------------------------------------------------------------

-- The whole body of the live gate with one term added after the stored pause: a Role held by a
-- Member's pause or by its weekly approval target answers paused, unless a Member's extra round is
-- open. Every door that opens a round asks this, so every automatic or manual start refuses the same
-- way and nothing raises.
CREATE OR REPLACE FUNCTION private.autonomous_sourcing_cycle_blocker(p_role_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  effective_cap bigint;
begin
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return 'role_inactive';
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;

  if settings_record.role_id is null or not settings_record.enabled then
    return 'not_enabled';
  end if;
  if settings_record.pause_reason is not null then
    return 'paused';
  end if;
  if exists (
    select 1 from private.autonomous_sourcing_next_round_hold(p_role_id) as held
    where held.hold is not null
  ) then
    return 'paused';
  end if;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return 'role_inactive';
  end if;
  if brain_record.id is null
    or brain_record.current_version_id is null
    or brain_record.latest_approved_version_id
      is distinct from brain_record.current_version_id then
    return 'role_brain_not_approved';
  end if;
  if company_brain_record.id is null
    or company_brain_record.current_version_id is null then
    return 'company_brain_missing';
  end if;
  if not private.client_company_stage_known(role_record.company_id) then
    return 'client_stage_unknown';
  end if;
  if not exists (
    select 1 from app.role_brain_versions as band_version
    where band_version.id = brain_record.current_version_id
      and band_version.seniority_band_json is not null
  ) then
    return 'seniority_band_missing';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
      and cycle_row.status not in ('completed', 'failed')
  ) then
    return 'cycle_active';
  end if;
  if exists (
    select 1 from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status)
  ) then
    return 'sourcing_search_active';
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  -- A cycle needs at least one lookup, so a Role that cannot pay for one is capped.
  if private.autonomous_sourcing_month_spend_micro_usd(p_role_id)
    + private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)
    > effective_cap then
    return 'monthly_cap_reached';
  end if;

  if not exists (
    select 1 from app.role_brain_items as item_row
    where item_row.role_brain_version_id = brain_record.latest_approved_version_id
      and item_row.section = 'target_company'
      and private.autonomous_sourcing_company_text(item_row.display_text) <> ''
  ) and not exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = p_role_id
      and target_row.source_group <> 'mentioned'
      and target_row.status = 'queued'
      and not target_row.excluded
      and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
  ) and not private.autonomous_sourcing_targets_awaiting_stage(p_role_id)
  and not exists (
    select 1 from private.autonomous_sourcing_market_candidates(
      p_role_id, policy_record.id)
  ) then
    return 'no_target_companies';
  end if;
  return null;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Worker doors of the persona sweep
-- ---------------------------------------------------------------------------

-- The Roles of the persona mode that are switched on, in id order. A held Role is listed too: the
-- visit still keeps its stored pause up to date, and it answers held.
create function private.list_autonomous_sourcing_persona_roles_to_advance(p_limit integer)
returns table (role_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception using errcode = '22023',
      message = 'The persona advance list limit is invalid.';
  end if;
  return query
  select setting_row.role_id
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.enabled
    and setting_row.persona_mode = 'role_personas'
  order by setting_row.role_id
  limit p_limit;
end
$function$;

-- One visit of the persona sweep to one Role. It reads what the per-company cron's visit reads,
-- writes the stored pause and clears one whose cause has gone as that visit does, and opens nothing:
-- ready means every rule allows a threshold round and the caller opens it through the next-round
-- door. The first round of a Role belongs to its start, so a Role whose newest round has not ended
-- since the switch, or whose start is pending, answers waiting. Each lock is skipped when another
-- session holds it and the visit answers busy.
create function private.advance_autonomous_sourcing_persona_role(
  p_role_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, state text, hold text, start_trigger text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  state_record record;
  hold_record record;
  held_id uuid;
  cleared_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_role_id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'The persona advance request is invalid.';
  end if;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::text, null::text, null::text;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_record.company_id
  for share skip locked;
  if not found then
    return query select 'busy'::text, null::text, null::text, null::text;
    return;
  end if;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id
  for no key update skip locked;
  if not found then
    return query select 'busy'::text, null::text, null::text, null::text;
    return;
  end if;
  select brain_row.id into held_id from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  if held_id is not null then
    perform 1 from app.role_brains as brain_row
    where brain_row.id = held_id
    for share skip locked;
    if not found then
      return query select 'busy'::text, null::text, null::text, null::text;
      return;
    end if;
  end if;
  select company_brain_row.id into held_id from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  if held_id is not null then
    perform 1 from app.company_brains as company_brain_row
    where company_brain_row.id = held_id
    for share skip locked;
    if not found then
      return query select 'busy'::text, null::text, null::text, null::text;
      return;
    end if;
  end if;
  select setting_row.role_id into held_id
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  if held_id is null then
    return query select 'not_enabled'::text, 'not_enabled'::text, null::text, null::text;
    return;
  end if;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update skip locked;
  if settings_record.role_id is null then
    return query select 'busy'::text, null::text, null::text, null::text;
    return;
  end if;
  if settings_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::text, null::text, null::text;
    return;
  end if;

  select state_row.* into state_record
  from private.autonomous_sourcing_advance_state(p_role_id) as state_row;
  if state_record.state = 'not_enabled' then
    return query select 'not_enabled'::text, 'not_enabled'::text, null::text, null::text;
    return;
  end if;
  if state_record.pause_condition is not null then
    perform private.pause_autonomous_sourcing_role(
      p_role_id, state_record.pause_condition, state_record.undecided_total,
      state_record.latest_cycle_number, p_correlation_id);
    return query select 'paused'::text, 'paused'::text, null::text, null::text;
    return;
  end if;
  if state_record.cleared_reason is not null then
    update app.autonomous_sourcing_settings as setting_row set
      pause_reason = null,
      paused_at = null,
      lock_version = setting_row.lock_version + 1,
      updated_at = cleared_time
    where setting_row.role_id = p_role_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json,
      occurred_at
    ) values (
      'autonomous_sourcing.unpaused', 'role', p_role_id, 'system'::app.actor_kind,
      p_correlation_id,
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'reason', state_record.cleared_reason),
      cleared_time);
  end if;

  if state_record.state <> 'starting' then
    return query select 'waiting'::text, state_record.state, null::text, null::text;
    return;
  end if;
  if state_record.start_trigger is distinct from 'threshold'
    or exists (
      select 1 from app.autonomous_sourcing_role_starts as start_row
      where start_row.role_id = p_role_id and start_row.status = 'pending')
  then
    return query select 'waiting'::text, 'starting'::text, null::text,
      state_record.start_trigger;
    return;
  end if;

  select held.* into hold_record
  from private.autonomous_sourcing_next_round_hold(p_role_id) as held;
  if hold_record.hold is not null then
    return query select 'held'::text, 'starting'::text, hold_record.hold, 'threshold'::text;
    return;
  end if;
  return query select 'ready'::text, 'starting'::text, null::text, 'threshold'::text;
end
$function$;

-- Opens the next threshold round of a persona Role. A repeat of a request key answers as the open
-- door does. Otherwise the Company, the Role, the Brains and the settings row are locked (the
-- settings row waited for), so a Member's pause committed first is seen here and a pause arriving
-- after waits for the round to be open. The rules are asked again under the locks: the state must
-- still be a threshold start and no hold may apply. The round itself is the open door's.
create function private.open_autonomous_sourcing_next_persona_cycle(
  p_role_id uuid,
  p_brief_id uuid,
  p_trigger text,
  p_request_key uuid,
  p_correlation_id uuid
)
returns table (outcome text, cycle_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_company_id uuid;
  settings_record app.autonomous_sourcing_settings%rowtype;
  state_record record;
  hold_record record;
  opened_record record;
begin
  if p_role_id is null or p_brief_id is null or p_trigger is null
    or p_request_key is null or p_correlation_id is null
    or p_trigger <> 'threshold'
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;
  select role_row.company_id into role_company_id
  from app.roles as role_row where role_row.id = p_role_id;
  if role_company_id is null then
    return query select 'role_not_found'::text, null::uuid;
    return;
  end if;
  if exists (
    select 1 from app.job_runs as job_run_row
    where job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'
      and job_run_row.idempotency_key = p_request_key::text
      and job_run_row.attempt_number = 1)
  then
    select opened.* into opened_record
    from private.open_autonomous_sourcing_persona_cycle(
      p_role_id, p_brief_id, p_trigger, null, p_request_key, p_correlation_id) as opened;
    return query select opened_record.outcome, opened_record.cycle_id;
    return;
  end if;

  perform 1 from app.companies as company_row
  where company_row.id = role_company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id
  for no key update;
  perform 1 from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  perform 1 from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_company_id
  for share;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;
  if settings_record.role_id is null or settings_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::uuid;
    return;
  end if;
  if not settings_record.enabled then
    return query select 'not_enabled'::text, null::uuid;
    return;
  end if;

  select state_row.* into state_record
  from private.autonomous_sourcing_advance_state(p_role_id) as state_row;
  if state_record.state is distinct from 'starting'
    or state_record.start_trigger is distinct from 'threshold'
  then
    return query select 'not_starting'::text, null::uuid;
    return;
  end if;
  select held.* into hold_record
  from private.autonomous_sourcing_next_round_hold(p_role_id) as held;
  if hold_record.hold is not null then
    return query select 'held'::text, null::uuid;
    return;
  end if;

  select opened.* into opened_record
  from private.open_autonomous_sourcing_persona_cycle(
    p_role_id, p_brief_id, p_trigger, null, p_request_key, p_correlation_id) as opened;
  return query select opened_record.outcome, opened_record.cycle_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Web doors
-- ---------------------------------------------------------------------------

-- A Member pauses a Role. The pause is a pair of settings columns: it leaves pause_reason, a round in
-- flight, a build and every lesson alone, and stays until a Resume clears it.
create function private.pause_autonomous_sourcing_by_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint, was_replayed boolean)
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
  paused_time timestamptz := pg_catalog.transaction_timestamp();
  next_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::bigint, false;
    return;
  end if;
  if p_role_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::bigint, false;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;

  request_scope := 'autonomous_sourcing.member_pause:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'pause_autonomous_sourcing_by_member',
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
      return query select 'idempotency_conflict'::text, settings_record.lock_version, false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'lockVersion')::bigint, true;
    return;
  end if;

  if settings_record.role_id is null or not settings_record.enabled then
    return query select 'not_enabled'::text, settings_record.lock_version, false;
    return;
  end if;
  if settings_record.member_paused_at is not null then
    return query select 'already_paused'::text, settings_record.lock_version, false;
    return;
  end if;
  if settings_record.lock_version <> p_expected_lock_version then
    return query select 'state_conflict'::text, settings_record.lock_version, false;
    return;
  end if;

  update app.autonomous_sourcing_settings as setting_row set
    member_paused_at = paused_time,
    member_paused_by_member_id = p_actor_member_id,
    lock_version = setting_row.lock_version + 1,
    updated_at = paused_time
  where setting_row.role_id = p_role_id
  returning setting_row.lock_version into next_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.member_paused', 'role', p_role_id, 'member'::app.actor_kind,
    p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object('lockVersion', settings_record.lock_version),
    pg_catalog.jsonb_build_object('roleId', p_role_id, 'lockVersion', next_lock),
    paused_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_settings', p_role_id,
    pg_catalog.jsonb_build_object('lockVersion', next_lock),
    paused_time, paused_time, paused_time + interval '24 hours');

  return query select 'paused'::text, next_lock, false;
end
$function$;

-- Resume for both kinds of pause. A Member's pause is lifted here. Any other stored pause passes
-- through to the existing Resume, which lifts queue_full and low_approval and refuses the rest. A
-- repeat of a request the existing Resume finished goes straight back to it, so a retry never lifts a
-- pause a Member set in between. A resumed Role of the persona mode asks the sweep to visit it at
-- once; a Role of the other mode waits for the five-minute cron.
create function private.resume_autonomous_sourcing_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (outcome text, lifted text, lock_version bigint, was_replayed boolean)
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
  delegated record;
  request_scope text;
  request_hash text;
  resumed_time timestamptz := pg_catalog.transaction_timestamp();
  next_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::text, null::bigint, false;
    return;
  end if;
  if p_role_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::text, null::bigint, false;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::text, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;

  request_scope := 'autonomous_sourcing.resume_v2:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'resume_autonomous_sourcing_v2',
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
      return query select 'idempotency_conflict'::text, null::text, settings_record.lock_version,
        false;
      return;
    end if;
    return query select 'replayed'::text,
      idempotency_record.response_json ->> 'lifted',
      (idempotency_record.response_json ->> 'lockVersion')::bigint, true;
    return;
  end if;

  -- A key the existing Resume has finished belongs to it.
  if exists (
    select 1 from app.idempotency_records as record_row
    where record_row.scope = 'autonomous_sourcing.resume:' || p_role_id::text
      and record_row.idempotency_key = p_idempotency_key::text)
  then
    select resumed.* into delegated
    from private.resume_autonomous_sourcing(
      p_actor_member_id, p_actor_auth_user_id, p_role_id, p_expected_lock_version,
      p_idempotency_key, p_correlation_id) as resumed;
    return query select delegated.outcome, null::text, delegated.lock_version,
      delegated.was_replayed;
    return;
  end if;

  if settings_record.role_id is null or not settings_record.enabled then
    return query select 'not_enabled'::text, null::text, settings_record.lock_version, false;
    return;
  end if;

  if settings_record.member_paused_at is not null then
    if settings_record.lock_version <> p_expected_lock_version then
      return query select 'state_conflict'::text, null::text, settings_record.lock_version, false;
      return;
    end if;
    update app.autonomous_sourcing_settings as setting_row set
      member_paused_at = null,
      member_paused_by_member_id = null,
      lock_version = setting_row.lock_version + 1,
      updated_at = resumed_time
    where setting_row.role_id = p_role_id
    returning setting_row.lock_version into next_lock;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, request_id,
      correlation_id, before_json, after_json, occurred_at
    ) values (
      'autonomous_sourcing.member_resumed', 'role', p_role_id, 'member'::app.actor_kind,
      p_actor_member_id, p_idempotency_key, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'pausedByMemberId', settings_record.member_paused_by_member_id,
        'lockVersion', settings_record.lock_version),
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id, 'lifted', 'member_paused', 'lockVersion', next_lock),
      resumed_time);
    insert into app.idempotency_records (
      scope, idempotency_key, request_hash, status, resource_type, resource_id,
      response_json, started_at, completed_at, expires_at
    ) values (
      request_scope, p_idempotency_key::text, request_hash, 'completed',
      'autonomous_sourcing_settings', p_role_id,
      pg_catalog.jsonb_build_object('lifted', 'member_paused', 'lockVersion', next_lock),
      resumed_time, resumed_time, resumed_time + interval '24 hours');
    if settings_record.persona_mode = 'role_personas' then
      perform private.request_autonomous_sourcing_persona_advance(
        p_role_id, company_record.id, p_correlation_id);
    end if;
    return query select 'resumed'::text, 'member_paused'::text, next_lock, false;
    return;
  end if;

  select resumed.* into delegated
  from private.resume_autonomous_sourcing(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_expected_lock_version,
    p_idempotency_key, p_correlation_id) as resumed;
  if delegated.outcome = 'resumed' then
    if settings_record.persona_mode = 'role_personas' then
      perform private.request_autonomous_sourcing_persona_advance(
        p_role_id, company_record.id, p_correlation_id);
    end if;
    return query select 'resumed'::text, settings_record.pause_reason, delegated.lock_version,
      false;
    return;
  end if;
  return query select delegated.outcome, null::text, delegated.lock_version,
    delegated.was_replayed;
end
$function$;

-- A Member asks for one more round in a week whose approvals reached the Role's target. The request
-- is recorded with the Member and lifts the target hold for one round created after it, this week.
-- Everything else still applies, the 80 percent rule included. It is refused while a Member's pause
-- is on, while an earlier request is unused, and when the target does not hold the Role.
create function private.request_autonomous_sourcing_extra_round(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint, was_replayed boolean)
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
  hold_record record;
  request_scope text;
  request_hash text;
  requested_time timestamptz := pg_catalog.transaction_timestamp();
  next_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::bigint, false;
    return;
  end if;
  if p_role_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::bigint, false;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;

  request_scope := 'autonomous_sourcing.extra_round:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'request_autonomous_sourcing_extra_round',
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
      return query select 'idempotency_conflict'::text, settings_record.lock_version, false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'lockVersion')::bigint, true;
    return;
  end if;

  if settings_record.role_id is null or not settings_record.enabled then
    return query select 'not_enabled'::text, settings_record.lock_version, false;
    return;
  end if;
  if settings_record.member_paused_at is not null then
    return query select 'member_paused'::text, settings_record.lock_version, false;
    return;
  end if;
  select held.* into hold_record
  from private.autonomous_sourcing_next_round_hold(p_role_id) as held;
  if hold_record.extra_round_open then
    return query select 'already_requested'::text, settings_record.lock_version, false;
    return;
  end if;
  if hold_record.hold is distinct from 'weekly_target_met' then
    return query select 'not_held'::text, settings_record.lock_version, false;
    return;
  end if;
  if settings_record.lock_version <> p_expected_lock_version then
    return query select 'state_conflict'::text, settings_record.lock_version, false;
    return;
  end if;

  update app.autonomous_sourcing_settings as setting_row set
    extra_round_week_start = hold_record.week_starts_on,
    extra_round_requested_at = requested_time,
    extra_round_requested_by_member_id = p_actor_member_id,
    lock_version = setting_row.lock_version + 1,
    updated_at = requested_time
  where setting_row.role_id = p_role_id
  returning setting_row.lock_version into next_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.extra_round_requested', 'role', p_role_id, 'member'::app.actor_kind,
    p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object('lockVersion', settings_record.lock_version),
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'weekStartsOn', hold_record.week_starts_on,
      'approved', hold_record.approved,
      'target', hold_record.target,
      'lockVersion', next_lock),
    requested_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_settings', p_role_id,
    pg_catalog.jsonb_build_object('lockVersion', next_lock),
    requested_time, requested_time, requested_time + interval '24 hours');

  if settings_record.persona_mode = 'role_personas' then
    perform private.request_autonomous_sourcing_persona_advance(
      p_role_id, company_record.id, p_correlation_id);
  end if;
  return query select 'requested'::text, next_lock, false;
end
$function$;

-- A Member sets a Role's weekly approval target, 1 to 50. The expected target is the compare-and-set,
-- as the scheduling URL's door does it. Raising the target releases the hold at once; lowering it can
-- start one.
create function private.update_role_weekly_approval_target(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_target smallint,
  p_target smallint,
  p_correlation_id uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text;
    return;
  end if;
  if p_role_id is null or p_correlation_id is null
    or p_expected_target is null or p_expected_target not between 1 and 50
    or p_target is null or p_target not between 1 and 50
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id and role_row.status <> 'archived'::app.role_status;
  if role_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  perform 1 from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id and role_row.status <> 'archived'::app.role_status
  for no key update;
  if role_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if role_record.weekly_approval_target is distinct from p_expected_target then
    return query select 'conflict'::text;
    return;
  end if;
  if role_record.weekly_approval_target = p_target then
    return query select 'unchanged'::text;
    return;
  end if;

  update app.roles as role_row set
    weekly_approval_target = p_target,
    lock_version = role_row.lock_version + 1,
    updated_at = changed_time
  where role_row.id = p_role_id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    'role.weekly_approval_target_updated', 'role', p_role_id, 'member'::app.actor_kind,
    p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('weeklyApprovalTarget', role_record.weekly_approval_target),
    pg_catalog.jsonb_build_object('weeklyApprovalTarget', p_target),
    changed_time);
  return query select 'updated'::text;
end
$function$;

-- Where a Role stands for the next round: its newest cycle, the results waiting for a decision, the
-- week's approvals against the target, the month's spend against the cap, the pause shown to a
-- Member and what happens next. It locks nothing and writes nothing.
create function private.load_autonomous_sourcing_role_summary(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, summary_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  state_record record;
  hold_record record;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  zone text;
  current_week date;
  displayed text;
  displayed_since timestamptz;
  summary_state text;
  enabled_value boolean;
  month_start timestamp;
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
  if p_role_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  select state_row.* into state_record
  from private.autonomous_sourcing_advance_state(p_role_id) as state_row;
  select held.* into hold_record
  from private.autonomous_sourcing_next_round_hold(p_role_id) as held;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
  order by cycle_row.cycle_number desc
  limit 1;
  zone := private.autonomous_sourcing_week_time_zone();
  current_week := private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), zone);
  enabled_value := coalesce(settings_record.enabled, false);
  month_start := pg_catalog.date_trunc('month',
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));

  displayed := case when enabled_value then private.autonomous_sourcing_displayed_pause(
    settings_record.pause_reason, hold_record.hold) end;
  displayed_since := case
    when displayed is null then null
    when displayed = hold_record.hold then hold_record.held_since
    else settings_record.paused_at end;
  summary_state := case
    when settings_record.pause_reason is not null then 'paused'
    else state_record.state end;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'roleId', p_role_id,
    'personaMode', coalesce(settings_record.persona_mode, 'per_company'),
    'enabled', enabled_value,
    'lockVersion', coalesce(settings_record.lock_version, 0),
    'cycle', case when cycle_record.id is null then null
      else pg_catalog.jsonb_build_object(
        'cycleNumber', cycle_record.cycle_number,
        'status', cycle_record.status,
        'trigger', cycle_record.trigger,
        'stopReason', cycle_record.stop_reason,
        'startedAt', cycle_record.created_at,
        'completedAt', cycle_record.completed_at) end,
    'awaitingReview', (
      select pg_catalog.count(*)::pg_catalog.int4
      from private.autonomous_sourcing_waiting_results(p_role_id, null)),
    'week', pg_catalog.jsonb_build_object(
      'startsOn', current_week,
      'resetsAt', private.autonomous_sourcing_week_resets_at(current_week, zone),
      'timeZone', zone,
      'approved', private.autonomous_sourcing_week_approvals(p_role_id, current_week, zone),
      'target', role_record.weekly_approval_target,
      'extraRound', case
        when settings_record.extra_round_week_start is not distinct from current_week
        then pg_catalog.jsonb_build_object(
          'requestedAt', settings_record.extra_round_requested_at,
          'requestedByMemberId', settings_record.extra_round_requested_by_member_id,
          'open', coalesce(hold_record.extra_round_open, false))
        else null end),
    'spend', pg_catalog.jsonb_build_object(
      'monthMicroUsd', private.autonomous_sourcing_month_spend_micro_usd(p_role_id),
      'capMicroUsd', coalesce(
        settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd),
      'capIsPolicyDefault', settings_record.monthly_cap_micro_usd is null,
      'monthResetsAt', pg_catalog.timezone('UTC', month_start + interval '1 month')),
    'pause', case when displayed is null then null
      else pg_catalog.jsonb_build_object(
        'reason', displayed,
        'since', displayed_since,
        'resumable', displayed in ('member_paused', 'queue_full', 'low_approval')) end,
    'state', summary_state,
    'next', private.autonomous_sourcing_next_round_kind(enabled_value, displayed, summary_state));
end
$function$;

-- The Role page's advance read with the holds laid over it. A hold that comes before the stored
-- reason in the order of precedence, or a hold with no stored reason, is shown as the pause: the
-- Role reads paused, not overridable, since when. The week's reset and time zone are always added.
create function private.load_autonomous_sourcing_advance_v3(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, advance_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  loaded_record record;
  hold_record record;
  zone text;
  current_week date;
  stored text;
  displayed text;
  overlay jsonb;
begin
  select loaded.* into loaded_record
  from private.load_autonomous_sourcing_advance_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
  if loaded_record.outcome is distinct from 'loaded' then
    return query select loaded_record.outcome, loaded_record.advance_json;
    return;
  end if;
  zone := private.autonomous_sourcing_week_time_zone();
  current_week := private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), zone);
  overlay := pg_catalog.jsonb_build_object(
    'weekResetsAt', private.autonomous_sourcing_week_resets_at(current_week, zone),
    'weekTimeZone', zone);
  if (loaded_record.advance_json ->> 'enabled')::pg_catalog.bool then
    select held.* into hold_record
    from private.autonomous_sourcing_next_round_hold(p_role_id) as held;
    stored := loaded_record.advance_json ->> 'pauseReason';
    displayed := private.autonomous_sourcing_displayed_pause(stored, hold_record.hold);
    if displayed is distinct from stored then
      overlay := overlay || pg_catalog.jsonb_build_object(
        'pauseReason', displayed,
        'pausedAt', hold_record.held_since,
        'overridable', false,
        'state', 'paused');
    end if;
  end if;
  return query select 'loaded'::text, loaded_record.advance_json || overlay;
end
$function$;

-- The time zone the approval week runs on, for the policy panel.
create function private.load_autonomous_sourcing_week_rule(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (outcome text, time_zone text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status)
  then
    return query select 'actor_forbidden'::text, null::text;
    return;
  end if;
  return query select 'loaded'::text, private.autonomous_sourcing_week_time_zone();
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_cycle_blocker(uuid) is
  'PRO-632, PRO-657, PRO-672, PRO-671, PRO-800. The first reason a Role cannot start a cycle, or null: not_enabled, paused (a stored pause reason, a Member''s pause, or the weekly approval target reached with no extra round open), role_inactive, role_brain_not_approved, company_brain_missing, client_stage_unknown (the client has no recorded stage), seniority_band_missing (the approved Role Brain version has no seniority band), cycle_active, sourcing_search_active (a Crust or Exa search run of the Role is queued, running, evaluating or partially completed), monthly_cap_reached (the month''s spend plus one lookup would pass the Role''s cap) or no_target_companies (the approved Role Brain version has no non-blank target_company item, the Role has no queued non-mentioned target and no market company could be added). The request door, the cron''s start, the first cycle of a finished build, the persona round''s open door and the Role read all call it, so the button and the command agree. A hold is read here and never stored as the pause reason. A helper; granted to no runtime role.';
comment on function private.autonomous_sourcing_week_time_zone() is
  'PRO-800. Helper, granted to no runtime. The time zone of app.sending_policy, the clock the approval week runs on. Raises 55000 when the policy row has none.';
comment on function private.autonomous_sourcing_week_start(timestamp with time zone, text) is
  'PRO-800. Helper, granted to no runtime. The Monday of the week that holds the instant, as the date on the clock of the time zone: weeks run from Monday 00:00 to the next Monday 00:00 there. The domain package runs the same vectors.';
comment on function private.autonomous_sourcing_week_resets_at(date, text) is
  'PRO-800. Helper, granted to no runtime. The instant the week after the one that starts on the date begins, which is midnight of the next Monday in the time zone.';
comment on function private.autonomous_sourcing_week_approvals(uuid, date, text) is
  'PRO-800. Helper, granted to no runtime. The approvals of a Role that count in the week that starts on the date: the Members'' current decisions (an approval that no later decision supersedes) made from Monday 00:00 up to the next Monday 00:00 in the time zone. An approval of a rejected sample counts; a rejection does not.';
comment on function private.autonomous_sourcing_hold_decision(boolean, integer, integer, boolean) is
  'PRO-800. Helper, granted to no runtime. member_paused when a Member paused the Role, else weekly_target_met when the approvals reach the target and no extra round is open, else null. The domain package runs the same vectors.';
comment on function private.autonomous_sourcing_displayed_pause(text, text) is
  'PRO-800. Helper, granted to no runtime. The pause shown to a Member: the stored reason or the hold, whichever comes first in the order role_inactive, role_brain_not_approved, member_paused, monthly_cap_reached, weekly_target_met, targets_exhausted, queue_full, low_approval.';
comment on function private.autonomous_sourcing_next_round_kind(boolean, text, text) is
  'PRO-800. Helper, granted to no runtime. What happens next for a Role: not_scheduled, paused, when_reviewed, starting_shortly or held_until_next_week, from the switch, the displayed pause and the state of the advance read.';
comment on function private.autonomous_sourcing_next_round_hold(uuid) is
  'PRO-800. Helper, granted to no runtime. The hold on the Role''s next round and the week it was computed for: hold (member_paused, weekly_target_met or null), held_since (the pause, or the approval that reached the target), the Monday and the reset of the current week, the week''s approvals, the Role''s weekly approval target and whether a Member''s extra round is open (asked for this week and not yet used by a cycle created at or after the request). No row for a Role with no settings. Reads only; never stored as the pause reason.';
comment on function private.request_autonomous_sourcing_persona_advance(uuid, uuid, uuid) is
  'PRO-800. Helper, granted to no runtime. Writes one provena/autonomous-sourcing-persona-advance.requested.v1 outbox row for a Role, whose payload holds the Company and the Role and nothing else. Called by Resume and by the extra round for a Role of the persona mode.';
comment on function private.refuse_member_paused_autonomous_sourcing_cycle() is
  'PRO-800. Trigger function, granted to no runtime. Before a cycle row is inserted it reads the Role''s settings row for share and raises 55000 while a Member''s pause is on, whatever the trigger of the cycle. It never looks at the weekly target. The cycle gate refuses first; this closes the race between the gate''s read and the insert.';
comment on function private.list_autonomous_sourcing_persona_roles_to_advance(integer) is
  'PRO-800. Worker only, stable. Up to p_limit (1 to 500, else 22023) ids of the Roles that are switched on in the role_personas persona mode, in id order. A Role held by a Member''s pause or by its weekly target is listed: the visit keeps its stored pause up to date.';
comment on function private.advance_autonomous_sourcing_persona_role(uuid, uuid) is
  'PRO-800. Worker only. One visit to one Role of the persona mode that opens nothing: 22023 for a null argument; not_found; busy when the Company, Role, Role Brain, Company Brain or settings row is locked by another transaction; not_enabled; not_role_personas; paused (a pause condition is written through private.pause_autonomous_sourcing_role as the per-company visit does); then a stored pause whose cause has gone is cleared with an autonomous_sourcing.unpaused audit row; waiting for any state but starting, for a start whose newest round has not ended since the switch, and for a Role with a pending start; held when a Member''s pause or the weekly target holds the next round; otherwise ready with the trigger threshold. Returns the outcome, the state, the hold and the trigger. Closed outcomes: ready, paused, waiting, held, not_enabled, not_role_personas, busy, not_found.';
comment on function private.open_autonomous_sourcing_next_persona_cycle(uuid, uuid, text, uuid, uuid) is
  'PRO-800. Worker only. Opens the next threshold round of a Role of the persona mode through private.open_autonomous_sourcing_persona_cycle: invalid_request for a null argument or a trigger other than threshold; role_not_found; a repeat of a finished request key is answered by the open door (replayed or idempotency_conflict); otherwise it locks the Company for share, the Role for no key update, the Brains for share and the settings row for update, answers not_role_personas, not_enabled, not_starting (the state is no longer a threshold start) and held (a Member''s pause or the weekly target), and then returns the open door''s answer. Closed outcomes: the open door''s, held and not_starting.';
comment on function private.pause_autonomous_sourcing_by_member(uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-800. Active-Member command that pauses a Role: sets member_paused_at and the Member, writes an autonomous_sourcing.member_paused audit row and a 24 hour idempotency record. It leaves pause_reason, a round in flight, a build and every lesson alone. A repeat of a finished request returns replayed; the same key for another request is idempotency_conflict; a Role not switched on is not_enabled; one already paused is already_paused; another lock version is state_conflict. Closed outcomes: paused, replayed, already_paused, not_enabled, state_conflict, idempotency_conflict, actor_forbidden, invalid_request, role_not_found. Web only.';
comment on function private.resume_autonomous_sourcing_v2(uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-800. Active-Member command that resumes a Role. A Member''s pause is lifted (lifted is member_paused) with an autonomous_sourcing.member_resumed audit row. With none, the request passes to private.resume_autonomous_sourcing, which lifts queue_full or low_approval (lifted is the reason) and answers not_paused or not_overridable otherwise; a key that door has finished goes straight back to it. A resumed Role of the persona mode writes one persona advance outbox row so the sweep visits it at once. Closed outcomes: resumed, replayed, not_paused, not_overridable, not_enabled, state_conflict, idempotency_conflict, actor_forbidden, invalid_request, role_not_found. Web only.';
comment on function private.request_autonomous_sourcing_extra_round(uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-800. Active-Member command that asks for one more round in a week whose approvals reached the Role''s weekly target: records the week, the time and the Member on the settings row and writes an autonomous_sourcing.extra_round_requested audit row. The request lifts the target for one cycle created after it in that week; the 80 percent rule and every other pause still apply. Refused with member_paused while a Member''s pause is on, already_requested while an earlier request is unused, not_held when the target does not hold the Role, and not_enabled. A Role of the persona mode also gets a persona advance outbox row. Closed outcomes: requested, replayed, not_held, already_requested, member_paused, not_enabled, state_conflict, idempotency_conflict, actor_forbidden, invalid_request, role_not_found. Web only.';
comment on function private.update_role_weekly_approval_target(uuid, uuid, uuid, smallint, smallint, uuid) is
  'PRO-800. Active-Member command that sets a Role''s weekly approval target, 1 to 50, when the expected target is the current one. Closed outcomes: updated (one audit row holds the old and new numbers), unchanged, conflict, not_found (no such Role, or it is archived), invalid_request (a null or a target outside 1 to 50), actor_forbidden. Web only.';
comment on function private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid) is
  'PRO-800. Active-Member read, stable, locking nothing. The Role''s lock version, switch and persona mode, newest cycle (number, status, trigger, stop reason, start and end), the results awaiting a decision, the week (Monday, reset, time zone, approvals, target, the Member''s extra round), the month''s spend against the cap in effect and whether it is the policy''s, the pause shown to a Member (the stored reason or the hold that comes first) with its time and whether Resume lifts it, the state of the advance read and what happens next. Closed outcomes: loaded, actor_forbidden, role_not_found, invalid_request.';
comment on function private.load_autonomous_sourcing_advance_v3(uuid, uuid, uuid) is
  'PRO-800. Active-Member read, stable, locking nothing. Returns private.load_autonomous_sourcing_advance_v2 with the holds overlaid: a hold that comes before the stored pause reason in the order of precedence, or a hold with no stored reason, becomes the pause (reason, since when, state paused, not overridable), and weekResetsAt and weekTimeZone are always added. Closed outcomes: those of v2.';
comment on function private.load_autonomous_sourcing_week_rule(uuid, uuid) is
  'PRO-800. Active-Member read, stable. The time zone of the approval week. Closed outcomes: loaded, actor_forbidden.';

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_week_time_zone(),
  private.autonomous_sourcing_week_start(timestamp with time zone, text),
  private.autonomous_sourcing_week_resets_at(date, text),
  private.autonomous_sourcing_week_approvals(uuid, date, text),
  private.autonomous_sourcing_hold_decision(boolean, integer, integer, boolean),
  private.autonomous_sourcing_displayed_pause(text, text),
  private.autonomous_sourcing_next_round_kind(boolean, text, text),
  private.autonomous_sourcing_next_round_hold(uuid),
  private.request_autonomous_sourcing_persona_advance(uuid, uuid, uuid),
  private.refuse_member_paused_autonomous_sourcing_cycle(),
  private.list_autonomous_sourcing_persona_roles_to_advance(integer),
  private.advance_autonomous_sourcing_persona_role(uuid, uuid),
  private.open_autonomous_sourcing_next_persona_cycle(uuid, uuid, text, uuid, uuid),
  private.pause_autonomous_sourcing_by_member(uuid, uuid, uuid, bigint, uuid, uuid),
  private.resume_autonomous_sourcing_v2(uuid, uuid, uuid, bigint, uuid, uuid),
  private.request_autonomous_sourcing_extra_round(uuid, uuid, uuid, bigint, uuid, uuid),
  private.update_role_weekly_approval_target(uuid, uuid, uuid, smallint, smallint, uuid),
  private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid),
  private.load_autonomous_sourcing_advance_v3(uuid, uuid, uuid),
  private.load_autonomous_sourcing_week_rule(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.list_autonomous_sourcing_persona_roles_to_advance(integer),
  private.advance_autonomous_sourcing_persona_role(uuid, uuid),
  private.open_autonomous_sourcing_next_persona_cycle(uuid, uuid, text, uuid, uuid)
to provena_worker;
grant execute on function
  private.pause_autonomous_sourcing_by_member(uuid, uuid, uuid, bigint, uuid, uuid),
  private.resume_autonomous_sourcing_v2(uuid, uuid, uuid, bigint, uuid, uuid),
  private.request_autonomous_sourcing_extra_round(uuid, uuid, uuid, bigint, uuid, uuid),
  private.update_role_weekly_approval_target(uuid, uuid, uuid, smallint, smallint, uuid),
  private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid),
  private.load_autonomous_sourcing_advance_v3(uuid, uuid, uuid),
  private.load_autonomous_sourcing_week_rule(uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 9. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature text;
  runtime_role text;
  worker_doors text[] := array[
    'private.list_autonomous_sourcing_persona_roles_to_advance(integer)',
    'private.advance_autonomous_sourcing_persona_role(uuid, uuid)',
    'private.open_autonomous_sourcing_next_persona_cycle(uuid, uuid, text, uuid, uuid)'];
  web_doors text[] := array[
    'private.pause_autonomous_sourcing_by_member(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.resume_autonomous_sourcing_v2(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.request_autonomous_sourcing_extra_round(uuid, uuid, uuid, bigint, uuid, uuid)',
    'private.update_role_weekly_approval_target(uuid, uuid, uuid, smallint, smallint, uuid)',
    'private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid)',
    'private.load_autonomous_sourcing_advance_v3(uuid, uuid, uuid)',
    'private.load_autonomous_sourcing_week_rule(uuid, uuid)'];
  helpers text[] := array[
    'private.autonomous_sourcing_week_time_zone()',
    'private.autonomous_sourcing_week_start(timestamp with time zone, text)',
    'private.autonomous_sourcing_week_resets_at(date, text)',
    'private.autonomous_sourcing_week_approvals(uuid, date, text)',
    'private.autonomous_sourcing_hold_decision(boolean, integer, integer, boolean)',
    'private.autonomous_sourcing_displayed_pause(text, text)',
    'private.autonomous_sourcing_next_round_kind(boolean, text, text)',
    'private.autonomous_sourcing_next_round_hold(uuid)',
    'private.request_autonomous_sourcing_persona_advance(uuid, uuid, uuid)',
    'private.refuse_member_paused_autonomous_sourcing_cycle()'];
  needle text;
begin
  foreach function_signature in array worker_doors || web_doors || helpers loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin',
      'public']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, function_signature, 'EXECUTE')
        is distinct from (
          (function_signature = any (web_doors) and runtime_role = 'provena_web')
          or (function_signature = any (worker_doors) and runtime_role = 'provena_worker'))
      then
        raise exception 'The next round function % has the wrong grant for %.',
          function_signature, runtime_role;
      end if;
    end loop;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
      and trigger_row.tgname = 'autonomous_sourcing_cycles_member_pause_guard'
      and not trigger_row.tgisinternal)
  then
    raise exception 'The member pause guard trigger is missing.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
        and constraint_row.conname in (
          'autonomous_sourcing_settings_member_paused_by_fkey',
          'autonomous_sourcing_settings_extra_round_by_fkey',
          'autonomous_sourcing_settings_member_pause_pair_check',
          'autonomous_sourcing_settings_extra_round_check')
        and constraint_row.convalidated) <> 4
  then
    raise exception 'The next round settings constraints are incomplete or not validated.';
  end if;
  needle := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(needle, 'private.autonomous_sourcing_next_round_hold(') = 0
    or pg_catalog.strpos(needle, 'private.client_company_stage_known(') = 0
    or pg_catalog.strpos(needle, 'seniority_band_missing') = 0
    or pg_catalog.strpos(needle, 'no_target_companies') = 0
  then
    raise exception 'The cycle blocker lacks the hold or an earlier term.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.oid in (
        'private.list_autonomous_sourcing_persona_roles_to_advance(integer)'::pg_catalog.regprocedure,
        'private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid)'::pg_catalog.regprocedure,
        'private.load_autonomous_sourcing_advance_v3(uuid, uuid, uuid)'::pg_catalog.regprocedure,
        'private.load_autonomous_sourcing_week_rule(uuid, uuid)'::pg_catalog.regprocedure,
        'private.autonomous_sourcing_next_round_hold(uuid)'::pg_catalog.regprocedure)
      and proc_row.provolatile <> 's')
  then
    raise exception 'A next round read is not stable.';
  end if;
end
$check$;

-- Additive: five nullable columns, an index, a trigger that refuses only what a Member's pause
-- forbids, ten helpers, ten doors nothing calls until the new function and the commands are
-- deployed, and one gate that answers paused for a hold. The web calls doors that exist only here and
-- so does the worker, so the build raises both minimums to this revision; the ledger floor stays
-- where the previous head left it, because an older build calls nothing that exists only here and
-- reads nothing it cannot read.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130041901', '20261127081500', null);

reset search_path;
reset role;

commit;
