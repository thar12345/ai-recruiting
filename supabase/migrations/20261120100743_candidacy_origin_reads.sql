begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The Candidates tab, the candidate detail and the Ready pool name a candidacy
-- that the autonomous sourcing engine opened. The older doors keep their row
-- keys, because a deployed web build checks them exactly and refuses a row with
-- an extra one; these doors return the same keys plus origin, the stored
-- app.candidacies.origin, and apply the same scope, outcomes and order. Each is
-- a full copy of the door it extends, with one added key, so the older door is
-- not touched and a build reading either sees the same candidacies.
--
-- load_role_candidates_v3 copies the page-scoped v2 body, and with it keeps the
-- stopped-search exclusion as one NOT EXISTS instead of a helper call for each
-- candidacy. The detail door and the Ready pool copy their latest bodies.
do $check$
begin
  if pg_catalog.to_regprocedure('private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidate_detail_v2(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_ready_pool(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.candidacy_held_only_by_stopped_searches(uuid)') is null
    or pg_catalog.to_regprocedure('private.sourcing_approval_origin_complete(uuid)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or not exists (
      select 1
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.candidacies'::pg_catalog.regclass
        and attribute_row.attname = 'origin'
        and not attribute_row.attisdropped)
    or not exists (
      select 1
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.candidacies'::pg_catalog.regclass
        and constraint_row.conname = 'candidacies_origin_check')
  then
    raise exception 'PRO-637: the reads this migration extends are not the ones it was written against';
  end if;
  if pg_catalog.to_regprocedure('private.load_role_candidates_v3(uuid,uuid,uuid,text,integer,integer)') is not null
    or pg_catalog.to_regprocedure('private.load_role_candidate_detail_v3(uuid,uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure('private.load_ready_pool_v2(uuid,uuid,uuid)') is not null
  then
    raise exception 'PRO-637: a candidacy origin read door already exists';
  end if;
end
$check$;

create function private.load_role_candidates_v3(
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
      'origin', page_row.origin,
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
      candidacy_row.origin,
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

create function private.load_role_candidate_detail_v3(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_candidacy_id uuid)
returns table (outcome text, detail_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if p_candidacy_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.candidacies as candidacy_row
    where candidacy_row.id = p_candidacy_id
      and candidacy_row.role_id = p_role_id
      and not private.candidacy_held_only_by_stopped_searches(
        candidacy_row.id)
  ) then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  return query
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'candidacyId', candidacy_row.id,
      'fullName', person_row.full_name,
      'headline', person_row.current_headline,
      'currentTitle', person_row.current_title,
      'currentCompanyName', person_row.current_company_name,
      'currentState', candidacy_row.current_pipeline_state::text,
      'stateSince', current_event.occurred_at,
      'tier', candidacy_row.current_tier,
      'score', candidacy_row.current_score::text,
      'origin', candidacy_row.origin,
      'linkedinOnly', exists (
        select 1 from app.campaign_memberships as membership_row
        where membership_row.candidacy_id = candidacy_row.id
          and membership_row.status = 'linkedin_only'::app.campaign_member_status),
      'foundByStrategyId', case when found_by.is_named then found_by.strategy_id end,
      'foundByThreadNumber', case when found_by.is_named then found_by.thread_number end,
      'foundByThreadTitle', case when found_by.is_named then found_by.thread_title end,
      'foundByRunSource', case when found_by.is_named then found_by.run_source end,
      'profile', case
        when snapshot_row.id is null or snapshot_row.profile_redacted_at is not null
          then null
        else pg_catalog.jsonb_build_object(
          'profileSchemaVersion', snapshot_row.profile_schema_version,
          'profile', snapshot_row.profile_json) end,
      'history', history.events)
  from app.candidacies as candidacy_row
  join app.people as person_row on person_row.id = candidacy_row.person_id
  join app.candidate_state_events as current_event
    on current_event.id = candidacy_row.current_state_event_id
  left join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = coalesce(
      candidacy_row.current_profile_snapshot_id,
      person_row.current_profile_snapshot_id)
    and snapshot_row.person_id = candidacy_row.person_id
  left join lateral (
    select origin_run.strategy_id,
      thread_row.thread_number,
      thread_row.title as thread_title,
      origin_run.source::text as run_source,
      origin_run.source <> 'candidate_csv'::app.run_source as is_named
    from app.sourcing_run_results as origin_row
    join app.sourcing_runs as origin_run on origin_run.id = origin_row.sourcing_run_id
    join app.strategies as thread_row on thread_row.id = origin_run.strategy_id
    where origin_row.candidacy_id = candidacy_row.id
      and origin_row.eligibility = 'eligible'
      and origin_run.status <> 'cancelled'::app.run_status
    order by origin_run.run_number asc, origin_row.id asc
    limit 1
  ) as found_by on true
  cross join lateral (
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'sequenceNumber', event_row.sequence_number,
        'fromState', event_row.from_state::text,
        'toState', event_row.to_state::text,
        'occurredAt', event_row.occurred_at,
        'actorKind', event_row.actor_kind::text,
        'actorDisplayName', case
          when event_row.actor_kind = 'member'::app.actor_kind
            then actor_row.display_name end)
      order by event_row.sequence_number), '[]'::jsonb) as events
    from app.candidate_state_events as event_row
    left join app.members as actor_row on actor_row.id = event_row.actor_member_id
    where event_row.candidacy_id = candidacy_row.id) as history
  where candidacy_row.id = p_candidacy_id
    and candidacy_row.role_id = p_role_id;
