-- PRO-343: the judge's input projection and the checklist evaluator are pinned
-- in the judgement lineage. The settle door gains a 12th argument that is
-- stored as ai_runs.output_json.projectionVersion, the 11-argument signature
-- stays as a wrapper, and checklist evidence v6 carries a positive
-- evaluatorVersion. The end-to-end settle, replay and evidence-constraint
-- cases run through the real fixture in 179_sourcing_judgement_requirements.
begin;

select plan(24);

grant provena_worker to postgres with inherit false, set true;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150000'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the judgement versions revision pins the runtime floor to itself');

select has_function('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint','integer'],
  'the 12-argument settle door exists');
select has_function('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint'],
  'the 11-argument rolling-compatibility signature stays');

select function_privs_are('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint','integer'],
  'provena_worker', array['EXECUTE'], 'the worker can call the 12-argument settle door');
select function_privs_are('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint'],
  'provena_worker', array['EXECUTE'], 'the worker can call the 11-argument wrapper');
select function_privs_are('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint','integer'],
  'provena_web', array[]::text[], 'the web runtime cannot call the 12-argument settle door');
select function_privs_are('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint'],
  'provena_web', array[]::text[], 'the web runtime cannot call the 11-argument wrapper');
select function_privs_are('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint','integer'],
  'authenticated', array[]::text[], 'the browser role cannot call the 12-argument settle door');
select function_privs_are('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint','integer'],
  'anon', array[]::text[], 'the anonymous role cannot call the 12-argument settle door');
select function_privs_are('private', 'settle_sourcing_judgement_batch',
  array['uuid','integer','uuid','uuid','jsonb','jsonb','text','boolean','integer','integer','bigint','integer'],
  'provena_backup', array[]::text[], 'the backup role cannot call the 12-argument settle door');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure
  ) like '%''settlementHash'',settlement_hash,''projectionVersion'',p_projection_version%',
  'the 12-argument door stores the projection version beside the settlement hash');
select ok(
  pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure
  ) like '%''costMinor'',p_cost_minor)::text%',
  'the settlement hash input still ends at the cost, so an 11-argument replay of a 12-argument settlement is a replay');
select ok(
  pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure
  ) like '%schemaVersion%not in (3, 4, 5, 6, 7)%',
  'the 12-argument door accepts staged evidence v3 to v7');
select ok(
  pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)'::pg_catalog.regprocedure
  ) like '%1::integer%'
  and pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)'::pg_catalog.regprocedure
  ) not like '%plpgsql%',
  'the 11-argument signature is a thin SQL wrapper that records projection version 1');
select ok(
  pg_catalog.pg_get_functiondef(
    'private.sourcing_run_evaluation_completeness(uuid,uuid)'::pg_catalog.regprocedure
  ) like '%in (''3'',''4'',''5'',''6'',''7'')%',
  'the completeness check accepts evidence v3 to v7');
select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%ARRAY[1, 2, 3, 4, 5, 6, 7]%'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%ANY (ARRAY[3, 4, 5, 6, 7])%'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%evaluatorVersion%'
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.candidate_evaluations'::pg_catalog.regclass
      and constraint_row.conname = 'candidate_evaluations_kind_check'
  ),
  'the evaluation constraint admits schema versions 1 to 7 and requires an evaluatorVersion on v6');

set local role provena_worker;

select throws_ok(
  $sql$select * from private.settle_sourcing_judgement_batch(
    '00000000-0000-4000-8000-000000018701'::uuid, 0,
    '00000000-0000-4000-8000-000000018702'::uuid,
    '00000000-0000-4000-8000-000000018703'::uuid,
    '[]'::jsonb, '{}'::jsonb, null, false, 0, 0, 0, 0)$sql$,
  '22023', 'invalid_sourcing_batch_settlement',
  'a projection version of zero is refused');
select throws_ok(
  $sql$select * from private.settle_sourcing_judgement_batch(
    '00000000-0000-4000-8000-000000018701'::uuid, 0,
    '00000000-0000-4000-8000-000000018702'::uuid,
    '00000000-0000-4000-8000-000000018703'::uuid,
    '[]'::jsonb, '{}'::jsonb, null, false, 0, 0, 0, -1)$sql$,
  '22023', 'invalid_sourcing_batch_settlement',
  'a negative projection version is refused');
select throws_ok(
  $sql$select * from private.settle_sourcing_judgement_batch(
    '00000000-0000-4000-8000-000000018701'::uuid, 0,
    '00000000-0000-4000-8000-000000018702'::uuid,
    '00000000-0000-4000-8000-000000018703'::uuid,
    '[]'::jsonb, '{}'::jsonb, null, false, 0, 0, 0, null::integer)$sql$,
  '22023', 'invalid_sourcing_batch_settlement',
  'a null projection version is refused');

select is(
  (select outcome from private.settle_sourcing_judgement_batch(
    '00000000-0000-4000-8000-000000018701'::uuid, 0,
    '00000000-0000-4000-8000-000000018702'::uuid,
    '00000000-0000-4000-8000-000000018703'::uuid,
    '[]'::jsonb, '{}'::jsonb, null, false, 0, 0, 0, 1)),
  'stale',
  'a valid projection version on an unknown job settles as stale');
select is(
  (select outcome from private.settle_sourcing_judgement_batch(
    '00000000-0000-4000-8000-000000018701'::uuid, 0,
    '00000000-0000-4000-8000-000000018702'::uuid,
    '00000000-0000-4000-8000-000000018703'::uuid,
    '[]'::jsonb, '{}'::jsonb, null, false, 0, 0, 0)),
  'stale',
  'the 11-argument wrapper delegates to the 12-argument door');

reset role;

select ok(
  pg_catalog.obj_description(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure,
    'pg_proc'
  ) like '%projectionVersion%',
  'the 12-argument door is documented');
select ok(
  pg_catalog.obj_description(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)'::pg_catalog.regprocedure,
    'pg_proc'
  ) like '%Rolling-compatibility%',
  'the 11-argument wrapper is documented as rolling-compatibility');
select ok(
  pg_catalog.col_description('app.candidate_evaluations'::pg_catalog.regclass,
    (select attnum from pg_catalog.pg_attribute
      where attrelid = 'app.candidate_evaluations'::pg_catalog.regclass
        and attname = 'checklist_evidence_json')) like '%PRO-343 v6%',
  'the evidence column comment names v6');

select * from finish();
rollback;
