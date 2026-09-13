-- PRO-184: a generated Strategy version keeps the pool state refinement
-- measured for each of its routes, so a route whose pool could not be counted
-- is visible instead of being accepted silently; and indexed-value preflight
-- admission reports how many values remain and how long an occupied permit
-- stays busy, so one Member action can wait out a provider cooldown that fits
-- its budget. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912174000', '20260908022000', null);

-- Reviewed function bodies are patched in place so every untouched line keeps
-- its reviewed bytes. A patch that does not match exactly once aborts.
create function private.pro_184_patch_function(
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
    raise exception 'PRO-184 could not patch %: matched % time(s), expected 1',
      p_function, occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- One immutable row per retrieval route of the candidate a generation
-- persisted. The band mirrors the reviewed 50-50,000 pool policy.
create table app.strategy_generation_route_pools (
  strategy_generation_candidate_id uuid not null
    references app.strategy_generation_candidates(id) on delete restrict,
  route_ordinal smallint not null,
  route_id text,
  pool_state text not null,
  total_count bigint,
  pool_band text,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_generation_route_pools_pkey
    primary key (strategy_generation_candidate_id, route_ordinal),
  constraint strategy_generation_route_pools_shape_check check ((
    route_ordinal between 0 and 3
    and (route_id is null or route_id ~ '^[a-z][a-z0-9_]{0,63}$')
    and ((pool_state = 'measured'
        and total_count between 0 and 9007199254740991
        and pool_band = case when total_count > 50000 then 'too_broad'
          when total_count < 50 then 'too_narrow' else 'within_range' end)
      or (pool_state = 'unmeasured'
        and total_count is null and pool_band is null))) is true)
);
alter table app.strategy_generation_route_pools enable row level security;
revoke all on app.strategy_generation_route_pools from public, anon,
  authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on app.strategy_generation_route_pools to provena_backup;
create policy strategy_generation_route_pools_backup_select
  on app.strategy_generation_route_pools
  as permissive for select to provena_backup using (true);
comment on table app.strategy_generation_route_pools is
  'Immutable pool state of each retrieval route of the Strategy generation candidate a job persisted: a measured count and band, or unmeasured when refinement could not count the route within its wait budget. No Person data.';

create function private.guard_strategy_generation_route_pool()
returns trigger language plpgsql set search_path = '' as $function$
begin
  raise exception using errcode = '55000',
    message = 'Strategy generation route pools are immutable.';
end
$function$;
create trigger strategy_generation_route_pools_immutable
before update or delete on app.strategy_generation_route_pools
for each row execute function private.guard_strategy_generation_route_pool();

-- Worker door, called before the candidate is persisted. Each route's count
-- is reloaded from durable probe rows by its exact request identity, so the
-- worker cannot claim a count it never measured. The first record wins.
create function private.record_strategy_generation_route_pools(
  p_job_id uuid,
  p_claim_token uuid,
  p_candidate_id uuid,
  p_routes jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  candidate app.strategy_generation_candidates%rowtype;
  counted app.strategy_pool_probes%rowtype;
  route record;
  route_ids jsonb;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_job_id is null or p_claim_token is null or p_candidate_id is null
    or pg_catalog.jsonb_typeof(p_routes) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_routes) not between 1 and 4 then
    return '{"outcome":"not_found"}'::jsonb;
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1'
  for share;
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= now_value then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs detail_row
  where detail_row.job_run_id = target.id;
  select candidate_row.* into candidate
  from app.strategy_generation_candidates candidate_row
  where candidate_row.id = p_candidate_id
    and candidate_row.job_run_id = target.id
    and candidate_row.status = 'valid'
  for share;
  route_ids := coalesce((
    select pg_catalog.jsonb_agg(item.value -> 'childId' order by item.ordinality)
    from pg_catalog.jsonb_array_elements(
      candidate.output_json #> '{content,filters,routes}'
    ) with ordinality item(value, ordinality)
  ), '[null]'::jsonb);
  if candidate.id is null or detail_record.job_run_id is null
    or route_ids is distinct from (
      select pg_catalog.jsonb_agg(item.value -> 'routeId' order by item.ordinality)
      from pg_catalog.jsonb_array_elements(p_routes) with ordinality item(value, ordinality)
    )
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_routes) item(value)
      where not private.strategy_json_has_exact_keys(
          item.value, array['routeId','requestHash']::text[])
        or coalesce(item.value ->> 'requestHash', '') !~ '^[0-9a-f]{64}$'
    ) then
    return '{"outcome":"not_found"}'::jsonb;
  end if;

  if not exists (
    select 1 from app.strategy_generation_route_pools pool
    where pool.strategy_generation_candidate_id = candidate.id
  ) then
    for route in
      select item.value, item.ordinality
      from pg_catalog.jsonb_array_elements(p_routes) with ordinality item(value, ordinality)
      order by item.ordinality
    loop
      counted := null;
      select probe_row.* into counted from app.strategy_pool_probes probe_row
      where probe_row.role_id = detail_record.role_id
        and probe_row.request_hash = route.value ->> 'requestHash'
        and probe_row.status = 'succeeded'
        and probe_row.expires_at > now_value
      order by probe_row.observed_at desc, probe_row.id desc
      limit 1;
      insert into app.strategy_generation_route_pools (
        strategy_generation_candidate_id, route_ordinal, route_id, pool_state,
        total_count, pool_band
      ) values (
        candidate.id, (route.ordinality - 1)::smallint,
        route.value ->> 'routeId',
        case when counted.id is null then 'unmeasured' else 'measured' end,
        counted.total_count,
        case when counted.id is null then null
          when counted.total_count > 50000 then 'too_broad'
          when counted.total_count < 50 then 'too_narrow'
          else 'within_range' end
      )
      on conflict do nothing;
    end loop;
  end if;

  return pg_catalog.jsonb_build_object(
    'outcome', 'recorded',
    'routes', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'routeId', pool.route_id,
          'poolState', pool.pool_state,
          'totalCount', pool.total_count
        ) order by pool.route_ordinal), '[]'::jsonb)
      from app.strategy_generation_route_pools pool
      where pool.strategy_generation_candidate_id = candidate.id
    )
  );
