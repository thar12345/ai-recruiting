begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-750. The talent intelligence module's base: a versioned policy a Member can change, and a daily
-- spend ledger of its own with a cap of its own, separate from the market tracker's. Nothing deployed
-- calls these doors yet.
--
-- Policy: app.talent_intelligence_policy_changes is the append-only, exported record of each change, and
-- an after-insert constraint trigger writes the matching row of app.talent_intelligence_policy_versions
-- with the same id and version number. The version table is migration-recreated: a restore that loads
-- the change rows with constraint triggers on writes the versions again. The current policy is the
-- highest version number.
--
-- Ledger: app.talent_intelligence_spend_days holds one row per UTC day with the cap copied from the
-- policy when the row is created, and app.talent_intelligence_spend_reservations holds one row per
-- paid call, keyed by the caller's idempotency key for all time. Every door that changes a day locks
-- the day row first and the reservation second, so a reserve, a settle and a release of the same day
-- queue behind each other and never wait in a circle. Days are locked one at a time and a door that
-- visits several days takes them in date order.
--
-- Doors:
--   worker: private.reserve_talent_intelligence_spend, private.settle_talent_intelligence_spend,
--     private.release_stale_talent_intelligence_reservations
--   web (active Member): private.load_talent_intelligence_policy, private.save_talent_intelligence_policy,
--     private.load_talent_intelligence_spend

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
  then
    raise exception 'The talent intelligence prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is not null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_changes') is not null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_days') is not null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_reservations') is not null
  then
    raise exception 'A talent intelligence table already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers that the table checks read
-- ---------------------------------------------------------------------------

-- What a paid call may be reserved for. Later tickets replace this body to widen the list and add the
-- purpose to the domain's talentIntelligenceSpendPurposes in the same change, and
-- scripts/database/talent-intelligence-policy-catalogue.test.ts fails when the two differ. Never narrow
-- it: the reservation table's check reads it and a restore checks every stored row again.
create function private.talent_intelligence_spend_purpose_is_known(p_purpose text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    p_purpose in ('company_enrichment', 'role_study', 'profile_refresh'), false);
$function$;

-- The inclusive limits of every setting a Member may change, in the policy table's column order. The
-- domain's talentIntelligencePolicySettings holds the same table, and the catalogue test fails when they
-- differ or a limit lies outside the column's own check. A policy column that has no row here makes every
-- change refuse. The change table's check reads these limits and a restore checks every stored row
-- again, so narrowing a limit needs a migration that first handles the rows already written. Widening
-- one is safe.
create function private.talent_intelligence_policy_limits()
returns table (ordinal integer, setting_key text, kind text, minimum numeric, maximum numeric)
language sql
immutable
security definer
set search_path = ''
as $function$
  select limit_row.ordinal, limit_row.setting_key, limit_row.kind, limit_row.minimum, limit_row.maximum
  from (values
    (1, 'daily_cap_micro_usd', 'integer', 1000000, 500000000),
    (2, 'reservation_timeout_minutes', 'integer', 5, 1440)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Policy tables
-- ---------------------------------------------------------------------------

create table app.talent_intelligence_policy_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  version_number integer not null,
  origin text not null,
  created_by_member_id uuid,
  change_reason text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  daily_cap_micro_usd bigint not null default 50000000,
  reservation_timeout_minutes smallint not null default 30,
  constraint talent_intelligence_policy_versions_pkey primary key (id),
  constraint talent_intelligence_policy_versions_version_key unique (version_number),
  constraint talent_intelligence_policy_versions_creator_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint talent_intelligence_policy_versions_version_check check (version_number > 0),
  constraint talent_intelligence_policy_versions_origin_check check (
    origin in ('migration', 'member')),
  constraint talent_intelligence_policy_versions_author_check check (
    (origin = 'migration') = (created_by_member_id is null)
    and (origin = 'migration') = (change_reason is null)),
  constraint talent_intelligence_policy_versions_reason_check check (
    change_reason is null
    or (pg_catalog.btrim(change_reason) = change_reason and change_reason <> ''
      and pg_catalog.char_length(change_reason) <= 1000)),
  constraint talent_intelligence_policy_versions_daily_cap_check check (
    daily_cap_micro_usd between 1 and 1000000000),
  constraint talent_intelligence_policy_versions_timeout_check check (
    reservation_timeout_minutes between 1 and 10080)
);

comment on table app.talent_intelligence_policy_versions is
  'PRO-750. The talent intelligence module''s tuning numbers, one immutable row per version. The current policy is the row with the highest version_number (private.current_talent_intelligence_policy). Version 1 is seeded by the migration with a fixed id, and every later row is written by the after-insert trigger of app.talent_intelligence_policy_changes, so the table is migration-recreated and not exported. Later tickets add one defaulted column for each number they use. No personal data, except change_reason, which is free text a Member typed.';
comment on column app.talent_intelligence_policy_versions.origin is
  'migration for the seeded version, member for a version a Member saved later.';
comment on column app.talent_intelligence_policy_versions.created_by_member_id is
  'The Member who saved the version. Null for the migration seed.';
comment on column app.talent_intelligence_policy_versions.change_reason is
  'Why the Member saved the version: one trimmed text of 1 to 1000 characters. Null for the migration seed.';
comment on column app.talent_intelligence_policy_versions.daily_cap_micro_usd is
  'The most the module may spend in one UTC day, in millionths of a US dollar. 50000000 is $50. Copied onto a day''s row when the day''s first reservation creates it, so a change applies from the next UTC day. Separate from the market tracker''s cap.';
comment on column app.talent_intelligence_policy_versions.reservation_timeout_minutes is
  'How long a reservation stays held without a settle before it may be released. Read when a reservation is admitted and fixed on that reservation as release_after.';

insert into app.talent_intelligence_policy_versions (id, version_number, origin)
values ('7a1e0000-0000-4000-8000-000000000001', 1, 'migration');

create trigger talent_intelligence_policy_versions_immutable
  before update or delete on app.talent_intelligence_policy_versions
  for each row execute function private.reject_immutable_product_row();

