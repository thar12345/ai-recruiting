begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- private.load_role_candidates_v2 resolved the finding chat for every
-- candidacy of the Role before it sorted and paged, and called
-- private.candidacy_held_only_by_stopped_searches once per candidacy in both
-- the count and the list. The helper is a SQL function with a SET clause, so
-- the planner never inlines it and each call runs its own four sub-plans.
--
-- This replaces the door in place with the same signature, outcomes, row keys,
-- order and counts. The exclusion is restated as one NOT EXISTS over the same
-- four conditions the helper tests, so the planner can plan it as joins over
-- the Role's candidacies, and the finding chat is resolved after OFFSET and
-- LIMIT, once for each returned row. The helper stays: admission, the v1 door
-- and the detail door still call it once per request.
create or replace function private.load_role_candidates_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_state text,
  p_offset integer,
  p_limit integer)
returns table (outcome text, row_json jsonb, summary_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  state_counts jsonb;
  total_count integer;
  filtered_count integer;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if (p_state is not null and not exists (
      select 1
      from pg_catalog.unnest(pg_catalog.enum_range(null::app.candidate_pipeline_state)) as label_row(label)
      where label_row.label::text = p_state))
    or p_offset is null or p_offset < 0
    or p_limit is null or p_limit not between 1 and 100
  then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select
    pg_catalog.jsonb_object_agg(label_row.label::text, coalesce(count_row.n, 0)),
    coalesce(pg_catalog.sum(count_row.n), 0)::integer
  into state_counts, total_count
  from pg_catalog.unnest(pg_catalog.enum_range(null::app.candidate_pipeline_state)) as label_row(label)
  left join (
    select candidacy_row.current_pipeline_state as pipeline_state,
      pg_catalog.count(*)::integer as n
    from app.candidacies as candidacy_row
    where candidacy_row.role_id = p_role_id
      and not exists (
        select 1
        from app.candidacies as held_row
        where held_row.id = candidacy_row.id
          and held_row.role_id = p_role_id
          and held_row.current_pipeline_state
            = 'surfaced'::app.candidate_pipeline_state
          and exists (
            select 1
            from app.sourcing_run_results as stopped_result
            join app.sourcing_runs as stopped_run
              on stopped_run.id = stopped_result.sourcing_run_id
            where stopped_result.candidacy_id = held_row.id
              and stopped_run.status = 'cancelled'::app.run_status)
          and not exists (
            select 1
            from app.sourcing_run_results as kept_result
            join app.sourcing_runs as kept_run
              on kept_run.id = kept_result.sourcing_run_id
            where kept_result.candidacy_id = held_row.id
              and kept_run.status <> 'cancelled'::app.run_status)
          and not exists (
            select 1
            from app.review_actions as decision
            where decision.candidacy_id = held_row.id))
    group by candidacy_row.current_pipeline_state
  ) as count_row on count_row.pipeline_state = label_row.label;

  filtered_count := case
    when p_state is null then total_count
    else (state_counts ->> p_state)::integer
  end;

  return query select 'loaded'::text, null::jsonb,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'total', total_count,
      'filteredTotal', filtered_count,
      'stateCounts', state_counts,
      'offset', p_offset,
      'limit', p_limit,
      'pageCount', (filtered_count + p_limit - 1) / p_limit);

  return query
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'candidacyId', page_row.id,
      'personId', person_row.id,
      'fullName', person_row.full_name,
      'currentTitle', person_row.current_title,
      'currentCompanyName', person_row.current_company_name,
      'currentState', page_row.current_pipeline_state::text,
      'tier', page_row.current_tier,
      'score', page_row.current_score::text,
      'stateSince', page_row.occurred_at,
      'lockVersion', page_row.lock_version::text,
      'linkedinOnly', exists (
        select 1 from app.campaign_memberships as membership_row
        where membership_row.candidacy_id = page_row.id
          and membership_row.status = 'linkedin_only'::app.campaign_member_status),
      'foundByStrategyId', case when found_by.is_named then found_by.strategy_id end,
      'foundByThreadNumber', case when found_by.is_named then found_by.thread_number end,
      'foundByThreadTitle', case when found_by.is_named then found_by.thread_title end,
      'foundByRunSource', case when found_by.is_named then found_by.run_source end),
    null::jsonb
  from (
    select candidacy_row.id,
      candidacy_row.person_id,
      candidacy_row.current_pipeline_state,
      candidacy_row.current_tier,
      candidacy_row.current_score,
      candidacy_row.lock_version,
      event_row.occurred_at
    from app.candidacies as candidacy_row
    join app.candidate_state_events as event_row
      on event_row.id = candidacy_row.current_state_event_id
    where candidacy_row.role_id = p_role_id
      and not exists (
        select 1
        from app.candidacies as held_row
        where held_row.id = candidacy_row.id
          and held_row.role_id = p_role_id
          and held_row.current_pipeline_state
            = 'surfaced'::app.candidate_pipeline_state
          and exists (
            select 1
            from app.sourcing_run_results as stopped_result
            join app.sourcing_runs as stopped_run
              on stopped_run.id = stopped_result.sourcing_run_id
            where stopped_result.candidacy_id = held_row.id
              and stopped_run.status = 'cancelled'::app.run_status)
          and not exists (
            select 1
            from app.sourcing_run_results as kept_result
            join app.sourcing_runs as kept_run
              on kept_run.id = kept_result.sourcing_run_id
            where kept_result.candidacy_id = held_row.id
              and kept_run.status <> 'cancelled'::app.run_status)
          and not exists (
            select 1
            from app.review_actions as decision
            where decision.candidacy_id = held_row.id))
      and (p_state is null
        or candidacy_row.current_pipeline_state::text = p_state)
    order by event_row.occurred_at desc, candidacy_row.id
    offset p_offset limit p_limit
  ) as page_row
  join app.people as person_row on person_row.id = page_row.person_id
  left join lateral (
    select origin_run.strategy_id,
      thread_row.thread_number,
      thread_row.title as thread_title,
      origin_run.source::text as run_source,
      origin_run.source <> 'candidate_csv'::app.run_source as is_named
    from app.sourcing_run_results as origin_row
    join app.sourcing_runs as origin_run on origin_run.id = origin_row.sourcing_run_id
    join app.strategies as thread_row on thread_row.id = origin_run.strategy_id
    where origin_row.candidacy_id = page_row.id
      and origin_row.eligibility = 'eligible'
      and origin_run.status <> 'cancelled'::app.run_status
    order by origin_run.run_number asc, origin_row.id asc
    limit 1
  ) as found_by on true
  order by page_row.occurred_at desc, page_row.id;
