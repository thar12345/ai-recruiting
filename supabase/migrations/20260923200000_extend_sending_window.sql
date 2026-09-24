begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- 09:00-20:00 Toronto is 08:00-19:00 America/Chicago. Change the lasting
-- weekday window only after any scoped local calendar has restored its
-- original policy. Existing grants retain their immutable days.
do $preflight$
begin
  if exists (
    select 1 from app.scoped_sending_calendar_amendments a
    where not exists (
      select 1 from app.scoped_sending_calendar_restorations r
      where r.calendar_id = a.calendar_id
    )
  ) or exists (
    select 1 from app.scoped_sending_grants g
    where g.valid_until > pg_catalog.clock_timestamp()
      and not exists (
        select 1 from app.scoped_sending_grant_revocations r
        where r.grant_id = g.id
      )
  ) or exists (
    select 1 from app.sending_release_authorizations a
    where a.valid_until > pg_catalog.clock_timestamp()
      and not exists (
        select 1 from app.sending_release_authorization_revocations r
        where r.authorization_id = a.id
      )
  ) or exists (
    select 1 from app.provider_campaigns p
    where p.launch_state = 'live' or p.observed_state = 'active'
  ) then
    raise exception using errcode = '55000',
      message = 'sending_window_change_requires_quiescence';
  end if;

  if (select pg_catalog.count(*) from app.sending_policy) <> 1
    or not exists (
      select 1 from app.sending_policy p
      where p.id
        and p.send_time_zone = 'America/Chicago'
        and p.send_weekdays = '{1,2,3,4,5}'::smallint[]
        and p.window_start_minute = 480
        and p.window_end_minute = 960
    ) then
    raise exception using errcode = '55000',
      message = 'sending_window_change_policy_mismatch';
  end if;

  -- Independently authored Sending, Candidate Review and Slack revisions interleaved
  -- after merge. Preserve their applied files and raise only their recorded
  -- compatibility floors after both lineages are present.
  if not exists (
    select 1 from app.schema_revisions
    where revision = '20260921150000'
  ) or (
    select pg_catalog.count(*) from app.schema_revisions
    where revision in (
      '20260921164625', '20260921200113',
      '20260921221332', '20260922004517'
    ) and minimum_runtime_revision = '20260920150000'
  ) <> 4 or not exists (
    select 1 from app.schema_revisions
    where revision = '20260923010000'
      and minimum_runtime_revision = '20260920150000'
  ) or not exists (
    select 1 from app.schema_revisions
    where revision = '20260923041845'
      and minimum_runtime_revision = '20260923041845'
  ) or (
    select pg_catalog.count(*) from app.schema_revisions
    where revision in ('20260923050000', '20260923060000', '20260923070000')
      and minimum_runtime_revision = '20260923020000'
  ) <> 3 then
    raise exception using errcode = '55000',
      message = 'sending_window_change_schema_lineage_mismatch';
  end if;
end
$preflight$;

update app.schema_revisions
set minimum_runtime_revision = '20260921150000'
where revision in (
  '20260921164625', '20260921200113',
  '20260921221332', '20260922004517',
  '20260923010000'
);

update app.schema_revisions
set minimum_runtime_revision = '20260923041845'
where revision in ('20260923050000', '20260923060000', '20260923070000');

update app.sending_policy
set window_start_minute = 480,
    window_end_minute = 1140,
    updated_at = pg_catalog.clock_timestamp()
where id;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260923200000', '20260923073824', null);
reset search_path;
reset role;
commit;
