begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- A Role copies its Company's time zone at creation, and no product command
-- sets either one, so a stored time zone could never be required. The Member
-- reviews the time zone on the activation card instead, and activation
-- stores exactly the reviewed value in the same transaction.
create or replace function private.load_role_sourcing_activation(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid
)
returns table (
  outcome text, role_status text, role_lock_version bigint, time_zone text,
  company_id uuid, role_brain_version_id uuid, company_brain_version_id uuid,
  strategy_id uuid, strategy_version_id uuid, strategy_lock_version bigint,
  readiness text
)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  company_brain_version uuid;
  reason text;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::text, null::bigint,
      null::text, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::bigint, null::text;
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::text, null::bigint,
      null::text, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::bigint, null::text;
    return;
  end if;
  select c.* into company_record from app.companies c where c.id=role_record.company_id;
  select rb.* into brain_record from app.role_brains rb where rb.role_id=role_record.id;
  select cb.current_version_id into company_brain_version
    from app.company_brains cb where cb.company_id=role_record.company_id;
  select s.* into strategy_record from app.strategies s where s.role_id=role_record.id;
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=strategy_record.current_version_id and sv.strategy_id=strategy_record.id;
  reason := case
    when company_record.status is distinct from 'active'::app.company_status then 'company_inactive'
    when role_record.status='active'::app.role_status then 'active'
    when role_record.status is distinct from 'draft'::app.role_status or role_record.archived_at is not null then 'role_inactive'
    when brain_record.current_version_id is null or brain_record.latest_approved_version_id
      is distinct from brain_record.current_version_id then 'role_brain_not_approved'
    when strategy_record.current_version_id is null or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id then 'strategy_not_approved'
    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'
      then pg_catalog.jsonb_array_length(version_record.filters_json -> 'filters')
      else 0 end=0 then 'strategy_empty'
    else 'ready' end;
  return query select 'loaded'::text, role_record.status::text, role_record.lock_version,
    role_record.time_zone, role_record.company_id, brain_record.current_version_id,
    company_brain_version, strategy_record.id, strategy_record.current_version_id,
    strategy_record.lock_version, reason;
end
$function$;

-- The argument types are unchanged; only the time zone's meaning and name
-- change, which `create or replace` cannot rename.
drop function private.activate_role_for_sourcing(
  uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid);
