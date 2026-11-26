begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-645. A judge rejection nobody reviewed keeps the profile it was judged on
-- and the quotes of that profile for ever, because the filtered snapshot job
-- leaves every snapshot an autonomous result references. This is the second door
-- the existing redaction step calls. Thirty days after the cycle judged a person
-- "no", and only while the result is still hidden, it blanks the profile
-- snapshot the way the first door does, and blanks the judgement's own copy of
-- the profile: the evidence quotes of its readings and hits, and its reason, each
-- replaced by a marker the table's checks accept. A drawn judge rejection gets no
-- exemption.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_results') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judgements') is null
    or pg_catalog.to_regclass('app.person_profile_snapshots') is null
    or pg_catalog.to_regclass('app.sourcing_label_samples') is null
    or pg_catalog.to_regprocedure(
      'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_result_reviewable(text,boolean)') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
        and attribute_row.attname = 'reject_sample' and not attribute_row.attisdropped) then
    raise exception 'An object the autonomous reject redaction relies on is missing.';
  end if;
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone)') is not null
    or pg_catalog.to_regprocedure(
      'private.redact_expired_autonomous_reject_profiles(integer,timestamp with time zone)') is not null then
    raise exception 'The autonomous reject redaction already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Which snapshots are due
-- ---------------------------------------------------------------------------

-- The snapshots that can be blanked now, oldest judgement first. A snapshot is due
-- only when every autonomous result that references it is hidden and was judged
-- no at least 30 days ago, and nothing else holds it: no evaluation, candidacy or
-- highlight, no calibration sample still retained, and no sourcing result that is
-- not itself a filtered one 30 days old. Read twice by the door, before and after
-- it holds the rows. A helper; granted to no runtime role.
create function private.autonomous_sourcing_expired_reject_snapshots(
  p_now timestamptz
)
returns table (snapshot_id uuid, newest_judged_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $function$
  select candidate.snapshot_id, pg_catalog.max(candidate.judged_at)
  from (
    select result_row.profile_snapshot_id as snapshot_id,
      result_row.status,
      (select pg_catalog.max(judgement_row.created_at)
        from app.autonomous_sourcing_judgements as judgement_row
        where judgement_row.result_id = result_row.id
          and judgement_row.status = 'judged') as judged_at
    from app.autonomous_sourcing_results as result_row
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = result_row.profile_snapshot_id
      and snapshot_row.profile_redacted_at is null
  ) as candidate
  group by candidate.snapshot_id
  having pg_catalog.bool_and(
      candidate.status = 'hidden'
      and candidate.judged_at is not null
      and candidate.judged_at <= p_now - interval '30 days')
    and not exists (
      select 1 from app.candidate_evaluations as evaluation
      where evaluation.profile_snapshot_id = candidate.snapshot_id)
    and not exists (
      select 1 from app.candidacies as candidacy
      where candidacy.current_profile_snapshot_id = candidate.snapshot_id)
    and not exists (
      select 1 from app.person_highlights as highlight
      where highlight.person_profile_snapshot_id = candidate.snapshot_id)
    and not exists (
      select 1 from app.sourcing_label_samples as sample
      where sample.profile_snapshot_id = candidate.snapshot_id
        and sample.retain_until > p_now)
    and not exists (
      select 1 from app.sourcing_run_results as run_result
      where run_result.profile_snapshot_id = candidate.snapshot_id
        and (run_result.eligibility <> 'filtered'
          or run_result.created_at > p_now - interval '30 days'));
$function$;

comment on function private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone) is
  'PRO-645. The person profile snapshots an unreviewed autonomous judge rejection can be blanked from now: every autonomous result referencing the snapshot is hidden and was judged no at least 30 days before p_now, and no evaluation, candidacy, highlight, retained calibration sample or sourcing result that is not a filtered one 30 days old holds it. With the newest judgement time, for oldest-first order. A helper; granted to no runtime role.';

-- ---------------------------------------------------------------------------
-- 2. The door
-- ---------------------------------------------------------------------------

