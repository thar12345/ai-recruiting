begin;
select plan(7);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260923200000'
      and minimum_runtime_revision = '20260923073824'
  ),
  'the historical weekday window revision keeps its original runtime floor'
);

select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions
    where revision in (
      '20260921164625', '20260921200113',
      '20260921221332', '20260922004517'
    ) and minimum_runtime_revision = '20260921150000'),
  4,
  'the merged Candidate Review lineage retains its migrations with nondecreasing runtime floors'
);

select is(
  (select minimum_runtime_revision from app.schema_revisions
    where revision = '20260923010000'),
  '20260921150000',
  'the interleaved Slack revision keeps the combined compatibility floor monotonic'
);

select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions
    where revision in ('20260923050000', '20260923060000', '20260923070000')
      and minimum_runtime_revision = '20260923041845'),
  3,
  'the merged Sending lineage retains its migrations with nondecreasing runtime floors'
);

select is(
  (select send_time_zone from app.sending_policy where id),
  'America/Chicago',
  'the lasting window uses the original Chicago time zone'
);

select is(
  (select pg_catalog.jsonb_build_object(
    'weekdays', pg_catalog.to_jsonb(send_weekdays),
    'start', window_start_minute,
    'end', window_end_minute,
    'cap', inbox_daily_send_cap
  ) from app.sending_policy where id),
  '{"weekdays":[1,2,3,4,5,6,7],"start":480,"end":1140,"cap":150}'::jsonb,
  'the expanded weekly policy retains the requested hours at provider capacity'
);

set local role provena_migrator;
select is(
  (select pg_catalog.jsonb_build_object(
    'opens', window_start_at,
    'closes', window_end_at
  ) from private.sending_day_window(
    date '2026-09-25', 'America/Chicago', 480, 1140,
    '{1,2,3,4,5}'::smallint[]
  )),
  '{"opens":"2026-09-25T13:00:00+00:00","closes":"2026-09-26T00:00:00+00:00"}'::jsonb,
  'the Friday window spans 9 a.m. to 8 p.m. Toronto time'
);
reset role;

select * from finish();
rollback;
