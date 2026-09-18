-- SND-M11: confirm an enrollment control read-back observed in the dispatch
-- millisecond.
--
-- `private.mark_enrollment_control_request_dispatched` stamps `dispatched_at`
-- from `clock_timestamp()`, which carries microseconds. The instant a worker
-- reports for its provider read-back comes from a JavaScript `Date`, which
-- carries milliseconds, so evidence for a dispatch at 12:00:00.123456 arrives
-- as 12:00:00.123 -- strictly earlier than the dispatch instant although it was
-- observed after it. The settlement rule compared the two exactly, so that
-- read-back settled `unconfirmed`, raised an operator task after two attempts
-- and left Stop liability open.
--
-- A real provider round trip crosses a millisecond boundary, so only a run
-- whose provider is an in-process fake could observe it: it is the reason the
-- Triage phase 2 acceptance stories failed intermittently with
-- `enrollment_control_retry:unconfirmed` while a tree-identical run passed.
--
-- The comparison now truncates the dispatch instant to the precision the
-- read-back can actually express. A read-back observed in the same millisecond
-- as dispatch confirms; one observed a whole millisecond earlier -- the only
-- resolution at which a caller can express "before" -- still cannot. Every
-- other rule is untouched: the read-back must still be lead-scoped, name this
-- provider campaign, carry this control's generation and exact claim, and carry
-- the conclusive lead evidence for its kind.
--
-- `dispatched_at` itself keeps its full precision, so nothing that reads or
-- orders by the stored column changes. No table, column, signature or grant
-- moves, so neither runtime needs this revision and the stored compatibility
-- floor stays where it is.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260918140000','20260917042941',null);

do $confirm_readback_in_dispatch_millisecond$
declare
  definition text;
  needle constant text :=
    '    and readback_observed_at >= transition_row.dispatched_at';
  replacement constant text :=
    '    and readback_observed_at'
    || ' >= pg_catalog.date_trunc(''milliseconds'', transition_row.dispatched_at)';
begin
  -- M13 renamed the settlement body and wraps it; the comparison lives in the
  -- renamed body, so the patch targets that exact function rather than its
  -- wrapper.
  definition := pg_catalog.pg_get_functiondef(
    'private.record_enrollment_control_readback_pre_m13(uuid,uuid,bigint,jsonb,text)'
      ::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
    / pg_catalog.length(needle) <> 1 then
    raise exception using errcode = '23514',
      message = 'The enrollment control read-back comparison is not unique.';
  end if;
  execute pg_catalog.replace(definition, needle, replacement);
end
$confirm_readback_in_dispatch_millisecond$;

reset search_path;
reset role;
commit;
