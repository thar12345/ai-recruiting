-- PRO-181: Strategy hard exclusions are retrieval eligibility gates. A Crust
-- Search Run compiles them into every route's Filters and scoring never weighs
-- them. A candidate import bypasses Filters, so this read names the pinned
-- Strategy's hard exclusions for a Run and says whether retrieval enforced
-- them, letting the Sourcing page ask for explicit manual confirmation.
-- Read-only: no scoring, surfacing or provider behaviour changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.load_sourcing_run_hard_exclusions(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_sourcing_run_id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found');
  end if;
  if not exists(
    select 1 from app.members member_row
    where member_row.id=p_actor_member_id
      and member_row.auth_user_id=p_actor_auth_user_id
      and member_row.status='active'
  ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','forbidden');
  end if;
  select run_row.* into run_record
  from app.sourcing_runs run_row
  join app.roles role_row on role_row.id=run_row.role_id
  where run_row.id=p_sourcing_run_id and role_row.id=p_role_id;
  if run_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found');
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready',
    'runId',run_record.id,
    'strategyVersionId',run_record.strategy_version_id,
    -- Only a Crust Search Run compiles the Strategy's hard constraints into
    -- its request; every import source selects people without them.
    'enforcement',case when run_record.source='crust_search'
      then 'retrieval_filters' else 'not_checked' end,
    'hardExclusions',coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id',criterion_row.criterion_key,
          'label',criterion_row.label,
          'description',criterion_row.description
        ) order by criterion_row.ordinal
      )
      from app.strategy_criteria criterion_row
      where criterion_row.strategy_version_id=run_record.strategy_version_id
        and criterion_row.effect='hard_exclude'
    ),'[]'::jsonb)
  );
end
$function$;

revoke all on function
  private.load_sourcing_run_hard_exclusions(uuid, uuid, uuid, uuid)
from public, anon, authenticated, provena_web, provena_worker;
grant execute on function
  private.load_sourcing_run_hard_exclusions(uuid, uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912121000', '20260908022000', null);

reset search_path;
reset role;
commit;
