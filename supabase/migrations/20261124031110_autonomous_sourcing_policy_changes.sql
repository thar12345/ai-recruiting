begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-659. An operator changes the autonomous sourcing settings without a release. A change is one
-- append-only row of app.autonomous_sourcing_policy_changes, which is exported with a backup, and an
-- after-insert trigger writes the matching row of app.autonomous_sourcing_policy_versions with the same
-- id and version number. Every cycle, learning run, suggestion, market run and market signal keeps
-- pointing at a version id, and every function that reads a version row keeps working, because the row
-- is still there. policy_versions stays migration-recreated and is not backed up: a restore that loads
-- the change rows with triggers on, as pg_restore --data-only does, makes the trigger write the versions
-- again before the commit-time foreign-key check.
--
-- Doors, none of them granted to a runtime role except the web read:
--   private.set_autonomous_sourcing_policy(actor, expected version, changes, reason)
--     Member actor row for share, then the advisory lock below, then the change row and its version row
--     (one unique key each) and one audit row. Nothing else is locked: the readers of a version are
--     never blocked, because a version is immutable and the new one is visible only at commit.
--     A before-insert guard on the version table refuses an operator version without its change row.
--   private.describe_autonomous_sourcing_policy(limit)  reads, locks nothing
--   private.load_autonomous_sourcing_policy(actor, auth user)  web, reads, locks nothing
-- Nothing takes the advisory lock but the set door, and the set door takes no lock another door holds
-- while waiting for it, so the two cannot invert.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  setting_column text;
  column_total integer;
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure('private.market_signal_rules_are_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_monthly_cap_reached(uuid)') is null
  then
    raise exception 'The policy change prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.autonomous_sourcing_policy_changes') is not null then
    raise exception 'The policy change table already exists.';
  end if;
  foreach setting_column in array array[
    'cycle_cap_micro_usd', 'monthly_role_cap_micro_usd', 'profiles_per_company',
    'companies_per_cycle', 'reject_sample_percent', 'reject_sample_max', 'learning_lines_max',
    'learning_examples_max', 'decision_batch_min', 'cycle_decided_percent',
    'learning_decisions_max', 'company_drop_min_decisions', 'company_drop_max_approval_percent',
    'persona_rewrite_min_rejects', 'persona_rewrite_share_percent', 'pause_queue_undecided_max',
    'pause_low_approval_max_percent', 'pause_low_approval_min_decisions',
    'role_brain_suggestion_min_disagreements', 'market_daily_cap_micro_usd',
    'market_lookup_reserve_micro_usd', 'market_news_reserve_micro_usd',
    'market_credit_price_micro_usd', 'market_backfill_reserve_credits', 'market_top_companies',
    'market_dormant_after_days', 'market_backfill_daily_limit_micro_usd',
    'market_signal_rules_json', 'market_news_industry_limit', 'market_news_lookback_days',
    'market_news_dedupe_days', 'market_news_confirmations_per_task', 'market_targets_per_cycle',
    'market_targets_max', 'market_fit_min_headcount', 'market_fit_headcount_max_age_days'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname = setting_column
        and not attribute_row.attisdropped)
    then
      raise exception 'A policy column is missing: %', setting_column;
    end if;
  end loop;
  select pg_catalog.count(*) into column_total
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attnum > 0
    and not attribute_row.attisdropped;
  if column_total <> 42 then
    raise exception 'The policy table has a column this change does not bound: % columns.',
      column_total;
  end if;
  if (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions
        where id = 'a5000000-0000-4000-8000-000000000001'::uuid
          and version_number = 1 and origin = 'migration') <> 1
    or exists (
      select 1 from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.origin = 'migration'
        and policy_row.id <> 'a5000000-0000-4000-8000-000000000001'::uuid)
  then
    raise exception 'The policy table does not hold exactly the seeded migration version.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers: the bounds of every setting, and the check that holds them
-- ---------------------------------------------------------------------------

-- The inclusive limits of every setting an operator may change, in the table's column order. The
-- domain's autonomousSourcingPolicySettings holds the same table, and
-- scripts/database/autonomous-sourcing-policy-catalogue.test.ts fails when they differ or a limit lies
-- outside the column's own check. A policy column that has no row here makes every change refuse. The
-- change table's check reads these limits and a restore checks every stored row again, so narrowing a
-- limit needs a migration that first handles the rows already written. Widening one is safe.
create function private.autonomous_sourcing_policy_limits()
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
    (8, 'learning_examples_max', 'integer', 0, 50),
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
    (36, 'market_fit_headcount_max_age_days', 'integer', 1, 365)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

