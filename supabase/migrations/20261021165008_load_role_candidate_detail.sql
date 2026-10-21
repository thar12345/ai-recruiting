begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The Candidates tab opens one candidacy in a slide-over: the saved profile
-- and where the candidacy stands in the pipeline. The profile is personal data
-- and the history lists who moved the candidacy, so this is its own door keyed
-- by (Role, candidacy) instead of a column of the page read. State-change
-- reasons are Member notes and are left out on purpose.
create function private.load_role_candidate_detail(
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

revoke all privileges on function private.load_role_candidate_detail(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_role_candidate_detail(uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.load_role_candidate_detail(uuid, uuid, uuid, uuid) is
  'PRO-469. Reads one candidacy of a Role in an active Company for the Candidates tab slide-over: name, headline, current title and company, state and when it began, tier, score as text, whether a campaign membership is LinkedIn only, the saved profile (the candidacy''s snapshot, else the person''s current one; null when it is redacted or there is none) with its schema version, and the state history in sequence order with each event''s actor kind and, for a Member, display name. The state-change reason is a Member note and is never returned. Outcomes: loaded, actor_forbidden, role_not_found, invalid_request (no candidacy id), not_found (no such candidacy on this Role). Active-Member-pair checked; archived Roles stay readable; web runtime only.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_role_candidates(uuid,uuid,uuid,text,integer,integer)') is null
    or pg_catalog.cardinality(pg_catalog.enum_range(null::app.actor_kind)) <> 5
  then
    raise exception 'PRO-469: the candidate pipeline read this migration extends is not the one it was written against';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261021165008', '20261021042258', null);

reset search_path;
reset role;

commit;
