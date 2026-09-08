-- M11 follow-up: permanent operator work must never consume runnable recovery
-- capacity. Keep both inventories visible under independent bounded limits.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

drop function private.list_enrollment_control_recovery(integer);
create function private.list_enrollment_control_recovery(p_limit integer)
returns table(
  transition_id uuid, recovery_kind text
)
language sql stable security definer set search_path = ''
as $function$
  select transition.id, 'process'::text
  from app.enrollment_control_transitions as transition
  left join app.provider_campaign_control_requests as request
    on request.id = transition.control_request_id
  where transition.state not in ('done', 'failed', 'superseded')
    and transition.failure_code is distinct from 'provider_rejected_permanently'
    and (
      request.id is null
      or request.state in ('queued', 'settled', 'abandoned')
      or (request.state = 'claimed'
        and request.lease_expires_at <= pg_catalog.clock_timestamp())
    )
  order by transition.created_at, transition.id
  limit least(greatest(coalesce(p_limit, 50), 1), 500);
$function$;

comment on function private.list_enrollment_control_recovery(integer) is
  'Runnable recovery inventory for open enrollment controls not held by a live queue claim. Permanent operator-required Stops are excluded so they cannot consume this bounded budget.';

create function private.list_enrollment_control_operator_attention(p_limit integer)
returns table(transition_id uuid)
language sql stable security definer set search_path = ''
as $function$
  select transition.id
  from app.enrollment_control_transitions as transition
  where transition.state not in ('done', 'failed', 'superseded')
    and transition.failure_code = 'provider_rejected_permanently'
  order by transition.created_at, transition.id
  limit least(greatest(coalesce(p_limit, 50), 1), 500);
$function$;

comment on function private.list_enrollment_control_operator_attention(integer) is
  'Independent bounded inventory of permanent mandatory Stops that retain open operator tasks. These rows never consume runnable recovery capacity.';

revoke all privileges on function
  private.list_enrollment_control_recovery(integer),
  private.list_enrollment_control_operator_attention(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function
  private.list_enrollment_control_recovery(integer),
  private.list_enrollment_control_operator_attention(integer)
to provena_worker;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260908040002', '20260908022000', null);

reset search_path;
reset role;

commit;
