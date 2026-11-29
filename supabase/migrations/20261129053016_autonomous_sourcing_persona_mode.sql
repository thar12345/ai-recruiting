begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-780. A Role's autonomous sourcing gets a persona mode, and the closed lists the persona mode
-- needs are extended once, here.
--
-- 1. persona_mode on the settings row and on every cycle. per_company is the engine as it ran before
--    and the default of every existing row; role_personas is the second way of working. A Role moves
--    from the first to the second once and never back (a guard trigger), through
--    private.move_autonomous_sourcing_to_role_personas, which refuses while a cycle or a target list
--    build is open. A cycle records the mode it opened in and never changes it (a pin trigger), so
--    the engine that was written before the mode never opens a cycle for a role_personas Role: its
--    insert does not name the column, so the column default is checked against the Role's mode and a
--    mismatch raises 55000.
-- 2. The pause reasons member_paused and weekly_target_met and the cycle trigger auto_start. Nothing
--    writes them yet; the per-company decision never produces them.
-- 3. Eighteen policy columns for the persona sourcing, and the limits and problem checks for them,
--    with two new kinds of setting: switch (boolean) and date (a calendar day, null when unset).
-- 4. The sweep's list of Roles skips role_personas Roles.
--
-- Locks. The move door takes the Company for share, the Role for no key update, the Role Brain and
-- the Company Brain for share and then the settings row for update, the order of
-- private.advance_autonomous_sourcing_role and of the doors that open a cycle or a target list
-- build. Every one of those doors holds the Role row before it opens anything, and the pin trigger
-- reads the settings row for share, so a move and a cycle opened together end in a refusal: the
-- move finds the open cycle or waits for the settings row and then sees the cycle, and the cycle
-- waits for the move and then fails the pin. The trigger functions take no lock another door holds
-- while waiting for them. The migration takes the set door's advisory lock first, as the migration
-- of the remaining limits did, so a policy change cannot commit between its checks and the
-- replacement of the limits.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  column_total integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('autonomous-sourcing-policy', 0));
  if pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_policy_changes') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_list_builds') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.company_brains') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_policy_limits()') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_policy_setting_problems(jsonb,boolean)') is null
    or pg_catalog.to_regprocedure(
      'private.list_autonomous_sourcing_roles_to_advance(integer)') is null
    or pg_catalog.to_regprocedure(
      'private.open_autonomous_sourcing_cycle(uuid,uuid,text)') is null
  then
    raise exception 'The persona mode prerequisites are missing.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid in (
        'app.autonomous_sourcing_settings'::pg_catalog.regclass,
        'app.autonomous_sourcing_cycles'::pg_catalog.regclass)
      and attribute_row.attname = 'persona_mode'
      and not attribute_row.attisdropped)
  then
    raise exception 'A persona mode column already exists.';
  end if;
  select pg_catalog.count(*) into column_total
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attnum > 0
    and not attribute_row.attisdropped;
  if column_total <> 43 then
    raise exception 'The policy table has a column this change does not bound: % columns.',
      column_total;
  end if;
  if (select pg_catalog.count(*) from private.autonomous_sourcing_policy_limits()) <> 37 then
    raise exception 'The policy limits are not the 37 the change expects.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The persona mode of a Role's settings
-- ---------------------------------------------------------------------------

-- Adding a defaulted column fires no row trigger and rewrites no row's meaning: every settings row
-- reads per_company. The pause check is widened by two reasons; the guard below is the only rule on
-- the mode.
alter table app.autonomous_sourcing_settings
  add column persona_mode text not null default 'per_company',
  add constraint autonomous_sourcing_settings_persona_mode_check check (
    persona_mode in ('per_company', 'role_personas')),
  drop constraint autonomous_sourcing_settings_pause_reason_check,
  add constraint autonomous_sourcing_settings_pause_reason_check check (
    pause_reason is null or pause_reason in (
      'queue_full', 'targets_exhausted', 'low_approval', 'monthly_cap_reached',
      'role_inactive', 'role_brain_not_approved', 'member_paused', 'weekly_target_met'));

