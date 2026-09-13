-- PRO-207: a confirmed Strategy change keeps the sources of a Criterion whose
-- only change is its position. A Criterion's ordinal is its rank in the block,
-- so removing or inserting an earlier Criterion renumbers every later one, and
-- the source-copy comparison included that ordinal: unchanged Criteria were
-- re-attributed to the confirming Member message or reason. Provenance is now
-- decided by the Criterion id and its content without the ordinal, in both
-- grounding manifests and in the matching source-row inserts of the agent,
-- direct-edit, expansion and feedback-review writers, so each writer's manifest
-- checksum still describes exactly the rows it inserts. Filter leaves carry no
-- position and are unchanged. Stored Strategy versions and their source rows
-- are not rewritten. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260913160000', '20260908022000', null);

-- Reviewed function bodies are patched in place so every untouched line keeps
-- its reviewed bytes. Each body compares Criteria in exactly two item lists
-- (before and after); any other match count aborts the migration.
create function private.pro_207_provenance_patch_function(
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
  if occurrences is distinct from 2 then
    raise exception 'PRO-207 could not patch %: matched % time(s), expected 2',
      p_function, occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

select private.pro_207_provenance_patch_function(
  'private.strategy_direct_grounding_json(uuid,jsonb,jsonb,text)',
  $old$'criterion', item.value ->> 'id', item.value
$old$,
  $new$'criterion', item.value ->> 'id', item.value - 'ordinal'
$new$
);

select private.pro_207_provenance_patch_function(
  'private.strategy_agent_grounding_json(uuid,jsonb,jsonb,text)',
  $old$'criterion', item.value ->> 'id', item.value
$old$,
  $new$'criterion', item.value ->> 'id', item.value - 'ordinal'
$new$
);

select private.pro_207_provenance_patch_function(
  'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)',
  $old$'criterion', item.value ->> 'id', item.value
$old$,
  $new$'criterion', item.value ->> 'id', item.value - 'ordinal'
$new$
);

select private.pro_207_provenance_patch_function(
  'private.confirm_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid)',
  $old$'criterion',item.value->>'id',item.value
$old$,
  $new$'criterion',item.value->>'id',item.value - 'ordinal'
$new$
);

select private.pro_207_provenance_patch_function(
  'private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid)',
  $old$'criterion',item.value->>'id',item.value
$old$,
  $new$'criterion',item.value->>'id',item.value - 'ordinal'
$new$
);

select private.pro_207_provenance_patch_function(
  'private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid)',
  $old$'criterion',item.value->>'id',item.value
$old$,
  $new$'criterion',item.value->>'id',item.value - 'ordinal'
$new$
);

drop function private.pro_207_provenance_patch_function(
  pg_catalog.regprocedure, text, text
);

reset search_path;
reset role;
commit;
