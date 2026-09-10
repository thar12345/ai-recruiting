begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- One IDs-only provider-command event per immutable transition. Launch and join
-- are chained only after inactive creation is confirmed; the other command
-- transitions are ready when their transaction commits.
create function private.enqueue_sending_day_command_event(
  p_transition_id uuid, p_causation_id uuid
)
returns uuid language plpgsql volatile security definer set search_path = '' as $function$
declare transition_row app.provider_campaign_transitions%rowtype;
  provider_row app.provider_campaigns%rowtype;
  event_id uuid; correlation_value uuid := pg_catalog.gen_random_uuid();
begin
  select * into transition_row from app.provider_campaign_transitions
  where id=p_transition_id for update;
  if transition_row.id is null
    or transition_row.kind not in ('launch','join','pause','resume','resume_sends') then
    return null;
  end if;
  if transition_row.kind in ('launch','join') then
    if transition_row.state<>'done' then return null; end if;
    select * into provider_row from app.provider_campaigns
    where id=transition_row.provider_campaign_id;
    if provider_row.id is null or provider_row.retired_at is not null
      or provider_row.desired_generation<>transition_row.desired_generation
      or provider_row.desired_state<>'active'
      or provider_row.launch_state<>'created'
      or provider_row.observed_state<>'inactive'
      or provider_row.observed_generation<>provider_row.desired_generation
      or provider_row.provider_mapping_id is null then
      return null;
    end if;
  end if;
  select id into event_id from app.outbox_events
  where idempotency_key='provider-command.execute.requested.v1:'||transition_row.id::text;
  if event_id is not null then return event_id; end if;
  event_id:=pg_catalog.gen_random_uuid();
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,causation_id)
  values(event_id,'provider_campaign_transition',transition_row.id,
    'provena/provider-command.execute.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',event_id,
      'recordId',transition_row.id,'companyId',transition_row.company_id,
      'roleId',transition_row.role_id,'candidacyId',null,
      'causationId',p_causation_id,'correlationId',correlation_value),
    1,'provider-command.execute.requested.v1:'||transition_row.id::text,
    correlation_value,p_causation_id)
  on conflict(idempotency_key) do nothing;
  if not found then
    select id into event_id from app.outbox_events
    where idempotency_key='provider-command.execute.requested.v1:'||transition_row.id::text;
  end if;
  return event_id;
end
$function$;

create function private.enqueue_sending_day_command_event_trigger()
returns trigger language plpgsql volatile security definer set search_path = '' as $function$
begin
  if tg_op='INSERT' and new.kind in ('pause','resume','resume_sends') then
    perform private.enqueue_sending_day_command_event(new.id,null);
  elsif tg_op='UPDATE' and new.kind in ('launch','join') and new.state='done'
    and old.state is distinct from new.state then
    perform private.enqueue_sending_day_command_event(new.id,new.outbox_event_id);
  end if;
  return null;
end
$function$;

create trigger provider_campaign_day_command_outbox
after insert or update of state on app.provider_campaign_transitions
for each row execute function private.enqueue_sending_day_command_event_trigger();

-- M10 originally finalized a confirmed provider create while leaving durable
-- intent inactive. Replace that function here as well as backfilling old rows so
-- an upgrade install and a fresh install have identical post-create behavior.
-- M10 did not wrap its `set local role` in an explicit transaction. Recovery
-- intentionally replays parsed statements one at a time, so that legacy
-- function can be owned by the bootstrap `postgres` role there. Normalize its
-- owner before replacing it so fresh recovery and upgrade installs converge.
reset role;
alter function private.finalize_sending_launch(uuid,uuid,bigint)
  owner to provena_migrator;
