begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-350 (sourcing judge training data): a random calibration sample per
-- completed sourcing run.
--
-- Recruiters only label candidates that passed the code filters, so a model
-- trained on those labels never sees the rest of the pool. A hidden row is
-- never shown and its profile is redacted 30 days after its newest reference.
-- Turning redaction off is not the fix: this migration records an explicit,
-- policy-backed sample instead and lets the redaction door honour it.
--
--   1. app.sourcing_runs.label_samples_drawn_at marks that the draw ran.
--   2. app.sourcing_label_samples keeps the sampled results with provenance.
--   3. private.draw_sourcing_label_samples is the worker-only draw door.
--   4. private.protect_sourcing_label_sample guards the table and owns the
--      retention rule, so the later labelling door (PRO-351) only sets
--      labelled_at.
--   5. private.redact_expired_filtered_profile_snapshots skips a snapshot
--      while any sample still retains it.
--
-- No Candidacy is created and no sourcing_run_results row is written: the
-- review pipeline is untouched.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Draw marker on completed runs
-- ---------------------------------------------------------------------------

alter table app.sourcing_runs
  add column label_samples_drawn_at timestamptz;

comment on column app.sourcing_runs.label_samples_drawn_at is
  'PRO-350: set once by private.draw_sourcing_label_samples when the calibration draw for this completed run has been taken, possibly with zero samples. Null until the draw cron reaches the run. A run is never drawn twice.';

create index sourcing_runs_label_sample_sweep_idx
  on app.sourcing_runs (completed_at, id)
  where status = 'completed'::app.run_status and label_samples_drawn_at is null;

-- ---------------------------------------------------------------------------
-- 2. app.sourcing_label_samples
-- ---------------------------------------------------------------------------

create table app.sourcing_label_samples (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  sourcing_run_result_id uuid not null,
  role_id uuid not null,
  person_id uuid not null,
  profile_snapshot_id uuid not null,
  strategy_version_id uuid not null,
  sample_kind text not null,
  draw_seed text not null,
  drawn_at timestamptz not null,
  retain_until timestamptz not null,
  labelled_at timestamptz,
  constraint sourcing_label_samples_pkey primary key (id),
  constraint sourcing_label_samples_run_result_key
    unique (sourcing_run_id, sourcing_run_result_id),
  constraint sourcing_label_samples_run_fkey foreign key (sourcing_run_id)
    references app.sourcing_runs (id) on delete restrict,
  constraint sourcing_label_samples_result_fkey
    foreign key (sourcing_run_result_id, role_id, person_id, profile_snapshot_id, strategy_version_id)
    references app.sourcing_run_results (id, role_id, person_id, profile_snapshot_id, strategy_version_id)
    on delete restrict,
  constraint sourcing_label_samples_run_person_fkey foreign key (sourcing_run_id, person_id)
    references app.sourcing_run_results (sourcing_run_id, person_id) on delete restrict,
  constraint sourcing_label_samples_snapshot_fkey foreign key (profile_snapshot_id, person_id)
    references app.person_profile_snapshots (id, person_id) on delete restrict,
  constraint sourcing_label_samples_kind_check check (
    sample_kind in ('hidden_random', 'near_miss_random', 'match_undecided')
  ),
  constraint sourcing_label_samples_retention_check check (retain_until > drawn_at),
  constraint sourcing_label_samples_labelled_check check (
    labelled_at is null or labelled_at >= drawn_at
  )
);

comment on table app.sourcing_label_samples is
  'PRO-350: one calibration sample per sampled sourcing_run_results row, drawn at random from a completed run so labels also cover rows the recruiter never sees. Inserted only by private.draw_sourcing_label_samples. The labelling door (PRO-351) sets labelled_at on a row exactly once with `update app.sourcing_label_samples set labelled_at = <now> where id = <id> and labelled_at is null` and writes nothing else: private.protect_sourcing_label_sample then shortens retain_until. Read by private.redact_expired_filtered_profile_snapshots, which keeps a profile snapshot unredacted while retain_until is in the future. Worker-only; append-only apart from labelled_at and retain_until.';

comment on column app.sourcing_label_samples.sample_kind is
  'hidden_random: a band hidden (filtered) result. near_miss_random: an eligible near_miss result. match_undecided: an eligible match result still pending or skipped at draw time.';

