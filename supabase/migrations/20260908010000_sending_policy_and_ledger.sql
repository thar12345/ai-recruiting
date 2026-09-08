begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- Outreach M8 (SND-04): store the canonical mailbox-day policy and the day
-- ledger the release path will account against. This migration stores and
-- reads; it releases, activates and sends nothing.

-- ---------------------------------------------------------------------------
-- Suppression vocabulary
-- ---------------------------------------------------------------------------

-- The rewritten vocabulary drops `unsubscribe` and `bounce`. Neither can be
-- remapped without inventing intent a CPL never recorded, so an existing row
-- stops the migration and asks for a reviewed repair instead of being cleaned
-- up silently.
do $precondition$
declare
  obsolete_count bigint;
begin
  select pg_catalog.count(*) into obsolete_count
  from app.company_suppressions
  where reason in ('unsubscribe', 'bounce');

  if obsolete_count > 0 then
    raise exception using
      errcode = '55000',
      message = 'sending policy migration found ' || obsolete_count
        || ' company_suppressions rows using the retired unsubscribe/bounce reasons',
      hint = 'Reclassify each row to client_dnc, manual, complaint, not_interested or other in a reviewed repair, then re-run this migration.';
  end if;
end
$precondition$;

alter table app.company_suppressions
  drop constraint company_suppressions_reason_check,
  add constraint company_suppressions_reason_check check (
    reason in ('client_dnc', 'manual', 'complaint', 'not_interested', 'other')
  );

comment on constraint company_suppressions_reason_check
  on app.company_suppressions is
  'Closed suppression reason vocabulary. A complaint is its own reason; the retired unsubscribe and bounce values were asserted absent before this rewrite.';

-- ---------------------------------------------------------------------------
-- Delivery vocabulary
-- ---------------------------------------------------------------------------

-- `complained` joins the vocabulary and `unsubscribed` retires. Nothing is
-- designed to write the retired value, so a row carrying it is evidence that an
-- unreviewed writer exists rather than ordinary data to clean up.
--
-- `bounced` and the unconstrained `failure_code` are deliberately left alone:
-- migration 7 reads status 'bounced' with failure_code 'hard_bounce' as its
-- proof that a bounce happened, and would match nothing without raising if
-- either were dropped or renamed here.
do $precondition$
declare
  retired_count bigint;
begin
  select pg_catalog.count(*) into retired_count
  from app.message_delivery_events
  where status = 'unsubscribed';

  if retired_count > 0 then
    raise exception using
      errcode = '55000',
      message = 'sending policy migration found ' || retired_count
        || ' message_delivery_events rows with the retired unsubscribed status, which no checked writer produces',
      hint = 'Identify the writer that produced them and reclassify each row in a reviewed repair before re-running this migration.';
  end if;
end
$precondition$;

alter table app.message_delivery_events
  drop constraint message_delivery_events_status_check,
  add constraint message_delivery_events_status_check check (
    status in ('queued', 'accepted', 'sent', 'delivered', 'bounced', 'failed',
      'cancelled', 'complained')
  );

comment on constraint message_delivery_events_status_check
  on app.message_delivery_events is
  'Closed delivery vocabulary. A complaint is its own status; the retired unsubscribed value was asserted absent before this rewrite. bounced is retained because bounce evidence reads it together with failure_code.';

-- ---------------------------------------------------------------------------
-- Stored sending policy
-- ---------------------------------------------------------------------------

