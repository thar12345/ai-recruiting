begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

alter table app.sending_inboxes
  add column halt_rate numeric(12,8),
  add column halt_window_sent_count integer,
  add column halt_evidence_hash text,
  add column health_acknowledged_evidence_hash text,
  add column halt_resumed_by_member_id uuid references app.members(id)
    on delete restrict,
  add constraint sending_inboxes_halt_measurement_check check ((
    (halt_rate is null and halt_window_sent_count is null and halt_evidence_hash is null)
    or (halted_at is not null and halt_reason in ('bounce_rate','complaint_rate')
      and halt_rate between 0 and 1 and halt_window_sent_count >= 0
      and halt_evidence_hash ~ '^[a-f0-9]{64}$')
  ) is true),
  add constraint sending_inboxes_health_acknowledgement_hash_check check ((
    health_acknowledged_evidence_hash is null
    or health_acknowledged_evidence_hash ~ '^[a-f0-9]{64}$'
  ) is true);

alter table app.sequence_enrollments
  add column mailbox_health_stop_owed_at timestamptz;

-- A confirmed terminal Member Stop completes the membership too. The M11
-- settlement function owns provider proof and moves the enrollment; this M13
-- trigger supplies the missing member-row projection without creating a second
-- settlement path.
create function private.complete_membership_after_manual_stop()
returns trigger language plpgsql volatile security definer set search_path = '' as $function$
begin
  if new.status='stopped' and new.stop_reason='manual'
    and (old.status is distinct from new.status or old.stop_reason is distinct from new.stop_reason) then
    update app.campaign_memberships set status='completed'
    where id=new.campaign_membership_id and status='enrolled';
  end if;
  return null;
end
$function$;

-- M11's ordinal queue originally took the enrollment child before reaching
-- its provider-campaign owner. M13 makes every queue operation that can later
-- touch that owner take the provider parent first, matching health evaluation.
alter function private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer)
  rename to claim_enrollment_control_request_pre_m13;
create function private.claim_enrollment_control_request(
  p_transition_id uuid,p_worker_id text,p_owner_token uuid,
  p_effect_token uuid,p_lease_seconds integer)
returns table(outcome text,transition_id uuid,kind text,cause text,
  control_generation bigint,control_request_id uuid,owner_generation bigint,
  effect_claim_token uuid,effect_generation bigint,claim_mode text,
  provider_connection_id uuid,provider_campaign_id uuid,
  provider_campaign_external_id text,lead_email text,correlation_id uuid)
language plpgsql volatile security definer set search_path = '' as $function$
declare transition_row app.enrollment_control_transitions%rowtype;
begin
  select * into transition_row from app.enrollment_control_transitions
    where id=p_transition_id;
  if transition_row.id is not null then
    perform 1 from app.provider_campaigns
      where id=transition_row.provider_campaign_id for no key update;
  end if;
  return query select * from private.claim_enrollment_control_request_pre_m13(
    p_transition_id,p_worker_id,p_owner_token,p_effect_token,p_lease_seconds);
end
$function$;

alter function private.mark_enrollment_control_request_dispatched(uuid,uuid)
  rename to mark_enrollment_control_request_dispatched_pre_m13;
create function private.mark_enrollment_control_request_dispatched(
  p_transition_id uuid,p_claim_token uuid)
returns text language plpgsql volatile security definer set search_path = '' as $function$
declare transition_row app.enrollment_control_transitions%rowtype;
begin
  select * into transition_row from app.enrollment_control_transitions
    where id=p_transition_id;
  if transition_row.id is not null then
    perform 1 from app.provider_campaigns
      where id=transition_row.provider_campaign_id for no key update;
  end if;
  return private.mark_enrollment_control_request_dispatched_pre_m13(
    p_transition_id,p_claim_token);
end
$function$;

alter function private.release_enrollment_control_request(uuid,uuid)
  rename to release_enrollment_control_request_pre_m13;
create function private.release_enrollment_control_request(
  p_transition_id uuid,p_claim_token uuid)
returns text language plpgsql volatile security definer set search_path = '' as $function$
declare transition_row app.enrollment_control_transitions%rowtype;
  enrollment_row app.sequence_enrollments%rowtype; result_value text;
  next_generation bigint; compensating_id uuid;
begin
  select * into transition_row from app.enrollment_control_transitions
    where id=p_transition_id;
  if transition_row.id is not null then
    perform 1 from app.provider_campaigns
      where id=transition_row.provider_campaign_id for no key update;
  end if;
  result_value:=private.release_enrollment_control_request_pre_m13(
    p_transition_id,p_claim_token);
  if result_value='released' then
    select * into transition_row from app.enrollment_control_transitions
      where id=p_transition_id;
    select * into enrollment_row from app.sequence_enrollments
      where id=transition_row.sequence_enrollment_id for update;
    if transition_row.kind='resume'
      and enrollment_row.mailbox_health_stop_owed_at is not null then
      update app.enrollment_control_transitions set state='superseded',
        resolution='unconfirmed',settled_at=pg_catalog.transaction_timestamp(),
        claimed_by=null,claim_token=null,lease_expires_at=null,
        owner_claim_generation=null,effect_claim_token=null,
        effect_claim_generation=null,claim_mode=null
      where id=transition_row.id;
      select coalesce(pg_catalog.max(control_generation),0)+1 into next_generation
      from app.enrollment_control_transitions
      where sequence_enrollment_id=enrollment_row.id;
      insert into app.enrollment_control_transitions(sequence_enrollment_id,
        provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
        person_id,contact_method_id,kind,cause,control_generation,desired_target,
        request_hash,actor_kind)
      values(enrollment_row.id,transition_row.provider_campaign_id,
        transition_row.campaign_id,transition_row.role_id,transition_row.company_id,
        transition_row.campaign_membership_id,transition_row.person_id,
        transition_row.contact_method_id,'stop','mailbox_health',next_generation,
        'stopped',pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
          next_generation::text||':stop:mailbox_health','sha256'),'hex'),'system')
      returning id into compensating_id;
      update app.sequence_enrollments set status='stopping',
        mailbox_health_stop_owed_at=null,updated_at=pg_catalog.transaction_timestamp()
      where id=enrollment_row.id;
      perform private.append_enrollment_control_event(
        compensating_id,pg_catalog.gen_random_uuid());
    end if;
  end if;
  return result_value;
end
$function$;

-- A health breach can race a Resume that has already crossed the provider
-- dispatch boundary. The evaluator cannot supersede that effect, so it stores
-- an owed Stop on the locked enrollment. Readback is allowed to settle that
-- exact predecessor, then this wrapper appends the compensating Stop before
-- the transaction can expose the enrollment as active.
alter function private.enrollment_resume_is_eligible(uuid)
  rename to enrollment_resume_is_eligible_pre_m13;
create function private.enrollment_resume_is_eligible(p_transition_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select private.enrollment_resume_is_eligible_pre_m13(p_transition_id)
    or exists(select 1 from app.enrollment_control_transitions transition
      join app.sequence_enrollments enrollment
        on enrollment.id=transition.sequence_enrollment_id
      where transition.id=p_transition_id and transition.kind='resume'
        and transition.state not in ('done','failed','superseded')
        and enrollment.mailbox_health_stop_owed_at is not null
        and exists(select 1 from app.enrollment_holds hold
          where hold.sequence_enrollment_id=enrollment.id
            and hold.cause='mailbox_health' and hold.cleared_at is null));
$function$;

alter function private.record_enrollment_control_readback(uuid,uuid,bigint,jsonb,text)
  rename to record_enrollment_control_readback_pre_m13;
create function private.record_enrollment_control_readback(
  p_transition_id uuid,p_claim_token uuid,p_control_generation bigint,
  p_scoped_readback jsonb,p_expected_kind text)
returns table(outcome text,unconfirmed_attempts integer)
language plpgsql volatile security definer set search_path = '' as $function$
declare settled record; transition_row app.enrollment_control_transitions%rowtype;
  enrollment_row app.sequence_enrollments%rowtype; next_generation bigint;
  compensating_id uuid;
begin
  select * into transition_row from app.enrollment_control_transitions
    where id=p_transition_id;
  if transition_row.id is not null then
    perform 1 from app.provider_campaigns
      where id=transition_row.provider_campaign_id for no key update;
  end if;
  select * into settled from private.record_enrollment_control_readback_pre_m13(
    p_transition_id,p_claim_token,p_control_generation,p_scoped_readback,p_expected_kind);
  if settled.outcome in ('resumed','stale_generation') then
    select * into transition_row from app.enrollment_control_transitions
      where id=p_transition_id;
    select * into enrollment_row from app.sequence_enrollments
      where id=transition_row.sequence_enrollment_id for update;
    if enrollment_row.mailbox_health_stop_owed_at is not null then
      if transition_row.state not in ('done','failed','superseded') then
        update app.enrollment_control_transitions set state='superseded',
          resolution='unconfirmed',settled_at=pg_catalog.transaction_timestamp(),
          claimed_by=null,claim_token=null,lease_expires_at=null,
          owner_claim_generation=null,effect_claim_token=null,
          effect_claim_generation=null,claim_mode=null
        where id=transition_row.id;
      end if;
      select coalesce(pg_catalog.max(control_generation),0)+1 into next_generation
      from app.enrollment_control_transitions
      where sequence_enrollment_id=enrollment_row.id;
      insert into app.enrollment_control_transitions(sequence_enrollment_id,
        provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
        person_id,contact_method_id,kind,cause,control_generation,desired_target,
        request_hash,actor_kind)
      values(enrollment_row.id,transition_row.provider_campaign_id,
        transition_row.campaign_id,transition_row.role_id,transition_row.company_id,
        transition_row.campaign_membership_id,transition_row.person_id,
        transition_row.contact_method_id,'stop','mailbox_health',next_generation,
        'stopped',pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
          next_generation::text||':stop:mailbox_health','sha256'),'hex'),'system')
      returning id into compensating_id;
      update app.sequence_enrollments set status='stopping',
        mailbox_health_stop_owed_at=null,updated_at=pg_catalog.transaction_timestamp()
      where id=enrollment_row.id;
      perform private.append_enrollment_control_event(
        compensating_id,pg_catalog.gen_random_uuid());
    end if;
  end if;
  return query select settled.outcome,settled.unconfirmed_attempts;
end
$function$;

alter function private.record_enrollment_control_failure(uuid,uuid,text,boolean)
  rename to record_enrollment_control_failure_pre_m13;
