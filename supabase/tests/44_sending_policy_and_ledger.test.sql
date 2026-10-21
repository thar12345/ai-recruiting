begin;
select plan(39);

-- Outreach M8 (SND-04). A declared plan rather than no_plan(): an assertion
-- deleted from a no_plan() suite leaves it green with fewer tests, which is the
-- failure PRO-147 records. The count comes from a real pgTAP run.

create function pg_temp.m8_id(n integer) returns uuid language sql immutable as $f$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$f$;

create function pg_temp.m8_snapshot() returns jsonb language sql immutable as $f$
  select '{
    "schemaVersion": 1,
    "readiness": {"minimumWarmupHours": 336, "minimumHealthScore": 80, "inboxDailySendCap": 30},
    "dayPolicy": {"dailyCap": 30, "rampStart": 10, "rampIncrement": 4, "rampRestartDays": 7,
      "timeZone": "America/Chicago", "weekdays": [1,2,3,4,5],
      "windowStartMinute": 480, "windowEndMinute": 960},
    "releaseIntervalMinutes": 30, "bounceRateHalt": 0.02,
    "complaintRateHalt": 0.001, "rateMinimumSends": 50
  }'::jsonb;
$f$;

set local role provena_migrator;

-- Revision and floors -------------------------------------------------------

select ok(
  exists(
    select 1 from app.schema_revisions
    where revision = '20260908010000' and minimum_runtime_revision = '20260907221500'
  ),
  'M8 records its additive revision and carries the highest applied floor forward'
);

-- Stored policy -------------------------------------------------------------

select is(
  (select inbox_daily_send_cap from app.sending_policy where id),
  150::smallint,
  'the stored per-mailbox provider capacity is 150'
);

select ok(
  (select send_time_zone = 'America/Chicago' and send_weekdays = '{1,2,3,4,5,6,7}'::smallint[]
     and window_start_minute = 480 and window_end_minute = 1140
     and ramp_start = 150 and ramp_increment = 4 and ramp_restart_days = 7
     and release_interval_minutes = 30 and bounce_rate_halt = 0.0200
     and complaint_rate_halt = 0.0010 and rate_minimum_sends = 50
   from app.sending_policy where id),
  'the policy row carries the whole day model rather than leaving it to constants'
);

select is(
  (select count(*) from pg_catalog.pg_attribute
   where attrelid = 'app.sending_policy'::regclass and attnum > 0 and not attisdropped
     and attname = 'daily_cap'),
  0::bigint,
  'the day cap is not a second stored column that could drift from the readiness cap'
);

select ok(
  (select inbox_daily_send_cap = daily_cap from private.current_sending_policy()),
  'the reader projects one stored cap into both fields the day model requires equal'
);

select throws_ok(
  $$update app.sending_policy set window_start_minute = 960, window_end_minute = 480 where id$$,
  '23514',
  null,
  'an inverted window is refused'
);

select throws_ok(
  $$update app.sending_policy set send_weekdays = '{0,1}'::smallint[] where id$$,
  '23514',
  null,
  'a weekday outside the ISO range is refused'
);

select throws_ok(
  $$update app.sending_policy set bounce_rate_halt = 0 where id$$,
  '23514',
  null,
  'a halt threshold of zero is refused rather than halting everything'
);

-- Suppression vocabulary ----------------------------------------------------

select ok(
  (select conbin is not null from pg_catalog.pg_constraint
   where conname = 'company_suppressions_reason_check'
     and conrelid = 'app.company_suppressions'::regclass),
  'the suppression reason vocabulary is still closed after the rewrite'
);

select ok(
  (select pg_catalog.pg_get_constraintdef(oid) like '%complaint%'
   from pg_catalog.pg_constraint
   where conname = 'company_suppressions_reason_check'
     and conrelid = 'app.company_suppressions'::regclass),
  'complaint is a suppression reason of its own'
);

select ok(
  (select pg_catalog.pg_get_constraintdef(oid) not like '%unsubscribe%'
     and pg_catalog.pg_get_constraintdef(oid) not like '%''bounce''%'
   from pg_catalog.pg_constraint
   where conname = 'company_suppressions_reason_check'
     and conrelid = 'app.company_suppressions'::regclass),
  'the retired unsubscribe and bounce reasons are gone'
);