-- The policy row carries the whole day model rather than leaving the ramp,
-- window and halt thresholds as application constants. Defaults exist only to
-- populate the existing singleton and are dropped immediately afterwards, so a
-- future writer must state every value.
alter table app.sending_policy
  add column send_time_zone text not null default 'America/Chicago',
  add column send_weekdays smallint[] not null default '{1,2,3,4,5}'::smallint[],
  add column window_start_minute smallint not null default 480,
  add column window_end_minute smallint not null default 960,
  add column ramp_start smallint not null default 10,
  add column ramp_increment smallint not null default 4,
  add column ramp_restart_days smallint not null default 7,
  add column release_interval_minutes smallint not null default 30,
  add column bounce_rate_halt numeric(6, 4) not null default 0.0200,
  add column complaint_rate_halt numeric(6, 4) not null default 0.0010,
  add column rate_minimum_sends integer not null default 50,
  add constraint sending_policy_time_zone_check check (
    pg_catalog.btrim(send_time_zone) <> ''
  ),
  add constraint sending_policy_weekdays_check check (
    pg_catalog.array_length(send_weekdays, 1) between 1 and 7
    and send_weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]
  ),
  add constraint sending_policy_window_check check (
    window_start_minute >= 0
    and window_end_minute <= 1439
    and window_start_minute < window_end_minute
  ),
  add constraint sending_policy_ramp_check check (
    ramp_start between 1 and 1000
    and ramp_increment between 0 and 1000
    and ramp_restart_days between 1 and 365
  ),
  add constraint sending_policy_release_interval_check check (
    release_interval_minutes between 1 and 1440
  ),
  add constraint sending_policy_halt_rate_check check (
    bounce_rate_halt > 0 and bounce_rate_halt <= 1
    and complaint_rate_halt > 0 and complaint_rate_halt <= 1
  ),
  add constraint sending_policy_rate_minimum_check check (
    rate_minimum_sends >= 1
  );

alter table app.sending_policy
  alter column send_time_zone drop default,
  alter column send_weekdays drop default,
  alter column window_start_minute drop default,
  alter column window_end_minute drop default,
  alter column ramp_start drop default,
  alter column ramp_increment drop default,
  alter column ramp_restart_days drop default,
  alter column release_interval_minutes drop default,
  alter column bounce_rate_halt drop default,
  alter column complaint_rate_halt drop default,
  alter column rate_minimum_sends drop default;

-- The stored target becomes 30. This is written as a post-state assertion
-- rather than an assumption about the current value: an environment already at
-- 30, or one with no policy row at all, must both pass.
update app.sending_policy
set inbox_daily_send_cap = 30,
    updated_at = pg_catalog.transaction_timestamp()
where id and inbox_daily_send_cap <> 30;

do $postcondition$
begin
  if exists (
    select 1 from app.sending_policy where id and inbox_daily_send_cap <> 30
  ) then
    raise exception using
      errcode = '55000',
      message = 'sending policy daily cap did not reach the stored target of 30';
  end if;
end
$postcondition$;

comment on column app.sending_policy.send_time_zone is
  'IANA zone the policy day, window and ramp are expressed in.';
comment on column app.sending_policy.send_weekdays is
  'ISO weekdays (Monday 1 through Sunday 7) the window opens on. Any other day resolves to a closed window, which is a known fact rather than missing evidence.';
comment on column app.sending_policy.window_start_minute is
  'Local wall-clock minute the window opens, 0 through 1439.';
comment on column app.sending_policy.window_end_minute is
  'Local wall-clock minute the window closes, after the opening minute and before midnight.';
comment on column app.sending_policy.ramp_start is
  'Allowance on ramp day 1.';
comment on column app.sending_policy.ramp_increment is
  'Allowance added per elapsed ramp day, bounded by the stored cap.';
comment on column app.sending_policy.ramp_restart_days is
  'Consecutive confirmed zero days that restart the ramp.';
comment on column app.sending_policy.release_interval_minutes is
  'Minimum spacing the release path must honour. Instantly paces per campaign, so Provena paces across a mailbox itself.';
comment on column app.sending_policy.bounce_rate_halt is
  'Seven-day bounce fraction that halts a mailbox, evaluated only above rate_minimum_sends.';
comment on column app.sending_policy.complaint_rate_halt is
  'Seven-day complaint fraction that halts a mailbox, evaluated only above rate_minimum_sends.';
comment on column app.sending_policy.rate_minimum_sends is
  'Seven-day send floor below which a halt rate is not evaluated.';
comment on column app.sending_policy.inbox_daily_send_cap is
  'Stored per-mailbox daily ceiling, 30. It is the same number the day model uses as its daily cap and is never written to the provider as account configuration.';

-- ---------------------------------------------------------------------------
-- Canonical day arithmetic
-- ---------------------------------------------------------------------------