-- A version's settings keyed by column name: every column but the six that say which version it is, who
-- made it, why and when. A column a later migration adds is included without a change here, and then has
-- to be bounded before any change is accepted.
create function private.talent_intelligence_policy_settings(
  p_policy app.talent_intelligence_policy_versions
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
-- whole number written as one, or outside its limits. The domain's
-- checkTalentIntelligencePolicySettings returns the same codes and numbers. A number such as 5.0 is
-- not a whole number here: the version row is filled from the text of the number.
create function private.talent_intelligence_policy_setting_problems(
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
  entry_key text;
  entry_value jsonb;
  entry_number numeric;
begin
  if p_settings is null or pg_catalog.jsonb_typeof(p_settings) <> 'object' then
    return query select 'settings'::text, 'unknown_setting'::text, null::numeric, null::numeric;
    return;
  end if;

  for limit_row in
    select limits.ordinal, limits.setting_key, limits.kind, limits.minimum, limits.maximum
    from private.talent_intelligence_policy_limits() as limits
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
    end if;
  end loop;

  for entry_key in
    select pair_key.key from pg_catalog.jsonb_object_keys(p_settings) as pair_key (key)
    where not exists (
      select 1 from private.talent_intelligence_policy_limits() as limits
      where limits.setting_key = pair_key.key)
    order by pair_key.key collate "C"
  loop
    return query select entry_key, 'unknown_setting'::text, null::numeric, null::numeric;
  end loop;
end
$function$;

-- The table's own check: every setting the document names is known and inside its limits. A setting a
-- later migration adds may be absent from an older snapshot, so a missing one is not a problem here.
-- Restoring an older change row must not fail because a column was added after it was written.
create function private.talent_intelligence_policy_settings_are_valid(p_settings jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select p_settings is not null
    and pg_catalog.jsonb_typeof(p_settings) = 'object'
    and not exists (
      select 1 from private.talent_intelligence_policy_setting_problems(p_settings, false));
$function$;

create table app.talent_intelligence_policy_changes (
  id uuid not null default pg_catalog.gen_random_uuid(),
  version_number integer not null,
  base_version_number integer not null,
  settings_json jsonb not null,
  changed_keys text[] not null,
  change_reason text not null,
  actor_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint talent_intelligence_policy_changes_pkey primary key (id),
  constraint talent_intelligence_policy_changes_version_key unique (version_number),
  constraint talent_intelligence_policy_changes_actor_fkey
    foreign key (actor_member_id) references app.members (id) on delete restrict,
  constraint talent_intelligence_policy_changes_version_check check (version_number > 1),
  constraint talent_intelligence_policy_changes_base_check check (
    base_version_number = version_number - 1),
  constraint talent_intelligence_policy_changes_settings_check check (
    private.talent_intelligence_policy_settings_are_valid(settings_json)),
  constraint talent_intelligence_policy_changes_keys_check check (
    pg_catalog.cardinality(changed_keys) >= 1 and settings_json ?& changed_keys),
  constraint talent_intelligence_policy_changes_reason_check check (
    pg_catalog.btrim(change_reason) = change_reason and change_reason <> ''
    and pg_catalog.char_length(change_reason) <= 1000)
);

comment on table app.talent_intelligence_policy_changes is
  'PRO-750. One row for each time a Member saved new talent intelligence settings, exported with a backup. settings_json is the complete snapshot, keyed by column name, and changed_keys are the keys that differ from the version before. The id, the version number and the settings are also the row of app.talent_intelligence_policy_versions that an after-insert trigger writes, so a reservation day can pin the version and a restore that loads these rows makes the trigger write the versions again. Written only by private.save_talent_intelligence_policy and append-only. change_reason is free text a Member typed. Holds no other personal data.';
comment on column app.talent_intelligence_policy_changes.id is
  'Also the id of the policy version this change writes, so every foreign key to a version finds it.';
comment on column app.talent_intelligence_policy_changes.version_number is
  'The policy version this change makes. Version 1 is the migration seed, so the first change is 2.';
comment on column app.talent_intelligence_policy_changes.base_version_number is
  'The version this change started from: always the version number before.';
comment on column app.talent_intelligence_policy_changes.settings_json is
  'The complete settings of the new version, keyed by column name and inside every limit of private.talent_intelligence_policy_limits. A column a later migration adds takes its default in the version row when it is absent here.';
comment on column app.talent_intelligence_policy_changes.changed_keys is
  'The settings that differ from the version before, in the order the settings are listed.';
comment on column app.talent_intelligence_policy_changes.change_reason is
  'Why the Member made the change: one trimmed text of 1 to 1000 characters.';
comment on column app.talent_intelligence_policy_changes.actor_member_id is
  'The Member who answers for the change.';

create trigger talent_intelligence_policy_changes_immutable
  before update or delete on app.talent_intelligence_policy_changes
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 3. Ledger tables
-- ---------------------------------------------------------------------------

create table app.talent_intelligence_spend_days (
  id uuid not null default pg_catalog.gen_random_uuid(),
  spend_date date not null,
  policy_version_id uuid not null,
  daily_cap_micro_usd bigint not null,
  held_micro_usd bigint not null default 0,
  spent_micro_usd bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint talent_intelligence_spend_days_pkey primary key (id),
  constraint talent_intelligence_spend_days_date_key unique (spend_date),
  constraint talent_intelligence_spend_days_policy_fkey
    foreign key (policy_version_id)
    references app.talent_intelligence_policy_versions (id) on delete restrict,
  constraint talent_intelligence_spend_days_cap_check check (daily_cap_micro_usd > 0),
  constraint talent_intelligence_spend_days_amounts_check check (
    held_micro_usd >= 0 and spent_micro_usd >= 0),
  constraint talent_intelligence_spend_days_lock_version_check check (lock_version >= 0)
);

comment on table app.talent_intelligence_spend_days is
  'PRO-750. One row per UTC day of talent intelligence spend. daily_cap_micro_usd is copied from the policy when the row is created and never changes. held_micro_usd is the sum of the day''s reservations still held and spent_micro_usd the sum of their settled costs, late ones included, kept by the spend doors, which lock this row first. Separate from app.market_refresh_runs. No personal data.';
comment on column app.talent_intelligence_spend_days.spend_date is
  'The UTC day. A reservation belongs to the day of the instant it was admitted, so a settle after midnight updates the earlier day.';
comment on column app.talent_intelligence_spend_days.policy_version_id is
  'The policy version in force when the day''s row was created: the one its cap was copied from.';
comment on column app.talent_intelligence_spend_days.spent_micro_usd is
  'Money already spent. A late settlement of a released reservation can take it over the cap, because it records a cost that was incurred.';

create table app.talent_intelligence_spend_reservations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  spend_day_id uuid not null,
  purpose text not null,
  idempotency_key text not null,
  reserved_micro_usd bigint not null,
  status text not null default 'reserved',
  settled_micro_usd bigint,
  cost_reported boolean,
  reserved_at timestamptz not null default pg_catalog.transaction_timestamp(),
  release_after timestamptz not null,
  settled_at timestamptz,
  released_at timestamptz,
  constraint talent_intelligence_spend_reservations_pkey primary key (id),
  constraint talent_intelligence_spend_reservations_key_key unique (idempotency_key),
  constraint talent_intelligence_spend_reservations_day_fkey
    foreign key (spend_day_id) references app.talent_intelligence_spend_days (id)
    on delete restrict,
  constraint talent_intelligence_spend_reservations_purpose_check check (
    private.talent_intelligence_spend_purpose_is_known(purpose)),
  constraint talent_intelligence_spend_reservations_key_check check (
    pg_catalog.char_length(idempotency_key) between 1 and 200),
  constraint talent_intelligence_spend_reservations_reserved_check check (
    reserved_micro_usd between 1 and 1000000000),
  constraint talent_intelligence_spend_reservations_status_check check (
    status in ('reserved', 'settled', 'not_sent', 'released')),
  constraint talent_intelligence_spend_reservations_cost_check check (
    settled_micro_usd is null or settled_micro_usd between 0 and 1000000000),
  constraint talent_intelligence_spend_reservations_release_check check (
    release_after > reserved_at),
  constraint talent_intelligence_spend_reservations_settlement_check check (
    (status = 'reserved' and settled_at is null and released_at is null
      and settled_micro_usd is null and cost_reported is null)
    or (status = 'released' and settled_at is null and released_at is not null
      and settled_micro_usd is null and cost_reported is null)
    or (status = 'settled' and settled_at is not null
      and settled_micro_usd is not null and cost_reported is not null)
    or (status = 'not_sent' and settled_at is not null and released_at is null
      and settled_micro_usd = 0 and cost_reported is not null))
);

comment on table app.talent_intelligence_spend_reservations is
  'PRO-750. One row per paid talent intelligence call, written by private.reserve_talent_intelligence_spend before the call is made and ended by private.settle_talent_intelligence_spend, or released when it is not settled in time. It holds the caller''s reserve against its day''s row while reserved. idempotency_key is the caller''s own key and is unique for all time, so a retry of the same call finds its reservation instead of holding the amount twice, and a settled or released key is never admitted again. No personal data.';
comment on column app.talent_intelligence_spend_reservations.purpose is
  'What the call is for, from the closed list of private.talent_intelligence_spend_purpose_is_known.';
comment on column app.talent_intelligence_spend_reservations.reserved_micro_usd is
  'The amount held, in millionths of a US dollar, chosen by the caller. The ledger does not price calls.';
comment on column app.talent_intelligence_spend_reservations.status is
  'reserved while held; settled once the cost is recorded, also when it arrives after a release; not_sent when the call was never made; released when the hold timed out unsettled.';
comment on column app.talent_intelligence_spend_reservations.settled_micro_usd is
  'The call''s cost once settled: what the provider reported, or the caller''s estimate when cost_reported is false. It may exceed the reserve. 0 for a call that was never sent. Null while reserved or released.';
comment on column app.talent_intelligence_spend_reservations.cost_reported is
  'Whether the provider reported settled_micro_usd. False when a caller settled an estimate after a crash. Null while reserved or released.';
comment on column app.talent_intelligence_spend_reservations.release_after is
  'When the hold may be released: the admission time plus the policy''s reservation timeout, fixed at admission.';
comment on column app.talent_intelligence_spend_reservations.released_at is
  'When the hold was released unsettled. Also set on a settled row whose settle arrived after the release, which marks the settle as late.';

create index talent_intelligence_spend_reservations_day_idx
  on app.talent_intelligence_spend_reservations (spend_day_id, status);
create index talent_intelligence_spend_reservations_release_idx
  on app.talent_intelligence_spend_reservations (status, release_after);

-- ---------------------------------------------------------------------------
-- 4. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'talent_intelligence_policy_changes', 'talent_intelligence_policy_versions',
    'talent_intelligence_spend_days', 'talent_intelligence_spend_reservations'
  ] loop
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
-- 5. The mirror and the current policy
-- ---------------------------------------------------------------------------

-- Writes the version row of a change row, with the same id, number and settings. The seeded version is
-- the base of the row, so a setting the snapshot lacks takes the default a later migration gave every
-- existing row. There is no on conflict: a version number or id that is already taken fails loudly,
-- which stops a restore rather than hiding a second history.
create function private.materialize_talent_intelligence_policy_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  seed_row app.talent_intelligence_policy_versions%rowtype;
begin
  select policy_row.* into seed_row
  from app.talent_intelligence_policy_versions as policy_row
  where policy_row.id = '7a1e0000-0000-4000-8000-000000000001'::uuid
    and policy_row.version_number = 1;
  if seed_row.id is null then
    raise exception using errcode = '55000',
      message = 'The seeded talent intelligence policy version is missing.';
  end if;
  insert into app.talent_intelligence_policy_versions
  select version_row.*
  from pg_catalog.jsonb_populate_record(
    seed_row,
    new.settings_json || pg_catalog.jsonb_build_object(
      'id', new.id,
      'version_number', new.version_number,
      'origin', 'member',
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
create constraint trigger talent_intelligence_policy_changes_materialize
  after insert on app.talent_intelligence_policy_changes
  for each row execute function private.materialize_talent_intelligence_policy_change();

-- A version that says a Member made it must come from a change row, because only the change table is
-- exported: a version written any other way would be lost by a restore and the current policy would
-- quietly fall back. The mirror trigger above is the one writer, and it runs after the change row is
-- inserted, so the row is visible to this guard, also while a restore loads change rows. A row with no
-- creator is left to the table's own check, which names the missing Member.
create function private.guard_talent_intelligence_policy_version_origin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.origin = 'member' and new.created_by_member_id is not null
    and not exists (
      select 1 from app.talent_intelligence_policy_changes as change_row
      where change_row.id = new.id and change_row.version_number = new.version_number)
  then
    raise exception using errcode = '55000',
      message = 'A Member policy version needs its change row.';
  end if;
  return new;
end
$function$;

create constraint trigger talent_intelligence_policy_versions_member_guard
  after insert on app.talent_intelligence_policy_versions
  for each row execute function private.guard_talent_intelligence_policy_version_origin();

-- The policy version in force: the highest version number. Refuses to answer when there is none, and
-- when a change row has a higher version than every version row: the mirror did not run, and answering
-- with the older version would quietly undo a Member's change.
create function private.current_talent_intelligence_policy()
returns app.talent_intelligence_policy_versions
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.talent_intelligence_policy_versions%rowtype;
begin
  select policy_row.* into policy_record
  from app.talent_intelligence_policy_versions as policy_row
  order by policy_row.version_number desc
  limit 1;
  if policy_record.id is null then
    raise exception using errcode = '55000',
      message = 'The talent intelligence policy has no version.';
  end if;
  if exists (
    select 1 from app.talent_intelligence_policy_changes as change_row
    where change_row.version_number > policy_record.version_number
  ) then
    raise exception using errcode = '55000',
      message = 'A talent intelligence policy change has no version row.';
  end if;
  return policy_record;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Ledger helpers
-- ---------------------------------------------------------------------------

-- The row of a UTC day, created from the current policy when the day has none, and returned locked.
-- The insert waits on a concurrent insert of the same day and then does nothing, and the select that
-- follows takes the lock that serializes the day's reserve, settle and release calls.
create function private.ensure_talent_intelligence_spend_day(p_spend_date date)
returns app.talent_intelligence_spend_days
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  policy_record app.talent_intelligence_policy_versions%rowtype;
  day_record app.talent_intelligence_spend_days%rowtype;
begin
  policy_record := private.current_talent_intelligence_policy();
  insert into app.talent_intelligence_spend_days (
    spend_date, policy_version_id, daily_cap_micro_usd
  ) values (
    p_spend_date, policy_record.id, policy_record.daily_cap_micro_usd
  )
  on conflict (spend_date) do nothing;
  select day_row.* into day_record
  from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date = p_spend_date
  for update;
  return day_record;
end
$function$;

-- Releases up to p_limit of one day's reservations that are still reserved and past release_after,
-- oldest first, and gives their amounts back to the day. The caller already holds the day's lock, so
-- no reserve or settle of the day runs meanwhile. Returns how many were released.
create function private.release_stale_talent_intelligence_day(
  p_spend_day_id uuid,
  p_limit integer
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  released_total integer;
  released_amount bigint;
begin
  with stale as (
    select reservation_row.id
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.spend_day_id = p_spend_day_id
      and reservation_row.status = 'reserved'
      and reservation_row.release_after <= now_ts
    order by reservation_row.release_after, reservation_row.id
    limit p_limit
    for update
  ), released as (
    update app.talent_intelligence_spend_reservations as reservation_row set
      status = 'released',
      released_at = now_ts
    from stale
    where reservation_row.id = stale.id
    returning reservation_row.reserved_micro_usd
  )
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(released.reserved_micro_usd), 0)::bigint
  into released_total, released_amount
  from released;
  if released_total > 0 then
    update app.talent_intelligence_spend_days as day_row set
      held_micro_usd = day_row.held_micro_usd - released_amount,
      lock_version = day_row.lock_version + 1,
      updated_at = now_ts
    where day_row.id = p_spend_day_id;
  end if;
  return released_total;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Worker doors: reserve room under the day's cap, settle the call, release what timed out
-- ---------------------------------------------------------------------------

-- Admits a request for the amount the caller names, or answers cap_reached and writes nothing. The
-- caller's key is unique for all time: a key that already holds a reservation is answered from that
-- reservation and never admitted again once it was settled or released. Hitting the cap exactly is
-- admitted. The day row lock is the only lock taken before the insert, and the key is read again
-- under it, so two requests for the last dollar serialize (the second sees the first's hold and
-- answers cap_reached) and two requests with one key insert one row. Under the lock, today's stale
-- reservations are released first, so a crashed worker's hold does not keep a request out. A day with
-- no row yet is created by the first request, whatever its outcome, with the current policy's cap.
-- A replay of a key still reserved past its release time releases that day's stale holds first and then
-- answers released, so a call that outlived its hold is never admitted again.
-- Outcomes: admitted, cap_reached, already_settled, released, idempotency_conflict, invalid_request.
-- was_replayed is true when the answer comes from a stored reservation, and false for the first
-- admission and for cap_reached, idempotency_conflict and invalid_request.
create function private.reserve_talent_intelligence_spend(
  p_idempotency_key text,
  p_purpose text,
  p_amount_micro_usd bigint
)
returns table (
  outcome text,
  reservation_id uuid,
  reserved_micro_usd bigint,
  remaining_micro_usd bigint,
  release_after timestamptz,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  today date := pg_catalog.date(pg_catalog.timezone('UTC', now_ts));
  day_record app.talent_intelligence_spend_days%rowtype;
  reservation_record app.talent_intelligence_spend_reservations%rowtype;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  new_id uuid;
  new_release_after timestamptz;
  admitted_now boolean := false;
begin
  if p_idempotency_key is null
    or pg_catalog.char_length(p_idempotency_key) not between 1 and 200
    or p_purpose is null
    or not private.talent_intelligence_spend_purpose_is_known(p_purpose)
    or p_amount_micro_usd is null
    or p_amount_micro_usd not between 1 and 1000000000
  then
    return query select 'invalid_request'::text, null::uuid, null::bigint, null::bigint,
      null::timestamptz, false;
    return;
  end if;

  select reservation_row.* into reservation_record
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key = p_idempotency_key;

  if reservation_record.id is null then
    day_record := private.ensure_talent_intelligence_spend_day(today);
    select reservation_row.* into reservation_record
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.idempotency_key = p_idempotency_key;
  end if;

  -- A key whose reservation is still reserved may have outlived its release time without any reserve or
  -- sweep releasing it yet. Answering admitted would let a slow or crashed caller make the paid call a
  -- second time, so the day is locked, its stale holds are released, and the row is read again. Only a
  -- key of the day this call already locked, or of no day lock yet, is released here: taking an earlier
  -- day's lock while holding a later one would invert the date order the release door takes them in.
  if reservation_record.id is not null and reservation_record.status = 'reserved'
    and (day_record.id is null or day_record.id = reservation_record.spend_day_id)
  then
    perform 1 from app.talent_intelligence_spend_days as day_row
    where day_row.id = reservation_record.spend_day_id
    for update;
    perform private.release_stale_talent_intelligence_day(
      reservation_record.spend_day_id, 1000);
    select reservation_row.* into reservation_record
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.idempotency_key = p_idempotency_key;
  end if;

  if reservation_record.id is null then
    perform private.release_stale_talent_intelligence_day(day_record.id, 1000);
    select day_row.* into day_record
    from app.talent_intelligence_spend_days as day_row
    where day_row.id = day_record.id;

    if day_record.spent_micro_usd + day_record.held_micro_usd + p_amount_micro_usd
      > day_record.daily_cap_micro_usd
    then
      return query select 'cap_reached'::text, null::uuid, null::bigint,
        greatest(day_record.daily_cap_micro_usd - day_record.spent_micro_usd
          - day_record.held_micro_usd, 0::bigint),
        null::timestamptz, false;
      return;
    end if;

    policy_record := private.current_talent_intelligence_policy();
    new_release_after := now_ts
      + policy_record.reservation_timeout_minutes::integer * interval '1 minute';
    begin
      insert into app.talent_intelligence_spend_reservations (
        spend_day_id, purpose, idempotency_key, reserved_micro_usd, reserved_at, release_after
      ) values (
        day_record.id, p_purpose, p_idempotency_key, p_amount_micro_usd, now_ts,
        new_release_after
      ) returning id into new_id;
      update app.talent_intelligence_spend_days as day_row set
        held_micro_usd = day_row.held_micro_usd + p_amount_micro_usd,
        lock_version = day_row.lock_version + 1,
        updated_at = now_ts
      where day_row.id = day_record.id;
      admitted_now := true;
    exception when unique_violation then
      select reservation_row.* into reservation_record
      from app.talent_intelligence_spend_reservations as reservation_row
      where reservation_row.idempotency_key = p_idempotency_key;
      if reservation_record.id is null then
        raise exception using errcode = '55000',
          message = 'A talent intelligence reservation key conflicted without a row.';
      end if;
    end;

    if admitted_now then
      return query select 'admitted'::text, new_id, p_amount_micro_usd,
        day_record.daily_cap_micro_usd - day_record.spent_micro_usd
          - day_record.held_micro_usd - p_amount_micro_usd,
        new_release_after, false;
      return;
    end if;
  end if;

  if reservation_record.purpose is distinct from p_purpose
    or reservation_record.reserved_micro_usd is distinct from p_amount_micro_usd
  then
    return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::bigint,
      null::timestamptz, false;
    return;
  end if;
  select day_row.* into day_record
  from app.talent_intelligence_spend_days as day_row
  where day_row.id = reservation_record.spend_day_id;
  return query select
    case reservation_record.status
      when 'reserved' then
        case when reservation_record.release_after <= now_ts then 'released' else 'admitted' end
      when 'released' then 'released'
      else 'already_settled'
    end,
    reservation_record.id, reservation_record.reserved_micro_usd,
    greatest(day_record.daily_cap_micro_usd - day_record.spent_micro_usd
      - day_record.held_micro_usd, 0::bigint),
    reservation_record.release_after, true;
end
$function$;

-- Ends a reservation: settled swaps the held amount for the cost, which may be higher than the reserve
-- and is what the provider reported, or the caller's estimate when cost_reported is false after a
-- crash; not_sent gives the held amount back and costs nothing. The day row is locked before the
-- reservation, the order reserve takes, so the two cannot wait on each other, and a reserve waiting
-- behind a settle sees the headroom it freed. A settle that arrives after the hold was released still
-- charges the cost to the day, as late_settled, and leaves the held amount alone because the release
-- already freed it. A reservation that is already settled or not sent answers unchanged, and so does a
-- not_sent for a released one. It belongs to the day it was admitted on, whatever day it is now.
-- Outcomes: settled, not_sent, late_settled, unchanged, not_found, invalid_request.
create function private.settle_talent_intelligence_spend(
  p_reservation_id uuid,
  p_outcome text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  reservation_day_id uuid;
  reservation_record app.talent_intelligence_spend_reservations%rowtype;
begin
  if p_reservation_id is null
    or p_outcome is null
    or p_outcome not in ('settled', 'not_sent')
    or p_cost_micro_usd is null
    or p_cost_micro_usd not between 0 and 1000000000
    or p_cost_reported is null
    or (p_outcome = 'not_sent' and p_cost_micro_usd <> 0)
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select reservation_row.spend_day_id into reservation_day_id
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.id = p_reservation_id;
  if reservation_day_id is null then
    return query select 'not_found'::text;
    return;
  end if;

  perform 1 from app.talent_intelligence_spend_days as day_row
  where day_row.id = reservation_day_id
  for update;
  select reservation_row.* into reservation_record
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.id = p_reservation_id
  for update;

  if reservation_record.status = 'reserved' then
    update app.talent_intelligence_spend_reservations as reservation_row set
      status = p_outcome,
      settled_micro_usd = p_cost_micro_usd,
      cost_reported = p_cost_reported,
      settled_at = settled_time
    where reservation_row.id = reservation_record.id;
    update app.talent_intelligence_spend_days as day_row set
      held_micro_usd = day_row.held_micro_usd - reservation_record.reserved_micro_usd,
      spent_micro_usd = day_row.spent_micro_usd + p_cost_micro_usd,
      lock_version = day_row.lock_version + 1,
      updated_at = settled_time
    where day_row.id = reservation_day_id;
    return query select p_outcome;
    return;
  end if;

  if reservation_record.status = 'released' and p_outcome = 'settled' then
    update app.talent_intelligence_spend_reservations as reservation_row set
      status = 'settled',
      settled_micro_usd = p_cost_micro_usd,
      cost_reported = p_cost_reported,
      settled_at = settled_time
    where reservation_row.id = reservation_record.id;
    update app.talent_intelligence_spend_days as day_row set
      spent_micro_usd = day_row.spent_micro_usd + p_cost_micro_usd,
      lock_version = day_row.lock_version + 1,
      updated_at = settled_time
    where day_row.id = reservation_day_id;
    return query select 'late_settled'::text;
    return;
  end if;

  return query select 'unchanged'::text;
end
$function$;

-- Releases reservations that are still reserved after release_after, for a sweep that has no reserve of
-- its own to do it lazily. It visits the days that have stale reservations in date order, locks one
-- day at a time before releasing that day's reservations (the order every door takes), and stops when
-- p_limit reservations were released. p_limit is held to 1 to 1000. Outcomes: released (the count can be
-- 0), invalid_request.
create function private.release_stale_talent_intelligence_reservations(p_limit integer)
returns table (outcome text, released_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  day_row record;
  left_to_release integer := p_limit;
  released_in_day integer;
  released_total integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;

  for day_row in
    select spend_day.id
    from app.talent_intelligence_spend_days as spend_day
    where exists (
      select 1 from app.talent_intelligence_spend_reservations as reservation_row
      where reservation_row.spend_day_id = spend_day.id
        and reservation_row.status = 'reserved'
        and reservation_row.release_after <= pg_catalog.transaction_timestamp())
    order by spend_day.spend_date
  loop
    exit when left_to_release <= 0;
    perform 1 from app.talent_intelligence_spend_days as locked_day
    where locked_day.id = day_row.id
    for update;
    released_in_day := private.release_stale_talent_intelligence_day(
      day_row.id, left_to_release);
    released_total := released_total + released_in_day;
    left_to_release := left_to_release - released_in_day;
  end loop;

  return query select 'released'::text, released_total;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Web doors: read the policy, save a new version, read the spend
-- ---------------------------------------------------------------------------

create function private.load_talent_intelligence_policy(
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
  policy_record app.talent_intelligence_policy_versions%rowtype;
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
  select * into policy_record from private.current_talent_intelligence_policy();
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'policyVersionId', policy_record.id,
    'versionNumber', policy_record.version_number,
    'origin', policy_record.origin,
    'changedAt', policy_record.created_at,
    'reason', policy_record.change_reason,
    'settings', private.talent_intelligence_policy_settings(policy_record));
end
$function$;

-- Saves a new policy version for an active Member. Locks, in order: the actor's Member row for share,
-- the advisory lock of the policy (taken by this door alone), then the unique keys of the change row
-- and its version row. Setting the values the current version already holds is unchanged whatever the
-- expected version, and is answered before the version is compared, so a retried save needs no
-- idempotency record. The correlation id is for the audit row only.
-- Outcomes: changed, unchanged, version_conflict, invalid_request, actor_forbidden.
create function private.save_talent_intelligence_policy(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_expected_version integer,
  p_changes jsonb,
  p_reason text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  version_number integer,
  policy_version_id uuid,
  changed_keys text[],
  problems jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  shape_problems jsonb := '[]'::jsonb;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  settings_now jsonb;
  settings_after jsonb;
  changed text[];
  found_problems jsonb;
  change_id uuid := pg_catalog.gen_random_uuid();
  new_version integer;
begin
  perform 1
  from app.members as actor_member
  where actor_member.id = p_actor_member_id
    and actor_member.auth_user_id = p_actor_auth_user_id
    and actor_member.status = 'active'::app.member_status
  for share;
  if not found then
    return query select 'actor_forbidden'::text, null::integer, null::uuid, null::text[],
      null::jsonb;
    return;
  end if;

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
  if p_correlation_id is null then
    shape_problems := shape_problems || pg_catalog.jsonb_build_object(
      'setting', 'correlation_id', 'code', 'correlation_invalid',
      'minimum', null, 'maximum', null);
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
      select 1 from private.talent_intelligence_policy_limits() as limits
      where limits.setting_key = unknown_key.key);
    shape_problems := shape_problems || found_problems;
  end if;
  if pg_catalog.jsonb_array_length(shape_problems) > 0 then
    return query select 'invalid_request'::text, null::integer, null::uuid, null::text[],
      shape_problems;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('talent-intelligence-policy', 0));

  select * into policy_record from private.current_talent_intelligence_policy();
  settings_now := private.talent_intelligence_policy_settings(policy_record);
  settings_after := settings_now || p_changes;
  select coalesce(pg_catalog.array_agg(limits.setting_key order by limits.ordinal), '{}'::text[])
  into changed
  from private.talent_intelligence_policy_limits() as limits
  where p_changes ? limits.setting_key
    and settings_now -> limits.setting_key is distinct from p_changes -> limits.setting_key;

  if pg_catalog.cardinality(changed) = 0 then
    return query select 'unchanged'::text, policy_record.version_number, policy_record.id,
      '{}'::text[], null::jsonb;
    return;
  end if;

  if p_expected_version <> policy_record.version_number then
    return query select 'version_conflict'::text, policy_record.version_number,
      policy_record.id, null::text[], null::jsonb;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'setting', problem_row.setting_key, 'code', problem_row.problem,
      'minimum', problem_row.minimum, 'maximum', problem_row.maximum)
    order by problem_row.item_order), '[]'::jsonb)
  into found_problems
  from private.talent_intelligence_policy_setting_problems(settings_after, true)
    with ordinality as problem_row (setting_key, problem, minimum, maximum, item_order);
  if pg_catalog.jsonb_array_length(found_problems) > 0 then
    return query select 'invalid_request'::text, null::integer, null::uuid, null::text[],
      found_problems;
    return;
  end if;

  new_version := policy_record.version_number + 1;
  begin
    insert into app.talent_intelligence_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason,
      actor_member_id, created_at
    ) values (
      change_id, new_version, policy_record.version_number, settings_after, changed,
      p_reason, p_actor_member_id, now_ts
    );
  exception when unique_violation then
    select * into policy_record from private.current_talent_intelligence_policy();
    return query select 'version_conflict'::text, policy_record.version_number,
      policy_record.id, null::text[], null::jsonb;
    return;
  end;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, before_json,
    after_json, occurred_at
  ) values (
    'talent_intelligence.policy_changed', 'talent_intelligence_policy', change_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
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

  return query select 'changed'::text, new_version, change_id, changed, null::jsonb;
end
$function$;

-- Today's spend, what is left of today's cap, and the last 30 UTC days by purpose. Reads without a
-- lock. Today's held amount leaves out reservations past release_after that no reserve or sweep has
-- released yet, because they are about to be. The cap is the day row's, or the current policy's when
-- today has no row yet. The days are the rows from today minus 29 through today, newest first, and
-- the purposes of a day count settled reservations only, late settles included.
create function private.load_talent_intelligence_spend(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (outcome text, spend_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  today date := pg_catalog.date(pg_catalog.timezone('UTC', now_ts));
  day_record app.talent_intelligence_spend_days%rowtype;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  cap_now bigint;
  spent_now bigint := 0;
  held_now bigint := 0;
  days_json jsonb;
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

  select day_row.* into day_record
  from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date = today;
  if day_record.id is null then
    policy_record := private.current_talent_intelligence_policy();
    cap_now := policy_record.daily_cap_micro_usd;
  else
    cap_now := day_record.daily_cap_micro_usd;
    spent_now := day_record.spent_micro_usd;
    select coalesce(pg_catalog.sum(reservation_row.reserved_micro_usd), 0)::bigint
    into held_now
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.spend_day_id = day_record.id
      and reservation_row.status = 'reserved'
      and reservation_row.release_after > now_ts;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'date', day_row.spend_date,
      'capMicroUsd', day_row.daily_cap_micro_usd,
      'spentMicroUsd', day_row.spent_micro_usd,
      'purposes', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'purpose', purpose_row.purpose,
            'spentMicroUsd', purpose_row.spent_micro_usd,
            'settledCount', purpose_row.settled_count)
          order by purpose_row.purpose collate "C")
        from (
          select reservation_row.purpose,
            pg_catalog.sum(reservation_row.settled_micro_usd)::bigint as spent_micro_usd,
            pg_catalog.count(*)::integer as settled_count
          from app.talent_intelligence_spend_reservations as reservation_row
          where reservation_row.spend_day_id = day_row.id
            and reservation_row.status = 'settled'
          group by reservation_row.purpose
        ) as purpose_row), '[]'::jsonb))
    order by day_row.spend_date desc), '[]'::jsonb)
  into days_json
  from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date between today - 29 and today;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'today', today,
    'capMicroUsd', cap_now,
    'spentMicroUsd', spent_now,
    'heldMicroUsd', held_now,
    'remainingMicroUsd', greatest(cap_now - spent_now - held_now, 0::bigint),
    'days', days_json);
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments and grants
-- ---------------------------------------------------------------------------

