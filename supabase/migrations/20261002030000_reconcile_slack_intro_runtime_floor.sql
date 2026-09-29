begin;
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Sending and the later sourcing contract migrations now precede Slack intro.
-- Verify both lineages, then append this revision at the current effective
-- floor. Do not rewrite Sending's historical row: that would make the ledger's
-- floors decrease at the next already-applied migration.
do $preflight$
begin
  if not exists (
    select 1 from app.schema_revisions
    where revision = '20261002020000'
      and minimum_runtime_revision = '20261001020000'
  ) or not exists (
    select 1 from app.schema_revisions
    where revision = '20260923200000'
      and minimum_runtime_revision = '20260923073824'
  ) then
    raise exception using errcode = '55000',
      message = 'slack_intro_runtime_floor_lineage_mismatch';
  end if;
end
$preflight$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261002030000', '20261001020000', null);

reset search_path;
reset role;
commit;