create function private.record_enrollment_control_failure(
  p_transition_id uuid,p_claim_token uuid,p_error_code text,p_permanent boolean)
returns text language plpgsql volatile security definer set search_path = '' as $function$
declare result_value text; transition_row app.enrollment_control_transitions%rowtype;
  enrollment_row app.sequence_enrollments%rowtype;
begin
  select * into transition_row from app.enrollment_control_transitions
    where id=p_transition_id;
  if transition_row.id is not null then
    perform 1 from app.provider_campaigns
      where id=transition_row.provider_campaign_id for no key update;
  end if;
  result_value:=private.record_enrollment_control_failure_pre_m13(
    p_transition_id,p_claim_token,p_error_code,p_permanent);
  if result_value='operator_required' then
    select * into transition_row from app.enrollment_control_transitions
      where id=p_transition_id;
    if transition_row.kind='resume' then
      select * into enrollment_row from app.sequence_enrollments
        where id=transition_row.sequence_enrollment_id for update;
      insert into app.enrollment_holds(sequence_enrollment_id,company_id,
        campaign_membership_id,cause,source_transition_id,applied_by_actor_kind)
      values(enrollment_row.id,enrollment_row.company_id,
        enrollment_row.campaign_membership_id,transition_row.cause,
        transition_row.id,'system') on conflict do nothing;
      update app.sequence_enrollments set mailbox_health_stop_owed_at=null,
        updated_at=pg_catalog.transaction_timestamp() where id=enrollment_row.id;
    end if;
  end if;
  return result_value;
end
$function$;

create or replace function private.record_enrollment_stopped(
  p_transition_id uuid,p_claim_token uuid,p_control_generation bigint,
  p_scoped_readback jsonb)
returns table(outcome text,unconfirmed_attempts integer)
language sql volatile security definer set search_path = '' as $function$
  select * from private.record_enrollment_control_readback(
    p_transition_id,p_claim_token,p_control_generation,p_scoped_readback,'stop');
$function$;
create or replace function private.record_enrollment_resumed(
  p_transition_id uuid,p_claim_token uuid,p_control_generation bigint,
  p_scoped_readback jsonb)
returns table(outcome text,unconfirmed_attempts integer)
language sql volatile security definer set search_path = '' as $function$
  select * from private.record_enrollment_control_readback(
    p_transition_id,p_claim_token,p_control_generation,p_scoped_readback,'resume');
$function$;

create function private.list_mailboxes_for_health_evaluation(p_limit integer)
returns table(sending_inbox_id uuid)
language plpgsql volatile security definer set search_path = '' as $function$
declare connection_id uuid; cursor_row app.integration_sync_cursors%rowtype;
  after_id uuid; last_id uuid; selected_ids uuid[];
begin
  if p_limit is null or p_limit<1 or p_limit>200 then
    raise exception using errcode='22023',message='Mailbox health batch size is invalid.';
  end if;
  select connection.id into connection_id from app.provider_connections connection
  where connection.provider='instantly' and connection.scope_type='global'
    and connection.scope_key='global' and connection.company_id is null
    and connection.revoked_at is null
  order by connection.created_at,connection.id limit 1;
  if connection_id is null then return; end if;
  insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
  values(connection_id,'mailbox_health_evaluation_v1','{}'::jsonb)
  on conflict(provider_connection_id,resource_type) do nothing;
  select * into cursor_row from app.integration_sync_cursors cursor_value
  where cursor_value.provider_connection_id=connection_id
    and cursor_value.resource_type='mailbox_health_evaluation_v1' for update;
  begin after_id:=nullif(cursor_row.cursor_json->>'afterSendingInboxId','')::uuid;
  exception when others then after_id:=null; end;
  select pg_catalog.array_agg(candidate.id order by candidate.ordinal),
    (pg_catalog.array_agg(candidate.id order by candidate.ordinal desc))[1]
    into selected_ids,last_id from (select inbox.id,
      pg_catalog.row_number() over(order by
        case when after_id is null or inbox.id>after_id then 0 else 1 end,inbox.id) ordinal
      from app.sending_inboxes inbox
      where inbox.retired_at is null and inbox.halted_at is null
      order by case when after_id is null or inbox.id>after_id then 0 else 1 end,inbox.id
      limit p_limit) candidate;
  if last_id is not null then
    update app.integration_sync_cursors set cursor_json=pg_catalog.jsonb_build_object(
      'schemaVersion',1,'afterSendingInboxId',last_id),
      last_started_at=pg_catalog.transaction_timestamp(),
      last_succeeded_at=pg_catalog.transaction_timestamp(),last_error_code=null,
      updated_at=pg_catalog.transaction_timestamp() where id=cursor_row.id;
  end if;
  return query select selected from pg_catalog.unnest(coalesce(selected_ids,'{}'::uuid[]))
    with ordinality as page(selected,ordinal) order by page.ordinal;
end
$function$;

-- Worker-owned health evaluation requires seven consecutive calendar ledger
-- rows with complete sent/bounce evidence. Complaint protection remains
-- unavailable until its observation source is proven, so this evaluator never
-- treats missing complaint evidence as zero.
create function private.evaluate_mailbox_health(
  p_sending_inbox_id uuid,p_now timestamptz
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare inbox_row app.sending_inboxes%rowtype; policy_row app.sending_policy%rowtype;
  provider_row app.provider_campaigns%rowtype; campaign_row app.campaigns%rowtype;
  provider_id_value uuid; campaign_id_value uuid; current_day date;
  day_count integer; complete_count integer; sent_count_value integer;
  bounced_count_value integer; bounce_rate_value numeric; evidence_hash_value text;
  generation_value bigint;
  pause_transition_id uuid; enrollment_row record; lead_generation bigint;
  lead_transition_id uuid; held_count integer := 0; stop_count integer := 0;
  open_control app.enrollment_control_transitions%rowtype;
  superseded_resume boolean;
begin
  if p_sending_inbox_id is null or p_now is null then
    return pg_catalog.jsonb_build_object('outcome','not_found',
      'sendingInboxId',p_sending_inbox_id);
  end if;
  select provider.id,provider.campaign_id into provider_id_value,campaign_id_value
  from app.provider_campaigns provider where provider.sending_inbox_id=p_sending_inbox_id
    and provider.retired_at is null order by provider.created_at desc,provider.id desc limit 1;
  if campaign_id_value is not null then
    select * into campaign_row from app.campaigns where id=campaign_id_value for update;
    select * into provider_row from app.provider_campaigns where id=provider_id_value for update;
    if provider_row.retired_at is not null then provider_row:=null; end if;
  end if;
  select * into inbox_row from app.sending_inboxes where id=p_sending_inbox_id for update;
  if inbox_row.id is null or inbox_row.retired_at is not null then
    return pg_catalog.jsonb_build_object('outcome','not_found',
      'sendingInboxId',p_sending_inbox_id);
  end if;
  if inbox_row.halted_at is not null then
    return pg_catalog.jsonb_build_object('outcome','already_halted',
      'sendingInboxId',inbox_row.id,'reason',inbox_row.halt_reason);
  end if;
  select * into policy_row from app.sending_policy where id;
  if policy_row.id is not true then
    return pg_catalog.jsonb_build_object('outcome','evidence_unavailable',
      'sendingInboxId',inbox_row.id);
  end if;
  current_day:=(p_now at time zone policy_row.send_time_zone)::date;
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter(where sent_count is not null
      and bounced_count is not null)::integer,
    coalesce(pg_catalog.sum(sent_count),0)::integer,
    coalesce(pg_catalog.sum(bounced_count),0)::integer
  into day_count,complete_count,sent_count_value,bounced_count_value
  from app.mailbox_send_ledger where sending_inbox_id=inbox_row.id
    and policy_day between current_day-6 and current_day;
  if day_count<>7 or complete_count<>7 then
    return pg_catalog.jsonb_build_object('outcome','evidence_unavailable',
      'sendingInboxId',inbox_row.id);
  end if;
  select pg_catalog.encode(extensions.digest(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_array(ledger.policy_day,ledger.sent_count,ledger.bounced_count)
    order by ledger.policy_day)::text,'sha256'),'hex') into evidence_hash_value
  from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=inbox_row.id
    and ledger.policy_day between current_day-6 and current_day;
  bounce_rate_value:=case when sent_count_value=0 then 0
    else bounced_count_value::numeric/sent_count_value end;
  if sent_count_value<policy_row.rate_minimum_sends
    or bounce_rate_value<=policy_row.bounce_rate_halt then
    return pg_catalog.jsonb_build_object('outcome','healthy','sendingInboxId',inbox_row.id,
      'sentCount',sent_count_value,'bounceRate',bounce_rate_value);
  end if;
  if evidence_hash_value=inbox_row.health_acknowledged_evidence_hash then
    return pg_catalog.jsonb_build_object('outcome','healthy','sendingInboxId',inbox_row.id,
      'sentCount',sent_count_value,'bounceRate',bounce_rate_value,
      'reason','member_acknowledged_evidence');
  end if;

  update app.sending_inboxes set halted_at=p_now,halt_reason='bounce_rate',
    halt_rate=bounce_rate_value,halt_window_sent_count=sent_count_value,
    halt_evidence_hash=evidence_hash_value,halt_resumed_by_member_id=null,
    updated_at=p_now where id=inbox_row.id;

  if provider_row.id is not null and provider_row.launch_state='live'
    and campaign_row.status='launched' then
    generation_value:=provider_row.desired_generation+1;
    update app.provider_campaigns set desired_generation=generation_value,
      desired_state='paused',lock_version=lock_version+1,updated_at=p_now
    where id=provider_row.id;
    insert into app.provider_campaign_transitions(provider_campaign_id,campaign_id,
      role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json)
    values(provider_row.id,provider_row.campaign_id,provider_row.role_id,
      provider_row.company_id,'halt','pause','pending',generation_value,
      pg_catalog.encode(extensions.digest('mailbox_health|'||provider_row.id::text||'|'||
        generation_value::text,'sha256'),'hex'),
      pg_catalog.jsonb_build_object('schemaVersion',1,'targetState','paused',
        'cause','mailbox_health','sendingInboxId',inbox_row.id,
        'desiredGeneration',generation_value)) returning id into pause_transition_id;
  end if;

  for enrollment_row in select enrollment.*,membership.campaign_id,campaign.role_id,
      campaign.company_id
    from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.campaigns campaign on campaign.id=membership.campaign_id
    where enrollment.sending_inbox_id=inbox_row.id
      and enrollment.status in ('pending','active','stopping','paused')
    order by enrollment.created_at,enrollment.id for update of enrollment
  loop
    lead_transition_id:=null;
    open_control:=null;
    superseded_resume:=false;
    select control.* into open_control from app.enrollment_control_transitions control
    where control.sequence_enrollment_id=enrollment_row.id
      and control.state not in ('done','failed','superseded')
    order by control.control_generation desc limit 1 for update;
    if open_control.kind='resume' and open_control.dispatched_at is null then
      update app.enrollment_control_transitions set state='superseded',
        resolution='not_dispatched',settled_at=p_now
      where id=open_control.id;
      open_control:=null;
      superseded_resume:=true;
    end if;
    if provider_row.id is not null
      and (enrollment_row.status in ('pending','active') or superseded_resume)
      and open_control.id is null then
      select coalesce(pg_catalog.max(control_generation),0)+1 into lead_generation
      from app.enrollment_control_transitions
      where sequence_enrollment_id=enrollment_row.id;
      insert into app.enrollment_control_transitions(sequence_enrollment_id,
        provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
        person_id,contact_method_id,kind,cause,control_generation,desired_target,
        request_hash,actor_kind)
      values(enrollment_row.id,provider_row.id,enrollment_row.campaign_id,
        enrollment_row.role_id,enrollment_row.company_id,
        enrollment_row.campaign_membership_id,enrollment_row.person_id,
        enrollment_row.contact_method_id,'stop','mailbox_health',lead_generation,'stopped',
        pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
          lead_generation::text||':stop:mailbox_health','sha256'),'hex'),'system')
      returning id into lead_transition_id;
      update app.sequence_enrollments set status='stopping',updated_at=p_now
      where id=enrollment_row.id;
      perform private.append_enrollment_control_event(lead_transition_id,
        pg_catalog.gen_random_uuid());
      stop_count:=stop_count+1;
    elsif open_control.kind='resume' then
      update app.sequence_enrollments set
        mailbox_health_stop_owed_at=coalesce(mailbox_health_stop_owed_at,p_now),
        updated_at=p_now where id=enrollment_row.id;
    elsif provider_row.id is null and enrollment_row.status in ('pending','active') then
      update app.sequence_enrollments set status='paused',paused_at=coalesce(paused_at,p_now),
        updated_at=p_now where id=enrollment_row.id;
      stop_count:=stop_count+1;
    end if;
    insert into app.enrollment_holds(sequence_enrollment_id,company_id,
      campaign_membership_id,cause,source_transition_id,applied_by_actor_kind)
    values(enrollment_row.id,enrollment_row.company_id,
      enrollment_row.campaign_membership_id,'mailbox_health',lead_transition_id,'system')
    on conflict do nothing;
    if found then held_count:=held_count+1; end if;
  end loop;
  perform private.raise_operator_task('provider_failure',
    'mailbox_health:'||inbox_row.id::text||':'||current_day::text,
    'sending_inbox',inbox_row.id,'bounce_rate_exceeded');
  return pg_catalog.jsonb_build_object('outcome','halted','sendingInboxId',inbox_row.id,
    'providerTransitionId',pause_transition_id,'sentCount',sent_count_value,
    'bounceRate',bounce_rate_value,'heldEnrollmentCount',held_count,
    'stopTransitionCount',stop_count);
