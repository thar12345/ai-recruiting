begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Display evidence only: intake still stops follow-ups before classification.
-- Keep the existing active-Member guard, exact page scope and snapshot intact.
do $patch$
declare
  definition text;
  needle text := $old$'handoffState',handoff.state$old$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition,needle,'')))
    / pg_catalog.length(needle) <> 1 then
    raise exception 'Member reply classification requires one exact projection boundary.';
  end if;
  execute pg_catalog.replace(definition,needle,
    $new$'handoffState',handoff.state,
        'classificationState',reply_row.classification_state$new$);
end $patch$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923010001','20260921150000',null);
reset search_path;
reset role;
commit;
