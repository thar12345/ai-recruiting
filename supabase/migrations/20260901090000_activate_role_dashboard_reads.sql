begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- A single guarded register read keeps lifecycle counts and rows on the same
-- statement snapshot. A loaded register always returns at least its sentinel
-- row, so an empty filter remains distinguishable from a forbidden actor.
create function private.load_roles_dashboard(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_filter text,
  p_as_of timestamptz
)
returns table (
  outcome text,
  active_count bigint,
  draft_count bigint,
  archived_count bigint,
  role_id uuid,
  role_title text,
  role_status text,
  company_id uuid,
  company_name text,
  company_slug text,
  assignee_member_id uuid,
  assignee_display_name text,
  assignee_email text,
  weekly_target smallint,
  approved_this_week bigint,
  total_submitted bigint,
  pending_count bigint,
  oldest_pending_business_days integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    ) as allowed
  ),
  request as (
    select
      actor.allowed,
      p_filter is not null
        and p_filter in ('active', 'draft', 'archived')
        and p_as_of is not null as valid
    from actor
  ),
  lifecycle_counts as materialized (
    select
      pg_catalog.count(*) filter (
        where role_row.status in (
          'active'::app.role_status,
          'paused'::app.role_status
        )
      ) as active_count,
      pg_catalog.count(*) filter (
        where role_row.status = 'draft'::app.role_status
      ) as draft_count,
      pg_catalog.count(*) filter (
        where role_row.status = 'archived'::app.role_status
      ) as archived_count
    from app.roles as role_row
    cross join request
    where request.allowed and request.valid
  ),
  filtered_roles as (
    select role_row.*
    from app.roles as role_row
    cross join request
    where request.allowed
      and request.valid
      and (
        (p_filter = 'active' and role_row.status in (
          'active'::app.role_status,
          'paused'::app.role_status
        ))
        or (p_filter = 'draft' and role_row.status = 'draft'::app.role_status)
        or (
          p_filter = 'archived'
          and role_row.status = 'archived'::app.role_status
        )
      )
    order by role_row.updated_at desc, role_row.id
    limit 100
  ),
  valid_time_zones as materialized (
    select zone_name.name
    from pg_catalog.pg_timezone_names as zone_name
  ),
  role_metadata as materialized (
    select
      role_row.id as role_id,
      role_row.title as role_title,
      role_row.status::text as role_status,
      company_row.id as company_id,
      company_row.name as company_name,
      company_row.slug::text as company_slug,
      assignee.id as assignee_member_id,
      assignee.display_name as assignee_display_name,
      assignee.email::text as assignee_email,
      role_row.weekly_approval_target,
      coalesce(role_zone.name, company_zone.name, 'UTC')
        as resolved_time_zone,
      role_row.updated_at
    from filtered_roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    left join app.members as assignee on assignee.id = role_row.assigned_member_id
    left join valid_time_zones as role_zone
      on role_zone.name = role_row.time_zone
    left join valid_time_zones as company_zone
      on company_zone.name = company_row.time_zone
  ),
  dashboard_rows as (
    select
      metadata_row.role_id,
      metadata_row.role_title,
      metadata_row.role_status,
      metadata_row.company_id,
      metadata_row.company_name,
      metadata_row.company_slug,
      metadata_row.assignee_member_id,
      metadata_row.assignee_display_name,
      metadata_row.assignee_email,
      coalesce(
        effective_target.new_target,
        metadata_row.weekly_approval_target
      ) as weekly_target,
      coalesce(approved.approved_count, 0::bigint)
        as approved_this_week,
      coalesce(submitted.submitted_count, 0::bigint)
        as total_submitted,
      coalesce(pending.pending_count, 0::bigint) as pending_count,
      case
        when coalesce(pending.pending_count, 0::bigint) = 0
          then null::integer
        else (
          select pg_catalog.count(*)::integer
          from pg_catalog.generate_series(
            (
              pg_catalog.timezone(
                metadata_row.resolved_time_zone,
                pending.oldest_pending_at
              )::date + 1
            )::timestamp,
            pg_catalog.timezone(
              metadata_row.resolved_time_zone,
              p_as_of
            )::date::timestamp,
            '1 day'::interval
          ) as business_date(day_value)
          where pg_catalog.date_part('isodow', business_date.day_value) <= 5
        )
      end as oldest_pending_business_days,
      metadata_row.updated_at
    from role_metadata as metadata_row
    cross join lateral (
      select
        pg_catalog.timezone(
          metadata_row.resolved_time_zone,
          pg_catalog.date_trunc(
            'week',
            pg_catalog.timezone(metadata_row.resolved_time_zone, p_as_of)
          )
        ) as week_start,
        pg_catalog.timezone(
          metadata_row.resolved_time_zone,
          pg_catalog.date_trunc(
            'week',
            pg_catalog.timezone(metadata_row.resolved_time_zone, p_as_of)
          ) + '7 days'::interval
        ) as week_end
    ) as week_bounds
    left join lateral (
      select target_event.new_target
      from app.role_target_events as target_event
      where target_event.role_id = metadata_row.role_id
        and target_event.effective_at <= p_as_of
      order by target_event.effective_at desc, target_event.sequence_number desc
      limit 1
    ) as effective_target on true
    left join lateral (
      select pg_catalog.count(distinct state_event.candidacy_id)
        as approved_count
      from app.candidate_state_events as state_event
      where state_event.role_id = metadata_row.role_id
        and state_event.to_state = 'client_approved'::app.candidate_pipeline_state
        and state_event.occurred_at >= week_bounds.week_start
        and state_event.occurred_at < week_bounds.week_end
        and state_event.occurred_at <= p_as_of
    ) as approved on true
    left join lateral (
      select pg_catalog.count(distinct state_event.candidacy_id)
        as submitted_count
      from app.candidate_state_events as state_event
      where state_event.role_id = metadata_row.role_id
        and state_event.to_state = 'submitted'::app.candidate_pipeline_state
        and state_event.occurred_at <= p_as_of
    ) as submitted on true
    left join lateral (
      select
        pg_catalog.count(*) as pending_count,
        pg_catalog.min(latest_state.occurred_at) as oldest_pending_at
      from (
        select distinct on (state_event.candidacy_id)
          state_event.candidacy_id,
          state_event.to_state,
          state_event.occurred_at
        from app.candidate_state_events as state_event
        where state_event.role_id = metadata_row.role_id
          and state_event.occurred_at <= p_as_of
        order by
          state_event.candidacy_id,
          state_event.sequence_number desc,
          state_event.id desc
      ) as latest_state
      where latest_state.to_state = 'submitted'::app.candidate_pipeline_state
    ) as pending on true
  )
  select
    case
      when not request.allowed then 'actor_forbidden'
      when not request.valid then 'invalid_request'
      else 'loaded'
    end,
    case when request.allowed and request.valid
      then lifecycle_counts.active_count else null::bigint end,
    case when request.allowed and request.valid
      then lifecycle_counts.draft_count else null::bigint end,
    case when request.allowed and request.valid
      then lifecycle_counts.archived_count else null::bigint end,
    dashboard_rows.role_id,
    dashboard_rows.role_title,
    dashboard_rows.role_status,
    dashboard_rows.company_id,
    dashboard_rows.company_name,
    dashboard_rows.company_slug,
    dashboard_rows.assignee_member_id,
    dashboard_rows.assignee_display_name,
    dashboard_rows.assignee_email,
    dashboard_rows.weekly_target,
    dashboard_rows.approved_this_week,
    dashboard_rows.total_submitted,
    dashboard_rows.pending_count,
    dashboard_rows.oldest_pending_business_days
  from request
  left join lifecycle_counts on request.allowed and request.valid
  left join dashboard_rows on request.allowed and request.valid
  order by dashboard_rows.updated_at desc nulls last, dashboard_rows.role_id;