-- Delivery vocabulary -------------------------------------------------------

select ok(
  (select pg_catalog.pg_get_constraintdef(oid) like '%complained%'
     and pg_catalog.pg_get_constraintdef(oid) not like '%unsubscribed%'
   from pg_catalog.pg_constraint
   where conname = 'message_delivery_events_status_check'
     and conrelid = 'app.message_delivery_events'::regclass),
  'delivery gains complained and retires unsubscribed'
);

-- Bounce evidence in migration 7 reads status 'bounced' together with
-- failure_code 'hard_bounce'. Dropping either would make that query match
-- nothing and report every bounce as absent, without raising anywhere.
select ok(
  (select pg_catalog.pg_get_constraintdef(oid) like '%bounced%'
   from pg_catalog.pg_constraint
   where conname = 'message_delivery_events_status_check'
     and conrelid = 'app.message_delivery_events'::regclass),
  'bounced survives the rewrite because bounce evidence reads it'
);

select is(
  (select count(*) from pg_catalog.pg_constraint
   where conrelid = 'app.message_delivery_events'::regclass
     and pg_catalog.pg_get_constraintdef(oid) like '%failure_code%'),
  0::bigint,
  'failure_code stays unconstrained, so hard_bounce is untouched by this rewrite'
);

-- Canonical day arithmetic --------------------------------------------------

select is(
  (select pg_catalog.array_agg(
     private.sending_ramp_ceiling(30, 10, 4, d) order by d)
   from (values (1), (2), (3), (6), (7), (100)) as t(d)),
  array[10, 14, 18, 30, 30, 30],
  'the ramp ceiling grows by the increment and stops at the stored cap'
);

-- >>> generated from packages/domain/test/sending/day-window-vectors.ts
-- >>> regenerate with: pnpm exec tsx scripts/database/generate-day-window-fixture.ts
select ok(
  (select window_start_at = '2026-03-06T14:00:00Z'::timestamptz
     and window_end_at = '2026-03-06T22:00:00Z'::timestamptz
   from private.sending_day_window(date '2026-03-06', 'America/Chicago',
     480, 960, '{1,2,3,4,5}'::smallint[])),
  'SQL resolves 2026-03-06 to the same instants the domain does'
);
select ok(
  (select window_start_at = '2026-03-09T13:00:00Z'::timestamptz
     and window_end_at = '2026-03-09T21:00:00Z'::timestamptz
   from private.sending_day_window(date '2026-03-09', 'America/Chicago',
     480, 960, '{1,2,3,4,5}'::smallint[])),
  'SQL resolves 2026-03-09 to the same instants the domain does'
);
select ok(
  (select window_start_at = '2026-10-30T13:00:00Z'::timestamptz
     and window_end_at = '2026-10-30T21:00:00Z'::timestamptz
   from private.sending_day_window(date '2026-10-30', 'America/Chicago',
     480, 960, '{1,2,3,4,5}'::smallint[])),
  'SQL resolves 2026-10-30 to the same instants the domain does'
);
select ok(
  (select window_start_at = '2026-11-02T14:00:00Z'::timestamptz
     and window_end_at = '2026-11-02T22:00:00Z'::timestamptz
   from private.sending_day_window(date '2026-11-02', 'America/Chicago',
     480, 960, '{1,2,3,4,5}'::smallint[])),
  'SQL resolves 2026-11-02 to the same instants the domain does'
);
select ok(
  (select window_start_at is null and window_end_at is null
   from private.sending_day_window(date '2026-09-12', 'America/Chicago',
     480, 960, '{1,2,3,4,5}'::smallint[])),
  'a weekday the policy excludes resolves to a closed day, not an error'
);
select is(
  private.sending_wall_time(date '2026-03-08', 150, 'America/Chicago'),
  null::timestamptz,
  '02:30 never happens on the spring transition, so it names no instant'
);
select is(
  private.sending_wall_time(date '2026-11-01', 90, 'America/Chicago'),
  null::timestamptz,
  '01:30 happens twice on the autumn transition, so it names no instant'
);
select is(
  (select extract(epoch from (window_end_at - window_start_at)) / 3600
   from private.sending_day_window(date '2026-03-08', 'America/Chicago',
     60, 240, '{1,2,3,4,5,6,7}'::smallint[])),
  2::numeric,
  'the 2026-03-08 window spans 2 hours of real time'
);
select is(
  (select extract(epoch from (window_end_at - window_start_at)) / 3600
   from private.sending_day_window(date '2026-11-01', 'America/Chicago',
     0, 240, '{1,2,3,4,5,6,7}'::smallint[])),
  5::numeric,
  'the 2026-11-01 window spans 5 hours of real time'
);
-- <<< end generated