end
$function$;

-- A health halt is not a whole-Role pause. Route the distinct transition kind
-- through the same ordered provider-effect lane, but keep exact launched Role
-- and halted mailbox fences at every protected boundary.
create function private.enqueue_mailbox_health_halt_event()
returns trigger language plpgsql volatile security definer set search_path='' as $function$
declare event_id uuid:=pg_catalog.gen_random_uuid(); correlation_value uuid:=pg_catalog.gen_random_uuid();
begin
  if new.kind<>'halt' or new.outbox_event_id is not null then return null; end if;
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id)
  values(event_id,'provider_campaign_transition',new.id,
    'provena/provider-command.execute.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',event_id,
      'recordId',new.id,'companyId',new.company_id,'roleId',new.role_id,
      'candidacyId',null,'causationId',null,'correlationId',correlation_value),
    1,'provider-command.execute.requested.v1:'||new.id::text,correlation_value);
  update app.provider_campaign_transitions set outbox_event_id=event_id where id=new.id;
  return null;
end
$function$;
create trigger provider_campaign_health_halt_outbox after insert
on app.provider_campaign_transitions for each row
execute function private.enqueue_mailbox_health_halt_event();

alter function private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamptz)
  rename to load_sending_day_control_candidate_pre_m13;
create function private.load_sending_day_control_candidate(
  p_provider_campaign_id uuid,p_trigger_id uuid,p_caller text,p_correlation_id uuid,
  p_candidate_request_id uuid,p_now timestamptz default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare p app.provider_campaigns%rowtype; t app.provider_campaign_transitions%rowtype;
  c app.campaigns%rowtype; i app.sending_inboxes%rowtype; mapping_external text;
  q app.provider_campaign_control_requests%rowtype; next_ordinal bigint;
begin
  if p_caller<>'halt' then return private.load_sending_day_control_candidate_pre_m13(
    p_provider_campaign_id,p_trigger_id,p_caller,p_correlation_id,p_candidate_request_id,p_now); end if;
  select transition.* into t from app.outbox_events event
  join app.provider_campaign_transitions transition on transition.id=event.aggregate_id
  where event.id=p_trigger_id and event.event_type='provena/provider-command.execute.requested.v1'
    and event.aggregate_type='provider_campaign_transition'
    and event.correlation_id=p_correlation_id and transition.kind='halt'
    and transition.provider_campaign_id=p_provider_campaign_id
    and event.payload_json->>'outboxEventId'=event.id::text
    and event.payload_json->>'recordId'=transition.id::text for update of transition;
  select * into c from app.campaigns where id=t.campaign_id for update;
  select * into p from app.provider_campaigns where id=p_provider_campaign_id for update;
  select * into i from app.sending_inboxes where id=p.sending_inbox_id for key share;
  if t.id is null or p.id is null or p.retired_at is not null
    or t.desired_generation<>p.desired_generation or c.status<>'launched'
    or p.desired_state<>'paused' or i.halted_at is null
    or i.id::text is distinct from t.inputs_json->>'sendingInboxId' then
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;
  select external_id into mapping_external from app.provider_object_mappings
    where id=p.provider_mapping_id;
  if mapping_external is null then return pg_catalog.jsonb_build_object('outcome','blocked'); end if;
  select * into q from app.provider_campaign_control_requests request
  where request.provider_campaign_id=p.id and request.subject_kind='provider_campaign_transition'
    and request.subject_id=t.id and request.operation='pause'
    and request.desired_generation=p.desired_generation and request.state<>'abandoned'
  order by request.control_ordinal desc limit 1;
  next_ordinal:=coalesce(q.control_ordinal,p.next_control_ordinal);
  return pg_catalog.jsonb_build_object('outcome','candidate',
    'requestId',coalesce(q.id,p_candidate_request_id),'controlOrdinal',next_ordinal,
    'operation','pause','subjectId',t.id,'transitionKind','halt',
    'campaignId',p.campaign_id,'roleId',p.role_id,'companyId',p.company_id,
    'sendingInboxId',p.sending_inbox_id,'providerConnectionId',p.provider_connection_id,
    'desiredGeneration',p.desired_generation,'existingRequestHash',q.request_hash,
    'source',pg_catalog.jsonb_build_object('externalId',mapping_external,
      'mailboxEmail',i.email::text),'safety',null);
end
$function$;

alter function private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint)
  rename to recheck_sending_day_control_pre_m13;
create function private.recheck_sending_day_control(p_request_id uuid,p_owner_token uuid,
  p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare q app.provider_campaign_control_requests%rowtype; p app.provider_campaigns%rowtype;
  t app.provider_campaign_transitions%rowtype; c app.campaigns%rowtype;
  i app.sending_inboxes%rowtype; effect app.idempotency_records%rowtype;
begin
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  select * into t from app.provider_campaign_transitions where id=q.subject_id;
  if t.kind is distinct from 'halt' then return private.recheck_sending_day_control_pre_m13(
    p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation); end if;
  select * into c from app.campaigns where id=t.campaign_id for update;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id for update;
  select * into t from app.provider_campaign_transitions where id=q.subject_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  select * into i from app.sending_inboxes where id=p.sending_inbox_id for key share;
  select * into effect from app.idempotency_records where scope='provider_effect:instantly'
    and idempotency_key='v1|instantly_campaign_pause|'||t.id::text for update;
  if q.state<>'claimed' or q.operation<>'pause' or q.claim_token is distinct from p_owner_token
    or q.claim_generation<>p_owner_generation or p.owner_claim_token is distinct from p_owner_token
    or p.owner_claim_generation<>p_owner_generation or q.lease_expires_at<=pg_catalog.clock_timestamp()
    or q.desired_generation<>p.desired_generation or t.desired_generation<>p.desired_generation
    or effect.status<>'processing' or effect.claim_token is distinct from p_effect_token
    or effect.claim_generation<>p_effect_generation or c.status<>'launched'
    or p.retired_at is not null or p.desired_state<>'paused' or i.halted_at is null
    or i.id::text is distinct from t.inputs_json->>'sendingInboxId' then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason','stale');
  end if;
  return pg_catalog.jsonb_build_object('outcome','ready','checkedAt',
    pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp())*1000)::bigint,
    'validUntil',pg_catalog.floor(extract(epoch from q.lease_expires_at)*1000)::bigint,
    'headOrdinal',q.control_ordinal,'desiredGeneration',p.desired_generation,
    'predecessorUnresolved',exists(select 1 from app.provider_campaign_control_requests prior
      where prior.provider_campaign_id=p.id and prior.control_ordinal<q.control_ordinal
        and prior.state in ('queued','claimed')),'configurationWindow',null,'dayControl',null);
end
$function$;

alter function private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)
  rename to settle_sending_day_control_pre_m13;