comment on column app.autonomous_sourcing_settings.persona_mode is
  'PRO-780. per_company for the engine that writes one persona for each target company, the default of every Role; role_personas for the engine that writes a persona as a kind of person across companies. A Role moves from the first to the second through private.move_autonomous_sourcing_to_role_personas and never back; a trigger refuses any other change with 55000. A Role with no settings row is per_company.';

create function private.guard_autonomous_sourcing_persona_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.persona_mode is distinct from old.persona_mode
    and not (old.persona_mode = 'per_company' and new.persona_mode = 'role_personas')
  then
    raise exception using errcode = '55000',
      message = 'An autonomous sourcing persona mode only moves from per_company to role_personas.';
  end if;
  return new;
end
$function$;

create trigger autonomous_sourcing_settings_persona_mode_one_way
  before update of persona_mode on app.autonomous_sourcing_settings
  for each row execute function private.guard_autonomous_sourcing_persona_mode();

-- ---------------------------------------------------------------------------
-- 2. The persona mode of a cycle
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_cycles
  add column persona_mode text not null default 'per_company',
  add constraint autonomous_sourcing_cycles_persona_mode_check check (
    persona_mode in ('per_company', 'role_personas')),
  drop constraint autonomous_sourcing_cycles_trigger_check,
  add constraint autonomous_sourcing_cycles_trigger_check check (
    trigger in ('switch_on', 'threshold', 'manual', 'auto_start'));

comment on column app.autonomous_sourcing_cycles.persona_mode is
  'PRO-780. The persona mode of the Role when the cycle opened, equal to the settings row''s at insert and never changed: a trigger refuses both a different value at insert and any later change, with 55000. A door that does not name the column inserts per_company, which the trigger accepts only for a per_company Role.';

-- A new cycle must carry the Role's mode. The settings row is read for share, so a move to
-- role_personas, which holds that row for update, and a cycle insert cannot both pass: the one
-- that comes second waits and then sees the other.
create function private.pin_autonomous_sourcing_cycle_persona_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_mode text;
begin
  if tg_op = 'UPDATE' then
    if new.persona_mode is distinct from old.persona_mode then
      raise exception using errcode = '55000',
        message = 'An autonomous sourcing cycle keeps the persona mode it opened in.';
    end if;
    return new;
  end if;
  select setting_row.persona_mode into role_mode
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = new.role_id
  for share;
  if new.persona_mode is distinct from coalesce(role_mode, 'per_company') then
    raise exception using errcode = '55000',
      message = 'An autonomous sourcing cycle opens in the persona mode of its Role.';
  end if;
  return new;
end
$function$;

create trigger autonomous_sourcing_cycles_persona_mode_pin
  before insert or update of persona_mode on app.autonomous_sourcing_cycles
  for each row execute function private.pin_autonomous_sourcing_cycle_persona_mode();

-- ---------------------------------------------------------------------------
-- 3. The policy columns
-- ---------------------------------------------------------------------------

-- Every stored version reads the defaults, and so does a change row that lacks a key: the mirror
-- trigger fills it from the seeded version. One check holds the integer columns to the operator
-- limits; the date and the switch have no range.
alter table app.autonomous_sourcing_policy_versions
  add column personas_per_role_max smallint not null default 15,
  add column persona_source_companies_max smallint not null default 12,
  add column persona_company_pool smallint not null default 40,
  add column searches_per_cycle_max smallint not null default 40,
  add column profiles_per_search smallint not null default 50,
  add column market_searches_per_persona smallint not null default 1,
  add column market_spend_share_max_percent smallint not null default 25,
  add column search_min_new_percent smallint not null default 10,
  add column search_cooldown_days smallint not null default 30,
  add column judged_per_cycle_max smallint not null default 200,
  add column persona_retire_min_decisions smallint not null default 15,
  add column persona_retire_max_approval_percent smallint not null default 5,
  add column unverifiable_must_have_percent smallint not null default 70,
  add column unverifiable_must_have_min_judged smallint not null default 30,
  add column review_undo_hours smallint not null default 24,
  add column learning_outcome_weight_percent smallint not null default 50,
  add column autostart_roles_created_from date,
  add column move_read_enabled boolean not null default true,
  add constraint autonomous_sourcing_policy_versions_role_personas_check check (
    personas_per_role_max between 1 and 30 and
    persona_source_companies_max between 1 and 50 and
    persona_company_pool between 1 and 200 and
    searches_per_cycle_max between 1 and 200 and
    profiles_per_search between 1 and 100 and
    market_searches_per_persona between 0 and 5 and
    market_spend_share_max_percent between 0 and 100 and
    search_min_new_percent between 0 and 100 and
    search_cooldown_days between 1 and 365 and
    judged_per_cycle_max between 1 and 1000 and
    persona_retire_min_decisions between 1 and 1000 and
    persona_retire_max_approval_percent between 0 and 100 and
    unverifiable_must_have_percent between 1 and 100 and
    unverifiable_must_have_min_judged between 1 and 1000 and
    review_undo_hours between 1 and 168 and
    learning_outcome_weight_percent between 0 and 100);