create function private.activate_role_for_sourcing(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_expected_role_lock_version bigint, p_reviewed_time_zone text,
  p_expected_company_id uuid, p_expected_role_brain_version_id uuid,
  p_expected_company_brain_version_id uuid, p_expected_strategy_id uuid,
  p_expected_strategy_version_id uuid, p_expected_strategy_lock_version bigint,
  p_idempotency_key uuid, p_correlation_id uuid
)
returns table (outcome text, role_id uuid, role_lock_version bigint, activated_at timestamptz)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_version uuid;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  claim app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  activated_time timestamptz := pg_catalog.transaction_timestamp();
  refusal text;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status for share) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  if p_role_id is null or p_expected_role_lock_version is null or p_expected_role_lock_version<0
    or p_reviewed_time_zone is null or p_expected_company_id is null
    or p_expected_role_brain_version_id is null or p_expected_strategy_id is null
    or p_expected_strategy_version_id is null or p_expected_strategy_lock_version is null
    or p_expected_strategy_lock_version<0 or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  -- Company -> Role -> Brain roots -> Strategy is the Member command order.
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  select c.* into company_record from app.companies c where c.id=role_record.company_id for update;
  select r.* into role_record from app.roles r
    where r.id=p_role_id and r.company_id=company_record.id for update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  select rb.* into role_brain_record from app.role_brains rb where rb.role_id=p_role_id for update;
  select cb.current_version_id into company_brain_version from app.company_brains cb
    where cb.company_id=company_record.id for update;
  select s.* into strategy_record from app.strategies s where s.role_id=p_role_id for update;
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=strategy_record.current_version_id and sv.strategy_id=strategy_record.id;

  request_scope := 'role.activate_sourcing:'||p_actor_member_id::text||':'||p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('roleId',p_role_id,'roleLock',p_expected_role_lock_version,
      'timeZone',p_reviewed_time_zone,'companyId',p_expected_company_id,
      'roleBrainVersionId',p_expected_role_brain_version_id,
      'companyBrainVersionId',p_expected_company_brain_version_id,
      'strategyId',p_expected_strategy_id,'strategyVersionId',p_expected_strategy_version_id,
      'strategyLock',p_expected_strategy_lock_version)::text,'UTF8'),'sha256'),'hex');
  select i.* into claim from app.idempotency_records i where i.scope=request_scope
    and i.idempotency_key=p_idempotency_key::text for update;
  if claim.id is not null then
    if claim.request_hash is distinct from request_hash or claim.status<>'completed'
      or claim.resource_type<>'role' or claim.resource_id is distinct from p_role_id then
      return query select 'conflict'::text, null::uuid, null::bigint, null::timestamptz;
      return;
    end if;
    if role_record.status is distinct from 'active'::app.role_status
      or company_record.status is distinct from 'active'::app.company_status then
      return query select 'role_inactive'::text, null::uuid, null::bigint, null::timestamptz;
      return;
    end if;
    return query select 'replayed'::text, p_role_id,
      (claim.response_json->>'roleLockVersion')::bigint,
      (claim.response_json->>'activatedAt')::timestamptz;
    return;
  end if;
  refusal := case
    when company_record.status is distinct from 'active'::app.company_status then 'company_inactive'
    when role_record.status is distinct from 'draft'::app.role_status or role_record.archived_at is not null then 'role_inactive'
    when not exists (select 1 from pg_catalog.pg_timezone_names tz
      where tz.name=p_reviewed_time_zone) then 'time_zone_missing'
    when role_brain_record.current_version_id is null or role_brain_record.latest_approved_version_id
      is distinct from role_brain_record.current_version_id then 'role_brain_not_approved'
    when strategy_record.current_version_id is null or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id then 'strategy_not_approved'
    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'
      then pg_catalog.jsonb_array_length(version_record.filters_json -> 'filters')
      else 0 end=0 then 'strategy_empty'
    else null end;
  if refusal is not null then
    return query select refusal, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  if role_record.lock_version is distinct from p_expected_role_lock_version
    or role_record.company_id is distinct from p_expected_company_id
    or role_brain_record.current_version_id is distinct from p_expected_role_brain_version_id
    or company_brain_version is distinct from p_expected_company_brain_version_id
    or strategy_record.id is distinct from p_expected_strategy_id
    or strategy_record.current_version_id is distinct from p_expected_strategy_version_id
    or strategy_record.lock_version is distinct from p_expected_strategy_lock_version then
    return query select 'conflict'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
  values(request_scope,p_idempotency_key::text,request_hash,'processing',activated_time,
    activated_time+interval '24 hours') on conflict(scope,idempotency_key) do nothing
    returning * into claim;
  if claim.id is null then
    return query select 'conflict'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  update app.roles r set status='active'::app.role_status, activated_at=activated_time,
    time_zone=p_reviewed_time_zone,
    lock_version=r.lock_version+1,updated_at=activated_time where r.id=p_role_id;
  update app.idempotency_records i set status='completed',resource_type='role',
    resource_id=p_role_id,completed_at=activated_time,
    response_json=pg_catalog.jsonb_build_object('roleLockVersion',role_record.lock_version+1,
      'activatedAt',activated_time) where i.id=claim.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,
    request_id,correlation_id,before_json,after_json,occurred_at)
  values('role.activated_for_sourcing','role',p_role_id,'member'::app.actor_kind,
    p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('status','draft','lockVersion',role_record.lock_version,
      'timeZone',role_record.time_zone),
    pg_catalog.jsonb_build_object('status','active','lockVersion',role_record.lock_version+1,
      'timeZone',p_reviewed_time_zone),activated_time);
  return query select 'activated'::text,p_role_id,role_record.lock_version+1,activated_time;
end
$function$;

revoke all privileges on function
  private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function
  private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)
to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260924060000','20260923073824',null);
reset role;
reset search_path;
commit;
