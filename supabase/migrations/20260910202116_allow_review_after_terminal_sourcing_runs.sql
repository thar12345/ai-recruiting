-- Failed and cancelled Runs already retain an immutable terminal completion.
-- Let Members review that exact history before requesting another Run; never
-- waive feedback acceptance or manufacture a successful completion.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260910202116','20260908022000',null);

do $patch$
declare definition text; marker text; replacement text;
begin
  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='strategy_feedback_review_basis_is_current';
  marker := $old$run_row.status='completed'::app.run_status$old$;
  replacement := $new$run_row.status in ('completed','failed','cancelled')$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected strategy_feedback_review_basis_is_current definition';
  end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  marker := $old$completion.terminal_status='completed'::app.run_status$old$;
  replacement := $new$completion.terminal_status=run_row.status$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected strategy_feedback_review_basis_is_current definition';
  end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  execute definition;

  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='request_strategy_feedback_review';
  marker := $old$run_record.status<>'completed'::app.run_status$old$;
  replacement := $new$run_record.status not in ('completed','failed','cancelled')$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected request_strategy_feedback_review definition';
  end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  marker := $old$completion.terminal_status<>'completed'::app.run_status$old$;
  replacement := $new$completion.terminal_status is distinct from run_record.status$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected request_strategy_feedback_review definition';
  end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  execute definition;

  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='load_strategy_feedback_review_workspace';
  marker := $old$latest_crust.status<>'completed'::app.run_status or latest_completion.id is null$old$;
  replacement := $new$latest_crust.status not in ('completed','failed','cancelled')
      or latest_completion.id is null
      or latest_completion.terminal_status is distinct from latest_crust.status
      or latest_completion.completion_revision<>latest_crust.completion_revision$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected load_strategy_feedback_review_workspace definition';
  end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  execute definition;

  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='validate_repeat_sourcing_run_feedback_review';
  marker := $old$completion.terminal_status<>'completed'::app.run_status$old$;
  replacement := $new$prior_run.status not in ('completed','failed','cancelled')
    or completion.terminal_status is distinct from prior_run.status$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected validate_repeat_sourcing_run_feedback_review definition';
  end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  execute definition;

  select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=procedure_row.pronamespace
  where namespace_row.nspname='private'
    and procedure_row.proname='sourcing_feedback_readiness';
  marker := $old$prior_run.status<>'completed' or review_row.id is null$old$;
  replacement := $new$prior_run.status not in ('completed','failed','cancelled') or review_row.id is null$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(
    pg_catalog.replace(definition,marker,'')))<>pg_catalog.length(marker) then
    raise exception 'Unexpected sourcing_feedback_readiness definition';
  end if;
  definition:=pg_catalog.replace(definition,marker,replacement);
  execute definition;

end
$patch$;

reset role;
commit;