-- A version's settings keyed by column name: every column but the six that say which version it is, who
-- made it, why and when. A column a later migration adds is included without a change here, and then has
-- to be bounded before any change is accepted.
create function private.autonomous_sourcing_policy_settings(
  p_policy app.autonomous_sourcing_policy_versions
)
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $function$
  select pg_catalog.to_jsonb(p_policy) - array[
    'id', 'version_number', 'origin', 'created_by_member_id', 'change_reason', 'created_at'
  ]::text[];
$function$;

-- Every problem in a settings document: a setting that is missing (when p_complete), unknown, not a
-- whole number written as one, outside its limits or an invalid rules document, then the rules between
-- two settings. The domain's checkAutonomousSourcingPolicySettings returns the same codes and numbers.
-- A rule between two settings is checked only when both are valid and names the lower setting, with the
-- other's value as its maximum. The market group's per-cycle number is held to its maximum only when
-- that maximum is above 0, because a group with no room is how it is switched off. A number such as 5.0
-- is not a whole number here: the version row is filled from the text of the number.
create function private.autonomous_sourcing_policy_setting_problems(
  p_settings jsonb,
  p_complete boolean
)
returns table (setting_key text, problem text, minimum numeric, maximum numeric)
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  limit_row record;
  pair_row record;
  entry_key text;
  entry_value jsonb;
  entry_number numeric;
  valid_numbers jsonb := '{}'::jsonb;
