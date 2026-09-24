begin;
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Sending's checked migration was merged before the Slack intro migration.
-- Once both lineages are present, advance its recorded floor without editing
-- that already-merged migration or weakening the forward runtime gate.
do $preflight$
begin
  if not exists (
    select 1 from app.schema_revisions
    where revision = '20260923160000'
      and minimum_runtime_revision = '20260923140000'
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

update app.schema_revisions
set minimum_runtime_revision = '20260923140000'
where revision = '20260923200000';

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260923210000', '20260923140000', null);

reset search_path;
reset role;
commit;