comment on function private.talent_intelligence_spend_purpose_is_known(text) is
  'PRO-750. Whether a purpose is on the closed list of what a paid talent intelligence call may be reserved for: company_enrichment, role_study, profile_refresh. The reservation table''s check and the reserve door read it. A later ticket replaces the body to widen the list and never narrows it. Helper, granted to no runtime.';
comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime.';
comment on function private.talent_intelligence_policy_settings(app.talent_intelligence_policy_versions) is
  'PRO-750. A policy version''s settings keyed by column name: every column but the id, the number, the origin, the creator, the reason and the time. Helper, granted to no runtime.';
comment on function private.talent_intelligence_policy_setting_problems(jsonb, boolean) is
  'PRO-750. Every problem in a settings document: a missing setting (only when complete), an unknown one, and a value that is not a whole number or is outside its limits. Each problem names the setting, a code and the limits it was held to. The domain''s checkTalentIntelligencePolicySettings returns the same. Helper, granted to no runtime.';
comment on function private.talent_intelligence_policy_settings_are_valid(jsonb) is
  'PRO-750. Whether every setting a document names is known and inside its limits; a setting it lacks is not a problem, so a change written before a column was added stays valid. The check of app.talent_intelligence_policy_changes.settings_json. Helper, granted to no runtime.';
