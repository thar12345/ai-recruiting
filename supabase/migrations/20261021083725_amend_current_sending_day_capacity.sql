begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.amend_current_sending_day_capacity(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_campaign_id uuid,
  p_policy_day date, p_expected_lock_version bigint,
  p_idempotency_key uuid, p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  campaign_row app.campaigns%rowtype;
  policy_row app.sending_policy%rowtype;
  provider_row app.provider_campaigns%rowtype;
  inbox_row app.sending_inboxes%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
  receipt app.idempotency_records%rowtype;
  window_row record;
  request_hash_value text;
  scope_value text := 'sending_day_capacity:' || p_campaign_id::text;
  ledger_ids uuid[] := array[]::uuid[];
  before_value jsonb := '[]'::jsonb;
  snapshot jsonb;
  result jsonb;
begin
  perform 1 from app.members where id=p_actor_member_id
    and auth_user_id=p_actor_auth_user_id and status='active' for share;
  if not found then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_campaign_id is null or p_policy_day is null or p_expected_lock_version is null
    or p_expected_lock_version<0 or p_idempotency_key is null or p_correlation_id is null then
    return '{"outcome":"invalid_request"}'::jsonb;
  end if;
  select * into campaign_row from app.campaigns where id=p_campaign_id for update;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  request_hash_value := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('actorMemberId',p_actor_member_id,
      'actorAuthUserId',p_actor_auth_user_id,'campaignId',p_campaign_id,
      'policyDay',p_policy_day,'expectedLockVersion',p_expected_lock_version,
      'dailyCapacity',150)::text,'UTF8'),'sha256'),'hex');
  select * into receipt from app.idempotency_records
    where scope=scope_value and idempotency_key=p_idempotency_key::text for update;
  if found then
    if receipt.request_hash is distinct from request_hash_value or receipt.status<>'completed' then
      return '{"outcome":"idempotency_conflict"}'::jsonb;
    end if;
    return receipt.response_json || '{"outcome":"replayed"}'::jsonb;
  end if;
  if campaign_row.lock_version<>p_expected_lock_version then
    return '{"outcome":"version_conflict"}'::jsonb;
  end if;
  if campaign_row.status<>'paused' or campaign_row.current_version_id is null
    or campaign_row.current_version_id is distinct from campaign_row.launched_version_id
    or campaign_row.current_version_id is distinct from campaign_row.client_reviewed_version_id then
    return '{"outcome":"campaign_not_paused"}'::jsonb;
  end if;
  select * into policy_row from app.sending_policy where id for share;
  if policy_row.inbox_daily_send_cap is distinct from 150 or policy_row.ramp_start is distinct from 150
    or p_policy_day is distinct from (pg_catalog.clock_timestamp() at time zone policy_row.send_time_zone)::date then
    return '{"outcome":"policy_unavailable"}'::jsonb;
  end if;
  select * into window_row from private.sending_day_window(p_policy_day,
    policy_row.send_time_zone,policy_row.window_start_minute,policy_row.window_end_minute,policy_row.send_weekdays);
  if window_row.window_start_at is null or pg_catalog.clock_timestamp()>=window_row.window_end_at then
    return '{"outcome":"policy_unavailable"}'::jsonb;
  end if;

  -- Match the campaign/provider/inbox/ledger order used by release and pause.
  -- Validate every inbox before changing any budget, so a refusal is atomic.
  for provider_row in select * from app.provider_campaigns
    where campaign_id=p_campaign_id and retired_at is null order by id for update
  loop
    if provider_row.desired_state<>'paused' or provider_row.observed_state is distinct from 'paused'
      or provider_row.observed_generation is distinct from provider_row.desired_generation
      or provider_row.launch_state<>'paused'
      or provider_row.authorization_state<>'confirmed'
      or provider_row.authorized_ledger_day is distinct from p_policy_day
      or provider_row.confirmed_daily_limit is distinct from 30
      or provider_row.owner_lease_expires_at>pg_catalog.clock_timestamp()
      or exists(select 1 from app.scoped_sending_grants where provider_campaign_id=provider_row.id)
      or exists(select 1 from app.provider_campaign_control_requests where provider_campaign_id=provider_row.id
        and state not in ('settled','abandoned'))
      or exists(select 1 from app.provider_campaign_transitions where provider_campaign_id=provider_row.id
        and desired_generation=provider_row.desired_generation and state not in ('done','failed','superseded'))
      or exists(select 1 from app.send_release_batches where provider_campaign_id=provider_row.id
        and state in ('prepared','running','ambiguous','partially_settled')) then
      return '{"outcome":"provider_not_quiescent"}'::jsonb;
    end if;
    select * into inbox_row from app.sending_inboxes where id=provider_row.sending_inbox_id for update;
    if inbox_row.retired_at is not null or inbox_row.provider_reported_daily_cap is distinct from 150
      or inbox_row.slow_ramp_enabled or not inbox_row.warmup_enabled or inbox_row.halted_at is not null
      or exists(select 1 from app.provider_campaigns where sending_inbox_id=inbox_row.id
        and id<>provider_row.id and retired_at is null) then
      return '{"outcome":"inbox_unavailable"}'::jsonb;
    end if;
    select * into ledger_row from app.mailbox_send_ledger
      where sending_inbox_id=inbox_row.id and policy_day=p_policy_day for update;
    if ledger_row.id is null or ledger_row.total_allowance<>30
      or ledger_row.released_count is null or ledger_row.sent_count is null
      or ledger_row.projected_followup_count is null or ledger_row.bounced_count is null
      or ledger_row.complained_count is null or ledger_row.over_allowance is not false
      or ledger_row.send_time_zone is distinct from policy_row.send_time_zone
      or ledger_row.window_start_at is distinct from window_row.window_start_at
      or ledger_row.window_end_at is distinct from window_row.window_end_at
      or ledger_row.window_start_at is distinct from provider_row.confirmed_window_start_at
      or ledger_row.window_end_at is distinct from provider_row.confirmed_window_end_at then
      return '{"outcome":"ledger_unavailable"}'::jsonb;
    end if;
    ledger_ids := pg_catalog.array_append(ledger_ids,ledger_row.id);
    before_value := before_value || pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(ledger_row));
  end loop;
  if pg_catalog.cardinality(ledger_ids)=0 then return '{"outcome":"not_found"}'::jsonb; end if;
  snapshot := pg_catalog.jsonb_build_object('schemaVersion',1,
    'readiness',pg_catalog.jsonb_build_object('minimumWarmupHours',policy_row.minimum_warmup_hours,
      'minimumHealthScore',policy_row.minimum_health_score,'inboxDailySendCap',policy_row.inbox_daily_send_cap),
    'dayPolicy',pg_catalog.jsonb_build_object('timeZone',policy_row.send_time_zone,
      'weekdays',pg_catalog.to_jsonb(policy_row.send_weekdays),'windowStartMinute',policy_row.window_start_minute,
      'windowEndMinute',policy_row.window_end_minute,'dailyCap',policy_row.inbox_daily_send_cap,
      'rampStart',policy_row.ramp_start,'rampIncrement',policy_row.ramp_increment,'rampRestartDays',policy_row.ramp_restart_days),
    'releaseIntervalMinutes',policy_row.release_interval_minutes,'bounceRateHalt',policy_row.bounce_rate_halt,
    'complaintRateHalt',policy_row.complaint_rate_halt,'rateMinimumSends',policy_row.rate_minimum_sends);
  update app.mailbox_send_ledger set total_allowance=150,policy_snapshot_json=snapshot,
    updated_at=pg_catalog.clock_timestamp() where id=any(ledger_ids);
  update app.campaigns set lock_version=lock_version+1,updated_at=pg_catalog.clock_timestamp() where id=p_campaign_id;
  -- Keep confirmed provider limits and immutable authorizations as historical
  -- evidence. Normal Resume creates a new generation and must read back 150.
  result := pg_catalog.jsonb_build_object('outcome','amended','ledgerCount',pg_catalog.cardinality(ledger_ids),
    'policyDay',p_policy_day,'lockVersion',p_expected_lock_version+1,'reauthorizationRequired',true);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,
    before_json,after_json,occurred_at)
  values('sending.current_day_capacity_amended','campaign',p_campaign_id,'member',p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('ledgers',before_value),result,pg_catalog.clock_timestamp());
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,
    response_json,started_at,completed_at,expires_at)
  values(scope_value,p_idempotency_key::text,request_hash_value,'completed','campaign',p_campaign_id,
    result,pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp()+interval '24 hours');
  return result;
end
$function$;
revoke all on function private.amend_current_sending_day_capacity(uuid,uuid,uuid,date,bigint,uuid,uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
    provena_web,provena_worker,provena_backup,provena_migrator;
grant execute on function private.amend_current_sending_day_capacity(uuid,uuid,uuid,date,bigint,uuid,uuid)
  to provena_release_operator;
comment on function private.amend_current_sending_day_capacity(uuid,uuid,uuid,date,bigint,uuid,uuid) is
  'Release-operator and active-Member checked amendment of a paused campaign current day from 30 to 150. Preserves accounting and confirmed history; normal Resume must reauthorize. Refuses stale versions, scoped grants, unresolved provider work and incompatible ledgers.';

do $check$ begin
  if pg_catalog.to_regprocedure('private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)') is null then
    raise exception 'sending_capacity_resume_door_missing';
  end if;
end $check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261021083725','20261021042258',null);
reset search_path;
reset role;
commit;