end
$function$;

revoke all privileges on function private.load_role_candidates_v2(uuid, uuid, uuid, text, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_role_candidates_v2(uuid, uuid, uuid, text, integer, integer)
to provena_web;

comment on function private.load_role_candidates_v2(uuid, uuid, uuid, text, integer, integer) is
  'PRO-483, PRO-508. private.load_role_candidates plus the chat that found each candidacy. Each row carries foundByStrategyId, foundByThreadNumber, foundByThreadTitle (null while the chat is untitled) and foundByRunSource (crust_search, linkedin_url_import, and exa_search once it exists), taken from the lowest-numbered non-cancelled run holding an eligible result row for the candidacy. All four are null when no such run exists or when it is a candidate_csv run. The summary row, the filter, the stopped-search exclusion and the outcomes are those of the v1 door. The chat is resolved only for the rows of the returned page, and the stopped-search exclusion is evaluated over the Role''s candidacies as one NOT EXISTS with the conditions of private.candidacy_held_only_by_stopped_searches. Active-Member-pair checked; archived Roles stay readable; web runtime only.';

do $check$
begin
  if pg_catalog.pg_get_functiondef(
      'private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)'::pg_catalog.regprocedure)
    like '%candidacy_held_only_by_stopped_searches%'
  then
    raise exception 'PRO-508: the Candidates list door still calls the stopped-search helper once per candidacy';
  end if;
  if pg_catalog.to_regclass('app.sourcing_run_results_candidacy_idx') is null
    or pg_catalog.to_regclass('app.review_actions_candidacy_idx') is null
    or pg_catalog.to_regprocedure('private.candidacy_held_only_by_stopped_searches(uuid)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidates(uuid,uuid,uuid,text,integer,integer)') is null
  then
    raise exception 'PRO-508: the candidacy indexes and helpers this migration relies on are missing';
  end if;
  if pg_catalog.has_function_privilege(
      'provena_worker',
      'private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)'::pg_catalog.regprocedure,
      'execute')
    or not pg_catalog.has_function_privilege(
      'provena_web',
      'private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)'::pg_catalog.regprocedure,
      'execute')
  then
    raise exception 'PRO-508: the Candidates list door grants are not web-only';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261104233100', '20261101021046', null);

reset search_path;
reset role;

commit;