set role provena_migrator;
create or replace function private.finalize_sending_launch(
  p_transition_id uuid,p_request_id uuid,p_expected_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare t app.provider_campaign_transitions%rowtype; q app.provider_campaign_control_requests%rowtype;
  p app.provider_campaigns%rowtype; c app.campaigns%rowtype;
  s app.provider_campaign_serializations%rowtype; mapping app.provider_object_mappings%rowtype;
begin
  if p_transition_id is null or p_request_id is null or p_expected_generation is null
    or p_expected_generation < 1 then
    raise exception using errcode='22023',message='Launch finalization input is invalid.';
  end if;
  select * into t from app.provider_campaign_transitions where id=p_transition_id;
  if t.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  select * into c from app.campaigns where id=t.campaign_id for update;
  select * into p from app.provider_campaigns where id=t.provider_campaign_id for update;
  select * into t from app.provider_campaign_transitions where id=p_transition_id for update;
  select * into q from app.provider_campaign_control_requests
    where id=p_request_id and subject_kind='provider_campaign_transition' and subject_id=t.id
    for update;
  select * into s from app.provider_campaign_serializations where transition_id=t.id;
  if q.id is null or q.desired_generation<>p_expected_generation
    or t.desired_generation<>p_expected_generation then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  if t.state='done' then return pg_catalog.jsonb_build_object('outcome','prepared'); end if;
  if t.state in ('failed','superseded') then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  if c.status<>'launched' or p.desired_state<>'inactive'
    or p.desired_generation<>p_expected_generation or p.retired_at is not null then
    update app.provider_campaign_transitions set state='superseded',settled_at=pg_catalog.transaction_timestamp()
      where id=t.id and state not in ('done','failed','superseded');
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  if q.state<>'settled' then return pg_catalog.jsonb_build_object('outcome','retry'); end if;
  if q.resolution='confirmed' and q.projection='current' and q.external_id is not null then
    if s.id is null or s.prepared_request_hash is null or s.pinned_source_json is null then
      return pg_catalog.jsonb_build_object('outcome','retry');
    end if;
    if p.provider_mapping_id is not null then
      select * into mapping from app.provider_object_mappings
        where id=p.provider_mapping_id for update;
      if mapping.id is null or mapping.provider_connection_id<>p.provider_connection_id
        or mapping.internal_type<>'provider_campaign' or mapping.internal_id<>p.id
        or mapping.object_type<>'campaign' or mapping.external_id<>q.external_id
        or mapping.deleted_at is not null then
        update app.provider_campaign_transitions set state='failed',failure_code='external_id_conflict',
          settled_at=pg_catalog.transaction_timestamp() where id=t.id;
        update app.provider_campaigns set launch_state='failed',updated_at=pg_catalog.transaction_timestamp()
          where id=p.id and desired_generation=p_expected_generation;
        return pg_catalog.jsonb_build_object('outcome','failed');
      end if;
    else
      select * into mapping from app.provider_object_mappings
        where provider_connection_id=p.provider_connection_id and internal_type='provider_campaign'
          and internal_id=p.id and object_type='campaign' for update;
      if mapping.id is null then
        select * into mapping from app.provider_object_mappings
          where provider_connection_id=p.provider_connection_id and object_type='campaign'
            and external_id=q.external_id for update;
      end if;
      if mapping.id is not null and (mapping.internal_type<>'provider_campaign'
        or mapping.internal_id<>p.id or mapping.object_type<>'campaign'
        or mapping.external_id<>q.external_id or mapping.deleted_at is not null) then
        update app.provider_campaign_transitions set state='failed',failure_code='external_id_conflict',
          settled_at=pg_catalog.transaction_timestamp() where id=t.id;
        update app.provider_campaigns set launch_state='failed',updated_at=pg_catalog.transaction_timestamp()
          where id=p.id and desired_generation=p_expected_generation;
        return pg_catalog.jsonb_build_object('outcome','failed');
      end if;
      if mapping.id is null then
        insert into app.provider_object_mappings(provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at,last_synced_at)
        values(p.provider_connection_id,'campaign','provider_campaign',p.id,q.external_id,'{}',pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp())
        on conflict (provider_connection_id,object_type,external_id) do nothing
        returning * into mapping;
        if mapping.id is null then
          select * into mapping from app.provider_object_mappings
            where provider_connection_id=p.provider_connection_id and object_type='campaign'
              and external_id=q.external_id for update;
        end if;
        if mapping.id is null or mapping.internal_type<>'provider_campaign'
          or mapping.internal_id<>p.id or mapping.object_type<>'campaign'
          or mapping.external_id<>q.external_id or mapping.deleted_at is not null then
          update app.provider_campaign_transitions set state='failed',failure_code='external_id_conflict',
            settled_at=pg_catalog.transaction_timestamp() where id=t.id;
          update app.provider_campaigns set launch_state='failed',updated_at=pg_catalog.transaction_timestamp()
            where id=p.id and desired_generation=p_expected_generation;
          return pg_catalog.jsonb_build_object('outcome','failed');
        end if;
      else
        update app.provider_object_mappings set last_synced_at=pg_catalog.transaction_timestamp()
          where id=mapping.id;
      end if;
    end if;
    update app.provider_campaigns set provider_mapping_id=mapping.id,serialized_version_id=s.source_version_id,
      serialized_at=pg_catalog.transaction_timestamp(),launch_state='created',desired_state='active',observed_state='inactive',
      observed_generation=p.desired_generation,last_reconciled_at=pg_catalog.transaction_timestamp(),updated_at=pg_catalog.transaction_timestamp() where id=p.id;
    update app.provider_campaign_serializations set acknowledged_at=coalesce(acknowledged_at,pg_catalog.transaction_timestamp()) where id=s.id;
    update app.provider_campaign_transitions set state='done',settled_at=pg_catalog.transaction_timestamp() where id=t.id;
    return pg_catalog.jsonb_build_object('outcome','prepared');
  end if;
  if q.resolution in ('ambiguous','rejected_retryable','not_dispatched') then
    update app.provider_campaign_transitions set state='ambiguous' where id=t.id;
    return pg_catalog.jsonb_build_object('outcome','retry');
  end if;
  update app.provider_campaign_transitions set state='failed',failure_code=case when q.resolution='absent' then 'provider_campaign_missing' else 'campaign_create_refused' end,
    settled_at=pg_catalog.transaction_timestamp() where id=t.id;
  update app.provider_campaigns set launch_state='failed',updated_at=pg_catalog.transaction_timestamp() where id=p.id;
  return pg_catalog.jsonb_build_object('outcome','failed');
end
$function$;

-- Successful create finalizations from before this runtime still need arming.
-- This changes durable intent only after the exact inactive provider identity is
-- known; configuration, readback and activation remain separate controls.
update app.provider_campaigns as provider
set desired_state='active',lock_version=provider.lock_version+1,
  updated_at=pg_catalog.transaction_timestamp()
from app.provider_campaign_transitions as transition, app.campaigns as campaign
where transition.provider_campaign_id=provider.id
  and campaign.id=provider.campaign_id
  and transition.kind in ('launch','join') and transition.state='done'
  and transition.desired_generation=provider.desired_generation
  and provider.desired_state='inactive' and provider.launch_state='created'
  and provider.observed_state='inactive'
  and provider.observed_generation=provider.desired_generation
  and provider.provider_mapping_id is not null and provider.retired_at is null
  and campaign.status='launched'
  and campaign.client_reviewed_version_id=campaign.current_version_id;

do $backfill$
declare transition_row record;
begin
  for transition_row in
    select id,outbox_event_id from app.provider_campaign_transitions
    where (kind in ('launch','join') and state='done')
      or (kind in ('pause','resume','resume_sends') and state not in ('done','failed','superseded'))
    order by created_at,id
  loop
    perform private.enqueue_sending_day_command_event(
      transition_row.id,transition_row.outbox_event_id);
  end loop;
end
$backfill$;

-- Open today's canonical ledger before either an interactive command or renewal
-- discovery looks for it. Missing or incomplete historical days fail closed;
-- they are never filled as invented zero-send evidence.
create function private.ensure_mailbox_send_ledger(
  p_provider_campaign_id uuid, p_now timestamptz
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare provider_row app.provider_campaigns%rowtype; inbox_row app.sending_inboxes%rowtype;
  policy_row app.sending_policy%rowtype; ledger_row app.mailbox_send_ledger%rowtype;
  previous_row app.mailbox_send_ledger%rowtype; window_row record;
  current_day date; first_day date; lookback_start date;
  ramp_day_value integer:=1; expected_history_days integer:=0;
  complete_history_days integer:=0; zero_history_days integer:=0;
  sent_history_days integer:=0;
  started boolean:=false; restarted boolean:=false;
  allowance integer; snapshot jsonb; obligations integer;
begin
  if p_provider_campaign_id is null or p_now is null then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  select * into provider_row from app.provider_campaigns where id=p_provider_campaign_id for update;
  if provider_row.id is null or provider_row.retired_at is not null then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  -- The inbox, not a provider campaign, owns the unique day ledger. This lock
  -- serializes two campaigns sharing one inbox before either computes its row.
  select * into inbox_row from app.sending_inboxes where id=provider_row.sending_inbox_id for update;
  select * into policy_row from app.sending_policy where id for key share;
  if inbox_row.id is null or policy_row.id is not true then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  current_day:=(p_now at time zone policy_row.send_time_zone)::date;
  select * into ledger_row from app.mailbox_send_ledger
  where sending_inbox_id=inbox_row.id and policy_day=current_day for update;
  if ledger_row.id is not null then
    return pg_catalog.jsonb_build_object('outcome','ready','ledgerId',ledger_row.id,
      'policyDay',current_day,'created',false);
  end if;
  select min(policy_day) into first_day from app.mailbox_send_ledger
  where sending_inbox_id=inbox_row.id and policy_day<current_day;
  if first_day is not null then
    select * into previous_row from app.mailbox_send_ledger
    where sending_inbox_id=inbox_row.id and policy_day=current_day-1 for update;
    if previous_row.id is null then
      return pg_catalog.jsonb_build_object('outcome','blocked','reason','history_incomplete',
        'policyDay',current_day);
    end if;

    -- Only the restart horizon can change the carried ramp state. The policy
    -- constrains it to 365 days, so this validation remains bounded even for a
    -- long-lived inbox; the immediately prior row carries the older ramp day.
    lookback_start:=greatest(
      first_day,current_day-policy_row.ramp_restart_days::integer);
    expected_history_days:=current_day-lookback_start;
    select pg_catalog.count(*)::integer,
      pg_catalog.count(*) filter (where history.sent_count=0)::integer,
      pg_catalog.count(*) filter (where history.sent_count>0)::integer
    into complete_history_days,zero_history_days,sent_history_days
    from app.mailbox_send_ledger history
    where history.sending_inbox_id=inbox_row.id
      and history.policy_day>=lookback_start and history.policy_day<current_day
      and history.sent_count is not null and history.released_count is not null
      and history.projected_followup_count is not null
      and history.bounced_count is not null and history.complained_count is not null;
    if complete_history_days<>expected_history_days then
      return pg_catalog.jsonb_build_object('outcome','blocked','reason','history_incomplete',
        'policyDay',current_day);
    end if;
    -- Only provider-confirmed sends prove that a mailbox's ramp started.
    -- The prior durable ramp day carries older state; released obligations that
    -- never sent cannot mature the allowance.
    started:=sent_history_days>0;
    restarted:=previous_row.ramp_day>1
      and expected_history_days=policy_row.ramp_restart_days
      and zero_history_days=expected_history_days;
    ramp_day_value:=case
      when not started or restarted then 1
      when previous_row.total_allowance>0 then previous_row.ramp_day+1
      else previous_row.ramp_day
    end;
  end if;
  select * into window_row from private.sending_day_window(current_day,
    policy_row.send_time_zone,policy_row.window_start_minute,
    policy_row.window_end_minute,policy_row.send_weekdays);
  allowance:=case when window_row.window_start_at is null then 0 else least(
    private.sending_ramp_ceiling(policy_row.inbox_daily_send_cap,policy_row.ramp_start,
      policy_row.ramp_increment,ramp_day_value),
    coalesce(inbox_row.provider_reported_daily_cap,policy_row.inbox_daily_send_cap)) end;
  snapshot:=pg_catalog.jsonb_build_object('schemaVersion',1,
    'readiness',pg_catalog.jsonb_build_object('minimumWarmupHours',policy_row.minimum_warmup_hours,
      'minimumHealthScore',policy_row.minimum_health_score,
      'inboxDailySendCap',policy_row.inbox_daily_send_cap),
    'dayPolicy',pg_catalog.jsonb_build_object('timeZone',policy_row.send_time_zone,
      'weekdays',pg_catalog.to_jsonb(policy_row.send_weekdays),
      'windowStartMinute',policy_row.window_start_minute,
      'windowEndMinute',policy_row.window_end_minute,'dailyCap',policy_row.inbox_daily_send_cap,
      'rampStart',policy_row.ramp_start,'rampIncrement',policy_row.ramp_increment,
      'rampRestartDays',policy_row.ramp_restart_days),
    'releaseIntervalMinutes',policy_row.release_interval_minutes,
    'bounceRateHalt',policy_row.bounce_rate_halt,
    'complaintRateHalt',policy_row.complaint_rate_halt,
    'rateMinimumSends',policy_row.rate_minimum_sends);
  select pg_catalog.count(*)::integer into obligations from app.sequence_enrollments
  where sending_inbox_id=inbox_row.id and status in ('pending','active','stopping','paused');
  insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
    policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
    ramp_day,projected_followup_count,released_count,sent_count,carried_over_count,
    bounced_count,complained_count)
  values(inbox_row.company_id,inbox_row.id,current_day,snapshot,policy_row.send_time_zone,
    window_row.window_start_at,window_row.window_end_at,allowance,ramp_day_value,
    obligations,0,0,0,0,0)
  on conflict(sending_inbox_id,policy_day) do nothing returning * into ledger_row;
  if ledger_row.id is null then
    select * into ledger_row from app.mailbox_send_ledger
    where sending_inbox_id=inbox_row.id and policy_day=current_day;
  end if;
  return pg_catalog.jsonb_build_object('outcome','ready','ledgerId',ledger_row.id,
    'policyDay',current_day,'created',true,'rampDay',ledger_row.ramp_day,'restarted',restarted);
end
$function$;

-- SND-07's worker may not read the underlying tables. This loader returns the
-- exact private inputs needed to prepare one control while retaining allocation
-- in PostgreSQL. The caller supplies the prospective UUID; enqueue below checks
-- the expected ordinal again under the owner lock before making it durable.
create function private.load_sending_day_control_candidate(
  p_provider_campaign_id uuid,
  p_trigger_id uuid,
  p_caller text,
  p_correlation_id uuid,
  p_candidate_request_id uuid,
  p_now timestamptz default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  provider_row app.provider_campaigns%rowtype;
  trigger_row app.provider_campaign_transitions%rowtype;
  subject_row app.provider_campaign_transitions%rowtype;
  authorization_row app.provider_campaign_transitions%rowtype;
  campaign_row app.campaigns%rowtype;
  role_row app.roles%rowtype;
  company_row app.companies%rowtype;
  inbox_row app.sending_inboxes%rowtype;
  domain_row app.sending_domains%rowtype;
  connection_row app.provider_connections%rowtype;
  policy_row app.sending_policy%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
  serialization_row app.provider_campaign_serializations%rowtype;
  control_row app.provider_campaign_control_requests%rowtype;
  operation_value text;
  external_id_value text;
  current_day date;
  previous_authorized_day date;
  policy_revision text;
  steps_value jsonb;
  copy_value jsonb;
  history_value jsonb;
  source_value jsonb;
  safety_value jsonb;
  authorization_value jsonb := null;
  next_ordinal bigint;
  now_at timestamptz := coalesce(p_now,pg_catalog.clock_timestamp());
begin
  if p_provider_campaign_id is null or p_trigger_id is null
    or p_candidate_request_id is null or p_correlation_id is null
    or p_caller not in ('launch','join','daily_opening','pause','resume','resume_sends') then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;

  if p_caller='daily_opening' then
    select transition.* into trigger_row
    from app.provider_campaign_transitions as transition
    where transition.provider_campaign_id=p_provider_campaign_id
      and transition.id=p_trigger_id;
  else
    select transition.* into trigger_row
    from app.outbox_events as event
    join app.provider_campaign_transitions as transition
      on transition.id=event.aggregate_id
    where event.id=p_trigger_id
      and event.event_type='provena/provider-command.execute.requested.v1'
      and event.aggregate_type='provider_campaign_transition'
      and transition.provider_campaign_id=p_provider_campaign_id
      and event.correlation_id=p_correlation_id
      and event.payload_json->>'outboxEventId'=event.id::text
      and event.payload_json->>'recordId'=transition.id::text
      and event.payload_json->>'correlationId'=p_correlation_id::text;
  end if;
  if trigger_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  if not (
    (p_caller = 'daily_opening' and trigger_row.kind = 'authorize_day')
    or (p_caller <> 'daily_opening' and trigger_row.kind = p_caller)
  ) then
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;
  -- Member-command order: campaign, provider campaign, transition/control,
  -- then the protected facts consumed by the fresh check.
  select campaign.* into campaign_row from app.campaigns as campaign
  where campaign.id = trigger_row.campaign_id for update;
  select provider.* into provider_row from app.provider_campaigns as provider
  where provider.id = p_provider_campaign_id for update;
  select transition.* into trigger_row from app.provider_campaign_transitions as transition
  where transition.id = trigger_row.id for update;
  select role.* into role_row from app.roles as role where role.id = provider_row.role_id for key share;
  select company.* into company_row from app.companies as company where company.id = provider_row.company_id for key share;
  select inbox.* into inbox_row from app.sending_inboxes as inbox where inbox.id = provider_row.sending_inbox_id for key share;
  select domain.* into domain_row from app.sending_domains as domain where domain.id = inbox_row.sending_domain_id for key share;
  select connection.* into connection_row from app.provider_connections as connection
  where connection.id = provider_row.provider_connection_id for update;

  if provider_row.id is null or provider_row.retired_at is not null
    or trigger_row.desired_generation <> provider_row.desired_generation then
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;
  if p_caller = 'resume_sends' and campaign_row.status = 'paused' then
    return pg_catalog.jsonb_build_object('outcome','complete');
  end if;

  select mapping.external_id into external_id_value
  from app.provider_object_mappings as mapping where mapping.id = provider_row.provider_mapping_id;
  if external_id_value is null then
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;

  select policy.* into policy_row from app.sending_policy as policy where policy.id;
  if policy_row.id is not true then
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;
  current_day := (now_at at time zone policy_row.send_time_zone)::date;
  previous_authorized_day:=provider_row.authorized_ledger_day;
  if p_caller<>'pause' and provider_row.observed_state='active'
    and (previous_authorized_day is null or previous_authorized_day<current_day) then
    -- An old active readback does not prove unattended expiry or that unfinished
    -- positions can reopen. SND-20 must install durable capability evidence before
    -- this branch may become verified_expiry; allocate no provider effect meanwhile.
    return pg_catalog.jsonb_build_object('outcome','blocked',
      'reason','provider_expiry_reopen_proof_required');
  end if;
  if p_caller<>'pause' then
    perform private.ensure_mailbox_send_ledger(provider_row.id,now_at);
  end if;
  select ledger.* into ledger_row from app.mailbox_send_ledger as ledger
  where ledger.sending_inbox_id = provider_row.sending_inbox_id
    and ledger.company_id = provider_row.company_id and ledger.policy_day = current_day
  for update;

  if p_caller = 'pause' then
    operation_value := 'pause'; subject_row := trigger_row;
  else
    if ledger_row.id is null then return pg_catalog.jsonb_build_object('outcome','waiting_window'); end if;
    if ledger_row.window_start_at is null or ledger_row.window_end_at is null
      or ledger_row.total_allowance<1 then
      return pg_catalog.jsonb_build_object('outcome','waiting_window');
    end if;
    select transition.* into authorization_row
    from private.request_provider_campaign_day_authorization(
      provider_row.id, current_day, provider_row.desired_generation
    ) as requested
    join app.provider_campaign_transitions as transition on transition.id = requested.transition_id;
    if authorization_row.id is null then
      return pg_catalog.jsonb_build_object('outcome','blocked');
    end if;

    if trigger_row.kind = 'resume'
      and provider_row.serialized_version_id is distinct from campaign_row.current_version_id
      and not exists (
        select 1 from app.provider_campaign_control_requests as request
        where request.provider_campaign_id = provider_row.id
          and request.subject_kind = 'provider_campaign_transition'
          and request.subject_id = trigger_row.id and request.operation = 'update'
          and request.state = 'settled' and request.resolution = 'confirmed'
          and request.projection = 'current'
      ) then
      operation_value := 'update'; subject_row := trigger_row;
    elsif provider_row.authorization_state <> 'confirmed'
      or provider_row.authorized_ledger_day is distinct from current_day
      or provider_row.authorized_transition_id is distinct from authorization_row.id
      or provider_row.confirmed_daily_limit is distinct from ledger_row.total_allowance
      or provider_row.confirmed_window_start_at is distinct from ledger_row.window_start_at
      or provider_row.confirmed_window_end_at is distinct from ledger_row.window_end_at then
      operation_value := 'configure_day'; subject_row := authorization_row;
    elsif provider_row.desired_state = 'active'
      and provider_row.observed_state is distinct from 'active' then
      operation_value := 'activate';
      if p_caller = 'daily_opening' then subject_row := authorization_row;
      else subject_row := trigger_row;
      end if;
    else
      return pg_catalog.jsonb_build_object('outcome','complete');
    end if;
  end if;

  select request.* into control_row from app.provider_campaign_control_requests as request
  where request.provider_campaign_id = provider_row.id
    and request.subject_kind = 'provider_campaign_transition'
    and request.subject_id = subject_row.id and request.operation = operation_value
    and request.desired_generation = provider_row.desired_generation
    and request.state <> 'abandoned'
  order by request.control_ordinal desc limit 1;
  next_ordinal := coalesce(control_row.control_ordinal, provider_row.next_control_ordinal);

  if operation_value = 'pause' then
    source_value := pg_catalog.jsonb_build_object(
      'externalId',external_id_value,'mailboxEmail',inbox_row.email::text);
    safety_value := null;
  else
    select serialization.* into serialization_row
    from app.provider_campaign_serializations as serialization
    where serialization.transition_id = subject_row.id;
    copy_value := serialization_row.pinned_source_json -> 'copy';
    if copy_value is null then
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',step.id,'position',step.position,'dayOffset',step.day_offset,
        'subject',step.subject_template,'body',step.body_template
      ) order by step.position) into steps_value
      from app.campaign_steps as step
      where step.campaign_version_id = campaign_row.current_version_id;
      copy_value := pg_catalog.jsonb_build_object(
        'versionId',campaign_row.current_version_id,
        'steps',coalesce(steps_value,'[]'::jsonb),
        'sender',pg_catalog.jsonb_build_object(
          'inboxId',inbox_row.id,'firstName',inbox_row.first_name,
          'lastName',inbox_row.last_name,'title',inbox_row.title,
          'companyName',company_row.name),
        'roleTitle',role_row.title);
    end if;
    policy_revision := pg_catalog.encode(
      extensions.digest(ledger_row.policy_snapshot_json::text, 'sha256'), 'hex');
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'day',history.policy_day,'complete',history.sent_count is not null,
      'sentCount',coalesce(history.sent_count,0),'allowance',history.total_allowance
    ) order by history.policy_day),'[]'::jsonb) into history_value
    from app.mailbox_send_ledger as history
    where history.sending_inbox_id = provider_row.sending_inbox_id
      and history.policy_day < current_day;
    if provider_row.authorization_state = 'confirmed'
      and provider_row.authorized_ledger_day = current_day
      and provider_row.confirmed_window_start_at is not null
      and provider_row.confirmed_window_end_at is not null then
      authorization_value := pg_catalog.jsonb_build_object(
        'mailboxId',provider_row.sending_inbox_id,'providerCampaignId',provider_row.id,
        'policyRevision',policy_revision,'generation',provider_row.desired_generation,
        'totalAllowance',provider_row.confirmed_daily_limit,
        'window',pg_catalog.jsonb_build_object('policyDay',current_day,
          'timeZone',ledger_row.send_time_zone,
          'opensAt',pg_catalog.floor(extract(epoch from provider_row.confirmed_window_start_at)*1000)::bigint,
          'closesAt',pg_catalog.floor(extract(epoch from provider_row.confirmed_window_end_at)*1000)::bigint),
        'verifiedAt',pg_catalog.floor(extract(epoch from provider_row.authorization_confirmed_at)*1000)::bigint,
        'providerState',case when provider_row.observed_state='active' then 'active' else 'inactive' end);
    end if;
    if serialization_row.pinned_source_json ? 'externalId' then
      source_value := serialization_row.pinned_source_json;
    else
      source_value := pg_catalog.jsonb_build_object(
        'externalId',external_id_value,'mailboxEmail',inbox_row.email::text,
        'policyRevision',policy_revision,'policyDay',current_day,
        'policy',ledger_row.policy_snapshot_json->'dayPolicy',
        'firstPossibleSendDay',coalesce((select min(first_day.policy_day) from app.mailbox_send_ledger first_day where first_day.sending_inbox_id=provider_row.sending_inbox_id),current_day),
        'history',history_value,'providerReportedCap',inbox_row.provider_reported_daily_cap,
        'totalAllowance',ledger_row.total_allowance,'copy',copy_value);
    end if;
    safety_value := pg_catalog.jsonb_build_object(
      -- SND-20 owns durable provider capability proof. Until that ledger lands,
      -- a configured adapter is still not permission to activate or release.
      'verifiedCapabilities','[]'::jsonb,
      'countsComplete',ledger_row.sent_count is not null and ledger_row.released_count is not null,
      'priorOutcomesComplete',ledger_row.bounced_count is not null and ledger_row.complained_count is not null,
      'unresolvedControl',exists(select 1 from app.provider_campaign_control_requests prior
        where prior.provider_campaign_id=provider_row.id and prior.control_ordinal<next_ordinal
          and prior.state in ('queued','claimed')),
      'lifecycleReady',campaign_row.status='launched' and role_row.status='active'
        and company_row.status='active' and connection_row.status='connected'
        and provider_row.retired_at is null,
      'reviewCurrent',campaign_row.client_reviewed_version_id=campaign_row.current_version_id,
      'campaignHeld',campaign_row.status='paused','mailboxHeld',inbox_row.halted_at is not null
        or domain_row.retired_at is not null,
      'remainingObligationsComplete',ledger_row.projected_followup_count is not null,
      'inactivity',case when provider_row.observed_state in ('inactive','paused') then 'confirmed' else 'unavailable' end,
      'authorization',authorization_value);
  end if;

  return pg_catalog.jsonb_build_object(
    'outcome','candidate','requestId',coalesce(control_row.id,p_candidate_request_id),
    'controlOrdinal',next_ordinal,'operation',operation_value,
    'subjectId',subject_row.id,'transitionKind',subject_row.kind,
    'campaignId',provider_row.campaign_id,'roleId',provider_row.role_id,
    'companyId',provider_row.company_id,'sendingInboxId',provider_row.sending_inbox_id,
    'providerConnectionId',provider_row.provider_connection_id,
    'desiredGeneration',provider_row.desired_generation,
    'existingRequestHash',control_row.request_hash,'source',source_value,'safety',safety_value);
