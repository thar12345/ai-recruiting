-- finalize_sourcing_run_evaluation_unchecked completes a run of either kind
-- only with exact evaluation coverage and otherwise fails it
-- sourcing_scoring_incomplete (the behavior suite 179 drives end to end);
-- a judgement batch claim leases for 200 seconds. Both doors keep their
-- signatures, grants and ledger floor.
begin;

select plan(8);

select ok(exists (select 1 from app.schema_revisions
  where revision = '20261013221711' and minimum_runtime_revision = '20261013194934'
    and release_sha is null),
  'the fail-closed judgement revision keeps the floor at the nullable judgement prompt');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.finalize_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure
  ) not like '%admit_checklist_survivor%',
  'finalize no longer admits an unjudged checklist row on its provisional band');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.finalize_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure
  ) like '%sourcing_run_evaluation_coverage%',
  'finalize judges evaluation coverage for every run kind');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.begin_sourcing_judgement_batch(uuid, integer)'::pg_catalog.regprocedure
  ) like $lease$%interval '200 seconds'%$lease$,
  'a judgement batch claim leases for 200 seconds');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.begin_sourcing_judgement_batch(uuid, integer)'::pg_catalog.regprocedure
  ) not like $lease$%interval '120 seconds'%$lease$,
  'the 120 second batch lease is gone');

-- ---------------------------------------------------------------------------
-- Grants: the unchecked finalize body is reached only through its checked
-- wrapper, and both worker doors stay worker-only.
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.finalize_sourcing_run_evaluation_unchecked(uuid)', 'EXECUTE'
      )::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_worker'), (2, 'provena_web'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated')
    ) as role_row(ordinal, role_name)
  ),
  'provena_worker:false,provena_web:false,provena_backup:false,anon:false,authenticated:false',
  'no runtime role executes the unchecked finalize body directly');

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name, 'private.finalize_sourcing_run_evaluation(uuid)', 'EXECUTE'
      )::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_worker'), (2, 'provena_web'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated')
    ) as role_row(ordinal, role_name)
  ),
  'provena_worker:true,provena_web:false,provena_backup:false,anon:false,authenticated:false',
  'the checked finalize door stays worker-only');

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name, 'private.begin_sourcing_judgement_batch(uuid, integer)', 'EXECUTE'
      )::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_worker'), (2, 'provena_web'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated')
    ) as role_row(ordinal, role_name)
  ),
  'provena_worker:true,provena_web:false,provena_backup:false,anon:false,authenticated:false',
  'begin_sourcing_judgement_batch stays worker-only');

select * from finish();
rollback;