comment on function private.materialize_talent_intelligence_policy_change() is
  'PRO-750. After-insert constraint trigger of app.talent_intelligence_policy_changes: writes the policy version row with the change''s id, number and settings, origin member, over the seeded version so a setting the snapshot lacks takes its default. Has no on conflict, so a taken version number or id fails the insert, and a restore, rather than a second history. Trigger function, granted to no runtime.';
comment on function private.guard_talent_intelligence_policy_version_origin() is
  'PRO-750. After-insert constraint trigger of app.talent_intelligence_policy_versions: refuses, with 55000, a version whose origin is member and that has a creator unless a change row with the same id and version number exists. Only the change table is exported, so any other writer of a Member version would lose it in a restore. A row with no creator is left to the table''s author check. Trigger function, granted to no runtime.';
comment on function private.current_talent_intelligence_policy() is
  'PRO-750. The policy version in force: the row with the highest version_number. Raises 55000 when there is none and when a change row of app.talent_intelligence_policy_changes has a higher version than that row, because its version row was not written. Helper, granted to no runtime.';
comment on function private.ensure_talent_intelligence_spend_day(date) is
  'PRO-750. The row of a UTC day of app.talent_intelligence_spend_days, created from the current policy''s cap when the day has none, and returned locked for update. Helper, granted to no runtime.';