comment on column app.autonomous_sourcing_policy_versions.personas_per_role_max is
  'PRO-780. The most personas one Role holds at once in the role_personas persona mode. Default 15, from 1 to 30. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.persona_source_companies_max is
  'PRO-780. The most companies one persona is drawn from in the role_personas persona mode. Default 12, from 1 to 50. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.persona_company_pool is
  'PRO-780. The size of the company pool the role_personas persona mode draws from for a Role. Default 40, from 1 to 200. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.searches_per_cycle_max is
  'PRO-780. The most searches one role_personas cycle may run. Default 40, from 1 to 200. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.profiles_per_search is
  'PRO-780. The most profiles one role_personas search keeps. A search keeps at most 100. Default 50, from 1 to 100. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.market_searches_per_persona is
  'PRO-780. The most market-signal searches one persona may have in a role_personas cycle. 0 means none. Default 1, from 0 to 5. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.market_spend_share_max_percent is
  'PRO-780. The share of the cap of a role_personas cycle, in whole percent, that market-signal searches may use. 0 means none. Default 25, from 0 to 100. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.search_min_new_percent is
  'PRO-780. The least share of the profiles of a search, in whole percent, that must be new to the Role for the search to count as productive. Default 10, from 0 to 100. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.search_cooldown_days is
  'PRO-780. The days a role_personas search waits before the same search may run again. Default 30, from 1 to 365. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.judged_per_cycle_max is
  'PRO-780. The most profiles one role_personas cycle judges. Default 200, from 1 to 1000. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.persona_retire_min_decisions is
  'PRO-780. The fewest Member decisions a persona needs before it can be retired for low approval. Default 15, from 1 to 1000. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.persona_retire_max_approval_percent is
  'PRO-780. A persona whose approved share of decisions, in whole percent, is below this may be retired once it has the minimum of decisions. Default 5, from 0 to 100. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.unverifiable_must_have_percent is
  'PRO-780. The share of the judgements of a must-have, in whole percent, that read cant_tell before the must-have counts as unverifiable from a profile. Default 70, from 1 to 100. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.unverifiable_must_have_min_judged is
  'PRO-780. The fewest judged profiles a must-have needs before it can count as unverifiable. Default 30, from 1 to 1000. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.review_undo_hours is
  'PRO-780. The hours a Member may undo a review decision. Takes effect at once. Default 24, from 1 to 168. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.learning_outcome_weight_percent is
  'PRO-780. How much the outcome of a decision weighs, in whole percent, beside the decision itself when learnings are written. 0 means none. Default 50, from 0 to 100. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.autostart_roles_created_from is
  'PRO-780. The day from which a Role created that day or later may start its sourcing by itself, as a calendar date. Null, the default, means automatic start is off for every Role. Read by the role_personas persona mode only; nothing reads it yet.';
comment on column app.autonomous_sourcing_policy_versions.move_read_enabled is
  'PRO-780. The switch of the willingness step that comes before a Role moves to the role_personas persona mode. Default true. Read by the role_personas persona mode only; nothing reads it yet.';

-- ---------------------------------------------------------------------------
-- 4. The limits and the problems of a settings document
-- ---------------------------------------------------------------------------

