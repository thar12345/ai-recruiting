-- PRO-515: three Sourcing indexes no query can use are gone, the foreign keys
-- they happened to cover are intact, and the indexes the same tables still rely
-- on remain.
begin;

select plan(15);

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261104233600'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the revision row keeps the previous runtime floor because only indexes change'
);

select hasnt_index('app', 'sourcing_run_results', 'sourcing_run_results_filtered_snapshot_idx',
  'the partial created_at and profile snapshot index on sourcing_run_results is dropped');
select hasnt_index('app', 'sourcing_runs', 'sourcing_runs_lineage_root_idx',
  'the partial lineage_root_run_id index on sourcing_runs is dropped');
select hasnt_index('app', 'sourcing_judgement_batches', 'sourcing_judgement_batches_run_idx',
  'the run and evaluation job index on sourcing_judgement_batches is dropped');

select fk_ok('app', 'sourcing_run_results', array['profile_snapshot_id', 'person_id'],
  'app', 'person_profile_snapshots', array['id', 'person_id'],
  'sourcing_run_results still references the profile snapshot');
select fk_ok('app', 'sourcing_runs', 'lineage_root_run_id', 'app', 'sourcing_runs', 'id',
  'sourcing_runs still references its lineage root');
select fk_ok('app', 'sourcing_judgement_batches', 'run_id', 'app', 'sourcing_runs', 'id',
  'sourcing_judgement_batches still references its run');

select is(
  (select pg_catalog.array_agg(constraint_row.confdeltype::text order by constraint_row.conname collate pg_catalog."C")
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.conname in (
     'sourcing_run_results_profile_snapshot_id_fkey',
     'sourcing_runs_lineage_root_run_id_fkey',
     'sourcing_judgement_batches_run_id_fkey'
   )),
  array['r', 'r', 'a'],
  'the three foreign keys stay restrict, restrict and no action, so no cascade reaches a child table'
);

select has_index('app', 'sourcing_run_results', 'sourcing_run_results_candidacy_idx',
  'the candidacy index on sourcing_run_results remains');
select has_index('app', 'sourcing_run_results', 'sourcing_run_results_review_queue_idx',
  'the review queue index on sourcing_run_results remains');
select has_index('app', 'sourcing_run_results', 'sourcing_run_results_run_person_key',
  'the run and person key on sourcing_run_results remains');
select has_index('app', 'sourcing_runs', 'sourcing_runs_one_child_per_parent_idx',
  'the one child per parent index on sourcing_runs remains');
select has_index('app', 'sourcing_runs', 'sourcing_runs_role_run_number_key',
  'the role run number key on sourcing_runs remains');
select has_index('app', 'sourcing_judgement_batches', 'sourcing_judgement_batches_pkey',
  'the evaluation job and batch key on sourcing_judgement_batches remains');
select has_index('app', 'sourcing_judgement_batches', 'sourcing_judgement_batches_due_idx',
  'the lease index on sourcing_judgement_batches remains');

select * from finish();
rollback;
