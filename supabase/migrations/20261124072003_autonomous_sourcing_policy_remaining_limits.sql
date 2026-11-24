begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-659. Two changes to the autonomous sourcing settings that the policy changes migration made.
--
-- 1. low_approval_cycle_count, the number of the newest ended cycles that must all be low approval
--    before the sweep pauses a Role, which private.autonomous_sourcing_advance_state wrote as the
--    literals `limit 2` and `low_total = 2 and low_count = 2`. The sweep reads the policy version in
--    force (current_autonomous_sourcing_policy()), as it does for every other pause threshold, so a
--    new value counts from the next sweep. The column defaults to 2, so every version already stored,
--    and every change row written before this column existed, reads the number it always did: the
--    mirror trigger fills a key the snapshot lacks from the seeded version, and the change table's
--    check accepts a snapshot that lacks a setting.
--
-- 2. The operator limit of learning_examples_max is lowered to 10, the number of examples the active
--    learning prompt's output schema accepts (autonomous_sourcing_learning v1, maxItems 10). Examples
--    come only from the agent, so a larger setting could never take effect, and the door now refuses it
--    with its limit. The column's own check stays at 0-50 and the default stays at 10. This narrows a
--    limit, so the reliance check below refuses the migration when any stored version or change row
--    holds a larger value, and nothing is rewritten.
--    learning_lines_max keeps its limit of 50: it caps a Role's whole list, the Members' lines and the
--    agent's together (the edit door and the completion door both compare the list with it). Only the
--    agent's share of one run is held to 15 by the schema, as min(setting - Members' lines, 15).
--
-- The 3-citation minimum of a learning line stays a constant (the same prompt tells the agent "at least
-- three decisions"), so it is not a setting here.
--
-- Locks: no door is added and none takes a new lock. advance_state is a stable read that already reads
-- the current policy row; it reads one more column of it. The limits function is immutable. This
-- migration takes the set door's advisory lock before it checks the stored values, so a set cannot
-- commit a value between the check and the limits being replaced. The set door takes the Member row for
-- share and then that lock and reads no policy table before it; the migration takes only that lock and
-- then the table lock of its own alter, so the two cannot wait on each other in a circle.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  column_total integer;
begin
  -- The set door's own key (private.set_autonomous_sourcing_policy), held to the end of this migration.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('autonomous-sourcing-policy', 0));
  if pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_policy_changes') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_policy_limits()') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_policy_setting_problems(jsonb,boolean)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_advance_state(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.current_autonomous_sourcing_policy()') is null
  then
    raise exception 'The policy remaining limits prerequisites are missing.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
      and attribute_row.attname = 'low_approval_cycle_count'
      and not attribute_row.attisdropped)
  then
    raise exception 'The low approval cycle count column already exists.';
  end if;
  select pg_catalog.count(*) into column_total
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attnum > 0
    and not attribute_row.attisdropped;
  if column_total <> 42 then
    raise exception 'The policy table has a column this change does not bound: % columns.',
      column_total;
  end if;
  if (select pg_catalog.count(*) from private.autonomous_sourcing_policy_limits()) <> 36 then
    raise exception 'The policy limits are not the 36 the change expects.';
  end if;
  -- Narrowing a limit must not strand a stored value: a restore checks every change row again, and a
  -- version above the new maximum would be one no door could write.
  if exists (
      select 1 from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.learning_examples_max > 10)
    or exists (
      select 1 from app.autonomous_sourcing_policy_changes as change_row
      where (change_row.settings_json ->> 'learning_examples_max')::numeric > 10)
  then
    raise exception 'A stored policy version or change holds more learning examples than the new limit allows.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The column
-- ---------------------------------------------------------------------------

-- Adding a column with a default fires no row trigger and rewrites no version, so every stored version
-- reads 2. The check is named short of the 63 character cut.
alter table app.autonomous_sourcing_policy_versions
  add column low_approval_cycle_count smallint not null default 2,
  add constraint autonomous_sourcing_policy_versions_low_approval_count_check check (
    low_approval_cycle_count between 1 and 10);

comment on column app.autonomous_sourcing_policy_versions.low_approval_cycle_count is
  'PRO-659. The Role pauses itself as low_approval when its newest ended cycles, this many in a row, are all low approval (see pause_low_approval_max_percent and pause_low_approval_min_decisions), from 1 to 10; 2 means two cycles in a row. Fewer counted cycles than this never pause the Role. After a Resume, the cycles it covered are not counted, so a Role needs this many new low cycles to pause again. The sweep reads it from the version in force, so a change counts from the next sweep.';

