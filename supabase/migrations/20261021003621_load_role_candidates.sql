begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The Candidates tab lists the whole pipeline of one Role, not only the
-- post-introduction stages private.load_role_candidate_stages answers. The
-- first row carries the per-state counts and the page arithmetic; the rows
-- after it are one page of candidacies. Both come from one stable function, so
-- they share the calling statement's snapshot and cannot disagree.
create function private.load_role_candidates(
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
          and membership_row.status = 'linkedin_only'::app.campaign_member_status)),
    null::jsonb
  from app.candidacies as candidacy_row
  join app.people as person_row on person_row.id = candidacy_row.person_id
  join app.candidate_state_events as event_row
    on event_row.id = candidacy_row.current_state_event_id
  where candidacy_row.role_id = p_role_id
    and (p_state is null
      or candidacy_row.current_pipeline_state::text = p_state)
  order by event_row.occurred_at desc, candidacy_row.id
  offset p_offset limit p_limit;
end
$function$;

revoke all privileges on function private.load_role_candidates(uuid, uuid, uuid, text, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_role_candidates(uuid, uuid, uuid, text, integer, integer)
to provena_web;

comment on function private.load_role_candidates(uuid, uuid, uuid, text, integer, integer) is
  'PRO-468. Reads the whole candidate pipeline of one Role in an active Company for the Candidates tab: one summary row (total, filtered total, a count for each of the 16 pipeline states, offset, limit, page count) followed by one page of candidacies, optionally narrowed to one state, ordered by when the current state began (newest first) then candidacy id. A row carries the name, current title and company, tier, score as text, the state, its start, lock_version as text and whether a campaign membership is LinkedIn only. Counts and rows share one snapshot. Outcomes: loaded, actor_forbidden, role_not_found, invalid_request (unknown state, negative offset, limit outside 1 to 100). Active-Member-pair checked; archived Roles stay readable; web runtime only.';

do $check$
begin
  if pg_catalog.cardinality(pg_catalog.enum_range(null::app.candidate_pipeline_state)) <> 16
    or pg_catalog.to_regprocedure('private.load_role_candidate_stages(uuid,uuid,uuid)') is null
  then
    raise exception 'PRO-468: the candidate pipeline this migration reads is not the 16-state pipeline';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261021003621', '20261019064524', null);

reset search_path;
reset role;

commit;
