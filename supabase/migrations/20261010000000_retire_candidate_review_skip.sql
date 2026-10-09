begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-333 (P4 of the candidate review revamp): retire Skip and the
-- per-candidate review queue and detail reads.
--
-- Review decisions are made on the Sourcing results table and card view
-- (PRO-329, PRO-331); the review screen, Skip and the review passes are gone
-- from the web app (PRO-332). Nothing calls these six functions any more:
--
--   private.skip_reviewed_candidate                 20260922004517, patched by 20260929000000
--   private.load_candidate_review_queue (5 args)    20260922004517, a wrapper over the next
--   private.load_candidate_review_queue (7 args)    20260923073824, the coverage guard
--   private.load_candidate_review_queue_unchecked   20260922004517, renamed by 20260923073824
--   private.load_candidate_review_detail            20260923073824, the coverage guard
--   private.load_candidate_review_detail_unchecked  20260922004517, renamed by 20260923073824
--
-- Stored history is untouched (owner decision D4): 'skipped' stays a legal
-- app.sourcing_run_results.review_disposition, app.review_action keeps its
-- 'skip' label for the rows the retired command wrote, and
-- approve_reviewed_candidate and reject_reviewed_candidate keep accepting an
-- expected disposition of 'skipped', so an already-skipped row is decided like
-- a pending one. No row is rewritten.
--
-- A web build from before PRO-332 calls these functions, so the head and every
-- runtime floor move here: such a build fails readiness rather than failing at
-- a Member's click. The maintenance cutover is in the Operations runbook.
-- ---------------------------------------------------------------------------

-- Dependents first: the 5-argument SQL wrapper calls the 7-argument guard,
-- which calls the unchecked body; the detail guard calls its unchecked body.
drop function private.load_candidate_review_queue(uuid, uuid, uuid, uuid, uuid);
drop function private.load_candidate_review_queue(uuid, uuid, uuid, uuid, uuid, text, uuid);
drop function private.load_candidate_review_queue_unchecked(uuid, uuid, uuid, uuid, uuid, text, uuid);
drop function private.load_candidate_review_detail(uuid, uuid, uuid, uuid, uuid);
drop function private.load_candidate_review_detail_unchecked(uuid, uuid, uuid, uuid, uuid);
drop function private.skip_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid);

-- What review still runs on must be exactly where this migration leaves it.
do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
       'private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)') is null
    or pg_catalog.to_regprocedure(
       'private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean)') is null
  then
    raise exception 'PRO-333: a review door this migration relies on is missing';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_constraint as c
    where c.conrelid = 'app.sourcing_run_results'::pg_catalog.regclass
      and c.conname = 'sourcing_run_results_disposition_check'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%''skipped''%'
  ) then
    raise exception 'PRO-333: skipped must remain a legal stored review disposition (D4)';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261010000000', '20261010000000', null);

reset search_path;
reset role;

commit;
