-- PRO-210: Strategy generation AI runs stored cost 0 with an unknown
-- calculation even when the provider reported usage, so the String AI
-- generations had no recorded spend. Scoring and the Strategy expansion and
-- feedback-review purposes price reported usage at the prompt model's pinned
-- rate card; Strategy generation now does the same. A before-write trigger
-- computes the conservative USD-cent cost from the exact reported token
-- counts whenever a generation run records them, so every settlement path
-- (completion, a refused candidate, a superseded candidate and every failure)
-- records its cost without patching those functions. Unknown usage, or a
-- model without a reviewed rate card, stays an unknown cost of 0.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.price_strategy_generation_ai_run()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  -- Micro-USD per token from the reviewed OpenAI rate cards that the scoring
  -- and Strategy AI cost policies already pin.
  input_rate numeric := case new.model
    when 'gpt-5.6-terra' then 2 when 'gpt-5-mini' then 0.25 end;
  output_rate numeric := case new.model
    when 'gpt-5.6-terra' then 12 when 'gpt-5-mini' then 2 end;
begin
  if new.capability <> 'strategy_generation' then
    return new;
  end if;
  if new.usage_measurement_status = 'reported'
    and new.input_token_count is not null
    and new.output_token_count is not null
    and input_rate is not null
    and output_rate is not null
  then
    -- ai_runs.cost_minor is USD cents; round up so spend is never understated.
    new.cost_minor := pg_catalog.ceil((
      new.input_token_count::numeric * input_rate
      + new.output_token_count::numeric * output_rate
    ) / 10000)::bigint;
    new.currency := 'USD';
    new.cost_calculation_status := 'calculated';
  else
    new.cost_minor := 0;
    new.cost_calculation_status := 'unknown';
  end if;
  return new;
end
$function$;

create trigger ai_runs_strategy_generation_cost
before insert or update on app.ai_runs
for each row execute function private.price_strategy_generation_ai_run();

revoke all privileges on function private.price_strategy_generation_ai_run()
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260913180100', '20260908022000', null);

reset search_path;
reset role;
commit;