end
$function$;

create function private.enqueue_sending_day_control_candidate(
  p_request_id uuid,p_provider_campaign_id uuid,p_subject_id uuid,p_operation text,
  p_request_hash text,p_desired_generation bigint,p_expected_ordinal bigint,
  p_source_version_id uuid,p_payload_hash text,p_pinned_source jsonb,p_step_mapping jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare provider_row app.provider_campaigns%rowtype; subject_row app.provider_campaign_transitions%rowtype;
  campaign_row app.campaigns%rowtype; serialization_row app.provider_campaign_serializations%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype; result_row record; policy_revision text;
begin
  select campaign.* into campaign_row from app.campaigns campaign
    join app.provider_campaigns provider on provider.campaign_id=campaign.id
    where provider.id=p_provider_campaign_id for update of campaign;
  select * into provider_row from app.provider_campaigns where id=p_provider_campaign_id for update;
  select * into subject_row from app.provider_campaign_transitions where id=p_subject_id for update;
  if provider_row.id is null or subject_row.provider_campaign_id<>provider_row.id
    or provider_row.desired_generation<>p_desired_generation
    or provider_row.next_control_ordinal<>p_expected_ordinal then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  if p_operation <> 'pause' then
    if p_source_version_id is distinct from campaign_row.current_version_id
      or p_payload_hash !~ '^[a-f0-9]{64}$'
      or pg_catalog.jsonb_typeof(p_pinned_source)<>'object'
      or pg_catalog.jsonb_typeof(p_step_mapping)<>'array' then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
    select * into ledger_row from app.mailbox_send_ledger
      where sending_inbox_id=provider_row.sending_inbox_id
        and company_id=provider_row.company_id
        and policy_day=(p_pinned_source->>'policyDay')::date for update;
    policy_revision := pg_catalog.encode(
      extensions.digest(ledger_row.policy_snapshot_json::text,'sha256'),'hex');
    if ledger_row.id is null
      or p_pinned_source->>'policyRevision' is distinct from policy_revision
      or (p_pinned_source->>'totalAllowance')::integer is distinct from ledger_row.total_allowance
      or p_pinned_source->'policy' is distinct from ledger_row.policy_snapshot_json->'dayPolicy'
      or (p_pinned_source->'copy'->>'versionId')::uuid is distinct from campaign_row.current_version_id then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
    select * into serialization_row from app.provider_campaign_serializations
      where transition_id=subject_row.id;
    if serialization_row.id is null then
      insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,
        transition_id,source_version_id,payload_hash,prepared_request_hash,
        pinned_source_json,step_mapping_json,desired_generation)
      values(provider_row.id,provider_row.campaign_id,subject_row.id,p_source_version_id,
        p_payload_hash,p_request_hash,p_pinned_source,p_step_mapping,p_desired_generation);
    elsif serialization_row.source_version_id is distinct from p_source_version_id
      or serialization_row.payload_hash is distinct from p_payload_hash then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
  end if;
  select * into result_row from private.enqueue_provider_campaign_control(
    p_request_id,p_provider_campaign_id,'provider_campaign_transition',p_subject_id,
    p_operation,p_request_hash,p_desired_generation);
  return pg_catalog.jsonb_build_object('outcome',result_row.outcome,
    'controlOrdinal',result_row.control_ordinal);
