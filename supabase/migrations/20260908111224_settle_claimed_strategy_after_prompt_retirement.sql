-- A claimed Strategy provider call may finish after an operator retires its
-- pinned prompt. Claiming and creating work remain gated by active prompts;
-- only the already-fenced completion boundary accepts that lifecycle race.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260908111224', '20260908022000', null);

do $patch_claimed_strategy_completion$
declare
  function_definition text;
  original_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;

  if pg_catalog.strpos(
    function_definition,
    $fence$target.status <> 'processing'
    or run_record.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp()$fence$
  ) = 0 then
    raise exception using errcode = '23514', message =
      'Strategy generation completion is missing its claim fence.';
  end if;

  function_definition := pg_catalog.replace(
    function_definition,
    $old$if prompt_record.id is null
    or prompt_record.capability <> 'strategy_generation'
    or prompt_record.activated_at is null
    or prompt_record.retired_at is not null then$old$,
    $new$if prompt_record.id is null
    or prompt_record.capability <> 'strategy_generation'
    or prompt_record.activated_at is null then$new$
  );
  if function_definition = original_definition then
    raise exception using errcode = '23514', message =
      'Could not patch claimed Strategy generation settlement.';
  end if;
  execute function_definition;

  select pg_catalog.pg_get_functiondef(
    'private.complete_strategy_agent_turn(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'
      ::pg_catalog.regprocedure
  ) into function_definition;
  original_definition := function_definition;

  if pg_catalog.strpos(
    function_definition,
    $fence$target.status<>'processing' or run_record.id is null
    or run_record.status<>'processing'::app.work_status$fence$
  ) = 0
    or pg_catalog.strpos(
      function_definition,
      $fence$target.claim_token is distinct from p_claim_token
    or target.lease_expires_at<=pg_catalog.transaction_timestamp()$fence$
    ) = 0 then
    raise exception using errcode = '23514', message =
      'Strategy-agent completion is missing its claim fence.';
  end if;

  function_definition := pg_catalog.replace(
    function_definition,
    $old$elsif prompt_record.activated_at is null or prompt_record.retired_at is not null
    or prompt_record.capability<>'strategy_agent_response' then$old$,
    $new$elsif prompt_record.activated_at is null
    or prompt_record.capability<>'strategy_agent_response' then$new$
  );
  if function_definition = original_definition then
    raise exception using errcode = '23514', message =
      'Could not patch claimed Strategy-agent settlement.';
  end if;
  execute function_definition;
end
$patch_claimed_strategy_completion$;

reset search_path;
reset role;
commit;