comment on function private.release_stale_talent_intelligence_day(uuid, integer) is
  'PRO-750. Releases up to a limit of one day''s reservations that are still reserved and past release_after, oldest first, and frees their held amount on the day. The caller holds the day''s lock. Returns the count released. Helper, granted to no runtime.';
comment on function private.reserve_talent_intelligence_spend(text, text, bigint) is
  'PRO-750. Worker only. Reserves the caller''s amount for a purpose under the UTC day''s cap before a paid call. Outcomes: admitted (a new hold, or the same key again with was_replayed), cap_reached (spent plus held plus the amount is over the cap; nothing is written), already_settled and released (the key''s reservation ended, so the call is never admitted again), idempotency_conflict (the key was used for another purpose or amount), invalid_request. Releases today''s stale reservations first. Takes the day lock only, then the key''s unique index.';
comment on function private.settle_talent_intelligence_spend(uuid, text, bigint, boolean) is
  'PRO-750. Worker only. Ends a reservation with the real cost (settled) or without a call (not_sent). A settle after the hold was released charges the cost as late_settled. Outcomes: settled, not_sent, late_settled, unchanged (already ended, or not_sent for a released hold), not_found, invalid_request. Locks the reservation''s day, then the reservation.';
comment on function private.release_stale_talent_intelligence_reservations(integer) is
  'PRO-750. Worker only. Releases up to p_limit (1 to 1000) reservations that are still reserved after release_after, day by day in date order, each day under its lock. Outcomes: released (with the count, possibly 0), invalid_request.';