begin
  if p_settings is null or pg_catalog.jsonb_typeof(p_settings) <> 'object' then
    return query select 'settings'::text, 'unknown_setting'::text, null::numeric, null::numeric;
    return;
  end if;

  for limit_row in
    select limits.ordinal, limits.setting_key, limits.kind, limits.minimum, limits.maximum
    from private.autonomous_sourcing_policy_limits() as limits
    order by limits.ordinal
  loop
    if not (p_settings ? limit_row.setting_key) then
      if p_complete then
        return query select limit_row.setting_key, 'missing_setting'::text,
          null::numeric, null::numeric;
      end if;
      continue;
    end if;
    entry_value := p_settings -> limit_row.setting_key;
    if limit_row.kind = 'rules' then
      if not private.market_signal_rules_are_valid(entry_value) then
        return query select limit_row.setting_key, 'invalid_rules'::text,
          null::numeric, null::numeric;
      end if;
      continue;
    end if;
    if pg_catalog.jsonb_typeof(entry_value) <> 'number'
      or (entry_value #>> '{}') !~ '^-?[0-9]+$'
    then
      return query select limit_row.setting_key, 'not_an_integer'::text,
        limit_row.minimum, limit_row.maximum;
      continue;
    end if;
    entry_number := (entry_value #>> '{}')::numeric;
    if entry_number < limit_row.minimum then
      return query select limit_row.setting_key, 'below_minimum'::text,
        limit_row.minimum, limit_row.maximum;
    elsif entry_number > limit_row.maximum then
      return query select limit_row.setting_key, 'above_maximum'::text,
        limit_row.minimum, limit_row.maximum;
    else
      valid_numbers := valid_numbers
        || pg_catalog.jsonb_build_object(limit_row.setting_key, entry_number);
    end if;
  end loop;

  for entry_key in
    select pair_key.key from pg_catalog.jsonb_object_keys(p_settings) as pair_key (key)
    where not exists (
      select 1 from private.autonomous_sourcing_policy_limits() as limits
      where limits.setting_key = pair_key.key)
    order by pair_key.key collate "C"
  loop
    return query select entry_key, 'unknown_setting'::text, null::numeric, null::numeric;
  end loop;

  for pair_row in
    select pairs.lower_key, pairs.upper_key, pairs.problem_code
    from (values
      (1, 'cycle_cap_micro_usd', 'monthly_role_cap_micro_usd', 'cycle_cap_above_monthly_cap'),
      (2, 'market_backfill_daily_limit_micro_usd', 'market_daily_cap_micro_usd',
        'backfill_limit_above_market_cap'),
      (3, 'market_lookup_reserve_micro_usd', 'market_daily_cap_micro_usd',
        'reserve_above_market_cap'),
      (4, 'market_news_reserve_micro_usd', 'market_daily_cap_micro_usd',
        'reserve_above_market_cap'),
      (5, 'market_targets_per_cycle', 'market_targets_max',
        'market_targets_per_cycle_above_max')
    ) as pairs (ordinal, lower_key, upper_key, problem_code)
    order by pairs.ordinal
  loop
    if valid_numbers ? pair_row.lower_key
      and valid_numbers ? pair_row.upper_key
      and (valid_numbers ->> pair_row.lower_key)::numeric
        > (valid_numbers ->> pair_row.upper_key)::numeric
      and not (pair_row.problem_code = 'market_targets_per_cycle_above_max'
        and (valid_numbers ->> pair_row.upper_key)::numeric = 0)
    then
      return query select pair_row.lower_key, pair_row.problem_code,
        (select limits.minimum from private.autonomous_sourcing_policy_limits() as limits
          where limits.setting_key = pair_row.lower_key),
        (valid_numbers ->> pair_row.upper_key)::numeric;
    end if;
  end loop;
end
$function$;

-- The table's own check: every setting the document names is known and inside its limits. A setting a
-- later migration adds may be absent from an older snapshot, so a missing one is not a problem here.
-- Restoring an older change row must not fail because a column was added after it was written.
create function private.autonomous_sourcing_policy_settings_are_valid(p_settings jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select p_settings is not null
    and pg_catalog.jsonb_typeof(p_settings) = 'object'
    and not exists (
      select 1 from private.autonomous_sourcing_policy_setting_problems(p_settings, false));
$function$;

-- ---------------------------------------------------------------------------
-- 2. The change table
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_policy_changes (
  id uuid not null default pg_catalog.gen_random_uuid(),
  version_number integer not null,
  base_version_number integer not null,
  settings_json jsonb not null,
  changed_keys text[] not null,
  change_reason text not null,
  actor_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_policy_changes_pkey primary key (id),
  constraint autonomous_sourcing_policy_changes_version_key unique (version_number),
  constraint autonomous_sourcing_policy_changes_actor_fkey
    foreign key (actor_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_policy_changes_version_check check (version_number > 1),
  constraint autonomous_sourcing_policy_changes_base_check check (
    base_version_number = version_number - 1),
  constraint autonomous_sourcing_policy_changes_settings_check check (
    private.autonomous_sourcing_policy_settings_are_valid(settings_json)),
  constraint autonomous_sourcing_policy_changes_keys_check check (
    pg_catalog.cardinality(changed_keys) >= 1 and settings_json ?& changed_keys),
  constraint autonomous_sourcing_policy_changes_reason_check check (
    pg_catalog.btrim(change_reason) = change_reason and change_reason <> ''
    and pg_catalog.char_length(change_reason) <= 1000)
);

comment on table app.autonomous_sourcing_policy_changes is
  'PRO-659. One row for each time an operator changed the autonomous sourcing settings, exported with a backup. settings_json is the complete snapshot, keyed by column name, and changed_keys are the keys that differ from the version before. The id, the version number and the settings are also the row of app.autonomous_sourcing_policy_versions that an after-insert trigger writes, so a cycle can pin the version and a restore that loads these rows makes the trigger write the versions again. Written only by private.set_autonomous_sourcing_policy, which an operator runs as the table owner, and append-only. change_reason is free text an operator typed: the runbook forbids personal data in it. Holds no other personal data.';
comment on column app.autonomous_sourcing_policy_changes.id is
  'Also the id of the policy version this change writes, so every foreign key to a version finds it.';
comment on column app.autonomous_sourcing_policy_changes.version_number is
  'The policy version this change makes. Version 1 is the migration seed, so the first change is 2.';
comment on column app.autonomous_sourcing_policy_changes.base_version_number is
  'The version this change started from: always the version number before.';
comment on column app.autonomous_sourcing_policy_changes.settings_json is
  'The complete settings of the new version, keyed by column name and inside every limit of private.autonomous_sourcing_policy_limits. A column a later migration adds takes its default in the version row when it is absent here.';
comment on column app.autonomous_sourcing_policy_changes.changed_keys is
  'The settings that differ from the version before, in the order the settings are listed.';
comment on column app.autonomous_sourcing_policy_changes.change_reason is
  'Why the operator made the change: one trimmed text of 1 to 1000 characters.';
comment on column app.autonomous_sourcing_policy_changes.actor_member_id is
  'The Member who answers for the change.';

create trigger autonomous_sourcing_policy_changes_immutable
  before update or delete on app.autonomous_sourcing_policy_changes
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array['autonomous_sourcing_policy_changes'] loop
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
-- 3. Versions recorded before changes were stored
-- ---------------------------------------------------------------------------

-- A version an operator wrote by hand (the local trial does) becomes a change row, so a backup carries
-- it. The version row is already there, so nothing is mirrored: the trigger below does not exist yet.
do $backfill$
declare
  operator_row app.autonomous_sourcing_policy_versions%rowtype;
  base_row app.autonomous_sourcing_policy_versions%rowtype;
  settings_now jsonb;
  settings_before jsonb;
  differing text[];
begin
  for operator_row in
    select policy_row.* from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.origin = 'operator'
    order by policy_row.version_number
  loop
    select policy_row.* into base_row
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = operator_row.version_number - 1;
    if base_row.id is null then
      raise exception 'An operator policy version has no version before it: %',
        operator_row.version_number;
    end if;
    settings_now := private.autonomous_sourcing_policy_settings(operator_row);
    settings_before := private.autonomous_sourcing_policy_settings(base_row);
    select pg_catalog.array_agg(setting_row.key order by limits.ordinal)
    into differing
    from pg_catalog.jsonb_each(settings_now) as setting_row (key, value)
    join private.autonomous_sourcing_policy_limits() as limits
      on limits.setting_key = setting_row.key
    where setting_row.value is distinct from settings_before -> setting_row.key;
    if differing is null then
      raise exception 'An operator policy version changes nothing: %', operator_row.version_number;
    end if;
    insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason,
      actor_member_id, created_at
    ) values (
      operator_row.id, operator_row.version_number, base_row.version_number, settings_now,
      differing,
      coalesce(operator_row.change_reason, 'Recorded before settings changes were stored.'),
      operator_row.created_by_member_id, operator_row.created_at
    );
  end loop;
end
$backfill$;

-- ---------------------------------------------------------------------------
-- 4. The mirror
-- ---------------------------------------------------------------------------

-- Writes the version row of a change row, with the same id, number and settings. The seeded version is
-- the base of the row, so a setting the snapshot lacks takes the default a later migration gave every
-- existing row. There is no on conflict: a version number or id that is already taken fails loudly,
-- which stops a restore rather than hiding a second history.
create function private.materialize_autonomous_sourcing_policy_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  seed_row app.autonomous_sourcing_policy_versions%rowtype;
begin
  select policy_row.* into seed_row
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = 'a5000000-0000-4000-8000-000000000001'::uuid
    and policy_row.version_number = 1;
  if seed_row.id is null then
    raise exception using errcode = '55000',
      message = 'The seeded autonomous sourcing policy version is missing.';
  end if;
  insert into app.autonomous_sourcing_policy_versions
  select version_row.*
  from pg_catalog.jsonb_populate_record(
    seed_row,
    new.settings_json || pg_catalog.jsonb_build_object(
      'id', new.id,
      'version_number', new.version_number,
      'origin', 'operator',
      'created_by_member_id', new.actor_member_id,
      'change_reason', new.change_reason,
      'created_at', new.created_at)
  ) as version_row;
  return null;
end
$function$;

-- A constraint trigger, not an ordinary one: a snapshot restore suspends ordinary insert triggers
-- (scripts/backup/recovery-snapshot-triggers.ts) but keeps constraint triggers, and the version rows
-- are migration-recreated, so this trigger is what rebuilds them from the exported change rows.
create constraint trigger autonomous_sourcing_policy_changes_materialize
  after insert on app.autonomous_sourcing_policy_changes
  for each row execute function private.materialize_autonomous_sourcing_policy_change();

-- A version that says an operator made it must come from a change row, because only the change table is
-- exported: a version written any other way would be lost by a restore and the current policy would
-- quietly fall back. The mirror trigger above is the one writer, and it runs after the change row is
-- inserted, so the row is visible to this guard, also while a restore loads change rows. A row with no
-- creator is left to the table's own check, which names the missing operator. Other origins pass. It is
-- an after-insert constraint trigger, so it stays enabled through a snapshot restore and does not mark
-- the seeded version table as one a restore must find empty; raising still undoes the insert.
create function private.guard_autonomous_sourcing_policy_version_origin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.origin = 'operator' and new.created_by_member_id is not null
    and not exists (
      select 1 from app.autonomous_sourcing_policy_changes as change_row
      where change_row.id = new.id and change_row.version_number = new.version_number)
  then
    raise exception using errcode = '55000',
      message = 'An operator policy version needs its change row.';
  end if;
  return new;
end
$function$;

create constraint trigger autonomous_sourcing_policy_versions_operator_guard
  after insert on app.autonomous_sourcing_policy_versions
  for each row execute function private.guard_autonomous_sourcing_policy_version_origin();

-- ---------------------------------------------------------------------------
-- 5. The current policy, which fails closed when a change has no version
-- ---------------------------------------------------------------------------

-- Same signature and the same row as before. It still returns the highest version, and now refuses to
-- answer when a change row has a higher version than every version row: the mirror did not run, and
-- answering with the older version would quietly undo the operator's change.
create or replace function private.current_autonomous_sourcing_policy()
returns app.autonomous_sourcing_policy_versions
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
begin
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  order by policy_row.version_number desc
  limit 1;
  if policy_record.id is null then
    raise exception using errcode = '55000',
      message = 'The autonomous sourcing policy has no version.';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_policy_changes as change_row
    where change_row.version_number > policy_record.version_number
  ) then
    raise exception using errcode = '55000',
      message = 'A policy change has no version row.';
  end if;
  return policy_record;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Operator door: change some settings
-- ---------------------------------------------------------------------------

-- Locks, in order: the actor's Member row for share, the advisory lock of the policy (taken by this
-- door alone), then the unique keys of the change row and its version row. Outcomes: changed,
-- unchanged, version_conflict, invalid_request. Setting the values a version already holds is
-- unchanged whatever the expected version, and is answered before the version is compared.
create function private.set_autonomous_sourcing_policy(
  p_actor_member_id uuid,
  p_expected_version integer,
  p_changes jsonb,
  p_reason text
)
returns table (
  outcome text,
  version_number integer,
  policy_version_id uuid,
  changed_keys text[],
  problems jsonb,
  roles_over_monthly_cap integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  shape_problems jsonb := '[]'::jsonb;
  actor_found boolean;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  settings_now jsonb;
  settings_after jsonb;
  changed text[];
  found_problems jsonb;
  change_id uuid := pg_catalog.gen_random_uuid();
  new_version integer;
  over_cap integer;
begin
  if p_expected_version is null or p_expected_version < 1 then
    shape_problems := shape_problems || pg_catalog.jsonb_build_object(
      'setting', 'expected_version', 'code', 'expected_version_invalid',
      'minimum', null, 'maximum', null);
  end if;
  if p_reason is null or pg_catalog.btrim(p_reason) <> p_reason or p_reason = ''
    or pg_catalog.char_length(p_reason) > 1000
  then
    shape_problems := shape_problems || pg_catalog.jsonb_build_object(
      'setting', 'reason', 'code', 'reason_invalid', 'minimum', null, 'maximum', null);
  end if;
  if p_changes is null or pg_catalog.jsonb_typeof(p_changes) <> 'object'
    or p_changes = '{}'::jsonb
  then
    shape_problems := shape_problems || pg_catalog.jsonb_build_object(
      'setting', 'changes', 'code', 'changes_invalid', 'minimum', null, 'maximum', null);
  else
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'setting', unknown_key.key, 'code', 'unknown_setting',
        'minimum', null, 'maximum', null) order by unknown_key.key collate "C"),
      '[]'::jsonb)
    into found_problems
    from pg_catalog.jsonb_object_keys(p_changes) as unknown_key (key)
    where not exists (
      select 1 from private.autonomous_sourcing_policy_limits() as limits
      where limits.setting_key = unknown_key.key);
    shape_problems := shape_problems || found_problems;
  end if;

  actor_found := false;
  if p_actor_member_id is not null then
    perform 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.status = 'active'::app.member_status
    for share;
    actor_found := found;
  end if;
  if not actor_found then
    shape_problems := shape_problems || pg_catalog.jsonb_build_object(
      'setting', 'actor', 'code', 'actor_invalid', 'minimum', null, 'maximum', null);
  end if;
  if pg_catalog.jsonb_array_length(shape_problems) > 0 then
    return query select 'invalid_request'::text, null::integer, null::uuid, null::text[],
      shape_problems, null::integer;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('autonomous-sourcing-policy', 0));

  select * into policy_record from private.current_autonomous_sourcing_policy();
  settings_now := private.autonomous_sourcing_policy_settings(policy_record);
  settings_after := settings_now || p_changes;
  select coalesce(pg_catalog.array_agg(limits.setting_key order by limits.ordinal), '{}'::text[])
  into changed
  from private.autonomous_sourcing_policy_limits() as limits
  where p_changes ? limits.setting_key
    and settings_now -> limits.setting_key is distinct from p_changes -> limits.setting_key;

  if pg_catalog.cardinality(changed) = 0 then
    select pg_catalog.count(*)::integer into over_cap
    from app.autonomous_sourcing_settings as setting_row
    where setting_row.enabled
      and private.autonomous_sourcing_monthly_cap_reached(setting_row.role_id);
    return query select 'unchanged'::text, policy_record.version_number, policy_record.id,
      '{}'::text[], null::jsonb, over_cap;
    return;
  end if;

  if p_expected_version <> policy_record.version_number then
    return query select 'version_conflict'::text, policy_record.version_number,
      policy_record.id, null::text[], null::jsonb, null::integer;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'setting', problem_row.setting_key, 'code', problem_row.problem,
      'minimum', problem_row.minimum, 'maximum', problem_row.maximum)
    order by problem_row.item_order), '[]'::jsonb)
  into found_problems
  from private.autonomous_sourcing_policy_setting_problems(settings_after, true)
    with ordinality as problem_row (setting_key, problem, minimum, maximum, item_order);
  if pg_catalog.jsonb_array_length(found_problems) > 0 then
    return query select 'invalid_request'::text, null::integer, null::uuid, null::text[],
      found_problems, null::integer;
    return;
  end if;

  new_version := policy_record.version_number + 1;
  begin
    insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason,
      actor_member_id, created_at
    ) values (
      change_id, new_version, policy_record.version_number, settings_after, changed,
      p_reason, p_actor_member_id, now_ts
    );
  exception when unique_violation then
    select * into policy_record from private.current_autonomous_sourcing_policy();
    return query select 'version_conflict'::text, policy_record.version_number,
      policy_record.id, null::text[], null::jsonb, null::integer;
    return;
  end;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, before_json, after_json,
    occurred_at
  ) values (
    'autonomous_sourcing.policy_changed', 'autonomous_sourcing_policy', change_id,
    'member'::app.actor_kind, p_actor_member_id,
    pg_catalog.jsonb_build_object(
      'versionNumber', policy_record.version_number,
      'policyVersionId', policy_record.id,
      'settings', (select pg_catalog.jsonb_object_agg(changed_key, settings_now -> changed_key)
        from pg_catalog.unnest(changed) as changed_key)),
    pg_catalog.jsonb_build_object(
      'versionNumber', new_version,
      'policyVersionId', change_id,
      'settings', (select pg_catalog.jsonb_object_agg(changed_key, settings_after -> changed_key)
        from pg_catalog.unnest(changed) as changed_key),
      'reason', p_reason),
    now_ts
  );

  select pg_catalog.count(*)::integer into over_cap
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.enabled
    and private.autonomous_sourcing_monthly_cap_reached(setting_row.role_id);
  return query select 'changed'::text, new_version, change_id, changed, null::jsonb, over_cap;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Operator door: read the settings and their history