-- Mailbox day ledger --------------------------------------------------------

insert into app.members(id, email) values (pg_temp.m8_id(44001), 'm8@example.invalid');
insert into app.companies(id, name, slug, created_by_member_id)
values (pg_temp.m8_id(44010), 'M8 Fixture', 'm8-fixture', pg_temp.m8_id(44001)),
       (pg_temp.m8_id(44011), 'M8 Other', 'm8-other', pg_temp.m8_id(44001));
insert into app.roles(id, company_id, title, created_by_member_id)
values (pg_temp.m8_id(44020), pg_temp.m8_id(44010), 'Fixture Role', pg_temp.m8_id(44001));
insert into app.sending_domains(id, company_id, role_id, domain_name, created_by_member_id)
values (pg_temp.m8_id(44030), pg_temp.m8_id(44010), pg_temp.m8_id(44020),
        'm8.example', pg_temp.m8_id(44001));
insert into app.sending_inboxes(id, company_id, sending_domain_id, local_part, email,
                                first_name, last_name, title)
values (pg_temp.m8_id(44040), pg_temp.m8_id(44010), pg_temp.m8_id(44030),
        'ada', 'ada@m8.example', 'Ada', 'Lovelace', 'Head of Talent');

insert into app.mailbox_send_ledger(
  company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
  window_start_at, window_end_at, total_allowance, ramp_day)
select pg_temp.m8_id(44010), pg_temp.m8_id(44040), date '2026-09-08',
  pg_temp.m8_snapshot(), 'America/Chicago', w.window_start_at, w.window_end_at, 10, 1
from private.sending_day_window(date '2026-09-08', 'America/Chicago', 480, 960,
  '{1,2,3,4,5}'::smallint[]) as w;

-- An unmeasured day is not a zero day. A count defaulted to 0 would read as a
-- complete zero day and eventually restart the ramp on evidence nobody has.
select ok(
  (select sent_count is null and bounced_count is null and released_count is null
   from app.mailbox_send_ledger where policy_day = date '2026-09-08'),
  'a day whose sends are not yet measured stores null counts rather than zeroes'
);

select ok(
  (select over_allowance is null
   from app.mailbox_send_ledger where policy_day = date '2026-09-08'),
  'an unmeasured day is not compliant: over-allowance stays unknown'
);

select ok(
  (select window_start_at = '2026-09-08T13:00:00Z'::timestamptz
     and window_end_at = '2026-09-08T21:00:00Z'::timestamptz
   from app.mailbox_send_ledger where policy_day = date '2026-09-08'),
  'the stored window is the canonical instant pair for the policy day'
);

insert into app.mailbox_send_ledger(
  company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
  window_start_at, window_end_at, total_allowance, ramp_day, sent_count)
values (pg_temp.m8_id(44010), pg_temp.m8_id(44040), date '2026-09-12',
  pg_temp.m8_snapshot(), 'America/Chicago', null, null, 0, 1, 0);

select ok(
  (select over_allowance = false
   from app.mailbox_send_ledger where policy_day = date '2026-09-12'),
  'a complete zero day is distinguishable from an unmeasured one'
);

select throws_ok(
  $$insert into app.mailbox_send_ledger(
      company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
      window_start_at, window_end_at, total_allowance, ramp_day)
    values ('00000000-0000-4000-8000-000000044010'::uuid,
      '00000000-0000-4000-8000-000000044040'::uuid, date '2026-09-08',
      pg_temp.m8_snapshot(), 'America/Chicago', now(), now() + interval '1 hour', 10, 1)$$,
  '23505',
  null,
  'a mailbox has at most one ledger row per policy day'
);