create function private.settle_sending_day_control(p_request_id uuid,p_owner_token uuid,
  p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint,
  p_resolution text,p_reason text,p_external_id text,p_readback jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare q app.provider_campaign_control_requests%rowtype; t app.provider_campaign_transitions%rowtype;
  p app.provider_campaigns%rowtype; c app.campaigns%rowtype; i app.sending_inboxes%rowtype;
  settled record; projection_value text; acquired timestamptz; expires timestamptz;
begin
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  select * into t from app.provider_campaign_transitions where id=q.subject_id;
  if t.kind is distinct from 'halt' or p_resolution<>'confirmed' then
    return private.settle_sending_day_control_pre_m13(p_request_id,p_owner_token,
      p_owner_generation,p_effect_token,p_effect_generation,p_resolution,p_reason,
      p_external_id,p_readback); end if;
  select * into c from app.campaigns where id=t.campaign_id for update;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id for update;
  select * into t from app.provider_campaign_transitions where id=q.subject_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  select * into i from app.sending_inboxes where id=p.sending_inbox_id for key share;
  acquired:=q.updated_at; expires:=q.lease_expires_at;
  if q.state<>'claimed' or q.operation<>'pause' or c.status<>'launched'
    or p.desired_state<>'paused' or p.desired_generation<>t.desired_generation
    or i.halted_at is null or i.id::text is distinct from t.inputs_json->>'sendingInboxId' then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  select * into settled from private.settle_provider_campaign_control(p_request_id,
    p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
    p_resolution,p_reason,p_external_id);
  if settled.outcome<>'settled' then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  projection_value:=settled.projection;
  if projection_value='current' then
    update app.provider_campaigns set observed_state='paused',observed_generation=desired_generation,
      launch_state='paused',lock_version=lock_version+1,updated_at=pg_catalog.transaction_timestamp()
    where id=p.id;
    update app.provider_campaign_transitions set state='done',settled_at=pg_catalog.transaction_timestamp()
    where id=t.id and state not in ('done','failed','superseded');
  end if;
  insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,
    owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,
    projection,external_id,reason) values(p_request_id,p_owner_token,p_owner_generation,
    p_effect_token,p_effect_generation,acquired,expires,p_resolution,projection_value,
    p_external_id,p_reason) on conflict do nothing;
  return pg_catalog.jsonb_build_object('outcome','settled','projection',projection_value);
end
$function$;

create or replace function private.load_sending_day_command(
  p_transition_id uuid,p_outbox_event_id uuid,p_correlation_id uuid)
returns jsonb language sql stable security definer set search_path='' as $function$
  select coalesce((select pg_catalog.jsonb_build_object('outcome','ready',
    'providerCampaignId',transition.provider_campaign_id,'transitionId',transition.id,
    'transitionKind',transition.kind) from app.provider_campaign_transitions transition
    join app.outbox_events event on event.aggregate_id=transition.id
    where transition.id=p_transition_id and event.id=p_outbox_event_id
      and event.aggregate_type='provider_campaign_transition'
      and event.event_type='provena/provider-command.execute.requested.v1'
      and event.correlation_id=p_correlation_id
      and event.payload_json->>'outboxEventId'=event.id::text
      and event.payload_json->>'recordId'=transition.id::text
      and event.payload_json->>'correlationId'=p_correlation_id::text
      and transition.kind in ('launch','join','pause','halt','resume','resume_sends','authorize_day')),
    pg_catalog.jsonb_build_object('outcome','unavailable'))
$function$;
create trigger sequence_enrollment_manual_stop_completes_membership
after update of status,stop_reason on app.sequence_enrollments
for each row execute function private.complete_membership_after_manual_stop();

-- M13's sole Sending member facet. Publish supplies the campaign and page ids
-- from its protected base read on the same repeatable-read handle. This door
-- repeats both actor and campaign scope checks; page ids are never authority.
create function private.load_member_sending_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_page_membership_ids uuid[]
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  campaign_row app.campaigns%rowtype;
  company_id_value uuid;
  role_id_value uuid;
  observed_at_value timestamptz := pg_catalog.transaction_timestamp();
  members_value jsonb;
  unmatched_count integer;
  pending_attribution_count integer;
  pending_handoff_count integer;
  identity_conflict_count integer;
  not_sending_reason text;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_campaign_id is null or p_page_membership_ids is null
    or pg_catalog.cardinality(p_page_membership_ids) > 100
    or pg_catalog.cardinality(p_page_membership_ids)
      <> (select pg_catalog.count(distinct value)::integer
          from pg_catalog.unnest(p_page_membership_ids) as value)
    or exists (select 1 from pg_catalog.unnest(p_page_membership_ids) as value
               where value is null) then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;

  if not exists (
    select 1 from app.members as actor
    where actor.id=p_actor_member_id
      and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status
  ) then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;

  select campaign.* into campaign_row from app.campaigns as campaign
  where campaign.id=p_campaign_id;
  if campaign_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','campaign_not_found');
  end if;
  company_id_value:=campaign_row.company_id;
  role_id_value:=campaign_row.role_id;

  if exists (
    select 1 from pg_catalog.unnest(p_page_membership_ids) as requested(id)
    left join app.campaign_memberships as membership
      on membership.id=requested.id and membership.campaign_id=campaign_row.id
    where membership.id is null
  ) then
    return pg_catalog.jsonb_build_object('outcome','membership_not_found');
  end if;

  with scoped_members as (
    select membership.*
    from app.campaign_memberships as membership
    where membership.campaign_id=campaign_row.id
      and membership.id=any(p_page_membership_ids)
  ), projected as (
    select membership.id as membership_id,
      membership.status::text as base_status,
      enrollment.id as enrollment_id,
      enrollment.status::text as enrollment_status,
      enrollment.created_at as enrollment_created_at,
      enrollment.sending_inbox_id,
      inbox.email::text as mailbox_email,
      inbox.first_name as sender_first_name,
      inbox.last_name as sender_last_name,
      enrollment.reassigned_from_enrollment_id,
      successor.id as successor_enrollment_id,
      nullif(pg_catalog.btrim(person.first_name),'') as candidate_first_name,
      campaign_row.status='paused' as campaign_paused,
      coalesce(mailbox.releasable,false) as mailbox_releasable,
      coalesce(role_mailbox.any_releasable,false) as any_mailbox_releasable,
      progress.step_position,progress.step_count,
      other_role.title as replied_on_other_role_title,
      control.control_json,
      holds.holds_json,
      coalesce(observation.pending_attribution,false) as pending_attribution,
      coalesce(observation.identity_conflict,false) as identity_conflict,
      reply.reply_json
    from scoped_members as membership
    join app.people as person on person.id=membership.person_id
    left join lateral (
      select candidate.*
      from app.sequence_enrollments as candidate
      where candidate.campaign_membership_id=membership.id
      order by
        case when candidate.status in ('pending','active','stopping','paused')
          then 0 else 1 end,
        candidate.created_at desc,candidate.id desc
      limit 1
    ) as enrollment on true
    left join app.sending_inboxes as inbox on inbox.id=enrollment.sending_inbox_id
    left join lateral (
      select candidate.id
      from app.sequence_enrollments as candidate
      where candidate.reassigned_from_enrollment_id=enrollment.id
      order by candidate.created_at desc,candidate.id desc limit 1
    ) as successor on true
    left join lateral (
      select pg_catalog.jsonb_build_object(
        'transitionId',transition.id,'kind',transition.kind,
        'cause',transition.cause,'state',transition.state,
        'failureCode',transition.failure_code,
        'createdAt',transition.created_at,
        'settledAt',transition.settled_at,
        'actorDisplayName',coalesce(actor.display_name,actor.email::text)
      ) as control_json
      from app.enrollment_control_transitions as transition
      left join app.members actor on actor.id=transition.actor_member_id
      where transition.sequence_enrollment_id=enrollment.id
      order by transition.control_generation desc,transition.id desc limit 1
    ) as control on true
    left join lateral (
      select case when counted.step_count=0 then null else
          least(counted.step_count,
            ((select pg_catalog.count(*) from app.sequence_step_executions execution
              where execution.sequence_enrollment_id=enrollment.id
                and execution.status in ('sent','delivered','bounced'))+1)::integer)
          end as step_position,
        counted.step_count
      from lateral (select pg_catalog.count(*)::integer as step_count
        from app.campaign_steps step
        where step.campaign_version_id=enrollment.campaign_version_id) counted
    ) progress on true
    left join lateral (
      select other_role.title
      from app.sequence_enrollments other_enrollment
      join app.campaign_memberships other_membership
        on other_membership.id=other_enrollment.campaign_membership_id
      join app.campaigns other_campaign on other_campaign.id=other_membership.campaign_id
      join app.roles other_role on other_role.id=other_campaign.role_id
      where other_enrollment.person_id=membership.person_id
        and other_campaign.company_id=company_id_value
        and other_campaign.role_id<>role_id_value
        and other_enrollment.status='replied'
      order by other_enrollment.completed_at desc nulls last,
        other_enrollment.updated_at desc,other_enrollment.id desc limit 1
    ) other_role on true
    left join lateral (
      select exists(select 1 from app.provider_campaigns provider
        join app.provider_connections connection
          on connection.id=provider.provider_connection_id
        where provider.campaign_id=campaign_row.id
          and provider.sending_inbox_id=inbox.id and provider.retired_at is null
          and provider.launch_state='live'
          and provider.desired_state='active' and provider.observed_state='active'
          and connection.provider='instantly' and connection.scope_type='global'
          and connection.scope_key='global' and connection.company_id is null
          and connection.status='connected' and connection.connected_at is not null
          and connection.last_health_check_at is not null
          and connection.last_error_code is null and connection.revoked_at is null)
        and inbox.retired_at is null and inbox.warmup_enabled
        and inbox.warmup_status='ready' and inbox.health_status='healthy'
        and private.inbox_warmup_is_ready(inbox.warmup_started_at,
          inbox.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)
        and inbox.halted_at is null and pg_catalog.btrim(inbox.first_name)<>''
        as releasable
    ) mailbox on true
    left join lateral (
      select pg_catalog.bool_or(candidate.retired_at is null
        and candidate.warmup_enabled and candidate.warmup_status='ready'
        and candidate.health_status='healthy' and candidate.halted_at is null
        and pg_catalog.btrim(candidate.first_name)<>''
        and private.inbox_warmup_is_ready(candidate.warmup_started_at,
          candidate.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)
        and exists(select 1 from app.provider_campaigns provider
          join app.provider_connections connection
            on connection.id=provider.provider_connection_id
          where provider.campaign_id=campaign_row.id
            and provider.sending_inbox_id=candidate.id
            and provider.retired_at is null
            and provider.launch_state='live'
            and provider.desired_state='active'
            and provider.observed_state='active'
            and connection.provider='instantly' and connection.scope_type='global'
            and connection.scope_key='global' and connection.company_id is null
            and connection.status='connected' and connection.connected_at is not null
            and connection.last_health_check_at is not null
            and connection.last_error_code is null and connection.revoked_at is null))
        as any_releasable
      from app.sending_domains domain
      join app.sending_inboxes candidate on candidate.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null
    ) role_mailbox on true
    left join lateral (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'holdId',hold.id,'cause',hold.cause,'appliedAt',hold.applied_at
      ) order by hold.applied_at,hold.id),'[]'::jsonb) as holds_json
      from app.enrollment_holds as hold
      where hold.sequence_enrollment_id=enrollment.id and hold.cleared_at is null
    ) as holds on true
    left join lateral (
      select
        pg_catalog.bool_or(fact.association_state='unresolved'
          or fact.application_state='pending') as pending_attribution,
        pg_catalog.bool_or(fact.association_state='conflict') as identity_conflict
      from app.sending_observations as fact
      where fact.sequence_enrollment_id=enrollment.id
        or fact.observed_provena_enrollment_id=enrollment.id
    ) as observation on true
    left join lateral (
      select pg_catalog.jsonb_build_object(
        'messageId',reply_row.message_id,
        'matchStatus',reply_row.match_status,
        'triageStatus',reply_row.triage_status,
        'receivedAt',reply_row.received_at,
        'handoffState',handoff.state
      ) as reply_json
      from app.enrollment_conversations as binding
      join app.messages as message on message.conversation_id=binding.conversation_id
      join app.replies as reply_row on reply_row.message_id=message.id
      left join app.reply_classification_handoffs as handoff
        on handoff.message_id=reply_row.message_id
      where binding.sequence_enrollment_id=enrollment.id
      order by reply_row.received_at desc,reply_row.message_id desc limit 1
    ) as reply on true
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'membershipId',projected.membership_id,
    'baseStatus',projected.base_status,
    'campaignPaused',projected.campaign_paused,
    'candidateFirstName',projected.candidate_first_name,
    'anyMailboxReleasable',projected.any_mailbox_releasable,
    'summary',case
      when projected.base_status='email_eligible' then
        pg_catalog.jsonb_build_object('baseStatus','email_eligible','bucket','queued')
      when projected.base_status in ('enrolled','completed') then
        case projected.enrollment_status
          when 'replied' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','replied')
          when 'completed_no_response' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','no_response')
          when 'bounced' then null
          when 'suppressed' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','stopped')
          when 'stopped' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','stopped')
          when 'failed' then null
          when null then null
          else pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','in_sequence')
        end
      else null end,
    'enrollment',case when projected.enrollment_id is null then null else
      pg_catalog.jsonb_build_object(
        'enrollmentId',projected.enrollment_id,
        'state',projected.enrollment_status,
        'createdAt',projected.enrollment_created_at,
        'sendingInboxId',projected.sending_inbox_id,
        'mailboxEmail',projected.mailbox_email,
        'senderFirstName',projected.sender_first_name,
        'senderLastName',projected.sender_last_name,
        'candidateFirstName',projected.candidate_first_name,
        'campaignPaused',projected.campaign_paused,
        'mailboxReleasable',projected.mailbox_releasable,
        'stepPosition',projected.step_position,
        'stepCount',projected.step_count,
        'repliedOnOtherRoleTitle',projected.replied_on_other_role_title,
        'reassignedFromEnrollmentId',projected.reassigned_from_enrollment_id,
        'successorEnrollmentId',projected.successor_enrollment_id,
        'activeHolds',coalesce(projected.holds_json,'[]'::jsonb),
        'latestControl',projected.control_json,
        'pendingAttribution',projected.pending_attribution,
        'identityConflict',projected.identity_conflict,
        'reply',projected.reply_json)
      end
  ) order by projected.membership_id),'[]'::jsonb) into members_value
  from projected;

  select pg_catalog.count(*)::integer into unmatched_count
  from app.replies as reply_row
  join app.messages as message on message.id=reply_row.message_id
  where message.role_id=role_id_value and reply_row.match_status='unmatched';
  select pg_catalog.count(*)::integer into pending_attribution_count
  from app.sending_observations as fact
  join app.sequence_enrollments as enrollment
    on enrollment.id=coalesce(fact.sequence_enrollment_id,
      fact.observed_provena_enrollment_id)
  join app.campaign_memberships as membership
    on membership.id=enrollment.campaign_membership_id
  where membership.campaign_id=campaign_row.id
    and (fact.association_state='unresolved' or fact.application_state='pending');
  select pg_catalog.count(*)::integer into identity_conflict_count
  from app.sending_observations as fact
  join app.sequence_enrollments as enrollment
    on enrollment.id=fact.observed_provena_enrollment_id
  join app.campaign_memberships as membership
    on membership.id=enrollment.campaign_membership_id
  where membership.campaign_id=campaign_row.id and fact.association_state='conflict';
  select pg_catalog.count(*)::integer into pending_handoff_count
  from app.reply_classification_handoffs as handoff
  join app.messages as message on message.id=handoff.message_id
  where message.role_id=role_id_value and handoff.state<>'accepted';

  -- Whole-Role stop truth must not be inferred from the requested page. A
  -- disconnected/revoked global connection dominates a Role whose own live
  -- mailboxes are all halted.
  if exists(select 1 from app.provider_connections connection
    where connection.provider='instantly' and connection.scope_type='global'
      and connection.scope_key='global' and connection.company_id is null
      and (connection.status in ('disconnected','revoked')
        or connection.revoked_at is not null)) then
    not_sending_reason:='provider_disconnected';
  elsif exists(select 1 from app.sending_domains domain
      join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null
        and inbox.retired_at is null)
    and not exists(select 1 from app.sending_domains domain
      join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null
        and inbox.retired_at is null and inbox.halted_at is null) then
    not_sending_reason:='all_mailboxes_halted';
  else
    not_sending_reason:=null;
  end if;

  return pg_catalog.jsonb_build_object(
    'outcome','loaded','schemaVersion',1,
    'companyId',company_id_value,'roleId',role_id_value,
    'campaignId',campaign_row.id,'observedAt',observed_at_value,
    'pageMembershipIds',pg_catalog.to_jsonb(p_page_membership_ids),
    'members',members_value,
    'summary',pg_catalog.jsonb_build_object(
      'unmatchedReplyCount',unmatched_count,
      'pendingAttributionCount',pending_attribution_count,
      'pendingHandoffCount',pending_handoff_count,
      'identityConflictCount',identity_conflict_count,
      'notSendingReason',not_sending_reason));