end
$function$;

create function private.load_ready_pool_v2(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table(outcome text, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare company_id_value uuid;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb; return;
  end if;
  select role.company_id into company_id_value from app.roles as role
    join app.companies as company on company.id = role.company_id where role.id = p_role_id;
  if not found then return query select 'role_not_found'::text, null::jsonb; return; end if;
  -- A sentinel distinguishes an empty authorized pool from a missing Role.
  return query select 'loaded'::text, null::jsonb;
  return query
    select 'loaded'::text, pg_catalog.jsonb_build_object(
      'candidacyId', candidacy.id, 'personId', person.id, 'fullName', person.full_name,
      'currentTitle', person.current_title, 'currentCompanyName', person.current_company_name,
      'currentTier', candidacy.current_tier, 'currentRankingReason', candidacy.current_ranking_reason,
      'updatedAt', candidacy.updated_at, 'otherRoleTitle', other_role.title,
      'origin', candidacy.origin,
      'scoringComplete',private.sourcing_approval_origin_complete(candidacy.id),
      'suppression', case when suppression.id is null then null else pg_catalog.jsonb_build_object(
        'id', suppression.id, 'reason', suppression.reason, 'addedByName', suppressor.display_name,
        'addedAt', suppression.created_at) end)
    from app.candidacies as candidacy join app.people as person on person.id = candidacy.person_id
    left join app.company_suppressions as suppression
      on suppression.id = private.find_person_suppression(company_id_value, person.id)
    left join app.members as suppressor on suppressor.id = suppression.created_by_member_id
    left join lateral (
      select role.title from app.campaign_memberships as membership
      join app.roles as role on role.id = membership.role_id
      where membership.person_id = person.id and role.company_id = company_id_value and role.id <> p_role_id
      order by membership.published_at desc, membership.id desc limit 1
    ) as other_role on true
    where candidacy.role_id = p_role_id
      and candidacy.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
    order by candidacy.updated_at desc, candidacy.id;
end
$function$;

revoke all privileges on function private.load_role_candidates_v3(uuid, uuid, uuid, text, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_role_candidates_v3(uuid, uuid, uuid, text, integer, integer)
to provena_web;

revoke all privileges on function private.load_role_candidate_detail_v3(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_role_candidate_detail_v3(uuid, uuid, uuid, uuid)
to provena_web;

revoke all privileges on function private.load_ready_pool_v2(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_ready_pool_v2(uuid, uuid, uuid)
to provena_web;

comment on function private.load_role_candidates_v3(uuid, uuid, uuid, text, integer, integer) is
  'PRO-637. private.load_role_candidates_v2 plus origin on each row: the stored candidacy origin, sourcing or autonomous_sourcing. The summary row, the filter, the order, the stopped-search exclusion and the outcomes are those of the v2 door. Active-Member-pair checked; archived Roles stay readable; web runtime only.';

comment on function private.load_role_candidate_detail_v3(uuid, uuid, uuid, uuid) is
  'PRO-637. private.load_role_candidate_detail_v2 plus origin: the stored candidacy origin, sourcing or autonomous_sourcing. Outcomes, the stopped-search not_found, the found-by keys and the omitted state-change reason are those of the v2 door. Active-Member-pair checked; archived Roles stay readable; web runtime only.';

comment on function private.load_ready_pool_v2(uuid, uuid, uuid) is
  'PRO-637. private.load_ready_pool plus origin on each row: the stored candidacy origin, sourcing or autonomous_sourcing. The sentinel row, the approved-state scope, the order, the suppression observation, scoringComplete and the outcomes are those of the v1 door. Active-Member-pair checked; read-only snapshot compatible; web runtime only.';

do $check$
begin
  if pg_catalog.pg_get_functiondef(
      'private.load_role_candidates_v3(uuid,uuid,uuid,text,integer,integer)'::pg_catalog.regprocedure)
    like '%candidacy_held_only_by_stopped_searches%'
  then
    raise exception 'PRO-637: the Candidates list door calls the stopped-search helper once per candidacy';
  end if;
  if pg_catalog.to_regprocedure('private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidate_detail_v2(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_ready_pool(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidates(uuid,uuid,uuid,text,integer,integer)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidate_detail(uuid,uuid,uuid,uuid)') is null
  then
    raise exception 'PRO-637: a read door that a deployed build calls is missing';
  end if;
  if exists (
    select 1
    from (values
      ('private.load_role_candidates_v3(uuid,uuid,uuid,text,integer,integer)'),
      ('private.load_role_candidate_detail_v3(uuid,uuid,uuid,uuid)'),
      ('private.load_ready_pool_v2(uuid,uuid,uuid)')) as door(signature)
    where not pg_catalog.has_function_privilege(
        'provena_web', door.signature::pg_catalog.regprocedure, 'execute')
      or pg_catalog.has_function_privilege(
        'provena_worker', door.signature::pg_catalog.regprocedure, 'execute')
      or pg_catalog.has_function_privilege(
        'provena_backup', door.signature::pg_catalog.regprocedure, 'execute')
      or pg_catalog.has_function_privilege(
        'provena_release_operator', door.signature::pg_catalog.regprocedure, 'execute'))
  then
    raise exception 'PRO-637: the candidacy origin read door grants are not web-only';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261120100743', '20261117030958', null);

reset search_path;
reset role;

commit;