comment on function private.load_talent_intelligence_policy(uuid, uuid) is
  'PRO-750. Web only. Active-Member read of the current policy version: its id, number, origin, the time it was written, the reason (null for the seeded version) and every setting by column name. Never returns the Member who made the change. Takes no lock and writes nothing. Outcomes: loaded, actor_forbidden.';
comment on function private.save_talent_intelligence_policy(uuid, uuid, integer, jsonb, text, uuid) is
  'PRO-750. Web only. Active-Member command that saves new talent intelligence settings: p_changes holds the settings to change by column name, p_expected_version the version the Member read, p_reason why. It takes the Member row for share, then the policy''s advisory lock, and writes one change row (its trigger writes the version row) and one talent_intelligence.policy_changed audit row with the changed settings before and after, the reason and the correlation id. Setting the values the current version already holds is unchanged whatever the expected version. Outcomes: changed, unchanged, version_conflict (with the current version), invalid_request (with each problem as the setting, a code and the limits), actor_forbidden.';
comment on function private.load_talent_intelligence_spend(uuid, uuid) is
  'PRO-750. Web only. Active-Member read of today''s cap, spent, held (stale reservations excluded) and remaining, and of the day rows from today minus 29 through today, newest first, each with its spend by purpose over settled reservations. Takes no lock and writes nothing. Outcomes: loaded, actor_forbidden.';