comment on column app.sourcing_label_samples.draw_seed is
  'The sourcing run id as text. Within a run and kind the draw takes the rows with the smallest md5(draw_seed || '':'' || sourcing_run_result_id::text), ties broken by result id, so the same run and rows always give the same sample.';

comment on column app.sourcing_label_samples.drawn_at is
  'The p_now the draw door was given when the sample was taken.';

comment on column app.sourcing_label_samples.retain_until is
  'The profile snapshot is kept until this instant: least(drawn_at + 180 days, labelled_at + 30 days) once labelled. Written by the draw door as drawn_at + 180 days and shortened only by private.protect_sourcing_label_sample; it can never grow.';

comment on column app.sourcing_label_samples.labelled_at is
  'Null until a recruiter label is recorded for the sample. Set once by the labelling door (PRO-351); the guard trigger refuses a second write.';

create index sourcing_label_samples_snapshot_retention_idx
  on app.sourcing_label_samples (profile_snapshot_id, retain_until);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['sourcing_label_samples'] loop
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
-- 3. Retention rule and guard trigger
-- ---------------------------------------------------------------------------

-- stable, not immutable: timestamptz plus a day interval depends on the
-- session time zone.
create function private.sourcing_label_sample_retain_until(
  p_drawn_at timestamptz,
  p_labelled_at timestamptz
)
returns timestamptz
language sql
stable
set search_path = ''
as $function$
  select least(
    p_drawn_at + interval '180 days',
    coalesce(p_labelled_at + interval '30 days', p_drawn_at + interval '180 days')
  )
$function$;

comment on function private.sourcing_label_sample_retain_until(timestamptz, timestamptz) is
  'PRO-350 (decision PRO-342 b): the retention instant of a calibration sample, least(drawn_at + 180 days, labelled_at + 30 days), or drawn_at + 180 days while unlabelled. Helper for private.protect_sourcing_label_sample and the draw door; no runtime role calls it.';