-- Ramp ceiling for a canonical ramp index. The increment multiplier is bounded
-- by the cap so an implausible ramp index cannot overflow the arithmetic; the
-- result is the cap either way.
create function private.sending_ramp_ceiling(
  daily_cap integer,
  ramp_start integer,
  ramp_increment integer,
  ramp_day integer
)
returns integer
language sql
immutable
set search_path = ''
as $function$
  select case
    when daily_cap is null or ramp_start is null
      or ramp_increment is null or ramp_day is null or ramp_day < 1
    then null
    else least(
      daily_cap,
      ramp_start + least(ramp_day - 1, daily_cap) * ramp_increment
    )
  end;
$function$;

comment on function private.sending_ramp_ceiling(integer, integer, integer, integer) is
  'Maximum allowance for a ramp index. Provider evidence can only reduce this figure, never raise it.';

-- Resolve a local wall-clock minute to the single instant that means it.
--
-- `at time zone` alone is not enough: for a wall time a spring-forward skipped
-- it silently shifts, and for a fall-back repeated time it silently picks one
-- of the two offsets. Both must be refused, because a day whose window cannot
-- be named exactly must not be stored. Every plausible neighbouring offset is
-- probed and the answer is accepted only when exactly one instant maps back to
-- the requested wall time.
create function private.sending_wall_time(
  policy_day date,
  wall_minute integer,
  time_zone text
)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $function$
declare
  nominal timestamptz;
  expected_day date;
  expected_minute integer;
  probe timestamptz;
  local_time timestamp;
  candidate timestamptz;
  offsets interval[] := '{}'::interval[];
  matches timestamptz[] := '{}'::timestamptz[];
  probe_hours integer;
  candidate_offset interval;
begin
  if policy_day is null or wall_minute is null or time_zone is null then
    return null;
  end if;

  nominal := (policy_day::timestamp + pg_catalog.make_interval(mins => wall_minute))
    at time zone 'UTC';
  expected_day := policy_day + (wall_minute / 1440);
  expected_minute := wall_minute % 1440;

  foreach probe_hours in array array[-36, -24, -12, 0, 12, 24, 36] loop
    probe := nominal + pg_catalog.make_interval(hours => probe_hours);
    local_time := probe at time zone time_zone;
    offsets := offsets || ((local_time at time zone 'UTC') - probe);
  end loop;

  foreach candidate_offset in array offsets loop
    candidate := nominal - candidate_offset;
    local_time := candidate at time zone time_zone;
    if local_time::date = expected_day
      and extract(hour from local_time) * 60
        + extract(minute from local_time) = expected_minute
      and extract(second from local_time) = 0
      and not (candidate = any (matches))
    then
      matches := matches || candidate;
    end if;
  end loop;

  if pg_catalog.array_length(matches, 1) = 1 then
    return matches[1];
  end if;
  return null;
end
$function$;

comment on function private.sending_wall_time(date, integer, text) is
  'The single instant a local wall-clock minute names, or null when a daylight-saving transition skipped or repeated it. A null is a refusal to guess, never a missing window.';

-- The canonical window for a policy day: null bounds on a closed weekday, and a
-- hard failure when the wall times are ambiguous, so an unnameable window
-- cannot reach the ledger.
create function private.sending_day_window(
  policy_day date,
  time_zone text,
  window_start_minute integer,
  window_end_minute integer,
  send_weekdays smallint[],
  out window_start_at timestamptz,
  out window_end_at timestamptz
)
returns record
language plpgsql
stable
set search_path = ''
as $function$
begin
  window_start_at := null;
  window_end_at := null;

  if not (extract(isodow from policy_day)::smallint = any (send_weekdays)) then
    return;
  end if;

  window_start_at := private.sending_wall_time(policy_day, window_start_minute, time_zone);
  window_end_at := private.sending_wall_time(policy_day, window_end_minute, time_zone);

  if window_start_at is null or window_end_at is null or window_start_at >= window_end_at then
    raise exception using
      errcode = '22007',
      message = 'sending window for ' || policy_day || ' in ' || time_zone
        || ' is skipped, repeated or inverted',
      hint = 'A day whose window cannot be named exactly is never stored; resolve the policy or the day before writing a ledger row.';
  end if;
end
$function$;

comment on function private.sending_day_window(date, text, integer, integer, smallint[]) is
  'Canonical Provena window for a policy day. Null bounds mean a known closed weekday; an ambiguous wall time raises rather than storing a guess.';

