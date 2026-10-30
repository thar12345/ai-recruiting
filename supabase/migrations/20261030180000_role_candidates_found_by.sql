begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The Candidates tab names the sourcing chat (thread) that found each
-- candidacy. The v1 doors keep their row shape for a web build that has not
-- rolled yet; these v2 doors return the same keys plus four found-by keys and
-- apply the same scope, so a build reading either sees the same candidacies.
--
-- The finding chat is the thread of the lowest-numbered run that is not
-- cancelled and holds an eligible result row for the candidacy, the rule the
-- Sourcing review's "also in" facet uses. A candidacy opened by a stopped run
-- and taken over by a kept one is therefore named after the kept run's chat.
-- A candidate_csv run has no chat, so a candidacy it opened names none.
create function private.load_role_candidates_v2(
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
      and not private.candidacy_held_only_by_stopped_searches(
        candidacy_row.id)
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
      'candidacyId', candidacy_row.id,
      'personId', person_row.id,
      'fullName', person_row.full_name,
      'currentTitle', person_row.current_title,
      'currentCompanyName', person_row.current_company_name,
      'currentState', candidacy_row.current_pipeline_state::text,
      'tier', candidacy_row.current_tier,
      'score', candidacy_row.current_score::text,
      'stateSince', event_row.occurred_at,
      'lockVersion', candidacy_row.lock_version::text,
      'linkedinOnly', exists (
        select 1 from app.campaign_memberships as membership_row
        where membership_row.candidacy_id = candidacy_row.id
          and membership_row.status = 'linkedin_only'::app.campaign_member_status),
      'foundByStrategyId', case when found_by.is_named then found_by.strategy_id end,
      'foundByThreadNumber', case when found_by.is_named then found_by.thread_number end,
      'foundByThreadTitle', case when found_by.is_named then found_by.thread_title end,
      'foundByRunSource', case when found_by.is_named then found_by.run_source end),
    null::jsonb
  from app.candidacies as candidacy_row
  join app.people as person_row on person_row.id = candidacy_row.person_id
  join app.candidate_state_events as event_row
    on event_row.id = candidacy_row.current_state_event_id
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
  where candidacy_row.role_id = p_role_id
    and not private.candidacy_held_only_by_stopped_searches(
      candidacy_row.id)
    and (p_state is null
      or candidacy_row.current_pipeline_state::text = p_state)
  order by event_row.occurred_at desc, candidacy_row.id
  offset p_offset limit p_limit;
end
$function$;

create function private.load_role_candidate_detail_v2(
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

revoke all privileges on function private.load_role_candidates_v2(uuid, uuid, uuid, text, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_role_candidates_v2(uuid, uuid, uuid, text, integer, integer)
to provena_web;

revoke all privileges on function private.load_role_candidate_detail_v2(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_role_candidate_detail_v2(uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.load_role_candidates_v2(uuid, uuid, uuid, text, integer, integer) is
  'PRO-483. private.load_role_candidates plus the chat that found each candidacy. Each row carries foundByStrategyId, foundByThreadNumber, foundByThreadTitle (null while the chat is untitled) and foundByRunSource (crust_search, linkedin_url_import, and exa_search once it exists), taken from the lowest-numbered non-cancelled run holding an eligible result row for the candidacy. All four are null when no such run exists or when it is a candidate_csv run. The summary row, the filter, the stopped-search exclusion and the outcomes are those of the v1 door. Active-Member-pair checked; archived Roles stay readable; web runtime only.';

comment on function private.load_role_candidate_detail_v2(uuid, uuid, uuid, uuid) is
  'PRO-483. private.load_role_candidate_detail plus foundByStrategyId, foundByThreadNumber, foundByThreadTitle and foundByRunSource, resolved as private.load_role_candidates_v2 resolves them. Outcomes, the stopped-search not_found and the omitted state-change reason are those of the v1 door. Active-Member-pair checked; archived Roles stay readable; web runtime only.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_role_candidates(uuid,uuid,uuid,text,integer,integer)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidate_detail(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.candidacy_held_only_by_stopped_searches(uuid)') is null
    or not exists (
      select 1
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.strategies'::pg_catalog.regclass
        and attribute_row.attname = 'thread_number'
        and not attribute_row.attisdropped)
  then
    raise exception 'PRO-483: the candidate reads this migration extends are not the ones it was written against';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261030180000', '20261030175501', null);

reset search_path;
reset role;

commit;