revoke all privileges on function
  private.talent_intelligence_spend_purpose_is_known(text),
  private.talent_intelligence_policy_limits(),
  private.talent_intelligence_policy_settings(app.talent_intelligence_policy_versions),
  private.talent_intelligence_policy_setting_problems(jsonb, boolean),
  private.talent_intelligence_policy_settings_are_valid(jsonb),
  private.materialize_talent_intelligence_policy_change(),
  private.guard_talent_intelligence_policy_version_origin(),
  private.current_talent_intelligence_policy(),
  private.ensure_talent_intelligence_spend_day(date),
  private.release_stale_talent_intelligence_day(uuid, integer),
  private.reserve_talent_intelligence_spend(text, text, bigint),
  private.settle_talent_intelligence_spend(uuid, text, bigint, boolean),
  private.release_stale_talent_intelligence_reservations(integer),
  private.load_talent_intelligence_policy(uuid, uuid),
  private.save_talent_intelligence_policy(uuid, uuid, integer, jsonb, text, uuid),
  private.load_talent_intelligence_spend(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.reserve_talent_intelligence_spend(text, text, bigint),
  private.settle_talent_intelligence_spend(uuid, text, bigint, boolean),
  private.release_stale_talent_intelligence_reservations(integer)
to provena_worker;

grant execute on function
  private.load_talent_intelligence_policy(uuid, uuid),
  private.save_talent_intelligence_policy(uuid, uuid, integer, jsonb, text, uuid),
  private.load_talent_intelligence_spend(uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 10. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door record;
  role_name text;
  table_name text;
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_class as class_row
        where class_row.oid in (
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
          'app.talent_intelligence_policy_changes'::pg_catalog.regclass,
          'app.talent_intelligence_spend_days'::pg_catalog.regclass,
          'app.talent_intelligence_spend_reservations'::pg_catalog.regclass)) <> 4
    or (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
        where trigger_row.tgname in (
            'talent_intelligence_policy_versions_immutable',
            'talent_intelligence_policy_changes_immutable',
            'talent_intelligence_policy_changes_materialize',
            'talent_intelligence_policy_versions_member_guard')
          and not trigger_row.tgisinternal) <> 4
    or (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
        where trigger_row.tgname in (
            'talent_intelligence_policy_changes_materialize',
            'talent_intelligence_policy_versions_member_guard')
          and trigger_row.tgconstraint <> 0
          and not trigger_row.tgisinternal) <> 2
    or (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 2
  then
    raise exception 'The talent intelligence objects are incomplete.';
  end if;

  foreach table_name in array array[
    'talent_intelligence_policy_changes', 'talent_intelligence_policy_versions',
    'talent_intelligence_spend_days', 'talent_intelligence_spend_reservations'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
    then
      raise exception 'A talent intelligence table lacks row-level security: %', table_name;
    end if;
  end loop;

  if not exists (
    select 1 from app.talent_intelligence_policy_versions as policy_row
    where policy_row.id = '7a1e0000-0000-4000-8000-000000000001'::uuid
      and policy_row.version_number = 1 and policy_row.origin = 'migration'
      and policy_row.created_by_member_id is null and policy_row.change_reason is null
      and policy_row.daily_cap_micro_usd = 50000000
      and policy_row.reservation_timeout_minutes = 30)
    or (select pg_catalog.count(*) from app.talent_intelligence_policy_versions) <> 1
  then
    raise exception 'The talent intelligence policy seed is wrong.';
  end if;

  for door in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as door_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like '%talent_intelligence%')
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, door.signature, 'EXECUTE') <> (
        (role_name = 'provena_worker' and door.door_name in (
          'reserve_talent_intelligence_spend', 'settle_talent_intelligence_spend',
          'release_stale_talent_intelligence_reservations'))
        or (role_name = 'provena_web' and door.door_name in (
          'load_talent_intelligence_policy', 'save_talent_intelligence_policy',
          'load_talent_intelligence_spend')))
      then
        raise exception 'A talent intelligence function grant is wrong: % for %',
          door.signature, role_name;
      end if;
    end loop;
  end loop;

  if exists (
    select 1 from pg_catalog.pg_class as class_row
    where class_row.relname like 'talent\_intelligence\_%'
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname like 'talent\_intelligence\_%'
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.proname like '%talent\_intelligence%'
      and pg_catalog.char_length(proc_row.proname::text) >= 63
  ) then
    raise exception 'A talent intelligence identifier is too long.';
  end if;
end
$check$;

-- Purely additive: four tables, helpers and six doors that nothing deployed calls. No runtime floor
-- moves, so the floor stays where the ledger's previous head left it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133852', '20261130074140', null);

reset search_path;
reset role;

commit;