end
$function$;

-- Workspace projection of the current version's recorded route pools, or
-- null when no accepted generation candidate recorded them (a human edit, a
-- confirmed proposal, or a generation without pool refinement).
create function private.strategy_version_generation_route_pools(
  p_strategy_version_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'versionId', version_row.id,
    'routes', pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'routeId', pool.route_id,
        'poolState', pool.pool_state,
        'totalCount', pool.total_count,
        'band', pool.pool_band
      ) order by pool.route_ordinal)
  )
  from app.strategy_versions version_row
  join app.strategy_generation_candidates candidate
    on candidate.ai_run_id = version_row.ai_run_id
    and candidate.status = 'accepted'
  join app.strategy_generation_route_pools pool
    on pool.strategy_generation_candidate_id = candidate.id
  where version_row.id = p_strategy_version_id
  group by version_row.id
$function$;

select private.pro_184_patch_function(
  'private.load_role_strategy_workspace(uuid,uuid,uuid)',
  $old$      'regenerationReason', regeneration_reason
    );$old$,
  $new$      'regenerationReason', regeneration_reason,
      'generationRoutePools', case when current_version.id is null then null
        else private.strategy_version_generation_route_pools(current_version.id) end
    );$new$
);

-- Milliseconds until a gate timestamp, bounded like a provider cooldown.
create function private.strategy_indexed_preflight_wait_ms(
  p_until timestamptz,
  p_now timestamptz
)
returns bigint
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(least(86400250::numeric, greatest(0::numeric,
    pg_catalog.ceil(extract(epoch from (p_until - p_now)) * 1000))), 0)::bigint
$function$;

select private.pro_184_patch_function(
  'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
  $old$now_value timestamptz; observed_value timestamptz;$old$,
  $new$now_value timestamptz; observed_value timestamptz; remaining_value integer;$new$
);
select private.pro_184_patch_function(
  'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
  $old$ if literal.filter_id is null then return '{"outcome":"complete"}'::jsonb; end if;$old$,
  $new$ if literal.filter_id is null then return '{"outcome":"complete"}'::jsonb; end if;
 select pg_catalog.count(*)::integer into remaining_value from private.strategy_indexed_literals(p_strategy_version_id) requested
 left join app.strategy_indexed_value_checks existing on existing.strategy_version_id=p_strategy_version_id and existing.filter_id=requested.filter_id
   and existing.field=requested.field and existing.requested_value=requested.requested_value
 where existing.id is null or existing.status='calling' or existing.expires_at<=now_value or existing.provider_connection_id<>connection.id;$new$
);
select private.pro_184_patch_function(
  'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
  $old$ if check_row.status='calling' and check_row.claim_expires_at>now_value then return '{"outcome":"waiting"}'::jsonb; end if;$old$,
  $new$ if check_row.status='calling' and check_row.claim_expires_at>now_value then return pg_catalog.jsonb_build_object('outcome','waiting',
   'remainingCount',remaining_value,'retryAfterMs',private.strategy_indexed_preflight_wait_ms(check_row.claim_expires_at,now_value)); end if;$new$
);
select private.pro_184_patch_function(
  'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
  $old$ if greatest(gate.next_allowed_at,gate.cooldown_until)>now_value then return '{"outcome":"waiting"}'::jsonb; end if;$old$,
  $new$ if greatest(gate.next_allowed_at,gate.cooldown_until)>now_value then return pg_catalog.jsonb_build_object('outcome','waiting',
   'remainingCount',remaining_value,'retryAfterMs',private.strategy_indexed_preflight_wait_ms(greatest(gate.next_allowed_at,gate.cooldown_until),now_value)); end if;$new$
);
select private.pro_184_patch_function(
  'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
  $old$ if token_result->>'outcome'<>'admitted' then return '{"outcome":"waiting"}'::jsonb; end if;$old$,
  $new$ if token_result->>'outcome'<>'admitted' then return pg_catalog.jsonb_build_object('outcome','waiting',
   'remainingCount',remaining_value,'retryAfterMs',private.strategy_indexed_preflight_wait_ms((token_result->>'nextEligibleAt')::timestamptz,now_value)); end if;$new$
);
select private.pro_184_patch_function(
  'private.admit_strategy_indexed_preflight(uuid,uuid,uuid,uuid,uuid,uuid)',
  $old$'field',check_row.field,'requestedValue',check_row.requested_value);$old$,
  $new$'field',check_row.field,'requestedValue',check_row.requested_value,'remainingCount',remaining_value);$new$
);

drop function private.pro_184_patch_function(pg_catalog.regprocedure, text, text);

revoke all on function
  private.guard_strategy_generation_route_pool(),
  private.strategy_version_generation_route_pools(uuid),
  private.strategy_indexed_preflight_wait_ms(timestamptz, timestamptz),
  private.record_strategy_generation_route_pools(uuid, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.record_strategy_generation_route_pools(uuid, uuid, uuid, jsonb)
to provena_worker;

reset search_path;
reset role;
commit;