revoke all privileges on function private.sourcing_label_sample_retain_until(timestamptz, timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- Shape of private.protect_person_profile_snapshot: only the retention pair
-- may change, labelled_at moves exactly once, and retain_until is derived.
create function private.protect_sourcing_label_sample()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Sourcing label samples are append-only.';
  end if;

  if (old.id, old.sourcing_run_id, old.sourcing_run_result_id, old.role_id,
      old.person_id, old.profile_snapshot_id, old.strategy_version_id,
      old.sample_kind, old.draw_seed, old.drawn_at)
     is distinct from
     (new.id, new.sourcing_run_id, new.sourcing_run_result_id, new.role_id,
      new.person_id, new.profile_snapshot_id, new.strategy_version_id,
      new.sample_kind, new.draw_seed, new.drawn_at)
  then
    raise exception using errcode = '55000',
      message = 'Sourcing label samples are append-only.';
  end if;

  if old.labelled_at is not null
    and new.labelled_at is distinct from old.labelled_at
  then
    raise exception using errcode = '55000',
      message = 'A labelled sample cannot be relabelled.';
  end if;

  new.retain_until := least(
    old.retain_until,
    private.sourcing_label_sample_retain_until(new.drawn_at, new.labelled_at)
  );
  return new;
end
$function$;

comment on function private.protect_sourcing_label_sample() is
  'PRO-350: guard for app.sourcing_label_samples. Refuses delete and any change to a column other than labelled_at and retain_until, refuses a second labelled_at, and always recomputes retain_until as least(old.retain_until, least(drawn_at + 180 days, labelled_at + 30 days)). Labelling contract for PRO-351: set labelled_at on an unlabelled row and nothing else; never write retain_until, which this trigger shortens and never extends.';

create trigger sourcing_label_samples_protect
  before update or delete on app.sourcing_label_samples
  for each row execute function private.protect_sourcing_label_sample();

revoke all privileges on function private.protect_sourcing_label_sample()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- 4. Draw door (worker only)
-- ---------------------------------------------------------------------------

create function private.draw_sourcing_label_samples(
  p_batch_size integer,
  p_per_kind integer,
  p_now timestamptz
)
returns table (runs_drawn integer, samples_drawn integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 50
    or p_per_kind is null or p_per_kind < 1 or p_per_kind > 50
    or p_now is null
  then
    raise exception using errcode = '22023',
      message = 'Sourcing label sample draw input is invalid.';
  end if;

  return query
  with claimed as (
    select run_row.id
    from app.sourcing_runs as run_row
    where run_row.status = 'completed'::app.run_status
      and run_row.label_samples_drawn_at is null
    order by run_row.completed_at, run_row.id
    limit p_batch_size
    for update of run_row skip locked
  ), candidates as (
    select
      result.id,
      result.sourcing_run_id,
      result.role_id,
      result.person_id,
      result.profile_snapshot_id,
      result.strategy_version_id,
      case
        when result.band = 'hidden' then 'hidden_random'
        when result.band = 'near_miss' and result.eligibility = 'eligible'
          then 'near_miss_random'
        when result.band = 'match' and result.eligibility = 'eligible'
          and result.review_disposition in ('pending', 'skipped')
          then 'match_undecided'
      end as sample_kind
    from app.sourcing_run_results as result
    join claimed on claimed.id = result.sourcing_run_id
    join app.person_profile_snapshots as snapshot
      on snapshot.id = result.profile_snapshot_id
    where snapshot.profile_redacted_at is null
  ), ranked as (
    select
      candidates.*,
      pg_catalog.row_number() over (
        partition by candidates.sourcing_run_id, candidates.sample_kind
        order by
          pg_catalog.md5(candidates.sourcing_run_id::text || ':' || candidates.id::text),
          candidates.id
      ) as pick
    from candidates
    where candidates.sample_kind is not null
  ), inserted as (
    insert into app.sourcing_label_samples (
      sourcing_run_id, sourcing_run_result_id, role_id, person_id,
      profile_snapshot_id, strategy_version_id, sample_kind, draw_seed,
      drawn_at, retain_until
    )
    select
      ranked.sourcing_run_id, ranked.id, ranked.role_id, ranked.person_id,
      ranked.profile_snapshot_id, ranked.strategy_version_id, ranked.sample_kind,
      ranked.sourcing_run_id::text, p_now,
      private.sourcing_label_sample_retain_until(p_now, null)
    from ranked
    where ranked.pick <= p_per_kind
    on conflict (sourcing_run_id, sourcing_run_result_id) do nothing
    returning 1
  ), stamped as (
    update app.sourcing_runs as run_row
    set label_samples_drawn_at = p_now
    from claimed
    where run_row.id = claimed.id
    returning 1
  )
  select
    (select pg_catalog.count(*)::integer from stamped),
    (select pg_catalog.count(*)::integer from inserted);
end
$function$;

comment on function private.draw_sourcing_label_samples(integer, integer, timestamptz) is
  'PRO-350: worker-only calibration draw. Locks up to p_batch_size completed sourcing runs whose label_samples_drawn_at is null (for update skip locked), takes up to p_per_kind rows per run and kind into app.sourcing_label_samples, and stamps the runs, all in one statement. Kinds: hidden_random (band hidden), near_miss_random (eligible near_miss), match_undecided (eligible match, review_disposition pending or skipped); a row whose profile snapshot is already redacted is never sampled. Order is md5(run id || '':'' || result id), then result id: deterministic, no setseed. Retention starts at p_now + 180 days. Runs without samples (legacy runs without a band, or empty pools) are stamped with zero samples. A replay finds the marker set or the unique key taken and writes nothing. Creates no Candidacy and changes no sourcing_run_results row. Returns the runs stamped and the samples inserted.';

revoke all privileges on function private.draw_sourcing_label_samples(integer, integer, timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function private.draw_sourcing_label_samples(integer, integer, timestamptz)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 5. Redaction honours the sample hold
-- ---------------------------------------------------------------------------

-- Same signature and body as 20260925120000_sourcing_checklist_bands.sql plus
-- the final not exists in the having clause.
create or replace function private.redact_expired_filtered_profile_snapshots(
  p_batch_size integer,
  p_now timestamptz
)
returns table (redacted_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  affected integer;
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 250
    or p_now is null
  then
    raise exception using errcode = '22023',
      message = 'Filtered profile snapshot redaction input is invalid.';
  end if;

  with eligible as (
    select snapshot.id, pg_catalog.max(rr.created_at) as newest_filtered_reference
    from app.person_profile_snapshots as snapshot
    join app.sourcing_run_results as rr
      on rr.profile_snapshot_id = snapshot.id
    where snapshot.profile_redacted_at is null
    group by snapshot.id
    having pg_catalog.bool_and(rr.eligibility = 'filtered')
      and pg_catalog.max(rr.created_at) <= p_now - interval '30 days'
      and not exists (
        select 1 from app.candidate_evaluations as evaluation
        where evaluation.profile_snapshot_id = snapshot.id
      )
      and not exists (
        select 1 from app.candidacies as candidacy
        where candidacy.current_profile_snapshot_id = snapshot.id
      )
      and not exists (
        select 1 from app.person_highlights as highlight
        where highlight.person_profile_snapshot_id = snapshot.id
      )
      and not exists (
        select 1 from app.sourcing_label_samples as sample
        where sample.profile_snapshot_id = snapshot.id
          and sample.retain_until > p_now
      )
  ), claimed as (
    select snapshot_row.id
    from app.person_profile_snapshots as snapshot_row
    join eligible on eligible.id = snapshot_row.id
    order by eligible.newest_filtered_reference, snapshot_row.id
    limit p_batch_size
    for update of snapshot_row skip locked
  )
  update app.person_profile_snapshots as snapshot_row
  set profile_json = '{"redacted":true}'::jsonb,
    profile_redacted_at = p_now
  from claimed
  where snapshot_row.id = claimed.id;
  get diagnostics affected = row_count;

  return query select affected;
end
$function$;

comment on function private.redact_expired_filtered_profile_snapshots(integer, timestamptz) is
  'S1 (PRO-300, PRO-350): redacts a filtered-only person profile snapshot 30 days after the newest filtered sourcing_run_results row that referenced it -- never one an eligible result, a candidate evaluation, a candidacy or a person highlight still references, and never one a calibration sample still retains (app.sourcing_label_samples.retain_until after p_now). Bounded batch, for update skip locked.';

revoke all privileges on function
  private.redact_expired_filtered_profile_snapshots(integer, timestamptz)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;

grant execute on function
  private.redact_expired_filtered_profile_snapshots(integer, timestamptz)
to provena_worker;

comment on column app.person_profile_snapshots.profile_redacted_at is
  'S1 (PRO-300, PRO-350): set only by redact_expired_filtered_profile_snapshots, and only for a snapshot referenced solely by filtered sourcing_run_results rows, 30 days after the newest one and never while an app.sourcing_label_samples row retains it (retain_until in the future). Only profile_json is redacted -- the denormalised name/title columns mirror app.people, which this ticket does not touch.';

-- ---------------------------------------------------------------------------
-- 6. Self-check and revision
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.sourcing_label_samples') is null then
    raise exception 'PRO-350: app.sourcing_label_samples is missing';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = 'app.sourcing_runs'::pg_catalog.regclass
      and attribute.attname = 'label_samples_drawn_at'
      and not attribute.attisdropped
  ) then
    raise exception 'PRO-350: app.sourcing_runs.label_samples_drawn_at is missing';
  end if;
  if pg_catalog.to_regprocedure(
       'private.draw_sourcing_label_samples(integer,integer,timestamptz)') is null
    or pg_catalog.to_regprocedure(
       'private.sourcing_label_sample_retain_until(timestamptz,timestamptz)') is null
    or pg_catalog.to_regprocedure('private.protect_sourcing_label_sample()') is null
    or pg_catalog.to_regprocedure(
       'private.redact_expired_filtered_profile_snapshots(integer,timestamptz)') is null
  then
    raise exception 'PRO-350: a calibration sample function is missing';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = 'app.sourcing_label_samples'::pg_catalog.regclass
      and trigger_row.tgname = 'sourcing_label_samples_protect'
      and not trigger_row.tgisinternal
  ) then
    raise exception 'PRO-350: the sourcing_label_samples guard trigger is missing';
  end if;
  if pg_catalog.pg_get_functiondef(
       'private.redact_expired_filtered_profile_snapshots(integer,timestamptz)'::pg_catalog.regprocedure
     ) not like '%app.sourcing_label_samples%'
  then
    raise exception 'PRO-350: the redaction door does not honour calibration samples';
  end if;
end
$check$;

-- Purely additive: a new table, a nullable column, a door no deployed build
-- calls, and a same-signature replacement of the redaction door. The floor
-- stays where the previous head row put it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012150700', '20261012150000', null);

reset search_path;
reset role;

commit;
