begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-649. The engine starts the next cycle by itself and stops with a reason. A
-- cron looks at every switched-on Role through one door per Role, under the Role's
-- locks and without ever waiting for one: it pauses the Role for the first of six
-- reasons that holds, clears a pause whose cause has gone, waits while there is
-- something to wait for, or opens the next cycle through the helper the first cycle
-- uses. A cycle starts when enough of the previous cycle's reviewable results are
-- decided; a Member may start one sooner once a batch of decisions has been made
-- since the last. Two of the pauses, a full queue and low approval, can be lifted
-- with Resume, which covers the cycles already seen and never the next ones.
--
-- The cycle-level low approval pause below is a different rule from the
-- per-company drop of the approval learning migration (company_drop_*): this one
-- stops the whole engine when a cycle's Members turned almost everything away
-- twice in a row, that one takes a single company off the list. Its columns are
-- named pause_low_approval_* so the two cannot be confused.
--
-- Nothing here calls a provider, and a cycle the cron opens is dispatched by the
-- outbox like every other.

do $check$
declare
  table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'autonomous_sourcing_settings',
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_judgements',
    'autonomous_sourcing_results',
    'autonomous_sourcing_review_decisions',
    'autonomous_sourcing_target_companies',
    'autonomous_sourcing_target_list_builds',
    'autonomous_sourcing_learning_runs',
    'role_brains',
    'role_brain_items',
    'company_brains',
    'person_profile_snapshots',
    'candidacies',
    'sourcing_runs',
    'idempotency_records',
    'audit_events',
    'job_runs',
    'roles',
    'companies'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing advance relies on is missing: %',
        table_name;
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.open_autonomous_sourcing_cycle(uuid,uuid,text)')
      is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_cycle_blocker(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_cycle_decided_share(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_result_reviewable(text,boolean)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_exclusions(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_is_excluded(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_text(text)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_month_spend_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_role_inflight_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure('private.exa_variant_price_micro_usd(jsonb)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)')
      is null then
    raise exception 'A function the autonomous sourcing advance relies on is missing.';
  end if;
  if (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in ('decision_batch_min', 'cycle_decided_percent')
        and not attribute_row.attisdropped) <> 2
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname = 'reject_sample_drawn_at'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_learning_runs'::pg_catalog.regclass
        and attribute_row.attname = 'active_role_id'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass
        and attribute_row.attname = 'active_role_id'
        and not attribute_row.attisdropped) then
    raise exception 'A column the autonomous sourcing advance relies on is missing.';
  end if;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where not attribute_row.attisdropped
        and ((attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
            and attribute_row.attname in (
              'pause_queue_undecided_max', 'pause_low_approval_max_percent',
              'pause_low_approval_min_decisions'))
          or (attribute_row.attrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
            and attribute_row.attname in (
              'pause_override_reason', 'pause_override_cycle_number'))))
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_advance_state(uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.advance_autonomous_sourcing_role(uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.list_autonomous_sourcing_roles_to_advance(integer)') is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_advance(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.resume_autonomous_sourcing(uuid,uuid,uuid,bigint,uuid,uuid)') is not null then
    raise exception 'The autonomous sourcing advance already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The thresholds, in the policy row, and a Resume's mark, in the settings row
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no
-- row trigger, so version 1 reads 150, 5 and 10 without an update and every insert
-- that lists its own columns keeps working. The share of a cycle that must be
-- decided and the batch of decisions a Member needs are the learning trigger's
-- columns, which the sweep reads too.
alter table app.autonomous_sourcing_policy_versions
  add column pause_queue_undecided_max smallint not null default 150,
  add column pause_low_approval_max_percent smallint not null default 5,
  add column pause_low_approval_min_decisions smallint not null default 10,
  add constraint autonomous_sourcing_policy_versions_pause_rules_check check (
    pause_queue_undecided_max between 1 and 10000
    and pause_low_approval_max_percent between 0 and 100
    and pause_low_approval_min_decisions between 1 and 1000);

comment on column app.autonomous_sourcing_policy_versions.pause_queue_undecided_max is
  'The Role pauses itself as queue_full when more than this many results wait for a Member''s decision, from 1 to 10000. Counted over every cycle of the Role, results a Member can no longer decide left out.';
comment on column app.autonomous_sourcing_policy_versions.pause_low_approval_max_percent is
  'A cycle is low approval when fewer than this share, in whole percent, of its current non-sample decisions are approvals, from 0 to 100; 0 never counts a cycle that queued someone. The bar is strict: 1 approval in 20 decisions is exactly 5 percent and is kept. The Role pauses as low_approval when its two newest counted cycles both are. Not the per-company drop: see company_drop_max_approval_percent.';
comment on column app.autonomous_sourcing_policy_versions.pause_low_approval_min_decisions is
  'The fewest current non-sample decisions a cycle needs before it can be low approval, from 1 to 1000. A cycle that queued nobody counts without them. Not the per-company drop: see company_drop_min_decisions.';

-- Resume lifts a queue_full or low_approval pause. The cycle number it stores is
-- the Role's newest ended cycle when the Member pressed it, 0 when there is none,
-- so the pause does not come back on cycles it has already seen.
alter table app.autonomous_sourcing_settings
  add column pause_override_reason text,
  add column pause_override_cycle_number integer,
  add constraint autonomous_sourcing_settings_override_reason_check check (
    pause_override_reason is null
    or pause_override_reason in ('queue_full', 'low_approval')),
  add constraint autonomous_sourcing_settings_override_cycle_check check (
    pause_override_cycle_number is null or pause_override_cycle_number >= 0),
  add constraint autonomous_sourcing_settings_override_pair_check check (
    (pause_override_reason is null) = (pause_override_cycle_number is null));

comment on column app.autonomous_sourcing_settings.pause_override_reason is
  'PRO-649. The pause a Member lifted with Resume, queue_full or low_approval, or null. Written only by private.resume_autonomous_sourcing and cleared by switching the engine on or off.';
comment on column app.autonomous_sourcing_settings.pause_override_cycle_number is
  'PRO-649. The Role''s newest ended cycle number when the Member resumed, 0 when it had none. A queue_full override holds while the newest ended cycle is no newer than this; a low_approval override leaves out the cycles up to and including this one.';
comment on column app.autonomous_sourcing_settings.pause_reason is
  'Why the engine paused itself while the switch stays on, one of the six codes. Null while it is not paused. Written by the cron''s door, private.advance_autonomous_sourcing_role, which also clears it when the cause is gone; Resume clears queue_full and low_approval; switching on or off clears it.';
comment on table app.autonomous_sourcing_settings is
  'PRO-631, PRO-649. The autonomous sourcing switch of one Role, created by its first switch and never deleted. Written by private.set_autonomous_sourcing, and for the pause and its override by private.advance_autonomous_sourcing_role and private.resume_autonomous_sourcing; read through private.load_autonomous_sourcing_home and private.load_autonomous_sourcing_advance. A Role with no row is off. Holds no personal data.';

-- ---------------------------------------------------------------------------
-- 2. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The decided-share rule in integers, so SQL and the domain function cannot round
-- differently, and so the pgTAP suite can run the shared vectors through it.
create function private.autonomous_sourcing_cycle_is_decided_enough(
  p_waiting integer,
  p_decided integer,
  p_percent integer
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_decided::bigint * 100 >= p_percent::bigint * (p_waiting::bigint + p_decided::bigint);
$function$;

-- The cycle-level low approval rule in integers. A cycle that queued nobody counts.
create function private.autonomous_sourcing_cycle_is_low_approval(
  p_queued integer,
  p_decided integer,
  p_approved integer,
  p_min integer,
  p_percent integer
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_queued = 0
    or (p_decided >= p_min and p_approved::bigint * 100 < p_percent::bigint * p_decided);
$function$;

-- The results a Member can decide now, by the rule of the review queue: the judge
-- queued the result or it was drawn into the reject sample, its newest judged
-- judgement names the cycle, the profile is not redacted, the person is not
-- suppressed or in the pipeline, and no exclusion covers the company. p_cycle_id
-- narrows the set to one cycle; null reads every cycle of the Role. The count of
-- this set equals the queue read's waitingCount.
create function private.autonomous_sourcing_waiting_results(
  p_role_id uuid,
  p_cycle_id uuid
)
returns table (result_id uuid, cycle_id uuid, reject_sample boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select result_row.id, judgement_row.cycle_id, result_row.reject_sample
  from app.roles as role_row
  join app.autonomous_sourcing_results as result_row
    on result_row.role_id = role_row.id
  join lateral (
    select latest.cycle_id
    from app.autonomous_sourcing_judgements as latest
    where latest.result_id = result_row.id and latest.status = 'judged'
    order by latest.created_at desc, latest.id desc
    limit 1
  ) as judgement_row on true
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = result_row.profile_snapshot_id
    and snapshot_row.person_id = result_row.person_id
    and snapshot_row.profile_redacted_at is null
  where role_row.id = p_role_id
    and (p_cycle_id is null or judgement_row.cycle_id = p_cycle_id)
    and private.autonomous_sourcing_result_reviewable(
      result_row.status, result_row.reject_sample)
    and not exists (
      select 1
      from private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
      where ruled.target_company_id = result_row.target_company_id)
    and private.find_person_suppression(role_row.company_id, result_row.person_id) is null
    and not exists (
      select 1 from app.candidacies as candidacy_row
      where candidacy_row.role_id = p_role_id
        and candidacy_row.person_id = result_row.person_id);
$function$;

-- What Members did with one cycle's results. queued_count is the strong and maybe
-- results the cycle sent to review. waiting_count are the results a Member can
-- still decide. decided_count are the current decisions on the cycle's results:
-- one a later decision supersedes is not counted, so a changed mind counts once.
-- decided_non_sample and approved_non_sample leave the reject sample out, which
-- measures the judge and not the cycle.
create function private.autonomous_sourcing_cycle_review_counts(p_cycle_id uuid)
returns table (
  queued_count integer,
  waiting_count integer,
  decided_count integer,
  decided_non_sample integer,
  approved_non_sample integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    cycle_row.queued_count,
    (select pg_catalog.count(*)::integer
      from private.autonomous_sourcing_waiting_results(cycle_row.role_id, cycle_row.id)),
    decided.total_count,
    decided.non_sample_count,
    decided.approved_count
  from app.autonomous_sourcing_cycles as cycle_row
  cross join lateral (
    select
      pg_catalog.count(*)::integer as total_count,
      (pg_catalog.count(*) filter (where not decision_row.reject_sample))::integer
        as non_sample_count,
      (pg_catalog.count(*) filter (
        where not decision_row.reject_sample and decision_row.decision = 'approved'
      ))::integer as approved_count
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.cycle_id = cycle_row.id
      and decision_row.role_id = cycle_row.role_id
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
  ) as decided
  where cycle_row.id = p_cycle_id;
$function$;

-- The results a cycle showed to Members, and how many of them have a decision. The
-- learning trigger and the sweep that starts the next cycle read one definition:
-- shown is what a Member can still decide plus what they have decided, so a result
-- nobody can decide any more, a suppressed person or one already in the pipeline,
-- cannot hold the share below the policy's for ever. Same signature and shape as
-- before.
create or replace function private.autonomous_sourcing_cycle_decided_share(p_cycle_id uuid)
returns table (shown_count integer, decided_count integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    coalesce(counts.waiting_count + counts.decided_count, 0),
    coalesce(counts.decided_count, 0)
  from (select 1) as anchor
  left join lateral private.autonomous_sourcing_cycle_review_counts(p_cycle_id) as counts
    on true;
$function$;

-- Whether the Role has nothing left to plan. A company is plannable while it is
-- queued, or while it is a Role Brain company of the approved version still to be
-- looked up, and is neither removed nor covered by an exclusion. A Role Brain
-- company item of the approved version that no cycle has read yet is plannable
-- too, because the next cycle turns it into a target.
create function private.autonomous_sourcing_targets_exhausted(p_role_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  brain_record app.role_brains%rowtype;
  newest_cycle_version uuid;
begin
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;

  if exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = p_role_id
      and not target_row.excluded
      and ((target_row.status = 'queued'
          and (target_row.source_group <> 'mentioned'
            or target_row.mentioned_in_role_brain_version_id
              = brain_record.latest_approved_version_id))
        or (target_row.status = 'pending_lookup'
          and target_row.source_group = 'mentioned'
          and target_row.mentioned_in_role_brain_version_id
            = brain_record.latest_approved_version_id))
      and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
  ) then
    return false;
  end if;

  select cycle_row.role_brain_version_id into newest_cycle_version
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
  order by cycle_row.cycle_number desc
  limit 1;
  return not exists (
    select 1 from app.role_brain_items as item_row
    where item_row.role_brain_version_id = brain_record.latest_approved_version_id
      and item_row.section = 'target_company'
      and private.autonomous_sourcing_company_text(item_row.display_text) <> ''
      and brain_record.latest_approved_version_id
        is distinct from newest_cycle_version);
end
$function$;

-- Whether the Role cannot pay for one more lookup this UTC month: its spend, what
-- it holds in flight and the price of one lookup against its cap. The start gate
-- asks the same question without the in-flight part, so a Role the gate refuses is
-- always paused.
create function private.autonomous_sourcing_monthly_cap_reached(p_role_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  effective_cap bigint;
begin
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  return private.autonomous_sourcing_month_spend_micro_usd(p_role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(p_role_id)
    + private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)
    > effective_cap;
end
$function$;

-- How many current decisions the Members made since the Role's newest cycle was
-- created, the reject sample included. Null before the first cycle since the
-- switch was turned on, which Run next cycle now never asks decisions for.
create function private.autonomous_sourcing_decisions_since_cycle(p_role_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  switched_time timestamptz;
  since_time timestamptz;
begin
  select setting_row.enabled_changed_at into switched_time
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select cycle_row.created_at into since_time
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id and cycle_row.created_at >= switched_time
  order by cycle_row.cycle_number desc
  limit 1;
  if since_time is null then
    return null;
  end if;
  return (
    select pg_catalog.count(*)::integer
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.role_id = p_role_id
      and decision_row.decided_at >= since_time
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id));
end
$function$;

-- What the engine would do for a Role right now. The cron reads it under the
-- Role's locks and the Role page reads it without them, so the page can say what
-- the engine is waiting for. state is not_enabled; paused, with the first pause
-- condition that holds; one of six waits; or starting, with the trigger a cycle
-- would carry. A cycle or a target list build in flight is waited for before any
-- pause is read, because a pause stops the lookups, personas, searches and
-- proposals those already paid for. cleared_reason is the stored pause whose cause
-- is gone. The domain function decideAutonomousSourcingAdvance holds the same
-- rules, in the same order.
create function private.autonomous_sourcing_advance_state(p_role_id uuid)
returns table (
  state text,
  pause_condition text,
  cleared_reason text,
  start_trigger text,
  latest_cycle_id uuid,
  latest_cycle_number integer,
  waiting_count integer,
  decided_count integer,
  undecided_total integer,
  decisions_since_cycle integer,
  run_now_blocker text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  ended_record record;
  counts_record record;
  blocker text;
  run_now text;
  found_state text;
  found_condition text;
  found_cleared text;
  found_trigger text;
  waiting_value integer := 0;
  decided_value integer := 0;
  undecided_value integer := 0;
  since_value integer;
  newest_ended_number integer;
  low_override_number integer;
  low_total integer;
  low_count integer;
  queue_overridden boolean;
  learning_active boolean;
begin
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  blocker := private.autonomous_sourcing_cycle_blocker(p_role_id);

  if role_record.id is null or settings_record.role_id is null
    or not settings_record.enabled then
    return query select 'not_enabled'::text, null::text, null::text, null::text,
      null::uuid, null::integer, 0, 0, 0, null::integer, blocker;
    return;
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
  select * into policy_record from private.current_autonomous_sourcing_policy();

  -- The newest ended cycle since the switch was last turned on is the one the next
  -- cycle waits for; a cycle from before it belongs to an earlier run of the engine.
  select cycle_row.id, cycle_row.cycle_number, cycle_row.judged_count,
    cycle_row.reject_sample_drawn_at
  into ended_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
    and cycle_row.status in ('completed', 'failed')
    and cycle_row.created_at >= settings_record.enabled_changed_at
  order by cycle_row.cycle_number desc
  limit 1;
  if ended_record.id is not null then
    select * into counts_record
    from private.autonomous_sourcing_cycle_review_counts(ended_record.id);
    waiting_value := counts_record.waiting_count;
    decided_value := counts_record.decided_count;
  end if;
  undecided_value := (
    select pg_catalog.count(*)::integer
    from private.autonomous_sourcing_waiting_results(p_role_id, null));
  since_value := private.autonomous_sourcing_decisions_since_cycle(p_role_id);
  learning_active := exists (
    select 1 from app.autonomous_sourcing_learning_runs as run_row
    where run_row.active_role_id = p_role_id);

  run_now := blocker;
  if run_now is null and since_value is not null
    and since_value < policy_record.decision_batch_min then
    run_now := 'too_few_decisions';
  elsif run_now is null and learning_active then
    run_now := 'waiting_for_learning';
  end if;

  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
      and cycle_row.status not in ('completed', 'failed')
  ) then
    found_state := 'waiting_for_cycle';
  elsif exists (
    select 1 from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.active_role_id = p_role_id
  ) then
    found_state := 'waiting_for_target_list_build';
  else
    select coalesce(pg_catalog.max(cycle_row.cycle_number), 0) into newest_ended_number
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
      and cycle_row.status in ('completed', 'failed');
    queue_overridden := settings_record.pause_override_reason = 'queue_full'
      and newest_ended_number <= settings_record.pause_override_cycle_number;

    found_condition := case
      when role_record.status is distinct from 'active'::app.role_status
        or role_record.archived_at is not null
        or company_record.id is null
        or company_record.status is distinct from 'active'::app.company_status
        or company_record.archived_at is not null then 'role_inactive'
      when brain_record.id is null
        or brain_record.current_version_id is null
        or brain_record.latest_approved_version_id
          is distinct from brain_record.current_version_id then 'role_brain_not_approved'
      when private.autonomous_sourcing_monthly_cap_reached(p_role_id)
        then 'monthly_cap_reached'
      when private.autonomous_sourcing_targets_exhausted(p_role_id)
        then 'targets_exhausted'
      when undecided_value > policy_record.pause_queue_undecided_max
        and not coalesce(queue_overridden, false) then 'queue_full'
      else null
    end;

    -- Low approval: the two newest ended cycles since the switch, and above the
    -- cycle a Resume saw, were both low. One cycle is never enough.
    if found_condition is null then
      low_override_number := case
        when settings_record.pause_override_reason = 'low_approval'
          then settings_record.pause_override_cycle_number
        else 0 end;
      select pg_catalog.count(*)::integer,
        (pg_catalog.count(*) filter (
          where private.autonomous_sourcing_cycle_is_low_approval(
            review.queued_count, review.decided_non_sample, review.approved_non_sample,
            policy_record.pause_low_approval_min_decisions,
            policy_record.pause_low_approval_max_percent)))::integer
      into low_total, low_count
      from (
        select cycle_row.id
        from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.role_id = p_role_id
          and cycle_row.status in ('completed', 'failed')
          and cycle_row.created_at >= settings_record.enabled_changed_at
          and cycle_row.cycle_number > low_override_number
        order by cycle_row.cycle_number desc
        limit 2
      ) as newest
      cross join lateral private.autonomous_sourcing_cycle_review_counts(newest.id)
        as review;
      if low_total = 2 and low_count = 2 then
        found_condition := 'low_approval';
      end if;
    end if;

    if found_condition is not null then
      found_state := 'paused';
    else
      found_cleared := settings_record.pause_reason;
      if company_brain_record.id is null
        or company_brain_record.current_version_id is null then
        found_state := 'company_brain_missing';
      elsif exists (
        select 1 from app.sourcing_runs as run_row
        where run_row.role_id = p_role_id
          and private.is_search_run_source(run_row.source)
          and run_row.status in (
            'queued'::app.run_status, 'running'::app.run_status,
            'evaluating'::app.run_status, 'partially_completed'::app.run_status)
      ) then
        found_state := 'waiting_for_sourcing_run';
      elsif ended_record.id is null then
        found_state := 'starting';
        found_trigger := 'switch_on';
      elsif not (ended_record.reject_sample_drawn_at is not null
          or ended_record.judged_count = 0)
        or not private.autonomous_sourcing_cycle_is_decided_enough(
          waiting_value, decided_value, policy_record.cycle_decided_percent) then
        found_state := 'waiting_for_decisions';
      elsif learning_active then
        found_state := 'waiting_for_learning';
      else
        found_state := 'starting';
        found_trigger := 'threshold';
      end if;
    end if;
  end if;

  return query select found_state, found_condition, found_cleared, found_trigger,
    ended_record.id, ended_record.cycle_number, waiting_value, decided_value,
    undecided_value, since_value, run_now;
end
$function$;

-- Writes a Role's pause. The caller holds the Role's settings row. A pause the Role
-- already holds is left as it is, so the cron writes and audits a change, never a
-- repeat. The lock version moves on every change, so a Resume that read the page
-- before the change finds a stale version and is refused.
create function private.pause_autonomous_sourcing_role(
  p_role_id uuid,
  p_reason text,
  p_undecided_total integer,
  p_latest_cycle_number integer,
  p_correlation_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  settings_record app.autonomous_sourcing_settings%rowtype;
  paused_time timestamptz := pg_catalog.transaction_timestamp();
begin
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  if settings_record.role_id is null
    or settings_record.pause_reason is not distinct from p_reason then
    return;
  end if;
  update app.autonomous_sourcing_settings as setting_row set
    pause_reason = p_reason,
    paused_at = paused_time,
    lock_version = setting_row.lock_version + 1,
    updated_at = paused_time
  where setting_row.role_id = p_role_id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json,
    occurred_at
  ) values (
    'autonomous_sourcing.paused', 'role', p_role_id, 'system'::app.actor_kind,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'reason', p_reason,
      'previousReason', settings_record.pause_reason,
      'undecidedTotal', p_undecided_total,
      'latestCycleNumber', p_latest_cycle_number),
    paused_time);
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. Worker doors: the cron's list and its visit to one Role
-- ---------------------------------------------------------------------------

-- The switched-on Roles, in id order, at most 500. A paused Role is listed too,
-- because the visit is what clears a pause. No lock is taken.
create function private.list_autonomous_sourcing_roles_to_advance(p_limit integer)
returns table (role_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit < 1 then
    raise exception using errcode = '22023',
      message = 'The advance list limit is invalid.';
  end if;
  return query
  select setting_row.role_id
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.enabled
  order by setting_row.role_id
  limit least(p_limit, 500);
end
$function$;

-- One visit to one Role, in its own transaction. It takes the locks the switch and
-- the Member doors take, in the same order, and never waits for one: a Role a
-- Member holds answers busy and is visited again on the next tick. Then it does one
-- thing: pauses the Role, clears a pause whose cause is gone and waits, or opens
-- the next cycle through open_autonomous_sourcing_cycle, which stays the one place
-- a cycle is written for a start nobody asked for.
create function private.advance_autonomous_sourcing_role(
  p_role_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  state text,
  cleared_reason text,
  cycle_id uuid,
  outbox_event_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  state_record record;
  opened_record record;
  held_id uuid;
  cleared_time timestamptz := pg_catalog.transaction_timestamp();
  job_outbox_id uuid;
  refused_reason text;
begin
  if p_role_id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'The advance request is invalid.';
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  -- Company, then Role, then the Role Brain, the Company Brain and the settings,
  -- each skipped when another session holds it, never waited for.
  perform 1 from app.companies as company_row
  where company_row.id = role_record.company_id
  for share skip locked;
  if not found then
    return query select 'busy'::text, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id
  for no key update skip locked;
  if not found then
    return query select 'busy'::text, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;
  select brain_row.id into held_id
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  if held_id is not null then
    perform 1 from app.role_brains as brain_row
    where brain_row.id = held_id
    for share skip locked;
    if not found then
      return query select 'busy'::text, null::text, null::text, null::uuid, null::uuid;
      return;
    end if;
  end if;
  select company_brain_row.id into held_id
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  if held_id is not null then
    perform 1 from app.company_brains as company_brain_row
    where company_brain_row.id = held_id
    for share skip locked;
    if not found then
      return query select 'busy'::text, null::text, null::text, null::uuid, null::uuid;
      return;
    end if;
  end if;
  select setting_row.role_id into held_id
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  if held_id is null then
    return query select 'not_enabled'::text, 'not_enabled'::text, null::text,
      null::uuid, null::uuid;
    return;
  end if;
  perform 1 from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update skip locked;
  if not found then
    return query select 'busy'::text, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  select state_row.* into state_record
  from private.autonomous_sourcing_advance_state(p_role_id) as state_row;

  if state_record.state = 'not_enabled' then
    return query select 'not_enabled'::text, 'not_enabled'::text, null::text,
      null::uuid, null::uuid;
    return;
  end if;

  if state_record.pause_condition is not null then
    perform private.pause_autonomous_sourcing_role(
      p_role_id, state_record.pause_condition, state_record.undecided_total,
      state_record.latest_cycle_number, p_correlation_id);
    return query select 'paused'::text, 'paused'::text, null::text, null::uuid,
      null::uuid;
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
    return query select 'waiting'::text, state_record.state,
      state_record.cleared_reason, null::uuid, null::uuid;
    return;
  end if;

  select opened.* into opened_record
  from private.open_autonomous_sourcing_cycle(
    p_role_id, p_correlation_id, state_record.start_trigger) as opened;

  if opened_record.outcome = 'opened' then
    select job_row.workflow_outbox_event_id into job_outbox_id
    from app.autonomous_sourcing_cycles as cycle_row
    join app.job_runs as job_row on job_row.id = cycle_row.job_run_id
    where cycle_row.id = opened_record.opened_cycle_id;
    return query select 'started'::text, 'waiting_for_cycle'::text,
      state_record.cleared_reason, opened_record.opened_cycle_id, job_outbox_id;
    return;
  end if;

  -- The start gate refused what the state read allowed: another session got there
  -- first, or the state changed under a lock this visit does not hold. A refusal
  -- that is a pause condition is written as one.
  refused_reason := case opened_record.outcome
    when 'monthly_cap_reached' then 'monthly_cap_reached'
    when 'no_target_companies' then 'targets_exhausted'
    when 'role_inactive' then 'role_inactive'
    when 'role_brain_not_approved' then 'role_brain_not_approved'
    else null end;
  if refused_reason is not null then
    perform private.pause_autonomous_sourcing_role(
      p_role_id, refused_reason, state_record.undecided_total,
      state_record.latest_cycle_number, p_correlation_id);
    return query select 'paused'::text, 'paused'::text, null::text, null::uuid,
      null::uuid;
    return;
  end if;
  if opened_record.outcome = 'not_enabled' then
    return query select 'not_enabled'::text, 'not_enabled'::text, null::text,
      null::uuid, null::uuid;
    return;
  end if;
  return query select 'waiting'::text,
    case opened_record.outcome
      when 'cycle_active' then 'waiting_for_cycle'
      when 'sourcing_search_active' then 'waiting_for_sourcing_run'
      else 'company_brain_missing' end,
    state_record.cleared_reason, null::uuid, null::uuid;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. Web doors: the Role's advance state, Run next cycle now, and Resume
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_advance(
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
declare
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  state_record record;
  month_start timestamp;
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
  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  select state_row.* into state_record
  from private.autonomous_sourcing_advance_state(p_role_id) as state_row;
  month_start := pg_catalog.date_trunc('month',
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));

  -- A stored pause is the state until the cron clears it, whatever the live read
  -- says; a pause the cron has not written yet reads as paused with no reason.
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'enabled', coalesce(settings_record.enabled, false),
    'lockVersion', coalesce(settings_record.lock_version, 0),
    'pauseReason', settings_record.pause_reason,
    'pausedAt', settings_record.paused_at,
    'overridable', coalesce(
      settings_record.pause_reason in ('queue_full', 'low_approval'), false),
    'state', case when settings_record.pause_reason is not null then 'paused'
      else state_record.state end,
    'undecidedTotal', state_record.undecided_total,
    'queueLimit', policy_record.pause_queue_undecided_max,
    'latestCycle', case when state_record.latest_cycle_id is null then null
      else pg_catalog.jsonb_build_object(
        'cycleNumber', state_record.latest_cycle_number,
        'waiting', state_record.waiting_count,
        'decided', state_record.decided_count,
        'requiredPercent', policy_record.cycle_decided_percent) end,
    'decisionsSinceCycle', state_record.decisions_since_cycle,
    'decisionBatchMin', policy_record.decision_batch_min,
    'runNowBlocker', state_record.run_now_blocker,
    'monthResetsAt', pg_catalog.timezone('UTC', month_start + interval '1 month'));
end
$function$;

-- Run next cycle now. A wrapper over the first door: it answers a repeat of a
-- finished request through the first door, so a retry still reports what its first
-- attempt did, then refuses what the start gate refuses, then a Role with fewer
-- decisions since its last cycle than a batch, then a Role whose learning run is in
-- flight. Only a request that passes is delegated, so the first door stays the one
-- writer of a manual cycle and keeps the learnings pin. The first door is unchanged
-- and has no decision threshold; a build that still calls it is not held to one.
create function private.request_autonomous_sourcing_cycle_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  cycle_id uuid,
  cycle_number integer,
  outbox_event_id uuid,
  was_replayed boolean,
  decisions_since_cycle integer,
  decision_batch_min integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  first_record record;
  refusal text;
  since_value integer;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      null::uuid, false, null::integer, null::integer;
    return;
  end if;
  if p_role_id is null or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::uuid, false, null::integer, null::integer;
    return;
  end if;

  -- The first door's lock order, so its own locks are already held.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer,
      null::uuid, false, null::integer, null::integer;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;

  select * into policy_record from private.current_autonomous_sourcing_policy();

  if exists (
    select 1 from app.idempotency_records as record_row
    where record_row.scope = 'autonomous_sourcing.cycle:' || p_role_id::text
      and record_row.idempotency_key = p_idempotency_key::text
  ) then
    select first_row.* into first_record
    from private.request_autonomous_sourcing_cycle(
      p_actor_member_id, p_actor_auth_user_id, p_role_id, p_idempotency_key,
      p_correlation_id) as first_row;
    return query select first_record.outcome, first_record.cycle_id,
      first_record.cycle_number, first_record.outbox_event_id,
      first_record.was_replayed, null::integer, policy_record.decision_batch_min::integer;
    return;
  end if;

  refusal := private.autonomous_sourcing_cycle_blocker(p_role_id);
  since_value := private.autonomous_sourcing_decisions_since_cycle(p_role_id);
  if refusal is null and since_value is not null
    and since_value < policy_record.decision_batch_min then
    refusal := 'too_few_decisions';
  end if;
  if refusal is null and exists (
    select 1 from app.autonomous_sourcing_learning_runs as run_row
    where run_row.active_role_id = p_role_id
  ) then
    refusal := 'waiting_for_learning';
  end if;
  if refusal is not null then
    return query select refusal, null::uuid, null::integer, null::uuid, false,
      since_value, policy_record.decision_batch_min::integer;
    return;
  end if;

  select first_row.* into first_record
  from private.request_autonomous_sourcing_cycle(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_idempotency_key,
    p_correlation_id) as first_row;
  return query select first_record.outcome, first_record.cycle_id,
    first_record.cycle_number, first_record.outbox_event_id,
    first_record.was_replayed, since_value, policy_record.decision_batch_min::integer;
end
$function$;

-- Resume. Lifts a queue_full or low_approval pause: the pause is cleared and the
-- cycles the Role has already ended are marked, so the same cycles never pause it
-- again. It opens no cycle; the cron or Run next cycle now does. Any other pause
-- has a cause only a change of state clears, so it answers not_overridable.
create function private.resume_autonomous_sourcing(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  resumed_time timestamptz := pg_catalog.transaction_timestamp();
  newest_ended_number integer;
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

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;

  request_scope := 'autonomous_sourcing.resume:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'resume_autonomous_sourcing',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the Role as it is
  -- now, so a retry reports what its first attempt did.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_settings'
      or idempotency_record.resource_id is distinct from p_role_id then
      return query select 'idempotency_conflict'::text, settings_record.lock_version,
        false;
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
  if settings_record.pause_reason is null then
    return query select 'not_paused'::text, settings_record.lock_version, false;
    return;
  end if;
  if settings_record.pause_reason not in ('queue_full', 'low_approval') then
    return query select 'not_overridable'::text, settings_record.lock_version, false;
    return;
  end if;
  if settings_record.lock_version <> p_expected_lock_version then
    return query select 'state_conflict'::text, settings_record.lock_version, false;
    return;
  end if;

  select coalesce(pg_catalog.max(cycle_row.cycle_number), 0) into newest_ended_number
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
    and cycle_row.status in ('completed', 'failed');

  update app.autonomous_sourcing_settings as setting_row set
    pause_reason = null,
    paused_at = null,
    pause_override_reason = settings_record.pause_reason,
    pause_override_cycle_number = newest_ended_number,
    lock_version = setting_row.lock_version + 1,
    updated_at = resumed_time
  where setting_row.role_id = p_role_id
  returning setting_row.lock_version into next_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.resumed', 'role', p_role_id, 'member'::app.actor_kind,
    p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'reason', settings_record.pause_reason,
      'lockVersion', settings_record.lock_version),
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'reason', settings_record.pause_reason,
      'overrideCycleNumber', newest_ended_number,
      'lockVersion', next_lock),
    resumed_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_settings', p_role_id,
    pg_catalog.jsonb_build_object('lockVersion', next_lock),
    resumed_time, resumed_time, resumed_time + interval '24 hours');

  return query select 'resumed'::text, next_lock, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Switching the engine on or off lifts a Resume
-- ---------------------------------------------------------------------------

-- The marker is the latest body's own text and must appear exactly once; a replaced
-- body that differs refuses the migration instead of silently skipping the change.
-- The signature, result shape and outcomes stay as they were.
do $patch$
declare
  patches text[][] := array[
    array[
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$      pause_reason = null,
      paused_at = null,
$old$,
      $new$      pause_reason = null,
      paused_at = null,
      pause_override_reason = null,
      pause_override_cycle_number = null,
$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][2];
    select pg_catalog.pg_get_functiondef(
      patches[patch_index][1]::pg_catalog.regprocedure
    ) into strict definition;
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    execute pg_catalog.replace(definition, marker, patches[patch_index][3]);
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 6. Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_cycle_is_decided_enough(integer, integer, integer) is
  'PRO-649. Whether decided results are at least the given whole percent of waiting plus decided, in integers: 79 of 100 is below 80 percent and 80 of 100 is not, and an empty cycle is decided. The domain function isAutonomousSourcingCycleDecidedEnough holds the same rule and cycle-triggers.vectors.json runs through both. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_cycle_is_low_approval(integer, integer, integer, integer, integer) is
  'PRO-649. Whether one cycle is low approval: it queued nobody, or it has at least the minimum of non-sample decisions and fewer than the given whole percent of them approved, in integers. The domain function isAutonomousSourcingCycleLowApproval holds the same rule. Not the per-company drop. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_waiting_results(uuid, uuid) is
  'PRO-649. The results of a Role, or of one of its cycles when a cycle is given, that a Member can decide now, by the review queue''s rule: the judge queued it or it was drawn into the reject sample, the newest judged judgement names the cycle, the profile is not redacted, the person is not suppressed or already in the pipeline, and no exclusion covers the company. Its count equals the queue read''s waitingCount. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_cycle_review_counts(uuid) is
  'PRO-649. One cycle''s queued count, the results a Member can still decide, the current decisions on its results and, without the reject sample, the decisions and the approvals among them. A decision a later one supersedes is not counted. No row for an unknown cycle. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_cycle_decided_share(uuid) is
  'PRO-647, PRO-649. The results a cycle showed to Members and how many are decided: shown is the results a Member can still decide plus the current decisions on the cycle''s results, decided the current decisions, so a person who is suppressed or already in the pipeline leaves the denominator. The learning trigger and the sweep that starts the next cycle read this one definition. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_targets_exhausted(uuid) is
  'PRO-649. Whether a Role has nothing left to plan: no queued company, and no Role Brain company of the approved version still to be looked up, that is neither removed nor covered by an exclusion, and no approved Role Brain company item that no cycle has read. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_monthly_cap_reached(uuid) is
  'PRO-649. Whether the Role''s UTC month spend, what it holds in flight and the price of one lookup exceed its cap, the settings row''s or the policy''s. A cap below what was spent reads as reached, never as an error. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_decisions_since_cycle(uuid) is
  'PRO-649. The current decisions Members made since the Role''s newest cycle was created, the reject sample included; null before the first cycle since the switch was turned on. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_advance_state(uuid) is
  'PRO-649. What the engine would do for a Role now: not_enabled, paused with the first pause condition that holds, one of six waits, or starting with the trigger a cycle would carry; the stored pause whose cause has gone; the newest ended cycle since the switch with its waiting and decided counts; the results waiting for a decision over all cycles; the decisions since the last cycle; and why Run next cycle now would be refused. A cycle or target list build in flight is waited for before any pause is read. The cron reads it under the Role''s locks and the Role page without them. Helper, granted to no runtime.';
comment on function private.pause_autonomous_sourcing_role(uuid, text, integer, integer, uuid) is
  'PRO-649. Writes a Role''s pause with its lock version and one autonomous_sourcing.paused audit row holding ids, the code and counts, and does nothing when the Role already holds that reason. The caller holds the settings row. Helper, granted to no runtime.';
comment on function private.list_autonomous_sourcing_roles_to_advance(integer) is
  'PRO-649. Worker only. The switched-on Roles in id order, at most the smaller of the limit and 500, for the cron''s sweep; a paused Role is listed because the visit clears a pause. Takes no lock and writes nothing. Raises 22023 for a missing or non-positive limit.';
comment on function private.advance_autonomous_sourcing_role(uuid, uuid) is
  'PRO-649. Worker only. One visit of the cron to one Role in its own transaction. It takes Company share, Role no key update, Role Brain share, Company Brain share and the settings row, each with skip locked, and answers busy without writing when any is held. Then it pauses the Role for the first condition that holds (writing the code, a lock version and one autonomous_sourcing.paused audit row only when the reason changes), or clears a pause whose cause is gone (one autonomous_sourcing.unpaused row) and waits or opens the next cycle through private.open_autonomous_sourcing_cycle with the switch_on or threshold trigger. A start the gate refuses for a pause condition is written as that pause. Closed outcomes: started, paused, waiting, not_enabled, busy, not_found. Raises 22023 for a missing id.';
comment on function private.load_autonomous_sourcing_advance(uuid, uuid, uuid) is
  'PRO-649. Web only. Active-Member read of what the engine does for one Role: whether it is on, its lock version, the stored pause and when it began, whether Resume can lift it, the state (paused while a pause is stored, else what the cron would do), the results waiting for a decision and the limit, the newest ended cycle since the switch with its waiting and decided counts and the required percent, the decisions since the last cycle and the batch, why Run next cycle now would be refused, and the first instant of the next UTC month. Writes nothing. Outcomes: loaded, actor_forbidden, role_not_found.';
comment on function private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid) is
  'PRO-649. Web only. Run next cycle now: a wrapper over private.request_autonomous_sourcing_cycle. A repeat of a finished request is answered by the first door. Otherwise it refuses with the start gate''s reason, too_few_decisions when fewer decisions were made since the last cycle than the batch (not before the first cycle since the switch), or waiting_for_learning while a learning run is in flight, and writes nothing; only a request that passes reaches the first door, which writes the manual cycle, its outbox event, job run, audit row and idempotency record. The result adds the decisions since the cycle and the batch. Closed outcomes: those of the first door and too_few_decisions, waiting_for_learning.';
comment on function private.resume_autonomous_sourcing(uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-649. Web only. Active-Member command that lifts a queue_full or low_approval pause: it clears the pause and records the reason and the Role''s newest ended cycle number (0 when none) so those cycles never pause it again, writes one autonomous_sourcing.resumed audit row and a 24 hour idempotency record, and opens no cycle. Any other pause answers not_overridable. A repeat of a finished request returns replayed before any check of the Role as it is now. Closed outcomes: resumed, replayed, not_paused, not_overridable, not_enabled, state_conflict, idempotency_conflict, actor_forbidden, invalid_request, role_not_found.';

revoke all privileges on function
  private.autonomous_sourcing_cycle_is_decided_enough(integer, integer, integer),
  private.autonomous_sourcing_cycle_is_low_approval(integer, integer, integer, integer, integer),
  private.autonomous_sourcing_waiting_results(uuid, uuid),
  private.autonomous_sourcing_cycle_review_counts(uuid),
  private.autonomous_sourcing_cycle_decided_share(uuid),
  private.autonomous_sourcing_targets_exhausted(uuid),
  private.autonomous_sourcing_monthly_cap_reached(uuid),
  private.autonomous_sourcing_decisions_since_cycle(uuid),
  private.autonomous_sourcing_advance_state(uuid),
  private.pause_autonomous_sourcing_role(uuid, text, integer, integer, uuid),
  private.list_autonomous_sourcing_roles_to_advance(integer),
  private.advance_autonomous_sourcing_role(uuid, uuid),
  private.load_autonomous_sourcing_advance(uuid, uuid, uuid),
  private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid),
  private.resume_autonomous_sourcing(uuid, uuid, uuid, bigint, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.list_autonomous_sourcing_roles_to_advance(integer),
  private.advance_autonomous_sourcing_role(uuid, uuid)
to provena_worker;
grant execute on function
  private.load_autonomous_sourcing_advance(uuid, uuid, uuid),
  private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid),
  private.resume_autonomous_sourcing(uuid, uuid, uuid, bigint, uuid, uuid)
to provena_web;

do $check$
declare
  door text;
  helper text;
begin
  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname in (
        'autonomous_sourcing_policy_versions_pause_rules_check',
        'autonomous_sourcing_settings_override_reason_check',
        'autonomous_sourcing_settings_override_cycle_check',
        'autonomous_sourcing_settings_override_pair_check')
      and not constraint_row.convalidated)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
        'autonomous_sourcing_policy_versions_pause_rules_check',
        'autonomous_sourcing_settings_override_reason_check',
        'autonomous_sourcing_settings_override_cycle_check',
        'autonomous_sourcing_settings_override_pair_check')) <> 4 then
    raise exception 'An autonomous sourcing advance check is missing or not validated.';
  end if;

  if (select policy_row.pause_queue_undecided_max || ':'
        || policy_row.pause_low_approval_max_percent || ':'
        || policy_row.pause_low_approval_min_decisions
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1) is distinct from '150:5:10' then
    raise exception 'Policy version 1 does not read 150 waiting, 5 percent and 10 decisions.';
  end if;

  -- The marker was applied, and the share helper reads the one counting helper.
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'::pg_catalog.regprocedure),
      'pause_override_reason = null') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_cycle_decided_share(uuid)'::pg_catalog.regprocedure),
      'private.autonomous_sourcing_cycle_review_counts(p_cycle_id)') = 0 then
    raise exception 'A patched autonomous sourcing body does not read as expected.';
  end if;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.list_autonomous_sourcing_roles_to_advance(integer)'),
      ('private.advance_autonomous_sourcing_role(uuid,uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE'))
    or exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.load_autonomous_sourcing_advance(uuid,uuid,uuid)'),
      ('private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)'),
      ('private.resume_autonomous_sourcing(uuid,uuid,uuid,bigint,uuid,uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE'))
  then
    raise exception 'An advance door is callable by a role other than its runtime.';
  end if;
  foreach door in array array[
    'private.list_autonomous_sourcing_roles_to_advance(integer)',
    'private.advance_autonomous_sourcing_role(uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call an advance door: %', door;
    end if;
  end loop;
  foreach door in array array[
    'private.load_autonomous_sourcing_advance(uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)',
    'private.resume_autonomous_sourcing(uuid,uuid,uuid,bigint,uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
      raise exception 'The web runtime cannot call an advance door: %', door;
    end if;
  end loop;

  foreach helper in array array[
    'private.autonomous_sourcing_cycle_is_decided_enough(integer,integer,integer)',
    'private.autonomous_sourcing_cycle_is_low_approval(integer,integer,integer,integer,integer)',
    'private.autonomous_sourcing_waiting_results(uuid,uuid)',
    'private.autonomous_sourcing_cycle_review_counts(uuid)',
    'private.autonomous_sourcing_cycle_decided_share(uuid)',
    'private.autonomous_sourcing_targets_exhausted(uuid)',
    'private.autonomous_sourcing_monthly_cap_reached(uuid)',
    'private.autonomous_sourcing_decisions_since_cycle(uuid)',
    'private.autonomous_sourcing_advance_state(uuid)',
    'private.pause_autonomous_sourcing_role(uuid,text,integer,integer,uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'An advance helper is callable by a runtime role: %', helper;
    end if;
  end loop;
end
$check$;

-- Additive for a deployed build: three defaulted policy columns and two nullable
-- settings columns that no deployed door lists or returns, a body patched to clear
-- two new nullable columns that keeps its signature, result shape and outcomes, a
-- share helper replaced with the same signature and shape (the learning cron reads
-- it as before), and five new doors only the new web build and the new worker call.
-- The first request door is unchanged and still answers a deployed web build. The
-- web and worker minimums move to this revision and nothing else does: nothing is
-- dropped or tightened, so the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261122060829', '20261117030958', null);

reset search_path;
reset role;

commit;