end
$function$;

-- Fresh protected check immediately before HTTP. It deliberately returns no
-- permission when any operand is absent; application checks narrow it further.
create function private.recheck_sending_day_control(
  p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,
  p_effect_token uuid,p_effect_generation bigint
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare q app.provider_campaign_control_requests%rowtype; p app.provider_campaigns%rowtype;
  t app.provider_campaign_transitions%rowtype; c app.campaigns%rowtype;
  r app.roles%rowtype; co app.companies%rowtype; i app.sending_inboxes%rowtype;
  d app.sending_domains%rowtype; pc app.provider_connections%rowtype;
  policy_row app.sending_policy%rowtype; effect_row app.idempotency_records%rowtype;
  l app.mailbox_send_ledger%rowtype; now_at timestamptz:=pg_catalog.clock_timestamp();
  day_value date; ready_until timestamptz; effect_name text; effect_key text;
begin
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  if q.id is null then return pg_catalog.jsonb_build_object('outcome','blocked','reason','missing'); end if;
  select * into t from app.provider_campaign_transitions where id=q.subject_id;
  select * into c from app.campaigns where id=t.campaign_id for update;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id for update;
  select * into t from app.provider_campaign_transitions where id=q.subject_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  select * into r from app.roles where id=p.role_id for key share;
  select * into co from app.companies where id=p.company_id for key share;
  select * into i from app.sending_inboxes where id=p.sending_inbox_id for key share;
  select * into d from app.sending_domains where id=i.sending_domain_id for key share;
  select * into pc from app.provider_connections where id=p.provider_connection_id for update;
  select * into policy_row from app.sending_policy where id;
  if policy_row.id is not true then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason','lifecycle_unavailable');
  end if;
  day_value := (now_at at time zone policy_row.send_time_zone)::date;
  select * into l from app.mailbox_send_ledger where sending_inbox_id=p.sending_inbox_id and policy_day=day_value for key share;
  effect_name := case q.operation
    when 'update' then 'instantly_campaign_update'
    when 'configure_day' then 'instantly_campaign_update'
    when 'activate' then 'instantly_campaign_activate'
    when 'pause' then 'instantly_campaign_pause'
  end;
  effect_key := 'v1|' || effect_name || '|' || q.subject_id::text;
  select * into effect_row from app.idempotency_records
    where scope='provider_effect:instantly' and idempotency_key=effect_key for update;
  if q.state<>'claimed' or q.claim_token is distinct from p_owner_token
    or q.claim_generation<>p_owner_generation or p.owner_claim_token is distinct from p_owner_token
    or p.owner_claim_generation<>p_owner_generation or q.lease_expires_at<=now_at
    or q.desired_generation<>p.desired_generation or effect_row.status<>'processing'
    or effect_row.claim_token is distinct from p_effect_token
    or effect_row.claim_generation<>p_effect_generation then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason','stale');
  end if;
  if c.status not in ('launched','paused') or r.status<>'active' or co.status<>'active'
    or i.retired_at is not null or d.retired_at is not null
    or d.status not in ('warming','ready') or d.role_id<>p.role_id
    or d.company_id<>p.company_id or p.provider_connection_id is null
    or i.provider_connection_id is distinct from p.provider_connection_id
    or d.provider_connection_id is distinct from p.provider_connection_id
    or pc.id is null or pc.provider<>'instantly' or pc.scope_type<>'global'
    or pc.scope_key<>'global' or pc.company_id is not null or pc.status<>'connected'
    or pc.connected_at is null or pc.last_health_check_at is null
    or pc.last_error_code is not null or pc.revoked_at is not null
    or p.retired_at is not null
    or (q.operation='pause' and (c.status<>'paused' or p.desired_state<>'paused'))
    or (q.operation<>'pause' and (c.status<>'launched' or p.desired_state<>'active')) then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason','lifecycle_unavailable');
  end if;
  if q.operation<>'pause' and (i.halted_at is not null
    or not i.warmup_enabled or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)
    or c.client_reviewed_version_id is distinct from c.current_version_id) then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason',
      case when c.client_reviewed_version_id is distinct from c.current_version_id
        then 'review_required' else 'held' end);
  end if;
  if q.operation in ('configure_day','activate') and (l.id is null
    or l.policy_day<>day_value or l.over_allowance is not false
    or l.sent_count is null or l.released_count is null
    or l.bounced_count is null or l.complained_count is null
    or l.projected_followup_count is null) then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason','evidence_incomplete');
  end if;
  ready_until:=least(q.lease_expires_at,coalesce(l.window_end_at,q.lease_expires_at));
  return pg_catalog.jsonb_build_object('outcome','ready','checkedAt',
    pg_catalog.floor(extract(epoch from now_at)*1000)::bigint,'validUntil',
    pg_catalog.floor(extract(epoch from ready_until)*1000)::bigint,
    'headOrdinal',q.control_ordinal,'desiredGeneration',p.desired_generation,
    'predecessorUnresolved',exists(select 1 from app.provider_campaign_control_requests prior
      where prior.provider_campaign_id=p.id and prior.control_ordinal<q.control_ordinal
        and prior.state in ('queued','claimed')),
    'configurationWindow',case when q.operation='configure_day' and l.window_start_at is not null then
      pg_catalog.jsonb_build_object('policyDay',day_value,'timeZone',l.send_time_zone,
        'opensAt',pg_catalog.floor(extract(epoch from l.window_start_at)*1000)::bigint,
        'closesAt',pg_catalog.floor(extract(epoch from l.window_end_at)*1000)::bigint) else null end,
    'dayControl',case when q.operation='activate' and p.authorization_state='confirmed'
      and p.authorized_ledger_day=day_value and now_at>=l.window_start_at and now_at<l.window_end_at then
      pg_catalog.jsonb_build_object('status','eligible','window',pg_catalog.jsonb_build_object(
        'policyDay',day_value,'timeZone',l.send_time_zone,
        'opensAt',pg_catalog.floor(extract(epoch from l.window_start_at)*1000)::bigint,
        'closesAt',pg_catalog.floor(extract(epoch from l.window_end_at)*1000)::bigint),
        'totalAllowance',l.total_allowance) else null end);