-- ---------------------------------------------------------------------------

-- The current version with its settings, and the changes newest first with what each one changed.
-- The limit defaults to 20 and is held to 200. Raises 22023 for a limit below 1.
create function private.describe_autonomous_sourcing_policy(p_history_limit integer)
returns table (current_json jsonb, history_json jsonb, history_truncated boolean)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  history_limit integer := coalesce(p_history_limit, 20);
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  history_rows jsonb;
  more_rows boolean;
begin
  if history_limit < 1 then
    raise exception using errcode = '22023',
      message = 'The history limit must be at least 1.';
  end if;
  history_limit := least(history_limit, 200);
  select * into policy_record from private.current_autonomous_sourcing_policy();

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'versionNumber', page.version_number,
      'policyVersionId', page.id,
      'createdAt', page.created_at,
      'actorMemberId', page.actor_member_id,
      'reason', page.change_reason,
      'changedKeys', pg_catalog.to_jsonb(page.changed_keys),
      'before', page.before_settings,
      'after', page.after_settings) order by page.version_number desc), '[]'::jsonb)
  into history_rows
  from (
    select change_row.version_number, change_row.id, change_row.created_at,
      change_row.actor_member_id, change_row.change_reason, change_row.changed_keys,
      (select pg_catalog.jsonb_object_agg(changed_key,
          private.autonomous_sourcing_policy_settings(base_row) -> changed_key)
        from pg_catalog.unnest(change_row.changed_keys) as changed_key) as before_settings,
      (select pg_catalog.jsonb_object_agg(changed_key, change_row.settings_json -> changed_key)
        from pg_catalog.unnest(change_row.changed_keys) as changed_key) as after_settings
    from app.autonomous_sourcing_policy_changes as change_row
    left join app.autonomous_sourcing_policy_versions as base_row
      on base_row.version_number = change_row.base_version_number
    order by change_row.version_number desc
    limit history_limit
  ) as page;
  select (select pg_catalog.count(*) from app.autonomous_sourcing_policy_changes) > history_limit
  into more_rows;

  return query select
    pg_catalog.jsonb_build_object(
      'policyVersionId', policy_record.id,
      'versionNumber', policy_record.version_number,
      'origin', policy_record.origin,
      'createdAt', policy_record.created_at,
      'reason', policy_record.change_reason,
      'settings', private.autonomous_sourcing_policy_settings(policy_record)),
    history_rows,
    more_rows;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Web read of the current settings
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_policy(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (outcome text, policy_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'policyVersionId', policy_record.id,
    'versionNumber', policy_record.version_number,
    'origin', policy_record.origin,
    'changedAt', policy_record.created_at,
    'reason', policy_record.change_reason,
    'settings', private.autonomous_sourcing_policy_settings(policy_record));
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_policy_limits() is
  'PRO-659. The inclusive limits of every setting an operator may change, in the column order of app.autonomous_sourcing_policy_versions: the setting, its kind (integer or rules) and its minimum and maximum, null for the rules document. The domain''s autonomousSourcingPolicySettings holds the same table. The table check of app.autonomous_sourcing_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written (and the version rows they mirror), or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_policy_settings(app.autonomous_sourcing_policy_versions) is
  'PRO-659. A policy version''s settings keyed by column name: every column but the id, the number, the origin, the creator, the reason and the time. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_policy_setting_problems(jsonb, boolean) is
  'PRO-659. Every problem in a settings document: a missing setting (only when complete), an unknown one, a value that is not a whole number or is outside its limits, an invalid rules document, and the rules between two settings (the cycle cap above the monthly cap, the market backfill limit and the two market reserves above the market day''s cap, and the market group''s per-cycle number above its maximum unless that maximum is 0). Each problem names the setting, a code and the limits it was held to; a rule between two settings names the lower setting and gives the other''s value as the maximum. The domain''s checkAutonomousSourcingPolicySettings returns the same. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_policy_settings_are_valid(jsonb) is
  'PRO-659. Whether every setting a document names is known and inside its limits; a setting it lacks is not a problem, so a change written before a column was added stays valid. The check of app.autonomous_sourcing_policy_changes.settings_json. Helper, granted to no runtime.';
comment on function private.materialize_autonomous_sourcing_policy_change() is
  'PRO-659. After-insert trigger of app.autonomous_sourcing_policy_changes: writes the policy version row with the change''s id, number and settings, origin operator, over the seeded version so a setting the snapshot lacks takes its default. Has no on conflict, so a taken version number or id fails the insert, and a restore, rather than a second history. Trigger function, granted to no runtime.';
comment on function private.guard_autonomous_sourcing_policy_version_origin() is
  'PRO-659. Before-insert trigger of app.autonomous_sourcing_policy_versions: refuses, with 55000, a version whose origin is operator and that has a creator unless a change row with the same id and version number exists. Only the change table is exported, so any other writer of an operator version would lose it in a restore. A row with no creator is left to the table''s operator check, and other origins pass. Trigger function, granted to no runtime.';
comment on function private.current_autonomous_sourcing_policy() is
  'PRO-631, PRO-659. The policy version in force: the row with the highest version_number. Raises 55000 when there is none and when a change row of app.autonomous_sourcing_policy_changes has a higher version than that row, because its version row was not written. Helper, granted to no runtime.';
comment on function private.set_autonomous_sourcing_policy(uuid, integer, jsonb, text) is
  'PRO-659. Operator command that changes autonomous sourcing settings: p_changes holds the settings to change by column name, p_expected_version the version the operator read, p_reason why. It takes the active actor Member for share, then the policy''s advisory lock, and writes one change row (its trigger writes the version row), one autonomous_sourcing.policy_changed audit row with the changed settings before and after and the reason, and counts the switched-on Roles whose month spend is over their cap now, which the sweep pauses. Setting the values a version already holds is unchanged whatever the expected version. Outcomes: changed, unchanged, version_conflict (with the current version), invalid_request (with each problem as the setting, a code and the limits). Granted to no runtime role: it runs only as the table owner over the direct connection, like private.set_chat_rollout.';
comment on function private.describe_autonomous_sourcing_policy(integer) is
  'PRO-659. Operator read of the current version with its settings and of the changes, newest first, with the keys each one changed and their values before and after. The limit defaults to 20 and is held to 200; history_truncated says there are more. Raises 22023 for a limit below 1. Granted to no runtime role.';
comment on function private.load_autonomous_sourcing_policy(uuid, uuid) is
  'PRO-659. Web only. Active-Member read of the current policy version: its id, number, origin, the time it was written, the reason (null for the seeded version) and every setting by column name. Never returns the Member who made the change. Takes no lock and writes nothing. Outcomes: loaded, actor_forbidden.';

revoke all privileges on function
  private.autonomous_sourcing_policy_limits(),
  private.autonomous_sourcing_policy_settings(app.autonomous_sourcing_policy_versions),
  private.autonomous_sourcing_policy_setting_problems(jsonb, boolean),
  private.autonomous_sourcing_policy_settings_are_valid(jsonb),
  private.materialize_autonomous_sourcing_policy_change(),
  private.guard_autonomous_sourcing_policy_version_origin(),
  private.current_autonomous_sourcing_policy(),
  private.set_autonomous_sourcing_policy(uuid, integer, jsonb, text),
  private.describe_autonomous_sourcing_policy(integer),
  private.load_autonomous_sourcing_policy(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_autonomous_sourcing_policy(uuid, uuid) to provena_web;

do $check$
declare
  function_signature text;
  role_name text;
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_policy_changes') is null
    or (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
        where trigger_row.tgrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass
          and trigger_row.tgname in ('autonomous_sourcing_policy_changes_immutable',
            'autonomous_sourcing_policy_changes_materialize')
          and not trigger_row.tgisinternal) <> 2
    or not exists (select 1 from pg_catalog.pg_trigger as trigger_row
        where trigger_row.tgrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
          and trigger_row.tgname = 'autonomous_sourcing_policy_versions_operator_guard'
          and trigger_row.tgconstraint <> 0
          and not trigger_row.tgisinternal)
    or not exists (select 1 from pg_catalog.pg_trigger as trigger_row
        where trigger_row.tgrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass
          and trigger_row.tgname = 'autonomous_sourcing_policy_changes_materialize'
          and trigger_row.tgconstraint <> 0
          and not trigger_row.tgisinternal)
    or not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass)
    or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass
          and policy_row.polname = 'backup_select') <> 1
    or (select pg_catalog.count(*) from private.autonomous_sourcing_policy_limits()) <> 36
  then
    raise exception 'The policy change objects are incomplete.';
  end if;
  foreach function_signature in array array[
    'private.autonomous_sourcing_policy_limits()',
    'private.autonomous_sourcing_policy_settings(app.autonomous_sourcing_policy_versions)',
    'private.autonomous_sourcing_policy_setting_problems(jsonb,boolean)',
    'private.autonomous_sourcing_policy_settings_are_valid(jsonb)',
    'private.materialize_autonomous_sourcing_policy_change()',
    'private.guard_autonomous_sourcing_policy_version_origin()',
    'private.current_autonomous_sourcing_policy()',
    'private.set_autonomous_sourcing_policy(uuid,integer,jsonb,text)',
    'private.describe_autonomous_sourcing_policy(integer)',
    'private.load_autonomous_sourcing_policy(uuid,uuid)'
  ] loop
    foreach role_name in array array[
      'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(
        role_name, function_signature::pg_catalog.regprocedure, 'EXECUTE')
      then
        raise exception 'A role can execute a policy change function: % by %',
          function_signature, role_name;
      end if;
    end loop;
    if pg_catalog.has_function_privilege(
      'provena_web', function_signature::pg_catalog.regprocedure, 'EXECUTE')
      <> (function_signature = 'private.load_autonomous_sourcing_policy(uuid,uuid)')
    then
      raise exception 'The web grant of a policy change function is wrong: %', function_signature;
    end if;
  end loop;
  if exists (
      select 1 from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.origin = 'operator'
        and not exists (
          select 1 from app.autonomous_sourcing_policy_changes as change_row
          where change_row.id = policy_row.id
            and change_row.version_number = policy_row.version_number
            and change_row.settings_json
              = private.autonomous_sourcing_policy_settings(policy_row)))
    or exists (
      select 1 from app.autonomous_sourcing_policy_changes as change_row
      where not exists (
        select 1 from app.autonomous_sourcing_policy_versions as policy_row
        where policy_row.id = change_row.id and policy_row.origin = 'operator'))
    or not exists (
      select 1 from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.id = 'a5000000-0000-4000-8000-000000000001'::uuid
        and policy_row.version_number = 1 and policy_row.origin = 'migration'
        and policy_row.created_by_member_id is null)
  then
    raise exception 'The policy versions and the policy changes do not agree.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_class as class_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
    where namespace_row.nspname = 'app'
      and class_row.relname like 'autonomous_sourcing_policy_changes%'
      and pg_catalog.char_length(class_row.relname::text) > 63
  ) then
    raise exception 'A policy change identifier is too long.';
  end if;
end
$check$;

-- Purely additive: one table, two triggers, helpers and doors that no runtime calls except a web read
-- nothing deployed knows, and the same current-policy function with the same row, which raises only
-- when a change row has no version row. No runtime floor moves.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261124031110', '20261117030958', null);

reset search_path;
reset role;

commit;