-- Blanks up to p_batch_size due snapshots and what the judge quoted from them.
-- It never waits. It takes the snapshot rows and then every result row that
-- references them with skip locked, so a Member's decision that holds a result,
-- and a search storing a result against the profile under its share lock, make the
-- door leave that snapshot for the next hour. It then reads what is due again
-- under those locks, and keeps only the snapshots whose every result it holds.
-- A result of a blanked profile that was drawn into the reject sample is released
-- from it in the same transaction: the person can no longer be shown, and a
-- Member's approval that was waiting on the result row then finds a result that
-- is not reviewable instead of opening a candidacy on a blanked profile.
-- Returns how many snapshots were blanked.
create function private.redact_expired_autonomous_reject_profiles(
  p_batch_size integer,
  p_now timestamptz
)
returns table (redacted_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  claimed_snapshots uuid[];
  held_results uuid[];
  final_snapshots uuid[];
  snapshot_count integer := 0;
  result_count integer := 0;
  released_count integer := 0;
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 250
    or p_now is null
  then
    raise exception using errcode = '22023',
      message = 'Autonomous reject profile redaction input is invalid.';
  end if;

  select coalesce(pg_catalog.array_agg(claimed.id), array[]::uuid[])
  into claimed_snapshots
  from (
    select snapshot_row.id
    from private.autonomous_sourcing_expired_reject_snapshots(p_now) as due
    join app.person_profile_snapshots as snapshot_row on snapshot_row.id = due.snapshot_id
    order by due.newest_judged_at, snapshot_row.id
    limit p_batch_size
    for update of snapshot_row skip locked
  ) as claimed;

  select coalesce(pg_catalog.array_agg(held.id), array[]::uuid[])
  into held_results
  from (
    select result_row.id
    from app.autonomous_sourcing_results as result_row
    where result_row.profile_snapshot_id = any (claimed_snapshots)
    order by result_row.id
    for update skip locked
  ) as held;

  select coalesce(pg_catalog.array_agg(due.snapshot_id), array[]::uuid[])
  into final_snapshots
  from private.autonomous_sourcing_expired_reject_snapshots(p_now) as due
  where due.snapshot_id = any (claimed_snapshots)
    and not exists (
      select 1 from app.autonomous_sourcing_results as result_row
      where result_row.profile_snapshot_id = due.snapshot_id
        and result_row.id <> all (held_results));

  if pg_catalog.cardinality(final_snapshots) = 0 then
    return query select 0;
    return;
  end if;

  with released as (
    update app.autonomous_sourcing_results as result_row set
      reject_sample = false,
      lock_version = result_row.lock_version + 1,
      updated_at = p_now
    where result_row.profile_snapshot_id = any (final_snapshots)
      and result_row.reject_sample
    returning result_row.id
  )
  select pg_catalog.count(*)::integer into released_count from released;

  select pg_catalog.count(*)::integer into result_count
  from app.autonomous_sourcing_results as result_row
  where result_row.profile_snapshot_id = any (final_snapshots);

  update app.autonomous_sourcing_judgements as judgement_row set
    must_have_readings_json = (
      select coalesce(pg_catalog.jsonb_agg(
        case when pg_catalog.jsonb_typeof(reading.entry -> 'evidence') = 'string'
          then pg_catalog.jsonb_set(reading.entry, '{evidence}', '"[redacted]"'::jsonb)
          else reading.entry end
        order by reading.position), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(judgement_row.must_have_readings_json)
        with ordinality as reading(entry, position)),
    anti_patterns_json = (
      select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_set(hit.entry, '{evidence}', '"[redacted]"'::jsonb)
        order by hit.position), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(judgement_row.anti_patterns_json)
        with ordinality as hit(entry, position)),
    reason = '[redacted]'
  where judgement_row.status = 'judged'
    and judgement_row.result_id in (
      select result_row.id from app.autonomous_sourcing_results as result_row
      where result_row.profile_snapshot_id = any (final_snapshots));

  update app.person_profile_snapshots as snapshot_row set
    profile_json = '{"redacted":true}'::jsonb,
    profile_redacted_at = p_now
  where snapshot_row.id = any (final_snapshots);
  get diagnostics snapshot_count = row_count;

  insert into app.audit_events (
    action, resource_type, actor_kind, after_json, occurred_at
  ) values (
    'autonomous_sourcing.reject_profiles_redacted', 'autonomous_sourcing_result',
    'system'::app.actor_kind,
    pg_catalog.jsonb_build_object(
      'snapshotCount', snapshot_count,
      'resultCount', result_count,
      'releasedSampleCount', released_count),
    p_now);

  return query select snapshot_count;
end
$function$;

comment on function private.redact_expired_autonomous_reject_profiles(integer, timestamp with time zone) is
  'PRO-645. Worker maintenance door, called by the hourly redaction step after the filtered snapshot door. Blanks, for up to p_batch_size snapshots, the profile of an unreviewed autonomous judge rejection 30 days after its judgement, the evidence quotes of the judgement''s readings and hits and its reason, each replaced by the marker [redacted] because the table requires a reason and a quote for a met or not met reading, and releases a drawn result from the reject sample so nothing can approve it. A drawn result gets no exemption. Never waits: snapshots and results are taken with skip locked, and a snapshot with a result a decision or a search holds is left for the next call. Writes one audit row with counts when it blanks anything. Returns the number of snapshots blanked.';

-- ---------------------------------------------------------------------------
-- 3. Grants and self-check
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone),
  private.redact_expired_autonomous_reject_profiles(integer, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.redact_expired_autonomous_reject_profiles(integer, timestamp with time zone)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone)') is null
    or pg_catalog.to_regprocedure(
      'private.redact_expired_autonomous_reject_profiles(integer,timestamp with time zone)') is null then
    raise exception 'The autonomous reject redaction objects are incomplete.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone)', 'EXECUTE')
  ) then
    raise exception 'The due snapshot helper is callable by a runtime role.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.redact_expired_autonomous_reject_profiles(integer,timestamp with time zone)', 'EXECUTE')
  ) or not pg_catalog.has_function_privilege('provena_worker',
      'private.redact_expired_autonomous_reject_profiles(integer,timestamp with time zone)', 'EXECUTE') then
    raise exception 'The redaction door is not callable by exactly the worker runtime.';
  end if;
end
$check$;

-- One new worker door and one helper no deployed build calls, and no table,
-- column or existing body changes. A deployed worker never calls the door and a
-- deployed web build never reads what it writes, so the ledger floor and the web
-- minimum stay; the new worker calls the door, so only its minimum moves to this
-- revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261121181806', '20261117030958', null);

reset search_path;
reset role;

commit;