-- The whole current list with the eighteen new rows after it. kind is integer, rules, switch or
-- date; a switch and a date have no minimum or maximum.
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
    (37, 'low_approval_cycle_count', 'integer', 1, 10),
    (38, 'personas_per_role_max', 'integer', 1, 30),
    (39, 'persona_source_companies_max', 'integer', 1, 50),
    (40, 'persona_company_pool', 'integer', 1, 200),
    (41, 'searches_per_cycle_max', 'integer', 1, 200),
    (42, 'profiles_per_search', 'integer', 1, 100),
    (43, 'market_searches_per_persona', 'integer', 0, 5),
    (44, 'market_spend_share_max_percent', 'integer', 0, 100),
    (45, 'search_min_new_percent', 'integer', 0, 100),
    (46, 'search_cooldown_days', 'integer', 1, 365),
    (47, 'judged_per_cycle_max', 'integer', 1, 1000),
    (48, 'persona_retire_min_decisions', 'integer', 1, 1000),
    (49, 'persona_retire_max_approval_percent', 'integer', 0, 100),
    (50, 'unverifiable_must_have_percent', 'integer', 1, 100),
    (51, 'unverifiable_must_have_min_judged', 'integer', 1, 1000),
    (52, 'review_undo_hours', 'integer', 1, 168),
    (53, 'learning_outcome_weight_percent', 'integer', 0, 100),
    (54, 'autostart_roles_created_from', 'date', null, null),
    (55, 'move_read_enabled', 'switch', null, null)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