end
$function$;

-- B-A1-READ: exports are not contacts. A member becomes contacted only after
-- its first confirmed send; in-sequence means an exact non-terminal enrollment.
create function private.load_role_contact_counts(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare role_row app.roles%rowtype; contacted integer; in_sequence integer;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id
    and actor.status='active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  select * into role_row from app.roles where id=p_role_id;
  if role_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','role_not_found');
  end if;
  select pg_catalog.count(distinct membership.id)::integer into contacted
  from app.campaign_memberships membership
  join app.campaigns campaign on campaign.id=membership.campaign_id
  where campaign.role_id=role_row.id and membership.first_sent_at is not null;
  select pg_catalog.count(distinct membership.id)::integer into in_sequence
  from app.sequence_enrollments enrollment
  join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id
  join app.campaigns campaign on campaign.id=membership.campaign_id
  where campaign.role_id=role_row.id
    and enrollment.status in ('pending','active','stopping','paused');
  return pg_catalog.jsonb_build_object('outcome','loaded','roleId',role_row.id,
    'contactedCount',contacted,'inSequenceCount',in_sequence);
end
$function$;

-- A CPL Stop is durable intent, never a provider call in the request. The
-- exact enrollment is locked, an existing Stop replays, and an already-
-- dispatched Resume is not guessed safe to supersede.
create function private.stop_enrollment(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_enrollment_id uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  enrollment_row record;
  open_control app.enrollment_control_transitions%rowtype;
  provider_campaign_id_value uuid;
  campaign_id_value uuid; inbox_id_value uuid;
  campaign_locked app.campaigns%rowtype; provider_locked app.provider_campaigns%rowtype;
  inbox_locked app.sending_inboxes%rowtype;
  transition_id_value uuid;
  generation_value bigint;
begin
  if not exists(select 1 from app.members actor
    where actor.id=p_actor_member_id and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if p_role_id is null or p_enrollment_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;

  select membership.campaign_id,enrollment.sending_inbox_id
    into campaign_id_value,inbox_id_value
  from app.sequence_enrollments enrollment join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id where enrollment.id=p_enrollment_id;
  if campaign_id_value is not null then
    select * into campaign_locked from app.campaigns where id=campaign_id_value for update;
    select provider.* into provider_locked from app.provider_campaigns provider
    where provider.campaign_id=campaign_id_value and provider.sending_inbox_id=inbox_id_value
    order by (provider.retired_at is null) desc,provider.retired_at desc,provider.id
    limit 1 for update;
    if provider_locked.retired_at is not null then provider_locked:=null; end if;
  end if;
  if inbox_id_value is not null then
    select * into inbox_locked from app.sending_inboxes where id=inbox_id_value for update;
  end if;
  select enrollment.id,enrollment.status,enrollment.sending_inbox_id,
    enrollment.contact_method_id,enrollment.person_id,
    enrollment.campaign_membership_id,membership.campaign_id,campaign.role_id,
    campaign.company_id
  into enrollment_row
  from app.sequence_enrollments enrollment
  join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id
  join app.campaigns campaign on campaign.id=membership.campaign_id
  where enrollment.id=p_enrollment_id for update of enrollment;
  if enrollment_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if enrollment_row.role_id<>p_role_id then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if enrollment_row.status not in ('pending','active','stopping','paused')
    or exists(select 1 from app.sequence_enrollments successor
      where successor.reassigned_from_enrollment_id=enrollment_row.id) then
    return pg_catalog.jsonb_build_object('outcome','not_stoppable');
  end if;

  select transition.* into open_control
  from app.enrollment_control_transitions transition
  where transition.sequence_enrollment_id=enrollment_row.id
    and transition.state not in ('done','failed','superseded') for update;
  if open_control.id is not null and open_control.kind='stop' then
    if open_control.outbox_event_id is null then
      perform private.append_enrollment_control_event(
        open_control.id,p_correlation_id);
    end if;
    return pg_catalog.jsonb_build_object('outcome','stop_requested',
      'enrollmentId',enrollment_row.id,'transitionId',open_control.id);
  end if;
  if open_control.id is not null and open_control.dispatched_at is not null then
    return pg_catalog.jsonb_build_object('outcome','not_stoppable');
  end if;
  if open_control.id is not null then
    update app.enrollment_control_transitions set state='superseded',
      resolution='not_dispatched',settled_at=pg_catalog.transaction_timestamp()
    where id=open_control.id;
  end if;

  provider_campaign_id_value:=provider_locked.id;
  if provider_campaign_id_value is null then
    return pg_catalog.jsonb_build_object('outcome','not_stoppable');
  end if;
  select coalesce(pg_catalog.max(control_generation),0)+1 into generation_value
  from app.enrollment_control_transitions
  where sequence_enrollment_id=enrollment_row.id;
  insert into app.enrollment_control_transitions(
    sequence_enrollment_id,provider_campaign_id,campaign_id,role_id,company_id,
    campaign_membership_id,person_id,contact_method_id,kind,cause,
    control_generation,desired_target,request_hash,actor_kind,actor_member_id)
  values(enrollment_row.id,provider_campaign_id_value,enrollment_row.campaign_id,
    enrollment_row.role_id,enrollment_row.company_id,
    enrollment_row.campaign_membership_id,enrollment_row.person_id,
    enrollment_row.contact_method_id,'stop','manual',generation_value,'stopped',
    pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
      generation_value::text||':stop:manual','sha256'),'hex'),
    'member',p_actor_member_id)
  returning id into transition_id_value;
  insert into app.enrollment_holds(sequence_enrollment_id,company_id,
    campaign_membership_id,cause,source_transition_id,applied_by_actor_kind,
    applied_by_member_id)
  values(enrollment_row.id,enrollment_row.company_id,
    enrollment_row.campaign_membership_id,'manual',transition_id_value,'member',
    p_actor_member_id) on conflict do nothing;
  update app.sequence_enrollments set status='stopping'::app.sequence_status,
    stop_reason='manual',updated_at=pg_catalog.transaction_timestamp()
  where id=enrollment_row.id;
  perform private.append_enrollment_control_event(
    transition_id_value,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,
    correlation_id,before_json,after_json,occurred_at) values(
    'enrollment.stop_requested','sequence_enrollment',enrollment_row.id,'member',
    p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('status',enrollment_row.status),
    pg_catalog.jsonb_build_object('transitionId',transition_id_value,'cause','manual'),
    pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','stop_requested',
    'enrollmentId',enrollment_row.id,'transitionId',transition_id_value);
end
$function$;

create function private.resume_enrollment(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_enrollment_id uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare enrollment_row record; inbox_row app.sending_inboxes%rowtype;
  campaign_row app.campaigns%rowtype; provider_row app.provider_campaigns%rowtype;
  connection_row app.provider_connections%rowtype;
  campaign_id_value uuid; inbox_id_value uuid; provider_id_value uuid;
  policy_row record; hold_row app.enrollment_holds%rowtype;
  transition_id_value uuid; generation_value bigint;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id
    and actor.status='active'::app.member_status)
    or p_role_id is null or p_enrollment_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select membership.campaign_id,enrollment.sending_inbox_id
    into campaign_id_value,inbox_id_value
  from app.sequence_enrollments enrollment join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id where enrollment.id=p_enrollment_id;
  if campaign_id_value is not null then
    select provider.id into provider_id_value from app.provider_campaigns provider
    where provider.campaign_id=campaign_id_value and provider.sending_inbox_id=inbox_id_value
      and provider.retired_at is null order by provider.id limit 1;
    select * into campaign_row from app.campaigns where id=campaign_id_value for update;
    if provider_id_value is not null then
      select * into provider_row from app.provider_campaigns where id=provider_id_value for update;
      if provider_row.retired_at is not null then provider_row:=null; end if;
      if provider_row.id is not null then
        select * into connection_row from app.provider_connections
          where id=provider_row.provider_connection_id for update;
      end if;
    end if;
  end if;
  if inbox_id_value is not null then
    select * into inbox_row from app.sending_inboxes where id=inbox_id_value for update;
  end if;
  select enrollment.*,membership.campaign_id into enrollment_row
  from app.sequence_enrollments enrollment join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id
  where enrollment.id=p_enrollment_id for update of enrollment;
  if enrollment_row.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if campaign_row.role_id<>p_role_id then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if enrollment_row.status<>'paused' or exists(select 1 from app.sequence_enrollments
    where reassigned_from_enrollment_id=enrollment_row.id) then
    return pg_catalog.jsonb_build_object('outcome','not_paused');
  end if;
  if campaign_row.status<>'launched' then
    return pg_catalog.jsonb_build_object('outcome','held');
  end if;
  select * into hold_row from app.enrollment_holds where sequence_enrollment_id=enrollment_row.id
    and cleared_at is null order by applied_at,id limit 1;
  if hold_row.id is null or hold_row.cause not in ('mailbox_unusable','replied_on_other_role')
    or exists(select 1 from app.enrollment_holds where sequence_enrollment_id=enrollment_row.id
      and cleared_at is null and cause<>hold_row.cause) then
    return pg_catalog.jsonb_build_object('outcome','held');
  end if;
  select * into policy_row from private.current_sending_policy();
  if inbox_row.id is null or inbox_row.retired_at is not null or inbox_row.halted_at is not null
    or not inbox_row.warmup_enabled or inbox_row.warmup_status<>'ready'
    or not private.inbox_warmup_is_ready(inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())
    or provider_row.id is null or provider_row.launch_state<>'live'
    or provider_row.desired_state<>'active' or provider_row.observed_state<>'active'
    or connection_row.id is null or connection_row.provider<>'instantly'
    or connection_row.scope_type<>'global' or connection_row.scope_key<>'global'
    or connection_row.company_id is not null or connection_row.status<>'connected'
    or connection_row.connected_at is null or connection_row.last_health_check_at is null
    or connection_row.last_error_code is not null or connection_row.revoked_at is not null then
    return pg_catalog.jsonb_build_object('outcome','mailbox_not_releasable');
  end if;
  if exists(select 1 from app.enrollment_control_transitions where
    sequence_enrollment_id=enrollment_row.id and state not in ('done','failed','superseded')) then
    return pg_catalog.jsonb_build_object('outcome','held');
  end if;
  select coalesce(pg_catalog.max(control_generation),0)+1 into generation_value
  from app.enrollment_control_transitions where sequence_enrollment_id=enrollment_row.id;
  insert into app.enrollment_control_transitions(sequence_enrollment_id,
    provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
    person_id,contact_method_id,kind,cause,control_generation,desired_target,
    request_hash,actor_kind,actor_member_id)
  values(enrollment_row.id,provider_row.id,campaign_row.id,campaign_row.role_id,
    campaign_row.company_id,enrollment_row.campaign_membership_id,enrollment_row.person_id,
    enrollment_row.contact_method_id,'resume',hold_row.cause,generation_value,'active',
    pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
      generation_value::text||':resume:'||hold_row.cause,'sha256'),'hex'),
    'member',p_actor_member_id) returning id into transition_id_value;
  update app.enrollment_holds set cleared_at=pg_catalog.transaction_timestamp(),
    cleared_by_member_id=p_actor_member_id where id=hold_row.id;
  perform private.append_enrollment_control_event(transition_id_value,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,
    correlation_id,before_json,after_json,occurred_at) values(
    'enrollment.resume_requested','sequence_enrollment',enrollment_row.id,'member',
    p_actor_member_id,p_correlation_id,pg_catalog.jsonb_build_object('status','paused'),
    pg_catalog.jsonb_build_object('transitionId',transition_id_value),
    pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','resume_requested',
    'enrollmentId',enrollment_row.id,'transitionId',transition_id_value);
