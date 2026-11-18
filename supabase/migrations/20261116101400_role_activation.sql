begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- PRO-600. A chat holds no sourcing strategy for a draft Role: the search tool
-- refuses a draft, and a strategy is approved only inside the confirmed search.
-- private.activate_role_for_sourcing therefore can never succeed for a chat, and
-- it stays as it is for the Sourcing tab. These two doors activate a draft Role
-- on its own: every refusal of that door except the strategy ones, the same lock
-- order, and no outbox row, campaign or sourcing run.

create function private.load_role_activation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_status text,
  role_lock_version bigint,
  time_zone text,
  company_id uuid,
  role_brain_version_id uuid,
  readiness text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_status app.company_status;
  brain_record app.role_brains%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text, null::bigint,
      null::text, null::uuid, null::uuid, null::text;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::text, null::bigint,
      null::text, null::uuid, null::uuid, null::text;
    return;
  end if;

  select company_row.status into company_status
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id;

  return query select
    'loaded'::text,
    role_record.status::text,
    role_record.lock_version,
    role_record.time_zone,
    role_record.company_id,
    brain_record.current_version_id,
    case
      when company_status is distinct from 'active'::app.company_status
        then 'company_inactive'
      when role_record.status is distinct from 'draft'::app.role_status
        or role_record.archived_at is not null then 'not_draft'
      when brain_record.current_version_id is null
        or brain_record.latest_approved_version_id
          is distinct from brain_record.current_version_id
        then 'role_brain_not_approved'
      when role_record.time_zone is null or not exists (
        select 1 from pg_catalog.pg_timezone_names as zone_row
        where zone_row.name = role_record.time_zone
      ) then 'time_zone_missing'
      else 'ready'
    end;
end
$function$;

create function private.activate_role(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_role_lock_version bigint,
  p_reviewed_time_zone text,
  p_expected_role_brain_version_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  role_lock_version bigint,
  activated_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  claim app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  activated_time timestamptz := pg_catalog.transaction_timestamp();
  refusal text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  if p_role_id is null or p_expected_role_lock_version is null
    or p_expected_role_lock_version < 0 or p_reviewed_time_zone is null
    or p_expected_role_brain_version_id is null or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  -- Company, then Role, then the Role Brain, as every Member command locks.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for update;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for update;

  request_scope := 'role.activate:' || p_actor_member_id::text || ':' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'roleLock', p_expected_role_lock_version,
      'timeZone', p_reviewed_time_zone,
      'roleBrainVersionId', p_expected_role_brain_version_id)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished activation answers before any check of the Role as
  -- it is now: a takeover after a crash must report what its first attempt did,
  -- even if the Role was archived or paused since.
  select record_row.* into claim
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if claim.id is not null then
    if claim.request_hash is distinct from request_hash
      or claim.status <> 'completed'
      or claim.resource_type <> 'role'
      or claim.resource_id is distinct from p_role_id then
      return query select 'conflict'::text, null::uuid, null::bigint,
        null::timestamptz;
      return;
    end if;
    return query select 'replayed'::text, p_role_id,
      (claim.response_json ->> 'roleLockVersion')::bigint,
      (claim.response_json ->> 'activatedAt')::timestamptz;
    return;
  end if;

  refusal := case
    when company_record.status is distinct from 'active'::app.company_status
      then 'company_inactive'
    when role_record.status is distinct from 'draft'::app.role_status
      or role_record.archived_at is not null then 'role_inactive'
    when not exists (
      select 1 from pg_catalog.pg_timezone_names as zone_row
      where zone_row.name = p_reviewed_time_zone
    ) then 'time_zone_missing'
    when brain_record.current_version_id is null
      or brain_record.latest_approved_version_id
        is distinct from brain_record.current_version_id
      then 'role_brain_not_approved'
    else null
  end;
  if refusal is not null then
    return query select refusal, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;

  if role_record.lock_version is distinct from p_expected_role_lock_version
    or brain_record.current_version_id
      is distinct from p_expected_role_brain_version_id then
    return query select 'conflict'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'processing',
    activated_time, activated_time + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing
  returning * into claim;
  if claim.id is null then
    return query select 'conflict'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  update app.roles as role_row
  set status = 'active'::app.role_status,
      activated_at = activated_time,
      time_zone = p_reviewed_time_zone,
      lock_version = role_row.lock_version + 1,
      updated_at = activated_time
  where role_row.id = p_role_id;

  update app.idempotency_records as record_row
  set status = 'completed',
      resource_type = 'role',
      resource_id = p_role_id,
      completed_at = activated_time,
      response_json = pg_catalog.jsonb_build_object(
        'roleLockVersion', role_record.lock_version + 1,
        'activatedAt', activated_time)
  where record_row.id = claim.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role.activated', 'role', p_role_id, 'member'::app.actor_kind,
    p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'status', 'draft',
      'lockVersion', role_record.lock_version,
      'timeZone', role_record.time_zone),
    pg_catalog.jsonb_build_object(
      'status', 'active',
      'lockVersion', role_record.lock_version + 1,
      'timeZone', p_reviewed_time_zone),
    activated_time
  );

  return query select 'activated'::text, p_role_id,
    role_record.lock_version + 1, activated_time;
end
$function$;

revoke all privileges on function
  private.load_role_activation(uuid, uuid, uuid),
  private.activate_role(uuid, uuid, uuid, bigint, text, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_release_operator,
  provena_backup;
grant execute on function
  private.load_role_activation(uuid, uuid, uuid),
  private.activate_role(uuid, uuid, uuid, bigint, text, uuid, uuid, uuid)
to provena_web;

comment on function private.load_role_activation(uuid, uuid, uuid) is
  'PRO-600. Active-Member read of what activating a Role needs: its status, lock version, stored time zone, Company and current Role Brain version, and a readiness of ready, company_inactive, not_draft, role_brain_not_approved or time_zone_missing. Outcomes: loaded, actor_forbidden, role_not_found. Web only.';
comment on function private.activate_role(uuid, uuid, uuid, bigint, text, uuid, uuid, uuid) is
  'PRO-600. Active-Member command that moves a draft Role to active with the reviewed IANA time zone, the Role lock version and the current approved Role Brain version as a compare-and-set, one role.activated audit row and an idempotency record keyed on the caller. It writes no strategy, outbox row, campaign or run. A repeat of a finished activation answers replayed before any other check. Closed outcomes: activated, replayed, actor_forbidden, invalid_request, role_not_found, conflict, role_inactive, company_inactive, time_zone_missing, role_brain_not_approved. Web only.';

do $check$
begin
  if pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null then
    raise exception 'A table the Role activation doors read is missing.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116101400', '20261101021046', null);

reset search_path;
reset role;

commit;