-- The whole current body with a switch branch (a JSON boolean) and a date branch (JSON null, or a
-- string of the form YYYY-MM-DD that names a real day). Same signature and result shape, and only
-- wider than before, so every stored change row stays valid.
create or replace function private.autonomous_sourcing_policy_setting_problems(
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
  date_text text;
  date_is_real boolean;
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
    if limit_row.kind = 'switch' then
      if pg_catalog.jsonb_typeof(entry_value) <> 'boolean' then
        return query select limit_row.setting_key, 'not_a_boolean'::text,
          null::numeric, null::numeric;
      end if;
      continue;
    end if;
    if limit_row.kind = 'date' then
      if pg_catalog.jsonb_typeof(entry_value) <> 'null' then
        date_text := case when pg_catalog.jsonb_typeof(entry_value) = 'string'
          then entry_value #>> '{}' end;
        date_is_real := false;
        if date_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          begin
            perform pg_catalog.make_date(
              pg_catalog.substr(date_text, 1, 4)::integer,
              pg_catalog.substr(date_text, 6, 2)::integer,
              pg_catalog.substr(date_text, 9, 2)::integer);
            date_is_real := true;
          exception when datetime_field_overflow then
            date_is_real := false;
          end;
        end if;
        if not date_is_real then
          return query select limit_row.setting_key, 'not_a_date'::text,
            null::numeric, null::numeric;
        end if;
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

-- ---------------------------------------------------------------------------
-- 5. The sweep skips role_personas Roles
-- ---------------------------------------------------------------------------

-- The whole body with one more condition. The visit is what opens a per-company cycle, so a Role
-- in the other mode is not listed at all.
create or replace function private.list_autonomous_sourcing_roles_to_advance(p_limit integer)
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
    and setting_row.persona_mode = 'per_company'
  order by setting_row.role_id
  limit least(p_limit, 500);
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Move a Role to role_personas
-- ---------------------------------------------------------------------------

-- Locks, in order: the actor's Member row for share, the Company for share, the Role for no key
-- update, the Role Brain and the Company Brain for share, then the settings row for update. A
-- repeat of a finished request answers before any check of the Role as it is now. A Role already
-- in role_personas answers unchanged, whatever lock version was sent. A Role with no settings row
-- gets one, switched off, expected at lock version 0. Closed outcomes: moved, unchanged, replayed,
-- actor_forbidden, invalid_request, role_not_found, cycle_active, target_list_build_active,
-- state_conflict, idempotency_conflict. It leaves the switch and any pause as they are and writes
-- no outbox row.
create function private.move_autonomous_sourcing_to_role_personas(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  persona_mode text,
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
  moved_time timestamptz := pg_catalog.transaction_timestamp();
  current_mode text;
  current_lock bigint;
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

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::text, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  perform 1 from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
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
  current_mode := coalesce(settings_record.persona_mode, 'per_company');
  current_lock := coalesce(settings_record.lock_version, 0);

  request_scope := 'autonomous_sourcing.persona_mode:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'move_autonomous_sourcing_to_role_personas',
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
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_settings'
      or idempotency_record.resource_id is distinct from p_role_id then
      return query select 'idempotency_conflict'::text, current_mode, current_lock, false;
      return;
    end if;
    return query select 'replayed'::text,
      idempotency_record.response_json ->> 'personaMode',
      (idempotency_record.response_json ->> 'lockVersion')::bigint, true;
    return;
  end if;

  if current_mode = 'role_personas' then
    return query select 'unchanged'::text, current_mode, current_lock, false;
    return;
  end if;
  if current_lock <> p_expected_lock_version then
    return query select 'state_conflict'::text, current_mode, current_lock, false;
    return;
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
      and cycle_row.status not in ('completed', 'failed')
  ) then
    return query select 'cycle_active'::text, current_mode, current_lock, false;
    return;
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.role_id = p_role_id
      and build_row.status in ('queued', 'researching', 'confirming')
  ) then
    return query select 'target_list_build_active'::text, current_mode, current_lock, false;
    return;
  end if;

  if settings_record.role_id is null then
    insert into app.autonomous_sourcing_settings (
      role_id, enabled, enabled_changed_by_member_id, enabled_changed_at, persona_mode,
      lock_version, created_at, updated_at
    ) values (
      p_role_id, false, p_actor_member_id, moved_time, 'role_personas', 1,
      moved_time, moved_time
    );
    next_lock := 1;
  else
    update app.autonomous_sourcing_settings as setting_row set
      persona_mode = 'role_personas',
      lock_version = setting_row.lock_version + 1,
      updated_at = moved_time
    where setting_row.role_id = p_role_id
    returning setting_row.lock_version into next_lock;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.persona_mode_moved', 'role', p_role_id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'personaMode', current_mode,
      'lockVersion', current_lock),
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'personaMode', 'role_personas',
      'lockVersion', next_lock),
    moved_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_settings', p_role_id,
    pg_catalog.jsonb_build_object(
      'personaMode', 'role_personas',
      'lockVersion', next_lock),
    moved_time, moved_time, moved_time + interval '24 hours');

  return query select 'moved'::text, 'role_personas'::text, next_lock, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Read the persona mode of Roles
-- ---------------------------------------------------------------------------

-- Read as its own door because the doors that load a Role or the home list return a fixed set of
-- keys that a deployed web checks exactly. Takes no lock and writes nothing.
create function private.load_autonomous_sourcing_persona_modes(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_ids uuid[]
)
returns table (outcome text, modes_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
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
  if p_role_ids is null or pg_catalog.cardinality(p_role_ids) > 500
    or exists (
      select 1 from pg_catalog.unnest(p_role_ids) as listed (role_id)
      where listed.role_id is null)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'roleId', role_row.id,
        'personaMode', coalesce(setting_row.persona_mode, 'per_company'))
      order by role_row.id)
    from app.roles as role_row
    left join app.autonomous_sourcing_settings as setting_row
      on setting_row.role_id = role_row.id
    where role_row.id = any (p_role_ids)), '[]'::jsonb);
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.guard_autonomous_sourcing_persona_mode() is
  'PRO-780. Before-update trigger of app.autonomous_sourcing_settings.persona_mode: raises 55000 unless the mode is unchanged or moves from per_company to role_personas, so no door and no statement can move a Role back. Trigger function, granted to no runtime.';
comment on function private.pin_autonomous_sourcing_cycle_persona_mode() is
  'PRO-780. Trigger of app.autonomous_sourcing_cycles.persona_mode. At insert it reads the Role''s settings row for share (per_company when there is none) and raises 55000 when the new cycle''s mode differs, so a door that does not name the column cannot open a cycle for a role_personas Role. On update it raises 55000 when the mode changes. Trigger function, granted to no runtime.';