end
$function$;

-- Capability truth is part of the command contract. The next-unsent-step
-- provider behavior is still unproven, so this protected door validates the
-- exact preconditions but never creates a successor or provider intent.
create function private.reassign_enrollment(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_enrollment_id uuid,
  p_target_inbox_id uuid,p_acknowledged boolean,p_correlation_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare enrollment_row app.sequence_enrollments%rowtype;
  campaign_row app.campaigns%rowtype; target_row app.sending_inboxes%rowtype;
  target_domain app.sending_domains%rowtype; policy_row app.sending_policy%rowtype;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id and actor.status='active'::app.member_status)
    or p_enrollment_id is null or p_target_inbox_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id;
  if enrollment_row.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if enrollment_row.status<>'paused' or not exists(select 1 from app.enrollment_holds
    where sequence_enrollment_id=enrollment_row.id and cause='mailbox_unusable'
      and cleared_at is null) or exists(select 1 from app.sequence_enrollments
    where reassigned_from_enrollment_id=enrollment_row.id) then
    return pg_catalog.jsonb_build_object('outcome','not_paused_unusable');
  end if;
  if p_acknowledged is not true then
    return pg_catalog.jsonb_build_object('outcome','acknowledgement_required');
  end if;
  select campaign.* into campaign_row from app.campaign_memberships membership
  join app.campaigns campaign on campaign.id=membership.campaign_id
  where membership.id=enrollment_row.campaign_membership_id;
  select * into target_row from app.sending_inboxes where id=p_target_inbox_id;
  if target_row.id is not null then
    select * into target_domain from app.sending_domains
    where id=target_row.sending_domain_id;
  end if;
  select * into policy_row from app.sending_policy where id;
  if target_row.id is null or target_row.id=enrollment_row.sending_inbox_id
    or target_row.retired_at is not null or target_domain.retired_at is not null
    or target_domain.role_id is distinct from campaign_row.role_id
    or target_domain.company_id is distinct from campaign_row.company_id
    or not target_row.warmup_enabled or target_row.warmup_status<>'ready'
    or target_row.health_status<>'healthy' or target_row.halted_at is not null
    or nullif(pg_catalog.btrim(target_row.first_name),'') is null
    or policy_row.id is not true
    or not private.inbox_warmup_is_ready(target_row.warmup_started_at,
      target_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())
    or not exists(select 1 from app.provider_campaigns provider
      join app.provider_connections connection
        on connection.id=provider.provider_connection_id
      where provider.campaign_id=campaign_row.id
        and provider.sending_inbox_id=target_row.id and provider.retired_at is null
        and provider.launch_state='live'
        and provider.desired_state='active' and provider.observed_state='active'
        and connection.provider='instantly' and connection.scope_type='global'
        and connection.scope_key='global' and connection.company_id is null
        and connection.status='connected' and connection.connected_at is not null
        and connection.last_health_check_at is not null
        and connection.last_error_code is null and connection.revoked_at is null) then
    return pg_catalog.jsonb_build_object('outcome','mailbox_not_releasable');
  end if;
  return pg_catalog.jsonb_build_object('outcome','capability_unavailable');
