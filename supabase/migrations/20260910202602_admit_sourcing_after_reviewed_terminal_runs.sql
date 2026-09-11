-- Align command admission with the terminal-history feedback contract.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260910202602','20260908022000',null);

do $patch$
declare definition text;
  marker text := $old$if prior_run.status <> 'completed' then$old$;
begin
  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='request_sourcing_run';
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected request_sourcing_run terminal gate';
  end if;
  execute pg_catalog.replace(definition,marker,
    $new$if prior_run.status not in ('completed','failed','cancelled') then$new$);
end
$patch$;

reset role;
commit;