-- ---------------------------------------------------------------------------
-- 2. The limits: one more setting, and the two learning maximums the prompt's schema holds
-- ---------------------------------------------------------------------------

create or replace function private.autonomous_sourcing_policy_limits()
returns table (ordinal integer, setting_key text, kind text, minimum numeric, maximum numeric)
language sql
immutable
security definer
set search_path = ''
as $function$
  select limit_row.ordinal, limit_row.setting_key, limit_row.kind, limit_row.minimum, limit_row.maximum
  from (values
    (1, 'cycle_cap_micro_usd', 'integer', 1000000, 1000000000),
    (2, 'monthly_role_cap_micro_usd', 'integer', 1000000, 10000000000),
    (3, 'profiles_per_company', 'integer', 1, 100),
    (4, 'companies_per_cycle', 'integer', 1, 50),
    (5, 'reject_sample_percent', 'integer', 0, 100),
    (6, 'reject_sample_max', 'integer', 0, 50),
    (7, 'learning_lines_max', 'integer', 1, 50),
    (8, 'learning_examples_max', 'integer', 0, 10),
    (9, 'decision_batch_min', 'integer', 1, 100),
    (10, 'cycle_decided_percent', 'integer', 1, 100),
    (11, 'learning_decisions_max', 'integer', 10, 500),
    (12, 'company_drop_min_decisions', 'integer', 1, 1000),
    (13, 'company_drop_max_approval_percent', 'integer', 0, 100),
    (14, 'persona_rewrite_min_rejects', 'integer', 1, 1000),
    (15, 'persona_rewrite_share_percent', 'integer', 1, 100),
    (16, 'pause_queue_undecided_max', 'integer', 1, 10000),
    (17, 'pause_low_approval_max_percent', 'integer', 0, 100),
    (18, 'pause_low_approval_min_decisions', 'integer', 1, 1000),
    (19, 'role_brain_suggestion_min_disagreements', 'integer', 2, 100),
    (20, 'market_daily_cap_micro_usd', 'integer', 1000000, 500000000),
    (21, 'market_lookup_reserve_micro_usd', 'integer', 1000, 1000000),
    (22, 'market_news_reserve_micro_usd', 'integer', 10000, 10000000),
    (23, 'market_credit_price_micro_usd', 'integer', 10000, 10000000),
    (24, 'market_backfill_reserve_credits', 'integer', 1, 100),
    (25, 'market_top_companies', 'integer', 1, 500),
    (26, 'market_dormant_after_days', 'integer', 1, 3650),
    (27, 'market_backfill_daily_limit_micro_usd', 'integer', 1, 500000000),
    (28, 'market_signal_rules_json', 'rules', null, null),
    (29, 'market_news_industry_limit', 'integer', 0, 100),
    (30, 'market_news_lookback_days', 'integer', 1, 730),
    (31, 'market_news_dedupe_days', 'integer', 0, 90),
    (32, 'market_news_confirmations_per_task', 'integer', 0, 20),
    (33, 'market_targets_per_cycle', 'integer', 0, 50),
    (34, 'market_targets_max', 'integer', 0, 500),
    (35, 'market_fit_min_headcount', 'integer', 1, 10000000),
    (36, 'market_fit_headcount_max_age_days', 'integer', 1, 365),
    (37, 'low_approval_cycle_count', 'integer', 1, 10)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

-- ---------------------------------------------------------------------------
-- 3. The sweep's low approval rule reads the count
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a replaced body that differs
-- refuses the migration instead of silently skipping the change. The signature, result shape and
-- outcomes stay as they were, and so does the order the function takes its reads in.
do $patch$
declare
  patches text[][] := array[
    array[
      'private.autonomous_sourcing_advance_state(uuid)',
      $old$    -- Low approval: the two newest ended cycles since the switch, and above the
    -- cycle a Resume saw, were both low. One cycle is never enough.
$old$,
      $new$    -- Low approval: the newest ended cycles since the switch, as many as the policy's
    -- low_approval_cycle_count (two by default), and above the cycle a Resume saw, were
    -- all low. Fewer cycles than that are never enough.
$new$
    ],
    array[
      'private.autonomous_sourcing_advance_state(uuid)',
      $old$        limit 2
      ) as newest
$old$,
      $new$        limit policy_record.low_approval_cycle_count
      ) as newest
$new$
    ],
    array[
      'private.autonomous_sourcing_advance_state(uuid)',
      $old$      if low_total = 2 and low_count = 2 then
$old$,
      $new$      if low_total = policy_record.low_approval_cycle_count
        and low_count = policy_record.low_approval_cycle_count then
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
-- 4. Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_policy_limits() is
  'PRO-659. The inclusive limits of every setting an operator may change, in the column order of app.autonomous_sourcing_policy_versions: the setting, its kind (integer or rules) and its minimum and maximum, null for the rules document. The domain''s autonomousSourcingPolicySettings holds the same table. The table check of app.autonomous_sourcing_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written (and the version rows they mirror), or an older backup would no longer restore; the one that lowered the learning examples refuses to run when a stored value is above the new maximum. Widening a limit is safe. learning_examples_max stops at 10 because the active learning prompt''s output schema accepts no more examples. learning_lines_max keeps 50: it caps a Role''s whole list, Members'' lines and the agent''s, and only the agent''s share of a run is held to 15 by the schema. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_advance_state(uuid) is
  'PRO-649, PRO-659. What the engine would do for a Role now: not_enabled, paused with the first pause condition that holds, one of six waits, or starting with the trigger a cycle would carry; the stored pause whose cause has gone; the newest ended cycle since the switch with its waiting and decided counts; the results waiting for a decision over all cycles; the decisions since the last cycle; and why Run next cycle now would be refused. A cycle or target list build in flight is waited for before any pause is read. The low approval pause counts the newest ended cycles, as many as low_approval_cycle_count of the current policy version says (two by default). The cron reads it under the Role''s locks and the Role page without them. Helper, granted to no runtime.';

comment on function private.complete_autonomous_sourcing_learning_run(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text) is
  'PRO-647, PRO-659. Worker only. Settles the attempt''s cost, then writes one agent learnings version, or says why not. Outcomes: completed, superseded (a Member''s save moved the learnings first: nothing is written, the cost is kept), completion_refused (the answer broke a rule the database re-checks: the run is failed), replayed, stale (the claim is lost: the cost is settled, nothing is written), invalid_request, not_found. Raises 22023 for an invalid cost. The line and example limits are read from the policy version the run pinned. A line must cite at least 3 decisions, a literal here and a constant in the domain package, not a policy setting, because the active learning prompt (autonomous_sourcing_learning v1) tells the agent "at least three decisions" in its text.';

revoke all privileges on function private.autonomous_sourcing_policy_limits()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

do $check$
declare
  state_definition text;
  role_name text;
begin
  if (select pg_catalog.count(*) from private.autonomous_sourcing_policy_limits()) <> 37
    or not exists (
      select 1 from private.autonomous_sourcing_policy_limits() as limits
      where limits.ordinal = 37 and limits.setting_key = 'low_approval_cycle_count'
        and limits.kind = 'integer' and limits.minimum = 1 and limits.maximum = 10)
    or not exists (
      select 1 from private.autonomous_sourcing_policy_limits() as limits
      where limits.setting_key = 'learning_lines_max'
        and limits.minimum = 1 and limits.maximum = 50)
    or not exists (
      select 1 from private.autonomous_sourcing_policy_limits() as limits
      where limits.setting_key = 'learning_examples_max'
        and limits.minimum = 0 and limits.maximum = 10)
  then
    raise exception 'The policy limits are not the ones this change writes.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attnum > 0 and not attribute_row.attisdropped) <> 43
    or (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions as policy_row
        where policy_row.low_approval_cycle_count <> 2) <> 0
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and constraint_row.conname = 'autonomous_sourcing_policy_versions_low_approval_count_check'
        and constraint_row.convalidated)
    or pg_catalog.char_length('autonomous_sourcing_policy_versions_low_approval_count_check') > 63
  then
    raise exception 'The low approval cycle count column is incomplete.';
  end if;
  state_definition := pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(state_definition, 'limit 2') <> 0
    or pg_catalog.strpos(state_definition, 'low_total = 2') <> 0
    or pg_catalog.strpos(state_definition, 'low_count = 2') <> 0
    or pg_catalog.strpos(state_definition,
      'limit policy_record.low_approval_cycle_count') = 0
  then
    raise exception 'The advance state still holds the low approval literal.';
  end if;
  foreach role_name in array array[
    'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
    'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
  ] loop
    if pg_catalog.has_function_privilege(role_name,
      'private.autonomous_sourcing_policy_limits()'::pg_catalog.regprocedure, 'EXECUTE')
    then
      raise exception 'A role can execute the policy limits: %', role_name;
    end if;
  end loop;
end
$check$;

-- Purely additive for every runtime: a defaulted column, one door body that reads one more column of
-- the row it already read, the same signatures and result shapes, and limits only the operator doors
-- read. No deployed build calls anything here by a new shape, so no floor moves: only the head does.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261124072003', '20261117030958', null);

reset search_path;
reset role;

commit;