-- The mailbox already determines its Company. This composite key is what stops
-- a ledger row from being attributed to a Company that does not own the mailbox.
select throws_ok(
  $$insert into app.mailbox_send_ledger(
      company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
      window_start_at, window_end_at, total_allowance, ramp_day)
    values ('00000000-0000-4000-8000-000000044011'::uuid,
      '00000000-0000-4000-8000-000000044040'::uuid, date '2026-09-09',
      pg_temp.m8_snapshot(), 'America/Chicago', now(), now() + interval '1 hour', 10, 1)$$,
  '23503',
  null,
  'a ledger row cannot claim a Company its mailbox does not belong to'
);

select throws_ok(
  $$insert into app.mailbox_send_ledger(
      company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
      window_start_at, window_end_at, total_allowance, ramp_day, sent_count, bounced_count)
    values ('00000000-0000-4000-8000-000000044010'::uuid,
      '00000000-0000-4000-8000-000000044040'::uuid, date '2026-09-09',
      pg_temp.m8_snapshot(), 'America/Chicago', now(), now() + interval '1 hour', 10, 1, 0, 5)$$,
  '23514',
  null,
  'a day cannot record more bounces than the sends they came from'
);

select throws_ok(
  $$insert into app.mailbox_send_ledger(
      company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
      window_start_at, window_end_at, total_allowance, ramp_day)
    values ('00000000-0000-4000-8000-000000044010'::uuid,
      '00000000-0000-4000-8000-000000044040'::uuid, date '2026-09-13',
      pg_temp.m8_snapshot(), 'America/Chicago', null, null, 10, 1)$$,
  '23514',
  null,
  'a closed day carries no allowance'
);

select throws_ok(
  $$insert into app.mailbox_send_ledger(
      company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
      window_start_at, window_end_at, total_allowance, ramp_day)
    values ('00000000-0000-4000-8000-000000044010'::uuid,
      '00000000-0000-4000-8000-000000044040'::uuid, date '2026-09-14',
      pg_catalog.jsonb_set(pg_temp.m8_snapshot(), '{readiness,inboxDailySendCap}', '15'::jsonb),
      'America/Chicago', now(), now() + interval '1 hour', 10, 1)$$,
  '23514',
  null,
  'a pinned snapshot whose two caps disagree is refused'
);

-- Protection ----------------------------------------------------------------

select ok(
  (select relrowsecurity from pg_catalog.pg_class
   where oid = 'app.mailbox_send_ledger'::regclass),
  'the ledger has row level security enabled'
);

select ok(
  (select count(*) = 0 from information_schema.role_table_grants
   where table_schema = 'app' and table_name = 'mailbox_send_ledger'
     and grantee in ('anon', 'authenticated', 'public', 'provena_web')),
  'no web or anonymous role reaches the ledger directly'
);

select ok(
  exists(select 1 from pg_catalog.pg_policies
         where schemaname = 'app' and tablename = 'mailbox_send_ledger'
           and policyname = 'mailbox_send_ledger_backup_read'),
  'the backup role can read the ledger through its own policy'
);

-- Mailbox halt, first send and reply address --------------------------------

select throws_ok(
  $$update app.sending_inboxes set halted_at = now()
    where id = '00000000-0000-4000-8000-000000044040'::uuid$$,
  '23514',
  null,
  'a halted mailbox cannot be shown without saying why'
);

select ok(
  (select count(*) = 3 from pg_catalog.pg_attribute
   where not attisdropped and attnum > 0 and (
     (attrelid = 'app.sending_inboxes'::regclass and attname in ('halted_at', 'halt_reason'))
     or (attrelid = 'app.campaign_memberships'::regclass and attname = 'first_sent_at'))),
  'mailbox halt state and the first confirmed send are recorded'
);

select ok(
  (select attnotnull from pg_catalog.pg_attribute
   where attrelid = 'app.replies'::regclass and attname = 'address_differs'),
  'a reply always states whether it came from a different address'
);

select * from finish();
rollback;