end
$function$;

create function private.settle_sending_day_control(
  p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,
  p_effect_token uuid,p_effect_generation bigint,p_resolution text,p_reason text,
  p_external_id text,p_readback jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare q app.provider_campaign_control_requests%rowtype; p app.provider_campaigns%rowtype;
  t app.provider_campaign_transitions%rowtype; c app.campaigns%rowtype;
  r app.roles%rowtype; co app.companies%rowtype; i app.sending_inboxes%rowtype;
  d app.sending_domains%rowtype; pc app.provider_connections%rowtype;
  policy_row app.sending_policy%rowtype;
  l app.mailbox_send_ledger%rowtype; s app.provider_campaign_serializations%rowtype;
  settled record; projection_value text; current_safe boolean:=false;
  effect_key text; released boolean; deferred_activation boolean:=false;
  now_at timestamptz:=pg_catalog.clock_timestamp(); current_day date;
begin
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  if q.id is null then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  select * into t from app.provider_campaign_transitions where id=q.subject_id;
  select * into c from app.campaigns where id=t.campaign_id for update;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id for update;
  select * into t from app.provider_campaign_transitions where id=q.subject_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  select * into s from app.provider_campaign_serializations where transition_id=t.id;
  select * into r from app.roles where id=p.role_id for key share;
  select * into co from app.companies where id=p.company_id for key share;
  select * into i from app.sending_inboxes where id=p.sending_inbox_id for key share;
  select * into d from app.sending_domains where id=i.sending_domain_id for key share;
  select * into pc from app.provider_connections where id=p.provider_connection_id for update;
  select * into policy_row from app.sending_policy where id for key share;
  if q.state<>'claimed' or q.claim_token is distinct from p_owner_token
    or q.claim_generation<>p_owner_generation or p.owner_claim_token is distinct from p_owner_token
    or p.owner_claim_generation<>p_owner_generation or q.lease_expires_at<=now_at then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  if policy_row.id is true then
    current_day:=(now_at at time zone policy_row.send_time_zone)::date;
  end if;
  if q.operation in ('configure_day','activate') then
    select * into l from app.mailbox_send_ledger
    where sending_inbox_id=p.sending_inbox_id and policy_day=current_day for update;
  end if;
  current_safe:=q.desired_generation=p.desired_generation
    and t.desired_generation=p.desired_generation and p.retired_at is null
    and r.status='active' and co.status='active'
    and i.retired_at is null and d.retired_at is null and d.status in ('warming','ready')
    and d.role_id=p.role_id and d.company_id=p.company_id
    and p.provider_connection_id is not null
    and i.provider_connection_id is not distinct from p.provider_connection_id
    and d.provider_connection_id is not distinct from p.provider_connection_id
    and pc.id is not null and pc.provider='instantly' and pc.scope_type='global'
    and pc.scope_key='global' and pc.company_id is null and pc.status='connected'
    and pc.connected_at is not null and pc.last_health_check_at is not null
    and pc.last_error_code is null and pc.revoked_at is null
    and ((q.operation='pause' and c.status='paused' and p.desired_state='paused')
      or (q.operation<>'pause' and c.status='launched' and p.desired_state='active'
        and i.halted_at is null and i.warmup_enabled
        and i.warmup_status not in ('paused','failed','retired')
        and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)
        and c.client_reviewed_version_id=c.current_version_id));
  if p_resolution='confirmed' and q.operation in ('configure_day','activate') then
    if p_readback is null or p_readback->>'externalId' is distinct from p_external_id
      or (p_readback->'authorization'->>'providerCampaignId')::uuid<>p.id
      or (p_readback->'authorization'->>'generation')::bigint<>p.desired_generation
      or (p_readback->>'sourceVersionId')::uuid is distinct from s.source_version_id
      or p_readback->>'payloadSha256' is distinct from s.payload_hash
      or s.source_version_id is distinct from c.current_version_id then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
    if l.id is null or l.over_allowance is not false
      or l.policy_day is distinct from (p_readback->'authorization'->'window'->>'policyDay')::date
      or (p_readback->'authorization'->>'totalAllowance')::integer<>l.total_allowance
      or to_timestamp(((p_readback->'authorization'->'window'->>'opensAt')::bigint)/1000.0)<>l.window_start_at
      or to_timestamp(((p_readback->'authorization'->'window'->>'closesAt')::bigint)/1000.0)<>l.window_end_at
      or l.policy_day is distinct from current_day
      or (q.operation='activate' and (now_at<l.window_start_at or now_at>=l.window_end_at))
      or (q.operation='configure_day' and now_at>=l.window_end_at) then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
  end if;
  if p_resolution='confirmed' and q.operation='update'
    and (s.id is null or s.source_version_id is distinct from c.current_version_id) then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  effect_key := 'v1|' || case q.operation
    when 'update' then 'instantly_campaign_update'
    when 'configure_day' then 'instantly_campaign_update'
    when 'activate' then 'instantly_campaign_activate'
    when 'pause' then 'instantly_campaign_pause'
  end || '|' || q.subject_id::text;
  if p_resolution in ('rejected_retryable','not_dispatched') then
    select private.release_provider_effect_fenced('provider_effect:instantly',effect_key,
      p_effect_token,p_effect_generation) into released;
    if not released then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
    projection_value:='evidence_only';
    deferred_activation:=p_resolution='not_dispatched' and q.operation='activate'
      and l.id is not null and l.policy_day=current_day
      and l.window_start_at is not null and now_at<l.window_start_at;
  elsif p_resolution='ambiguous' then
    if not private.settle_provider_effect_fenced('provider_effect:instantly',effect_key,
      p_effect_token,p_effect_generation,'ambiguous',p_external_id,'provider_campaign','ambiguous')
      then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
    projection_value:='evidence_only';
  else
  select * into settled from private.settle_provider_campaign_control(
    p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
    p_resolution,p_reason,p_external_id);
  if settled.outcome<>'settled' then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  projection_value:=settled.projection;
  if projection_value='current' and current_safe is not true then
    update app.provider_campaign_control_requests set projection='evidence_only'
    where id=q.id and state='settled';
    projection_value:='evidence_only';
  end if;
  end if;
  if projection_value='current' and p_resolution='confirmed' then
    if q.operation in ('configure_day','activate') then
      update app.provider_campaigns set authorization_state='confirmed',
        authorized_ledger_day=l.policy_day,authorized_transition_id=t.id,
        confirmed_daily_limit=l.total_allowance,confirmed_window_start_at=l.window_start_at,
        confirmed_window_end_at=l.window_end_at,authorization_confirmed_at=pg_catalog.transaction_timestamp(),
        observed_state=case when q.operation='activate' then 'active' else 'inactive' end,
        observed_generation=desired_generation,launch_state=case when q.operation='activate' then 'live' else launch_state end,
        lock_version=lock_version+1,updated_at=pg_catalog.transaction_timestamp() where id=p.id;
    elsif q.operation='pause' then
      update app.provider_campaigns set observed_state='paused',observed_generation=desired_generation,
        launch_state='paused',lock_version=lock_version+1,updated_at=pg_catalog.transaction_timestamp() where id=p.id;
    elsif q.operation='update' then
      update app.provider_campaigns set serialized_version_id=s.source_version_id,
        serialized_at=pg_catalog.transaction_timestamp(),lock_version=lock_version+1,
        updated_at=pg_catalog.transaction_timestamp() where id=p.id;
      update app.provider_campaign_serializations
        set acknowledged_at=coalesce(acknowledged_at,pg_catalog.transaction_timestamp())
        where id=s.id;
    end if;
    if q.operation in ('pause','activate') then
      update app.provider_campaign_transitions set state='done',settled_at=pg_catalog.transaction_timestamp()
      where id=t.id and state not in ('done','failed','superseded');
    end if;
  end if;
  insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,
    owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,
    projection,external_id,reason)
  values(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
    q.updated_at,q.lease_expires_at,p_resolution,projection_value,p_external_id,p_reason)
  on conflict do nothing;
  if p_resolution in ('rejected_retryable','not_dispatched','ambiguous') then
    update app.provider_campaign_control_requests
    set state=case when deferred_activation then 'abandoned' else 'queued' end,claim_token=null,
      claim_generation=null,lease_expires_at=null,updated_at=pg_catalog.transaction_timestamp()
      where id=q.id;
    update app.provider_campaigns set owner_claim_token=null,owner_claim_generation=null,
      owner_lease_expires_at=null,last_reconciled_at=pg_catalog.transaction_timestamp(),
      updated_at=pg_catalog.transaction_timestamp() where id=p.id;
    return pg_catalog.jsonb_build_object('outcome','settled','projection',projection_value);
  end if;
  update app.provider_campaign_control_requests set settled_owner_token=p_owner_token,
    settled_owner_generation=p_owner_generation,settled_effect_token=p_effect_token,
    settled_effect_generation=p_effect_generation,settled_acquired_at=q.updated_at,
    settled_expires_at=q.lease_expires_at where id=q.id;
  return pg_catalog.jsonb_build_object('outcome','settled','projection',projection_value);