comment on function private.autonomous_sourcing_policy_limits() is
  'PRO-659. The inclusive limits of every setting an operator may change, in the column order of app.autonomous_sourcing_policy_versions: the setting, its kind (integer, rules, switch or date) and its minimum and maximum, null for the rules document, the switch and the date. The domain''s autonomousSourcingPolicySettings holds the same table. The table check of app.autonomous_sourcing_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written (and the version rows they mirror), or an older backup would no longer restore. Widening a limit is safe. learning_examples_max stops at 10 because the active learning prompt''s output schema accepts no more examples. learning_lines_max keeps 50: it caps a Role''s whole list, Members'' lines and the agent''s, and only the agent''s share of a run is held to 15 by the schema. PRO-780 added the switch and date kinds and eighteen settings. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_policy_setting_problems(jsonb, boolean) is
  'PRO-659. Every problem in a settings document: a missing setting (only when complete), an unknown one, a value that is not a whole number or is outside its limits, an invalid rules document, and the rules between two settings (the cycle cap above the monthly cap, the market backfill limit and the two market reserves above the market day''s cap, and the market group''s per-cycle number above its maximum unless that maximum is 0). Each problem names the setting, a code and the limits it was held to; a rule between two settings names the lower setting and gives the other''s value as the maximum. The domain''s checkAutonomousSourcingPolicySettings returns the same. PRO-780 added a switch that is not a JSON boolean (not_a_boolean) and a date that is neither null nor a YYYY-MM-DD string that names a real day (not_a_date). Helper, granted to no runtime.';
comment on function private.list_autonomous_sourcing_roles_to_advance(integer) is
  'PRO-649. Worker only. The switched-on Roles in id order, at most the smaller of the limit and 500, for the cron''s sweep; a paused Role is listed because the visit clears a pause. PRO-780: only Roles in the per_company persona mode are listed, so the sweep never opens a per-company cycle for a role_personas Role. Takes no lock and writes nothing. Raises 22023 for a missing or non-positive limit.';