end
$function$;

create function private.resume_mailbox_sends(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_sending_inbox_id uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare inbox_row app.sending_inboxes%rowtype; provider_row app.provider_campaigns%rowtype;
  campaign_row app.campaigns%rowtype; transition_id_value uuid;
  campaign_id_value uuid; provider_id_value uuid;
  next_generation bigint; waiting_count integer; resume_transition_count integer := 0;
  enrollment_row record; lead_transition_id uuid; lead_generation bigint;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id and actor.status='active'::app.member_status)
    or p_sending_inbox_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select campaign.id into campaign_id_value from app.sending_inboxes inbox
  join app.sending_domains domain on domain.id=inbox.sending_domain_id
  join app.campaigns campaign on campaign.role_id=domain.role_id
  where inbox.id=p_sending_inbox_id order by campaign.created_at desc,campaign.id desc limit 1;
  if campaign_id_value is not null then
    select provider.id into provider_id_value from app.provider_campaigns provider
    where provider.campaign_id=campaign_id_value
      and provider.sending_inbox_id=p_sending_inbox_id and provider.retired_at is null
    order by provider.created_at desc,provider.id desc limit 1;
    select * into campaign_row from app.campaigns where id=campaign_id_value for update;
    if provider_id_value is not null then
      select * into provider_row from app.provider_campaigns where id=provider_id_value for update;
      if provider_row.retired_at is not null then provider_row:=null; end if;
    end if;
  end if;
  select * into inbox_row from app.sending_inboxes where id=p_sending_inbox_id for update;
  if inbox_row.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if inbox_row.halted_at is null or inbox_row.halt_reason not in ('bounce_rate','complaint_rate') then
    return pg_catalog.jsonb_build_object('outcome','not_halted');
  end if;
  select pg_catalog.count(*)::integer into waiting_count
  from app.enrollment_holds hold join app.sequence_enrollments enrollment
    on enrollment.id=hold.sequence_enrollment_id
  where enrollment.sending_inbox_id=inbox_row.id and hold.cause='mailbox_health'
    and hold.cleared_at is null;
  update app.enrollment_holds hold set cleared_at=pg_catalog.transaction_timestamp(),
    cleared_by_member_id=p_actor_member_id from app.sequence_enrollments enrollment
  where enrollment.id=hold.sequence_enrollment_id
    and enrollment.sending_inbox_id=inbox_row.id and hold.cause='mailbox_health'
    and hold.cleared_at is null;
  update app.sending_inboxes set halted_at=null,halt_reason=null,halt_rate=null,
    halt_window_sent_count=null,
    health_acknowledged_evidence_hash=inbox_row.halt_evidence_hash,
    halt_evidence_hash=null,halt_resumed_by_member_id=p_actor_member_id
  where id=inbox_row.id;
  if provider_row.id is not null and campaign_row.status='launched' then
    next_generation:=provider_row.desired_generation+1;
    update app.provider_campaigns set desired_generation=next_generation,
      desired_state='active',lock_version=lock_version+1,
      updated_at=pg_catalog.transaction_timestamp() where id=provider_row.id;
    insert into app.provider_campaign_transitions(provider_campaign_id,campaign_id,
      role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
      created_by_member_id) values(provider_row.id,provider_row.campaign_id,
      provider_row.role_id,provider_row.company_id,'resume_sends','activate','pending',
      next_generation,pg_catalog.encode(extensions.digest('resume_sends|'||
        next_generation::text||'|'||provider_row.id::text,'sha256'),'hex'),
      pg_catalog.jsonb_build_object('schemaVersion',1,'targetState','active',
        'sendingInboxId',inbox_row.id,'desiredGeneration',next_generation),
      p_actor_member_id) returning id into transition_id_value;

    -- Clearing the mailbox halt does not itself move a lead. Each otherwise
    -- eligible paused enrollment receives its own fenced Resume so only an
    -- exact provider readback can return it to active. Other hold causes remain
    -- and therefore receive no transition.
    for enrollment_row in
      select enrollment.*,membership.campaign_id
      from app.sequence_enrollments enrollment
      join app.campaign_memberships membership
        on membership.id=enrollment.campaign_membership_id
      where enrollment.sending_inbox_id=inbox_row.id
        and membership.campaign_id=campaign_row.id
        and enrollment.status='paused'
        and not exists(select 1 from app.enrollment_holds hold
          where hold.sequence_enrollment_id=enrollment.id and hold.cleared_at is null)
        and not exists(select 1 from app.enrollment_control_transitions control
          where control.sequence_enrollment_id=enrollment.id
            and control.state not in ('done','failed','superseded'))
      order by enrollment.created_at,enrollment.id
      for update of enrollment
    loop
      select coalesce(pg_catalog.max(control_generation),0)+1 into lead_generation
      from app.enrollment_control_transitions
      where sequence_enrollment_id=enrollment_row.id;
      insert into app.enrollment_control_transitions(sequence_enrollment_id,
        provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
        person_id,contact_method_id,kind,cause,control_generation,desired_target,
        request_hash,actor_kind,actor_member_id)
      values(enrollment_row.id,provider_row.id,campaign_row.id,campaign_row.role_id,
        campaign_row.company_id,enrollment_row.campaign_membership_id,
        enrollment_row.person_id,enrollment_row.contact_method_id,'resume',
        'mailbox_health',lead_generation,'active',
        pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
          lead_generation::text||':resume:mailbox_health','sha256'),'hex'),
        'member',p_actor_member_id) returning id into lead_transition_id;
      perform private.append_enrollment_control_event(lead_transition_id,p_correlation_id);
      resume_transition_count:=resume_transition_count+1;
    end loop;
  end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,
    correlation_id,before_json,after_json,occurred_at) values(
    'sending_inbox.resume_requested','sending_inbox',inbox_row.id,'member',
    p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('haltReason',inbox_row.halt_reason,
      'haltRate',inbox_row.halt_rate),
    pg_catalog.jsonb_build_object('waitingCandidates',waiting_count,
      'transitionId',transition_id_value,'resumeTransitions',resume_transition_count),
    pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','resume_requested',
    'sendingInboxId',inbox_row.id,'transitionId',transition_id_value,
    'waitingCandidateCount',waiting_count,'resumeTransitionCount',resume_transition_count);
end
$function$;

-- If Resume sends acknowledged a health window while the Role was paused, the
-- campaign-level Resume is the first safe point to append each lead Resume.
-- Preserve the shipped campaign command as the sole campaign mutation path and
-- add only the deferred per-enrollment intents after it succeeds.
alter function private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)
  rename to resume_campaign_pre_m13;
create function private.resume_campaign(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_campaign_id uuid,
  p_expected_lock_version bigint,p_expected_version_id uuid,p_review jsonb,
  p_correlation_id uuid)
returns table(outcome text,campaign_id uuid,campaign_status app.campaign_status,
  lock_version bigint,launched_version_id uuid,client_reviewed_version_id uuid)
language plpgsql volatile security definer set search_path='' as $function$
declare resumed record; provider_row app.provider_campaigns%rowtype;
  enrollment_row record; generation_value bigint; transition_id_value uuid;
begin
  select * into resumed from private.resume_campaign_pre_m13(p_actor_member_id,
    p_actor_auth_user_id,p_campaign_id,p_expected_lock_version,p_expected_version_id,
    p_review,p_correlation_id);
  if resumed.outcome='resumed' then
    for provider_row in select provider.* from app.provider_campaigns provider
      join app.sending_inboxes inbox on inbox.id=provider.sending_inbox_id
      where provider.campaign_id=p_campaign_id and provider.retired_at is null
        and inbox.halted_at is null and inbox.halt_resumed_by_member_id is not null
      order by provider.id for update of provider,inbox
    loop
      for enrollment_row in select enrollment.*,membership.person_id,
          membership.campaign_id
        from app.sequence_enrollments enrollment
        join app.campaign_memberships membership
          on membership.id=enrollment.campaign_membership_id
        where membership.campaign_id=p_campaign_id
          and enrollment.sending_inbox_id=provider_row.sending_inbox_id
          and enrollment.status='paused'
          and not exists(select 1 from app.enrollment_holds hold
            where hold.sequence_enrollment_id=enrollment.id and hold.cleared_at is null)
          and exists(select 1 from app.enrollment_control_transitions prior
            where prior.sequence_enrollment_id=enrollment.id
              and prior.kind='stop' and prior.cause='mailbox_health')
          and not exists(select 1 from app.enrollment_control_transitions pending
            where pending.sequence_enrollment_id=enrollment.id
              and pending.kind='resume' and pending.cause='mailbox_health'
              and pending.control_generation>(select pg_catalog.max(prior.control_generation)
                from app.enrollment_control_transitions prior
                where prior.sequence_enrollment_id=enrollment.id
                  and prior.kind='stop' and prior.cause='mailbox_health')
              and pending.state not in ('failed','superseded'))
        order by enrollment.created_at,enrollment.id for update of enrollment
      loop
        select coalesce(pg_catalog.max(control_generation),0)+1 into generation_value
        from app.enrollment_control_transitions
        where sequence_enrollment_id=enrollment_row.id;
        insert into app.enrollment_control_transitions(sequence_enrollment_id,
          provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
          person_id,contact_method_id,kind,cause,control_generation,desired_target,
          request_hash,actor_kind,actor_member_id)
        values(enrollment_row.id,provider_row.id,p_campaign_id,provider_row.role_id,
          provider_row.company_id,enrollment_row.campaign_membership_id,
          enrollment_row.person_id,enrollment_row.contact_method_id,'resume',
          'mailbox_health',generation_value,'active',pg_catalog.encode(extensions.digest(
            enrollment_row.id::text||':'||generation_value::text||
            ':resume:mailbox_health','sha256'),'hex'),'member',p_actor_member_id)
        returning id into transition_id_value;
        perform private.append_enrollment_control_event(transition_id_value,p_correlation_id);
      end loop;
    end loop;
  end if;
  return query select resumed.outcome,resumed.campaign_id,resumed.campaign_status,
    resumed.lock_version,resumed.launched_version_id,resumed.client_reviewed_version_id;