end
$function$;

create function private.read_sending_day_control_settlement(
  p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,
  p_effect_token uuid,p_effect_generation bigint
)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce((select pg_catalog.jsonb_build_object('outcome','settled',
    'resolution',receipt.resolution,'projection',receipt.projection,
    'externalId',receipt.external_id,'reason',receipt.reason)
    from app.provider_campaign_control_settlement_receipts receipt
    where receipt.request_id=p_request_id and receipt.owner_token=p_owner_token
      and receipt.owner_generation=p_owner_generation and receipt.effect_token=p_effect_token
      and receipt.effect_generation=p_effect_generation),
    pg_catalog.jsonb_build_object('outcome','unavailable'))
$function$;

create function private.read_completed_sending_day_control(p_request_id uuid)
returns table(resolution text,projection text,external_id text,reason text,
  owner_token uuid,owner_generation bigint,effect_token uuid,effect_generation bigint,
  acquired_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path = '' as $function$
  select request.resolution,request.projection,request.external_id,request.reason,
    request.settled_owner_token,request.settled_owner_generation,
    request.settled_effect_token,request.settled_effect_generation,
    request.settled_acquired_at,request.settled_expires_at
  from app.provider_campaign_control_requests request
  where request.id=p_request_id and request.state='settled'
    and request.settled_owner_token is not null
$function$;

create function private.load_sending_day_command(
  p_transition_id uuid,p_outbox_event_id uuid,p_correlation_id uuid
)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce((select pg_catalog.jsonb_build_object('outcome','ready',
    'providerCampaignId',transition.provider_campaign_id,
    'transitionId',transition.id,'transitionKind',transition.kind)
    from app.provider_campaign_transitions transition
    join app.outbox_events event on event.aggregate_id=transition.id
    where transition.id=p_transition_id and event.id=p_outbox_event_id
      and event.aggregate_type='provider_campaign_transition'
      and event.event_type='provena/provider-command.execute.requested.v1'
      and event.correlation_id=p_correlation_id
      and event.payload_json->>'outboxEventId'=event.id::text
      and event.payload_json->>'recordId'=transition.id::text
      and event.payload_json->>'correlationId'=p_correlation_id::text
      and transition.kind in ('launch','join','pause','resume','resume_sends','authorize_day')),
    pg_catalog.jsonb_build_object('outcome','unavailable'))
$function$;

create function private.list_sending_day_renewals(p_limit integer)
returns table(provider_campaign_id uuid,transition_id uuid)
language plpgsql volatile security definer set search_path = '' as $function$
declare candidate record; requested record; opened jsonb; day_value date;
  connection_id uuid; cursor_row app.integration_sync_cursors%rowtype;
  cursor_after uuid; inspected_id uuid;
  now_at timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_limit is null or p_limit<1 or p_limit>200 then
    raise exception using errcode='22023',message='Sending day renewal limit is invalid.';
  end if;
  select connection.id into connection_id from app.provider_connections connection
  where connection.provider='instantly' and connection.scope_type='global'
    and connection.scope_key='global' and connection.company_id is null
    and connection.status='connected' and connection.revoked_at is null
  order by connection.id limit 1;
  if connection_id is null then return; end if;
  insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
  values(connection_id,'sending_day_renewal','{}')
  on conflict(provider_connection_id,resource_type) do nothing;
  select * into cursor_row from app.integration_sync_cursors
  where provider_connection_id=connection_id and resource_type='sending_day_renewal'
  for update;
  if cursor_row.cursor_json->>'afterProviderCampaignId'
    ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    cursor_after:=(cursor_row.cursor_json->>'afterProviderCampaignId')::uuid;
  end if;
  for candidate in select provider.id,provider.desired_generation
    from app.provider_campaigns provider
    join app.campaigns campaign on campaign.id=provider.campaign_id
    where provider.retired_at is null and provider.desired_state='active'
      and provider.provider_connection_id=connection_id and campaign.status='launched'
    order by case when cursor_after is null or provider.id>cursor_after then 0 else 1 end,
      provider.id limit p_limit
    for update of provider skip locked
  loop
    inspected_id:=candidate.id;
    opened:=private.ensure_mailbox_send_ledger(candidate.id,now_at);
    if opened->>'outcome'<>'ready' then continue; end if;
    day_value:=(opened->>'policyDay')::date;
    if exists(select 1 from app.mailbox_send_ledger ledger
      join app.provider_campaigns provider on provider.sending_inbox_id=ledger.sending_inbox_id
      where provider.id=candidate.id and ledger.policy_day=day_value
        and (ledger.window_start_at is null or ledger.window_end_at is null
          or ledger.total_allowance<1)) then
      continue;
    end if;
    select * into requested from private.request_provider_campaign_day_authorization(
      candidate.id,day_value,candidate.desired_generation);
    if requested.outcome in ('requested','replayed') then
      provider_campaign_id:=candidate.id; transition_id:=requested.transition_id; return next;
    end if;
  end loop;
  if inspected_id is not null then
    update app.integration_sync_cursors set cursor_json=pg_catalog.jsonb_build_object(
      'schemaVersion',1,'afterProviderCampaignId',inspected_id),
      last_started_at=now_at,last_succeeded_at=pg_catalog.clock_timestamp(),
      last_error_code=null,updated_at=pg_catalog.transaction_timestamp()
    where id=cursor_row.id;
  end if;
end
$function$;

create function private.fail_sending_day_command(p_transition_id uuid,p_failure_code text)
returns text language plpgsql volatile security definer set search_path = '' as $function$
declare transition_row app.provider_campaign_transitions%rowtype;
  unresolved_effect boolean;
begin
  if p_transition_id is null or p_failure_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode='22023',message='Sending day failure input is invalid.';
  end if;
  select * into transition_row from app.provider_campaign_transitions
    where id=p_transition_id for update;
  if transition_row.id is null then return 'missing'; end if;
  if transition_row.state in ('done','failed','superseded') then return 'replayed'; end if;
  select exists(
    select 1 from app.provider_campaign_control_requests request
    where request.subject_kind='provider_campaign_transition'
      and request.subject_id=transition_row.id
      and (request.state='claimed' or exists(
        select 1 from app.provider_campaign_control_settlement_receipts receipt
        where receipt.request_id=request.id and receipt.resolution='ambiguous'
      ))
  ) into unresolved_effect;
  if unresolved_effect then
    perform private.raise_operator_task('provider_failure','sending_day:'||transition_row.id::text,
      'provider_campaign',transition_row.provider_campaign_id,p_failure_code);
    return 'replayed';
  end if;
  update app.provider_campaign_control_requests set state='abandoned',updated_at=pg_catalog.transaction_timestamp()
    where subject_kind='provider_campaign_transition' and subject_id=transition_row.id
      and state='queued';
  update app.provider_campaign_transitions set state='failed',failure_code=p_failure_code,
    settled_at=pg_catalog.transaction_timestamp() where id=transition_row.id;
  perform private.raise_operator_task('provider_failure','sending_day:'||transition_row.id::text,
    'provider_campaign',transition_row.provider_campaign_id,p_failure_code);
  return 'failed';
end
$function$;

revoke all privileges on function
  private.enqueue_sending_day_command_event(uuid,uuid),
  private.enqueue_sending_day_command_event_trigger(),
  private.ensure_mailbox_send_ledger(uuid,timestamp with time zone),
  private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamp with time zone),
  private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb),
  private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb),
  private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint),
  private.read_completed_sending_day_control(uuid),
  private.load_sending_day_command(uuid,uuid,uuid),
  private.list_sending_day_renewals(integer),
  private.fail_sending_day_command(uuid,text)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

grant execute on function
  private.ensure_mailbox_send_ledger(uuid,timestamp with time zone),
  private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamp with time zone),
  private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb),
  private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb),
  private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint),
  private.read_completed_sending_day_control(uuid),
  private.load_sending_day_command(uuid,uuid,uuid),
  private.list_sending_day_renewals(integer),
  private.fail_sending_day_command(uuid,text)
to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908062000','20260908022000',null);

reset search_path;
reset role;
commit;
