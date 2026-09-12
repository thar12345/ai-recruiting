-- PRO-185: the results summary reported one route's provider total as the
-- Run's pool size. It now returns every route's own pool (kind, intent and the
-- total its selected receipt reported) and a separately labelled aggregate:
-- a plain sum, present only when every route reported a total, because one
-- profile can match more than one route. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260912163100','20260908022000',null);

do $patch$
declare
  definition text;
  marker text;
  replacement text;
  newline constant text:=pg_catalog.chr(10);
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure
  );
  for marker,replacement in select patch.marker_text,patch.replacement_text from (values
    ('  pool_size bigint;',
     '  pool_size bigint;'||newline||'  route_pools jsonb:=''[]''::jsonb;'),
    ('  select receipt.provider_total_count into pool_size'||newline||
     '  from app.sourcing_run_jobs detail_row'||newline||
     '  join app.sourcing_search_receipts receipt'||newline||
     '    on receipt.sourcing_run_id=detail_row.sourcing_run_id'||newline||
     '    and receipt.generation=detail_row.work_generation'||newline||
     '    and receipt.selected_for_ingestion'||newline||
     '  where detail_row.sourcing_run_id=run_record.id'||newline||
     '  order by receipt.observed_at desc,receipt.id'||newline||
     '  limit 1;',
     '  -- One pool per route from that route''s selected receipt in the current'||newline||
     '  -- generation; a Run that predates routes is its single route 0.'||newline||
     '  if run_record.source=''crust_search'' then'||newline||
     '    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('||newline||
     '        ''ordinal'',route_row.ordinal,''kind'',route_row.kind,'||newline||
     '        ''intent'',route_row.intent,'||newline||
     '        ''totalCount'',route_receipt.provider_total_count'||newline||
     '      ) order by route_row.ordinal),''[]''::jsonb)'||newline||
     '    into route_pools'||newline||
     '    from ('||newline||
     '      select plan_row.route_ordinal::integer ordinal,plan_row.kind,'||newline||
     '        plan_row.intent'||newline||
     '      from app.sourcing_run_routes plan_row'||newline||
     '      where plan_row.sourcing_run_id=run_record.id'||newline||
     '      union all'||newline||
     '      select 0,''filtered'',null::text'||newline||
     '      where not exists(select 1 from app.sourcing_run_routes plan_row'||newline||
     '        where plan_row.sourcing_run_id=run_record.id)'||newline||
     '    ) route_row'||newline||
     '    left join lateral ('||newline||
     '      select receipt.provider_total_count'||newline||
     '      from app.sourcing_run_jobs detail_row'||newline||
     '      join app.sourcing_search_receipts receipt'||newline||
     '        on receipt.sourcing_run_id=detail_row.sourcing_run_id'||newline||
     '        and receipt.generation=detail_row.work_generation'||newline||
     '        and receipt.selected_for_ingestion'||newline||
     '        and receipt.route_ordinal=route_row.ordinal'||newline||
     '      where detail_row.sourcing_run_id=run_record.id'||newline||
     '      order by receipt.observed_at desc,receipt.id'||newline||
     '      limit 1'||newline||
     '    ) route_receipt on true;'||newline||
     '    -- A plain sum, only when every route reported its total: a profile can'||newline||
     '    -- match more than one route, so it is never a distinct-profile count.'||newline||
     '    if pg_catalog.jsonb_array_length(route_pools)>0 and not exists('||newline||
     '        select 1 from pg_catalog.jsonb_array_elements(route_pools) pool(value)'||newline||
     '        where pool.value->''totalCount''=''null''::jsonb) then'||newline||
     '      select pg_catalog.sum((pool.value->>''totalCount'')::bigint)::bigint'||newline||
     '      into pool_size'||newline||
     '      from pg_catalog.jsonb_array_elements(route_pools) pool(value);'||newline||
     '    end if;'||newline||
     '  end if;'),
    ('        ''poolSize'',pool_size,',
     '        ''aggregatePoolSize'',pool_size,''routePools'',route_pools,')
  ) patch(marker_text,replacement_text) loop
    if (pg_catalog.length(definition)
        -pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'PRO-185 results route pool marker mismatch: %',marker;
    end if;
    definition:=pg_catalog.replace(definition,marker,replacement);
  end loop;
  execute definition;
end
$patch$;

reset search_path;
reset role;
commit;
