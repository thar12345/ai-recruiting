begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-515: drop three Sourcing indexes that no query can use. Each has had
-- idx_scan = 0 in production since the 2026-10-02 statistics reset and costs a
-- write on every insert and update of its table.
--
-- app.sourcing_run_results_filtered_snapshot_idx (created_at, profile_snapshot_id)
-- where eligibility = 'filtered' was meant for the redaction sweep. The sweep in
-- private.redact_expired_filtered_profile_snapshots joins every row of each
-- unredacted snapshot and tests bool_and(eligibility = 'filtered'), so its join
-- has no eligibility predicate the partial index could match and does not lead
-- with created_at.
--
-- app.sourcing_runs_lineage_root_idx (lineage_root_run_id) where
-- lineage_root_run_id is not null is never matched: every lineage reader filters
-- on coalesce(lineage_root_run_id, id), an expression the index does not cover.
--
-- app.sourcing_judgement_batches_run_idx (run_id, evaluation_job_id) is never
-- matched: batch reads key on evaluation_job_id, which the primary key
-- (evaluation_job_id, batch_index) leads with, and the run_id reads in
-- private.stop_sourcing_run and private.request_sourcing_run_rescore also filter
-- on status = 'processing', which sourcing_judgement_batches_due_idx serves.
--
-- No foreign key index is added. The foreign keys these indexes happened to
-- cover stay in place. Every foreign key on the four hot Sourcing tables is
-- restrict or no action and their parents take no deletes, so no cascade scans
-- a child table.
--
-- DROP INDEX takes a brief ACCESS EXCLUSIVE lock and scans nothing; lock_timeout
-- aborts the migration rather than queueing behind a long transaction. Only the
-- catalogue check and the revision row follow the drops, so the locks are held
-- briefly until commit.
-- ---------------------------------------------------------------------------

drop index app.sourcing_run_results_filtered_snapshot_idx;
drop index app.sourcing_runs_lineage_root_idx;
drop index app.sourcing_judgement_batches_run_idx;

do $check$
begin
  if pg_catalog.to_regclass('app.sourcing_run_results_filtered_snapshot_idx') is not null then
    raise exception 'sourcing_run_results_filtered_snapshot_idx still exists';
  end if;
  if pg_catalog.to_regclass('app.sourcing_runs_lineage_root_idx') is not null then
    raise exception 'sourcing_runs_lineage_root_idx still exists';
  end if;
  if pg_catalog.to_regclass('app.sourcing_judgement_batches_run_idx') is not null then
    raise exception 'sourcing_judgement_batches_run_idx still exists';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as fk
    where fk.contype = 'f'
      and fk.conrelid = 'app.sourcing_run_results'::pg_catalog.regclass
      and fk.conname = 'sourcing_run_results_profile_snapshot_id_fkey'
  ) then
    raise exception 'sourcing_run_results_profile_snapshot_id_fkey is missing';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as fk
    where fk.contype = 'f'
      and fk.conrelid = 'app.sourcing_runs'::pg_catalog.regclass
      and fk.conname = 'sourcing_runs_lineage_root_run_id_fkey'
  ) then
    raise exception 'sourcing_runs_lineage_root_run_id_fkey is missing';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as fk
    where fk.contype = 'f'
      and fk.conrelid = 'app.sourcing_judgement_batches'::pg_catalog.regclass
      and fk.conname = 'sourcing_judgement_batches_run_id_fkey'
  ) then
    raise exception 'sourcing_judgement_batches_run_id_fkey is missing';
  end if;
end;
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261104020600', '20261101021046', null);

reset search_path;
reset role;

commit;