-- Shape gate for a stored policy snapshot. The ledger keeps the policy as JSON
-- by architecture decision, so the check does the work a column type would:
-- exact key sets, value types and ranges, and the cap agreeing with itself.
create function private.is_sending_policy_snapshot(snapshot jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select snapshot is not null
    and pg_catalog.jsonb_typeof(snapshot) = 'object'
    and (
      select pg_catalog.array_agg(key order by key)
      from pg_catalog.jsonb_object_keys(snapshot) as key
    ) = array[
      'bounceRateHalt', 'complaintRateHalt', 'dayPolicy', 'rateMinimumSends',
      'readiness', 'releaseIntervalMinutes', 'schemaVersion'
    ]
    and snapshot -> 'schemaVersion' = pg_catalog.to_jsonb(1)
    and pg_catalog.jsonb_typeof(snapshot -> 'readiness') = 'object'
    and (
      select pg_catalog.array_agg(key order by key)
      from pg_catalog.jsonb_object_keys(snapshot -> 'readiness') as key
    ) = array['inboxDailySendCap', 'minimumHealthScore', 'minimumWarmupHours']
    and pg_catalog.jsonb_typeof(snapshot -> 'dayPolicy') = 'object'
    and (
      select pg_catalog.array_agg(key order by key)
      from pg_catalog.jsonb_object_keys(snapshot -> 'dayPolicy') as key
    ) = array[
      'dailyCap', 'rampIncrement', 'rampRestartDays', 'rampStart', 'timeZone',
      'weekdays', 'windowEndMinute', 'windowStartMinute'
    ]
    and pg_catalog.jsonb_typeof(snapshot -> 'dayPolicy' -> 'timeZone') = 'string'
    and pg_catalog.btrim(snapshot -> 'dayPolicy' ->> 'timeZone') <> ''
    and pg_catalog.jsonb_typeof(snapshot -> 'dayPolicy' -> 'weekdays') = 'array'
    and pg_catalog.jsonb_array_length(snapshot -> 'dayPolicy' -> 'weekdays') between 1 and 7
    and not exists (
      select 1
      from pg_catalog.jsonb_array_elements(snapshot -> 'dayPolicy' -> 'weekdays') as weekday
      where pg_catalog.jsonb_typeof(weekday) <> 'number'
        or (weekday #>> '{}')::numeric not in (1, 2, 3, 4, 5, 6, 7)
    )
    and not exists (
      select 1
      from (
        values
          (snapshot -> 'readiness' -> 'minimumWarmupHours'),
          (snapshot -> 'readiness' -> 'minimumHealthScore'),
          (snapshot -> 'readiness' -> 'inboxDailySendCap'),
          (snapshot -> 'dayPolicy' -> 'dailyCap'),
          (snapshot -> 'dayPolicy' -> 'rampStart'),
          (snapshot -> 'dayPolicy' -> 'rampIncrement'),
          (snapshot -> 'dayPolicy' -> 'rampRestartDays'),
          (snapshot -> 'dayPolicy' -> 'windowStartMinute'),
          (snapshot -> 'dayPolicy' -> 'windowEndMinute'),
          (snapshot -> 'releaseIntervalMinutes'),
          (snapshot -> 'rateMinimumSends')
      ) as required(value)
      where pg_catalog.jsonb_typeof(required.value) <> 'number'
    )
    and pg_catalog.jsonb_typeof(snapshot -> 'bounceRateHalt') = 'number'
    and pg_catalog.jsonb_typeof(snapshot -> 'complaintRateHalt') = 'number'
    -- The readiness cap and the day model's cap are the same stored number.
    -- Two figures that merely agree today would be sound by accident.
    and snapshot -> 'readiness' -> 'inboxDailySendCap' = snapshot -> 'dayPolicy' -> 'dailyCap'
    and (snapshot -> 'dayPolicy' ->> 'windowStartMinute')::numeric
      < (snapshot -> 'dayPolicy' ->> 'windowEndMinute')::numeric
    and (snapshot -> 'dayPolicy' ->> 'windowEndMinute')::numeric <= 1439
    and (snapshot -> 'bounceRateHalt')::numeric > 0
    and (snapshot -> 'bounceRateHalt')::numeric <= 1
    and (snapshot -> 'complaintRateHalt')::numeric > 0
    and (snapshot -> 'complaintRateHalt')::numeric <= 1;
$function$;

comment on function private.is_sending_policy_snapshot(jsonb) is
  'True when a ledger snapshot carries exactly the stored policy shape the reader accepts, including the cap agreeing between readiness and the day model.';

-- ---------------------------------------------------------------------------
-- Mailbox day ledger
-- ---------------------------------------------------------------------------

-- One row per mailbox and policy day. A mailbox already determines its Role and
-- Company, so `company_id` is carried for scoping predicates rather than as a
-- second grain, and the composite foreign key makes a forged pairing
-- impossible. Counts are projections of distinct facts: null means the
-- measurement is not complete, never zero.
create table app.mailbox_send_ledger (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  sending_inbox_id uuid not null,
  policy_day date not null,
  policy_snapshot_json jsonb not null,
  send_time_zone text not null,
  window_start_at timestamptz,
  window_end_at timestamptz,
  total_allowance smallint not null,
  ramp_day integer not null,
  projected_followup_count integer,
  released_count integer,
  sent_count integer,
  carried_over_count integer,
  bounced_count integer,
  complained_count integer,
  over_allowance boolean generated always as (sent_count > total_allowance) stored,
  last_released_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint mailbox_send_ledger_pkey primary key (id),
  constraint mailbox_send_ledger_mailbox_day_key unique (sending_inbox_id, policy_day),
  constraint mailbox_send_ledger_inbox_company_fkey
    foreign key (sending_inbox_id, company_id)
    references app.sending_inboxes (id, company_id),
  constraint mailbox_send_ledger_snapshot_check check (
    private.is_sending_policy_snapshot(policy_snapshot_json)
  ),
  constraint mailbox_send_ledger_time_zone_check check (
    pg_catalog.btrim(send_time_zone) <> ''
    and send_time_zone = policy_snapshot_json -> 'dayPolicy' ->> 'timeZone'
  ),
  constraint mailbox_send_ledger_allowance_check check (
    total_allowance between 0 and 1000
    and ramp_day >= 1
  ),
  -- A closed weekday has no window and therefore no allowance. An open day must
  -- carry both bounds in order.
  constraint mailbox_send_ledger_window_check check (
    (window_start_at is null and window_end_at is null and total_allowance = 0)
    or (window_start_at is not null and window_end_at is not null
      and window_start_at < window_end_at)
  ),
  constraint mailbox_send_ledger_counts_check check (
    (projected_followup_count is null or projected_followup_count >= 0)
    and (released_count is null or released_count >= 0)
    and (sent_count is null or sent_count >= 0)
    and (carried_over_count is null or carried_over_count >= 0)
    and (bounced_count is null or bounced_count >= 0)
    and (complained_count is null or complained_count >= 0)
  ),
  -- Outcomes of a day's sends cannot exceed the sends themselves. Without this
  -- a zero-send day carrying bounces would produce a seven-day rate above one.
  constraint mailbox_send_ledger_outcome_check check (
    (carried_over_count is null or sent_count is null
      or carried_over_count <= sent_count)
    and (bounced_count is null or sent_count is null or bounced_count <= sent_count)
    and (complained_count is null or sent_count is null
      or complained_count <= sent_count)
  )
);

create index mailbox_send_ledger_company_day_idx
  on app.mailbox_send_ledger (company_id, policy_day desc);

comment on table app.mailbox_send_ledger is
  'Canonical per-mailbox day accounting: the policy in force, the window it resolved to, the allowance it earned and the measured outcomes. Migration 9 authorizes a day against this key; nothing here releases or sends.';
comment on column app.mailbox_send_ledger.company_id is
  'Scoping denormalisation. The mailbox already determines Role and Company; the composite foreign key keeps the pairing honest.';
comment on column app.mailbox_send_ledger.policy_snapshot_json is
  'The complete stored policy in force for this day, pinned so a later policy edit cannot rewrite history.';
comment on column app.mailbox_send_ledger.window_start_at is
  'Instant the window opened, or null on a known closed weekday.';
comment on column app.mailbox_send_ledger.total_allowance is
  'Allowance earned for the day, never above the ramp ceiling for ramp_day. Zero on a closed weekday.';
comment on column app.mailbox_send_ledger.ramp_day is
  'Canonical ramp index for the day, counted from the first possible send day.';
comment on column app.mailbox_send_ledger.sent_count is
  'Distinct sends measured for the day. Null means coverage is incomplete; a complete zero day is 0 and restarts the ramp after enough of them.';
comment on column app.mailbox_send_ledger.over_allowance is
  'Whether measured sends exceeded the allowance. Null while sends are unmeasured, so an unknown day never reads as compliant.';
comment on constraint mailbox_send_ledger_outcome_check on app.mailbox_send_ledger is
  'Bounces and complaints are outcomes of the same day''s sends and cannot exceed them.';

alter table app.mailbox_send_ledger enable row level security;
revoke all privileges on table app.mailbox_send_ledger
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.mailbox_send_ledger to provena_backup;
create policy mailbox_send_ledger_backup_read on app.mailbox_send_ledger
as permissive for select to provena_backup using (true);

-- ---------------------------------------------------------------------------
-- Mailbox halt state, first send and reply address
-- ---------------------------------------------------------------------------

alter table app.sending_inboxes
  add column halted_at timestamptz,
  add column halt_reason text,
  add constraint sending_inboxes_halt_reason_check check (
    halt_reason is null or halt_reason in (
      'bounce_rate', 'complaint_rate', 'provider_disabled', 'operator'
    )
  ),
  add constraint sending_inboxes_halt_coherence_check check (
    (halted_at is null and halt_reason is null)
    or (halted_at is not null and halt_reason is not null)
  );

comment on column app.sending_inboxes.halted_at is
  'When sending from this mailbox was halted. A halt is recorded state, not a provider account change.';
comment on constraint sending_inboxes_halt_coherence_check on app.sending_inboxes is
  'A halt always carries both its moment and its reason, so a halted mailbox can never be shown without saying why.';

alter table app.campaign_memberships
  add column first_sent_at timestamptz;

comment on column app.campaign_memberships.first_sent_at is
  'First confirmed send to this member. Migration 13 counts contacted members from this fact rather than from enrollment state.';

alter table app.replies
  add column address_differs boolean not null default false;

alter table app.replies alter column address_differs drop default;

comment on column app.replies.address_differs is
  'Whether the reply arrived from an address other than the one written to, so matching can be reviewed rather than assumed.';

-- ---------------------------------------------------------------------------
-- Widened policy reader
-- ---------------------------------------------------------------------------

-- Callers naming the three original columns keep working; the reader gains the
-- day model and thresholds. `daily_cap` is deliberately the same stored column
-- as `inbox_daily_send_cap` rather than a second value that could drift.
drop function private.current_sending_policy();

create function private.current_sending_policy()
returns table (
  minimum_warmup_hours integer,
  minimum_health_score smallint,
  inbox_daily_send_cap smallint,
  daily_cap smallint,
  send_time_zone text,
  send_weekdays smallint[],
  window_start_minute smallint,
  window_end_minute smallint,
  ramp_start smallint,
  ramp_increment smallint,
  ramp_restart_days smallint,
  release_interval_minutes smallint,
  bounce_rate_halt numeric,
  complaint_rate_halt numeric,
  rate_minimum_sends integer
)
language sql
stable
set search_path = ''
as $function$
  select
    policy_row.minimum_warmup_hours,
    policy_row.minimum_health_score,
    policy_row.inbox_daily_send_cap,
    policy_row.inbox_daily_send_cap,
    policy_row.send_time_zone,
    policy_row.send_weekdays,
    policy_row.window_start_minute,
    policy_row.window_end_minute,
    policy_row.ramp_start,
    policy_row.ramp_increment,
    policy_row.ramp_restart_days,
    policy_row.release_interval_minutes,
    policy_row.bounce_rate_halt,
    policy_row.complaint_rate_halt,
    policy_row.rate_minimum_sends
  from app.sending_policy as policy_row
  where policy_row.id
$function$;

comment on function private.current_sending_policy() is
  'Stored sending policy including the canonical day model. daily_cap and inbox_daily_send_cap are the same stored number projected twice, because the day reader requires them equal.';

revoke all privileges on function
  private.sending_ramp_ceiling(integer, integer, integer, integer),
  private.sending_wall_time(date, integer, text),
  private.sending_day_window(date, text, integer, integer, smallint[]),
  private.is_sending_policy_snapshot(jsonb),
  private.current_sending_policy()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260908010000', '20260907221500', null);

reset search_path;
reset role;

commit;