$function$;

create function private.load_role_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  role_title text,
  role_status text,
  company_id uuid,
  company_name text,
  company_slug text
)
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    ) as allowed
  ),
  found as (
    select
      role_row.id as role_id,
      role_row.title as role_title,
      role_row.status::text as role_status,
      company_row.id as company_id,
      company_row.name as company_name,
      company_row.slug::text as company_slug
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    cross join actor
    where actor.allowed and role_row.id = p_role_id
  )
  select
    case
      when not actor.allowed then 'actor_forbidden'
      when found.role_id is null then 'not_found'
      else 'loaded'
    end,
    found.role_id,
    found.role_title,
    found.role_status,
    found.company_id,
    found.company_name,
    found.company_slug
  from actor
  left join found on actor.allowed;
$function$;

create function private.search_active_role_companies(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_query text,
  p_limit integer
)
returns table (
  outcome text,
  company_id uuid,
  company_name text,
  company_slug text,
  primary_domain text
)
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    ) as allowed
  ),
  request as (
    select
      actor.allowed,
      p_query is not null
        and pg_catalog.char_length(p_query) <= 200
        and p_limit is not null
        and p_limit between 1 and 50 as valid,
      pg_catalog.lower(pg_catalog.btrim(p_query)) as normalized_query
    from actor
  ),
  matches as (
    select
      company_row.id as company_id,
      company_row.name as company_name,
      company_row.slug::text as company_slug,
      company_row.primary_domain::text as primary_domain
    from app.companies as company_row
    cross join request
    where request.allowed
      and request.valid
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
      and (
        request.normalized_query = ''
        or pg_catalog.strpos(
          pg_catalog.lower(company_row.name),
          request.normalized_query
        ) > 0
        or pg_catalog.strpos(
          pg_catalog.lower(company_row.slug::text),
          request.normalized_query
        ) > 0
        or pg_catalog.strpos(
          pg_catalog.lower(
            coalesce(company_row.primary_domain::text, '')
          ),
          request.normalized_query
        ) > 0
      )
    order by
      (pg_catalog.lower(company_row.name) = request.normalized_query) desc,
      (pg_catalog.strpos(
        pg_catalog.lower(company_row.name),
        request.normalized_query
      ) = 1) desc,
      company_row.name collate pg_catalog."C",
      company_row.id
    limit case when p_limit between 1 and 50 then p_limit else 1 end
  )
  select
    case
      when not request.allowed then 'actor_forbidden'
      when not request.valid then 'invalid_request'
      else 'loaded'
    end,
    matches.company_id,
    matches.company_name,
    matches.company_slug,
    matches.primary_domain
  from request
  left join matches on request.allowed and request.valid;
$function$;

revoke all privileges on function
  private.load_roles_dashboard(uuid, uuid, text, timestamptz),
  private.load_role_identity(uuid, uuid, uuid),
  private.search_active_role_companies(uuid, uuid, text, integer)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_roles_dashboard(uuid, uuid, text, timestamptz),
  private.load_role_identity(uuid, uuid, uuid),
  private.search_active_role_companies(uuid, uuid, text, integer)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260901090000',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