end
$function$;

-- M13 is the sole widening point for the Settings connection projection. Keep
-- connection probe ownership intact and add only webhook truth and the global
-- unmatched-reply count promised by the architecture.
drop function private.load_sending_connection_summary(uuid,uuid,text);
create function private.load_sending_connection_summary(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_provider text
)
returns table(status text,last_health_check_at timestamptz,last_error_code text,
  mailboxes_not_started integer,mailboxes_warming integer,mailboxes_ready integer,
  mailboxes_paused integer,mailboxes_failed integer,webhook_state text,
  global_unmatched_reply_count integer)
language sql stable security definer set search_path = '' as $function$
  select coalesce(connection.status::text,'pending'),connection.last_health_check_at,
    connection.last_error_code,counted.not_started,counted.warming,counted.ready,
    counted.paused,counted.failed,
    case
      when connection.config_json -> 'webhook' is null then 'missing'
      when connection.config_json #>> '{webhook,lifecycle}' = 'disabled' then 'disabled'
      when connection.config_json #>> '{webhook,lifecycle}' <> 'active' then 'unknown'
      when connection.config_json #>> '{webhook,health,lagging}' = 'true' then 'lagging'
      when connection.config_json #>> '{webhook,health,lagging}' = 'false' then 'healthy'
      else 'unknown'
    end,
    (select pg_catalog.count(*)::integer from app.replies reply
      where reply.match_status='unmatched')
  from (values ('instantly'::text)) tracked(provider)
  left join app.provider_connections connection on connection.provider=tracked.provider
    and connection.scope_type='global' and connection.scope_key='global'
  cross join lateral(select
    pg_catalog.count(*) filter(where inbox.warmup_status='not_started')::integer not_started,
    pg_catalog.count(*) filter(where inbox.warmup_status='warming')::integer warming,
    pg_catalog.count(*) filter(where inbox.warmup_status='ready')::integer ready,
    pg_catalog.count(*) filter(where inbox.warmup_status='paused')::integer paused,
    pg_catalog.count(*) filter(where inbox.warmup_status='failed')::integer failed
    from app.sending_inboxes inbox where inbox.retired_at is null) counted
  where tracked.provider=p_provider and exists(select 1 from app.members actor
    where actor.id=p_actor_member_id and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status)
$function$;

-- Role mailbox observability uses calendar days, not the last seven rows. A
-- missing day or null denominator makes the window unknown. Complaints remain
-- explicitly unavailable until a reviewed provider signal exists.
create function private.load_mailbox_sending_block(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_now timestamptz default pg_catalog.transaction_timestamp()
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare result_value jsonb; policy_row app.sending_policy%rowtype;
begin
  if p_role_id is null or p_now is null or not exists(select 1 from app.members actor
    where actor.id=p_actor_member_id and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  if not exists(select 1 from app.roles role where role.id=p_role_id) then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  select * into policy_row from app.sending_policy order by effective_at desc,id desc limit 1;
  select pg_catalog.jsonb_build_object('outcome','loaded','roleId',p_role_id,
    'generatedAt',p_now,'mailboxes',coalesce(pg_catalog.jsonb_agg(projected.value
      order by projected.email) filter(where projected.value is not null),'[]'::jsonb))
  into result_value
  from app.sending_domains domain
  left join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
    and inbox.retired_at is null
  left join lateral (
    select inbox.email::text email,pg_catalog.jsonb_build_object(
      'sendingInboxId',inbox.id,'email',inbox.email::text,
      'today',case when today.id is null or today.released_count is null
          or today.sent_count is null or today.carried_over_count is null
        then pg_catalog.jsonb_build_object('kind','unknown')
        else pg_catalog.jsonb_build_object('kind','measured','policyDay',today.policy_day,
          'allowance',today.total_allowance,'rampDay',today.ramp_day,
          'released',today.released_count,'sent',today.sent_count,
          'carriedOver',today.carried_over_count,'over',today.over_allowance) end,
      'sevenDay',case when seven.days=7 and seven.complete_days=7
        then pg_catalog.jsonb_build_object('kind','measured','sent',seven.sent,
          'bounced',seven.bounced,'bounceRate',case when seven.sent=0 then 0
            else seven.bounced::numeric/seven.sent end)
        else pg_catalog.jsonb_build_object('kind','unknown') end,
      'allTime',case when lifetime.days>0 and lifetime.days=lifetime.complete_days
        then pg_catalog.jsonb_build_object('kind','measured','sent',lifetime.sent,
          'bounced',lifetime.bounced,'bounceRate',case when lifetime.sent=0 then 0
            else lifetime.bounced::numeric/lifetime.sent end)
        else pg_catalog.jsonb_build_object('kind','unknown') end,
      'complaints',pg_catalog.jsonb_build_object('kind','unavailable',
        'reason','capability_unavailable'),
      'halt',case when inbox.halted_at is null then pg_catalog.jsonb_build_object('kind','none')
        else pg_catalog.jsonb_build_object('kind','halted','reason',inbox.halt_reason,
          'rate',inbox.halt_rate,'windowSent',inbox.halt_window_sent_count,
          'haltedAt',inbox.halted_at) end,
      'waitingCandidateCount',(select pg_catalog.count(*)::integer
        from app.enrollment_holds hold join app.sequence_enrollments enrollment
          on enrollment.id=hold.sequence_enrollment_id
        where enrollment.sending_inbox_id=inbox.id and hold.cause='mailbox_health'
          and hold.cleared_at is null),
      'bounceRateThreshold',policy_row.bounce_rate_halt,
      'minimumWindowSends',policy_row.rate_minimum_sends) value
    from lateral(select ledger.* from app.mailbox_send_ledger ledger
      where ledger.sending_inbox_id=inbox.id and ledger.policy_day=
        (p_now at time zone policy_row.send_time_zone)::date) today
    right join lateral(select pg_catalog.count(*)::integer days,
        pg_catalog.count(*) filter(where ledger.sent_count is not null
          and ledger.bounced_count is not null)::integer complete_days,
        coalesce(pg_catalog.sum(ledger.sent_count),0)::integer sent,
        coalesce(pg_catalog.sum(ledger.bounced_count),0)::integer bounced
      from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=inbox.id
        and ledger.policy_day between
          (p_now at time zone policy_row.send_time_zone)::date-6
          and (p_now at time zone policy_row.send_time_zone)::date) seven on true
    cross join lateral(select pg_catalog.count(*)::integer days,
        pg_catalog.count(*) filter(where ledger.sent_count is not null
          and ledger.bounced_count is not null)::integer complete_days,
        coalesce(pg_catalog.sum(ledger.sent_count),0)::integer sent,
        coalesce(pg_catalog.sum(ledger.bounced_count),0)::integer bounced
      from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=inbox.id) lifetime
    where inbox.id is not null
  ) projected on true
  where domain.role_id=p_role_id and domain.retired_at is null;
  return coalesce(result_value,pg_catalog.jsonb_build_object('outcome','loaded',
    'roleId',p_role_id,'generatedAt',p_now,'mailboxes','[]'::jsonb));
end
$function$;

revoke all privileges on function
  private.load_member_sending_facets(uuid,uuid,uuid,uuid[]),
  private.load_role_contact_counts(uuid,uuid,uuid),
  private.stop_enrollment(uuid,uuid,uuid,uuid,uuid),
  private.resume_enrollment(uuid,uuid,uuid,uuid,uuid),
  private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid),
  private.resume_mailbox_sends(uuid,uuid,uuid,uuid),
  private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid),
  private.resume_campaign_pre_m13(uuid,uuid,uuid,bigint,uuid,jsonb,uuid),
  private.enrollment_resume_is_eligible(uuid),
  private.enrollment_resume_is_eligible_pre_m13(uuid),
  private.record_enrollment_control_readback(uuid,uuid,bigint,jsonb,text),
  private.record_enrollment_control_readback_pre_m13(uuid,uuid,bigint,jsonb,text),
  private.record_enrollment_control_failure(uuid,uuid,text,boolean),
  private.record_enrollment_control_failure_pre_m13(uuid,uuid,text,boolean),
  private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer),
  private.claim_enrollment_control_request_pre_m13(uuid,text,uuid,uuid,integer),
  private.mark_enrollment_control_request_dispatched(uuid,uuid),
  private.mark_enrollment_control_request_dispatched_pre_m13(uuid,uuid),
  private.release_enrollment_control_request(uuid,uuid),
  private.release_enrollment_control_request_pre_m13(uuid,uuid),
  private.load_sending_connection_summary(uuid,uuid,text),
  private.load_mailbox_sending_block(uuid,uuid,uuid,timestamptz),
  private.evaluate_mailbox_health(uuid,timestamptz),
  private.list_mailboxes_for_health_evaluation(integer),
  private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamptz),
  private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb),
  private.enqueue_mailbox_health_halt_event(),
  private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz),
  private.recheck_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint),
  private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function
  private.load_member_sending_facets(uuid,uuid,uuid,uuid[]),
  private.load_role_contact_counts(uuid,uuid,uuid),
  private.stop_enrollment(uuid,uuid,uuid,uuid,uuid),
  private.resume_enrollment(uuid,uuid,uuid,uuid,uuid),
  private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid),
  private.resume_mailbox_sends(uuid,uuid,uuid,uuid),
  private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid),
  private.load_sending_connection_summary(uuid,uuid,text),
  private.load_mailbox_sending_block(uuid,uuid,uuid,timestamptz)
to provena_web;
grant execute on function private.evaluate_mailbox_health(uuid,timestamptz)
to provena_worker;
grant execute on function private.list_mailboxes_for_health_evaluation(integer)
to provena_worker;
grant execute on function
  private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamptz),
  private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)
to provena_worker;
grant execute on function
  private.record_enrollment_control_readback(uuid,uuid,bigint,jsonb,text),
  private.record_enrollment_control_failure(uuid,uuid,text,boolean),
  private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer),
  private.mark_enrollment_control_request_dispatched(uuid,uuid),
  private.release_enrollment_control_request(uuid,uuid)
to provena_worker;

-- M13 raises the web deployment floor through the checked WEB_MIN constant.
-- The database compatibility floor records the oldest still-supported runtime,
-- so it deliberately stays at M9's 022000 value; M12's worker floor is tracked
-- independently by WORKER_MIN and must not leak into this global row.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908065000','20260908022000',null);

reset search_path;
reset role;
commit;