comment on function private.move_autonomous_sourcing_to_role_personas(uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-780. Web only. Active-Member command that moves a Role from the per_company to the role_personas persona mode, once and for good: it takes Company share, Role no key update, Role Brain share, Company Brain share and the settings row for update, then refuses while a cycle is not completed or failed (cycle_active) or a target list build is queued, researching or confirming (target_list_build_active). A Role with no settings row gets one, switched off. It keeps the switch and any pause as they are, writes one autonomous_sourcing.persona_mode_moved audit row and a 24 hour idempotency record, and no outbox row. A repeat of a finished request returns replayed before any check of the Role as it is now; a Role already in role_personas returns unchanged. Closed outcomes: moved, unchanged, replayed, actor_forbidden, invalid_request, role_not_found, cycle_active, target_list_build_active, state_conflict, idempotency_conflict.';
comment on function private.load_autonomous_sourcing_persona_modes(uuid, uuid, uuid[]) is
  'PRO-780. Web only. Active-Member read of the persona mode of up to 500 Roles: one entry for each listed Role that exists, per_company for a Role with no settings row. Takes no lock and writes nothing. Outcomes: loaded, actor_forbidden, invalid_request (a null list, a null element or more than 500 ids).';

revoke all privileges on function
  private.guard_autonomous_sourcing_persona_mode(),
  private.pin_autonomous_sourcing_cycle_persona_mode(),
  private.move_autonomous_sourcing_to_role_personas(uuid, uuid, uuid, bigint, uuid, uuid),
  private.load_autonomous_sourcing_persona_modes(uuid, uuid, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.move_autonomous_sourcing_to_role_personas(uuid, uuid, uuid, bigint, uuid, uuid),
  private.load_autonomous_sourcing_persona_modes(uuid, uuid, uuid[])
to provena_web;

do $check$
declare
  function_signature text;
  role_name text;
  list_definition text;
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid in (
          'app.autonomous_sourcing_settings'::pg_catalog.regclass,
          'app.autonomous_sourcing_cycles'::pg_catalog.regclass)
        and attribute_row.attname = 'persona_mode'
        and not attribute_row.attisdropped) <> 2
    or exists (select 1 from app.autonomous_sourcing_settings as setting_row
      where setting_row.persona_mode <> 'per_company')
    or exists (select 1 from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.persona_mode <> 'per_company')
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conname in (
            'autonomous_sourcing_settings_persona_mode_check',
            'autonomous_sourcing_settings_pause_reason_check',
            'autonomous_sourcing_cycles_persona_mode_check',
            'autonomous_sourcing_cycles_trigger_check',
            'autonomous_sourcing_policy_versions_role_personas_check')
          and constraint_row.convalidated
          and pg_catalog.char_length(constraint_row.conname) <= 63) <> 5
    or (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
        where trigger_row.tgname in (
            'autonomous_sourcing_settings_persona_mode_one_way',
            'autonomous_sourcing_cycles_persona_mode_pin')
          and not trigger_row.tgisinternal
          and trigger_row.tgenabled = 'O') <> 2
  then
    raise exception 'The persona mode columns, checks or triggers are incomplete.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attnum > 0 and not attribute_row.attisdropped) <> 61
    or (select pg_catalog.count(*) from private.autonomous_sourcing_policy_limits()) <> 55
    or exists (
      select 1 from app.autonomous_sourcing_policy_versions as policy_row
      cross join lateral private.autonomous_sourcing_policy_setting_problems(
        private.autonomous_sourcing_policy_settings(policy_row), true) as problem_row)
    or exists (
      select 1 from app.autonomous_sourcing_policy_changes as change_row
      where not private.autonomous_sourcing_policy_settings_are_valid(change_row.settings_json))
    or not exists (
      select 1 from private.autonomous_sourcing_policy_limits() as limits
      where limits.ordinal = 54 and limits.setting_key = 'autostart_roles_created_from'
        and limits.kind = 'date' and limits.minimum is null and limits.maximum is null)
    or not exists (
      select 1 from private.autonomous_sourcing_policy_limits() as limits
      where limits.ordinal = 55 and limits.setting_key = 'move_read_enabled'
        and limits.kind = 'switch' and limits.minimum is null and limits.maximum is null)
  then
    raise exception 'The persona mode policy columns or limits are incomplete.';
  end if;
  list_definition := pg_catalog.pg_get_functiondef(
    'private.list_autonomous_sourcing_roles_to_advance(integer)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(list_definition, 'persona_mode = ''per_company''') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.pin_autonomous_sourcing_cycle_persona_mode()'::pg_catalog.regprocedure),
      'for share') = 0
  then
    raise exception 'The sweep list or the cycle pin lost its persona mode rule.';
  end if;
  foreach function_signature in array array[
    'private.guard_autonomous_sourcing_persona_mode()',
    'private.pin_autonomous_sourcing_cycle_persona_mode()',
    'private.move_autonomous_sourcing_to_role_personas(uuid,uuid,uuid,bigint,uuid,uuid)',
    'private.load_autonomous_sourcing_persona_modes(uuid,uuid,uuid[])'
  ] loop
    foreach role_name in array array[
      'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name,
        function_signature::pg_catalog.regprocedure, 'EXECUTE')
      then
        raise exception 'A role can execute % : %', function_signature, role_name;
      end if;
    end loop;
    if pg_catalog.has_function_privilege('provena_web',
      function_signature::pg_catalog.regprocedure, 'EXECUTE')
      is distinct from (function_signature like 'private.move_%'
        or function_signature like 'private.load_%')
    then
      raise exception 'The web runtime grant is wrong for %', function_signature;
    end if;
  end loop;
end
$check$;

-- Purely additive for a deployed worker: defaulted columns, widened checks, replaced helpers of
-- the same signature and shape, and two doors nothing but the new web calls. The new web reads
-- and moves the persona mode through them, so its minimum moves to this revision; a build before
-- it does not know the new policy keys and would read the policy panel as unavailable. The ledger
-- floor stays where it was, so a deployed worker keeps running.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129053016', '20261127081500', null);

reset search_path;
reset role;

commit;
