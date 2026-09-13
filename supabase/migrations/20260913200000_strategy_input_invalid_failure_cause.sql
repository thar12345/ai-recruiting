-- PRO-216: a Strategy generation or agent turn whose claimed input fails the
-- worker loader's own validation now fails with the closed, non-retryable
-- cause `strategy_input_invalid`. Generation v15's 51,040-character template
-- exceeded the loader's former 50,000-character bound, so every claim threw
-- before any provider call, held its lease and dead-lettered as
-- `automatic_retries_exhausted` with no cause. Both reviewed failure doors
-- accept the new code; nothing here calls a provider or changes a prompt.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260913200000', '20260908022000', null);

create function private.pro_216_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  occurrences integer;
begin
  definition := pg_catalog.pg_get_functiondef(p_function);
  occurrences := (
    pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, p_old, ''))
  ) / pg_catalog.length(p_old);
  if occurrences is distinct from 1 then
    raise exception 'PRO-216 could not patch %: matched % time(s), expected 1',
      p_function, occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- The closed code joins each door's non-retryable list; the retryable check
-- is unchanged, so the code is accepted only with `p_retryable = false`.
select private.pro_216_patch_function(
  'private.fail_strategy_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text)'::pg_catalog.regprocedure,
  $old$'strategy_output_invalid','strategy_sources_invalid',$old$,
  $new$'strategy_input_invalid','strategy_output_invalid','strategy_sources_invalid',$new$
);

select private.pro_216_patch_function(
  'private.fail_strategy_agent_turn(uuid,uuid,uuid,text,boolean,integer,integer,text,text)'::pg_catalog.regprocedure,
  $old$'strategy_output_invalid','strategy_sources_invalid',$old$,
  $new$'strategy_input_invalid','strategy_output_invalid','strategy_sources_invalid',$new$
);

drop function private.pro_216_patch_function(
  pg_catalog.regprocedure, text, text
);

reset role;
commit;
