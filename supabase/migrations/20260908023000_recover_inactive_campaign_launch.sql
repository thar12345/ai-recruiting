-- SND-06: durable inactive provider-campaign preparation. This migration never
-- adds leads and never activates a campaign; SND-07 owns activation.

set local role provena_migrator;

alter table app.provider_campaign_control_requests
  add column settled_owner_token uuid,
  add column settled_owner_generation bigint,
  add column settled_effect_token uuid,
  add column settled_effect_generation bigint,
  add column settled_acquired_at timestamptz,
  add column settled_expires_at timestamptz,
  add constraint provider_campaign_control_receipt_check check ((
    (settled_owner_token is null and settled_owner_generation is null
      and settled_effect_token is null and settled_effect_generation is null
      and settled_acquired_at is null and settled_expires_at is null)
    or (settled_owner_token is not null and settled_owner_generation >= 1
      and settled_effect_token is not null and settled_effect_generation >= 1
      and settled_acquired_at is not null and settled_expires_at > settled_acquired_at)
  ) is true);

create table app.provider_campaign_control_settlement_receipts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  request_id uuid not null references app.provider_campaign_control_requests(id) on delete restrict,
  owner_token uuid not null,
  owner_generation bigint not null,
  effect_token uuid not null,
  effect_generation bigint not null,
  acquired_at timestamptz not null,
  expires_at timestamptz not null,
  resolution text not null,
  projection text not null,
  external_id text,
  reason text not null,
  settled_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint provider_campaign_control_settlement_receipts_pkey primary key (id),
  constraint provider_campaign_control_settlement_receipts_fence_key unique (
    request_id, owner_token, owner_generation, effect_token, effect_generation
  ),
  constraint provider_campaign_control_settlement_receipts_generation_check check (
    owner_generation >= 1 and effect_generation >= 1
  ),
  constraint provider_campaign_control_settlement_receipts_lease_check check (
    expires_at > acquired_at
  ),
  constraint provider_campaign_control_settlement_receipts_resolution_check check (
    resolution in (
      'confirmed', 'absent', 'rejected_retryable', 'rejected_permanently',
      'ambiguous', 'not_dispatched'
    )
  ),
  constraint provider_campaign_control_settlement_receipts_projection_check check (
    projection in ('current', 'evidence_only')
  ),
  constraint provider_campaign_control_settlement_receipts_reason_check check (
    reason in (
      'readback', 'definite_rejection', 'provider_unknown',
      'readback_unknown', 'readback_mismatch', 'not_dispatched'
    )
  ),
  constraint provider_campaign_control_settlement_receipts_external_check check (
    external_id is null
    or (pg_catalog.btrim(external_id) <> '' and pg_catalog.length(external_id) <= 200)
  ),
  constraint provider_campaign_control_settlement_receipts_shape_check check ((
    (resolution = 'confirmed' and reason = 'readback'
      and projection in ('current', 'evidence_only')
      and external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
    or (resolution = 'absent' and reason = 'readback'
      and projection = 'evidence_only' and external_id is null)
    or (resolution in ('rejected_retryable', 'rejected_permanently')
      and reason = 'definite_rejection' and projection = 'evidence_only'
      and external_id is null)
    or (resolution = 'not_dispatched' and reason = 'not_dispatched'
      and projection = 'evidence_only' and external_id is null)
    or (resolution = 'ambiguous' and projection = 'evidence_only' and (
      (reason = 'provider_unknown' and external_id is null)
      or (reason in ('readback_unknown', 'readback_mismatch') and (
        external_id is null
        or external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      ))
    ))
  ) is true)
);

comment on table app.provider_campaign_control_settlement_receipts is
  'Append-only exact-fence receipts. A launch control may return to queued after retryable or ambiguous evidence, so recovery cannot depend on the mutable queue row retaining its last settlement.';

create function private.guard_provider_campaign_control_settlement_receipt()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  raise exception using errcode = '23514',
    message = 'Provider campaign control settlement receipts are append-only.';
end
$function$;

create trigger provider_campaign_control_settlement_receipts_immutable
  before update or delete on app.provider_campaign_control_settlement_receipts
  for each row execute function private.guard_provider_campaign_control_settlement_receipt();

alter table app.provider_campaign_control_settlement_receipts enable row level security;
revoke all privileges on table app.provider_campaign_control_settlement_receipts
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.provider_campaign_control_settlement_receipts to provena_backup;
create policy provider_campaign_control_settlement_receipts_backup_select
  on app.provider_campaign_control_settlement_receipts
  as permissive for select to provena_backup using (true);
revoke all privileges on function private.guard_provider_campaign_control_settlement_receipt()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

alter table app.provider_campaign_serializations
  add column prepared_request_hash text,
  add column pinned_source_json jsonb,
  add constraint provider_campaign_serializations_prepared_hash_check check (
    prepared_request_hash is null
    or prepared_request_hash ~ '^[a-f0-9]{64}$'
  ),
  add constraint provider_campaign_serializations_source_check check (
    pinned_source_json is null
    or pg_catalog.jsonb_typeof(pinned_source_json) = 'object'
  );

create or replace function private.guard_provider_campaign_serialization()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Provider campaign serializations are append-only.';
  end if;
  if new.id is distinct from old.id
    or new.provider_campaign_id is distinct from old.provider_campaign_id
    or new.campaign_id is distinct from old.campaign_id
    or new.transition_id is distinct from old.transition_id
    or new.source_version_id is distinct from old.source_version_id
    or new.payload_hash is distinct from old.payload_hash
    or new.prepared_request_hash is distinct from old.prepared_request_hash
    or new.pinned_source_json is distinct from old.pinned_source_json
    or new.step_mapping_json is distinct from old.step_mapping_json
    or new.desired_generation is distinct from old.desired_generation
    or new.requested_at is distinct from old.requested_at
    or (old.acknowledged_at is not null
      and new.acknowledged_at is distinct from old.acknowledged_at) then
    raise exception using errcode = '23514',
      message = 'Provider campaign serialization is immutable once acknowledged.';
  end if;
  return new;
end
$function$;

create unique index provider_campaign_serializations_transition_key
  on app.provider_campaign_serializations (transition_id);
create unique index provider_campaign_serializations_transition_scope_key
  on app.provider_campaign_serializations (transition_id, provider_campaign_id);

create function private.enqueue_sending_launch_event()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare event_id uuid := pg_catalog.gen_random_uuid(); correlation_value uuid := pg_catalog.gen_random_uuid();
begin
  if new.kind not in ('launch', 'join') or new.step <> 'create' then return new; end if;
  if new.outbox_event_id is not null then return new; end if;
  insert into app.outbox_events(
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    event_id, 'provider_campaign_transition', new.id,
    'provena/provider-campaign.launch.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outboxEventId', event_id, 'recordId', new.id,
      'companyId', new.company_id, 'roleId', new.role_id, 'candidacyId', null,
      'causationId', null, 'correlationId', correlation_value),
    1, 'provider-campaign.launch.requested.v1:' || new.id::text,
    correlation_value
  );
  update app.provider_campaign_transitions set outbox_event_id = event_id where id = new.id;
  return new;
end
$function$;

create trigger provider_campaign_launch_outbox
  after insert on app.provider_campaign_transitions
  for each row execute function private.enqueue_sending_launch_event();

-- Existing pending SND-05 launch rows become visible now that the consumer is
-- registered. The trigger makes this replay safe by transition identity.
do $backfill$
declare row_value app.provider_campaign_transitions%rowtype; event_id uuid; correlation_value uuid;
begin
  for row_value in
    select * from app.provider_campaign_transitions
    where kind in ('launch', 'join') and step = 'create' and outbox_event_id is null
    order by created_at, id
  loop
    event_id := pg_catalog.gen_random_uuid(); correlation_value := pg_catalog.gen_random_uuid();
    insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
      payload_schema_version,idempotency_key,correlation_id)
    values(event_id,'provider_campaign_transition',row_value.id,
      'provena/provider-campaign.launch.requested.v1',pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outboxEventId',event_id,'recordId',row_value.id,
        'companyId',row_value.company_id,'roleId',row_value.role_id,'candidacyId',null,
        'causationId',null,'correlationId',correlation_value),1,
      'provider-campaign.launch.requested.v1:'||row_value.id::text,correlation_value);
    update app.provider_campaign_transitions set outbox_event_id=event_id where id=row_value.id;
  end loop;
end
$backfill$;

-- Discover later-ready mailboxes. The live unique index is the replay fence;
-- cold, retired, halted, unconnected and fourth mailboxes remain untouched.
create function private.queue_ready_provider_campaign_joins(p_limit integer)
returns table (created integer, waiting integer)
language plpgsql volatile security definer set search_path = '' as $function$
declare candidate record; created_count integer := 0; waiting_count integer := 0;
  provider_id uuid; version_id uuid; policy_row app.sending_policy%rowtype;
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception using errcode = '22023', message = 'Ready-mailbox join limit is invalid.';
  end if;
  select * into policy_row from app.sending_policy where id;
  select pg_catalog.count(*)::integer into waiting_count
  from app.campaigns c join app.roles r on r.id=c.role_id
  join app.companies co on co.id=c.company_id
  join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
  join app.sending_inboxes i on i.sending_domain_id=d.id
  where c.status='launched' and r.status<>'archived' and co.status='active'
    and i.retired_at is null and i.halted_at is null and i.warmup_enabled
    and i.warmup_status not in ('paused','failed','retired')
    and i.provider_connection_id is not null
    and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())
    and not exists(select 1 from app.provider_campaigns p where p.campaign_id=c.id and p.sending_inbox_id=i.id and p.retired_at is null);
  for candidate in
    select c.id campaign_id,c.role_id,c.company_id,c.launched_version_id,
      i.id inbox_id,i.email::text mailbox_address,i.provider_connection_id
    from app.campaigns c join app.roles r on r.id=c.role_id
    join app.companies co on co.id=c.company_id
    join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
    join app.sending_inboxes i on i.sending_domain_id=d.id
    where c.status='launched' and r.status<>'archived' and co.status='active'
      and i.retired_at is null and i.halted_at is null and i.warmup_enabled
      and i.warmup_status not in ('paused','failed','retired')
      and i.provider_connection_id is not null
      and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())
      and not exists(select 1 from app.provider_campaigns p where p.campaign_id=c.id and p.sending_inbox_id=i.id and p.retired_at is null)
    order by i.safe_to_send_at nulls last,i.id limit p_limit for update of i skip locked
  loop
    version_id := candidate.launched_version_id;
    if version_id is null then continue; end if;
    insert into app.provider_campaigns(campaign_id,role_id,company_id,sending_inbox_id,
      provider_connection_id,launch_state,desired_state,desired_generation)
    values(candidate.campaign_id,candidate.role_id,candidate.company_id,candidate.inbox_id,
      candidate.provider_connection_id,'queued','inactive',1)
    on conflict (campaign_id,sending_inbox_id) where retired_at is null do nothing
    returning id into provider_id;
    if provider_id is null then continue; end if;
    insert into app.provider_campaign_transitions(provider_campaign_id,campaign_id,role_id,
      company_id,kind,step,state,desired_generation,request_hash,inputs_json)
    values(provider_id,candidate.campaign_id,candidate.role_id,candidate.company_id,
      'join','create','pending',1,
      pg_catalog.encode(extensions.digest('join|1|'||provider_id::text||'|'||version_id::text||'|'||candidate.inbox_id::text||'|'||candidate.mailbox_address,'sha256'),'hex'),
      pg_catalog.jsonb_build_object('schemaVersion',1,'targetState','active',
        'campaignVersionId',version_id,'sendingInboxId',candidate.inbox_id,
        'mailboxAddress',candidate.mailbox_address,'desiredGeneration',1));
    created_count := created_count + 1;
  end loop;
  return query select created_count, greatest(waiting_count-created_count,0);
end
$function$;

create function private.load_sending_launch_event(p_transition_id uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare t app.provider_campaign_transitions%rowtype; p app.provider_campaigns%rowtype;
  o app.outbox_events%rowtype;
  s app.provider_campaign_serializations%rowtype;
  c app.campaigns%rowtype; r app.roles%rowtype; co app.companies%rowtype;
  i app.sending_inboxes%rowtype; policy_row app.sending_policy%rowtype;
  ordinal_value bigint; enqueue_result record; mapping_external text; steps jsonb;
  day_value date; from_value text; to_value text; source_value jsonb;
begin
  if p_transition_id is null or p_correlation_id is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into t from app.provider_campaign_transitions where id=p_transition_id for update;
  if t.id is null or t.kind not in ('launch','join') or t.outbox_event_id is null then return pg_catalog.jsonb_build_object('outcome','missing'); end if;
  select * into o from app.outbox_events where id=t.outbox_event_id;
  if o.id is null or o.event_type<>'provena/provider-campaign.launch.requested.v1'
    or o.correlation_id is distinct from p_correlation_id
    or o.payload_json->>'recordId' is distinct from t.id::text
    or o.payload_json->>'correlationId' is distinct from p_correlation_id::text
    then return pg_catalog.jsonb_build_object('outcome','missing'); end if;
  if t.state='done' then return pg_catalog.jsonb_build_object('outcome','prepared'); end if;
  if t.state in ('failed','superseded') then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason','lifecycle_unavailable');
  end if;
  select * into p from app.provider_campaigns where id=t.provider_campaign_id for no key update;
  select * into s from app.provider_campaign_serializations where transition_id=t.id;
  select * into c from app.campaigns where id=t.campaign_id;
  select * into r from app.roles where id=t.role_id;
  select * into co from app.companies where id=t.company_id;
  select * into i from app.sending_inboxes where id=p.sending_inbox_id;
  select * into policy_row from app.sending_policy where id;
  if p.retired_at is not null or c.status<>'launched' or r.status='archived' or co.status<>'active'
    or i.retired_at is not null or i.halted_at is not null then return pg_catalog.jsonb_build_object('outcome','blocked','reason','lifecycle_unavailable'); end if;
  if p.provider_mapping_id is null and (not i.warmup_enabled or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp()))
    then return pg_catalog.jsonb_build_object('outcome','blocked','reason','held'); end if;
  select external_id into mapping_external from app.provider_object_mappings where id=p.provider_mapping_id;
  select control_ordinal into ordinal_value from app.provider_campaign_control_requests
    where id=t.outbox_event_id and provider_campaign_id=p.id
      and subject_kind='provider_campaign_transition' and subject_id=t.id
      and operation='create' and request_hash=t.request_hash
      and desired_generation=t.desired_generation;
  if ordinal_value is null then
    select * into enqueue_result from private.enqueue_provider_campaign_control(
      t.outbox_event_id,p.id,'provider_campaign_transition',t.id,'create',t.request_hash,t.desired_generation);
    if enqueue_result.outcome not in ('enqueued','replayed') then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
    ordinal_value := enqueue_result.control_ordinal;
  end if;
  if s.id is not null then
    if s.pinned_source_json is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
    source_value := s.pinned_source_json;
  else
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',step_row.id,'position',step_row.position,
      'dayOffset',step_row.day_offset,'subject',step_row.subject_template,'body',step_row.body_template) order by step_row.position)
      into steps from app.campaign_steps step_row where step_row.campaign_version_id=(t.inputs_json->>'campaignVersionId')::uuid;
    day_value := (pg_catalog.clock_timestamp() at time zone policy_row.send_time_zone)::date;
    from_value := pg_catalog.lpad((policy_row.window_start_minute/60)::text,2,'0')||':'||pg_catalog.lpad((policy_row.window_start_minute%60)::text,2,'0');
    to_value := pg_catalog.lpad((policy_row.window_end_minute/60)::text,2,'0')||':'||pg_catalog.lpad((policy_row.window_end_minute%60)::text,2,'0');
    source_value := pg_catalog.jsonb_build_object('mailboxEmail',i.email::text,'day',pg_catalog.jsonb_build_object(
      'policyDay',day_value,'timezone',policy_row.send_time_zone,'from',from_value,'to',to_value,
      'totalDailyLimit',policy_row.inbox_daily_send_cap),'copy',pg_catalog.jsonb_build_object(
      'versionId',(t.inputs_json->>'campaignVersionId')::uuid,'steps',coalesce(steps,'[]'::jsonb),
      'sender',pg_catalog.jsonb_build_object('inboxId',i.id,'firstName',i.first_name,
        'lastName',i.last_name,'title',i.title,'companyName',co.name),'roleTitle',r.title));
  end if;
  return pg_catalog.jsonb_build_object('outcome','loaded','intent',pg_catalog.jsonb_build_object(
    'requestId',t.outbox_event_id,'providerCampaignId',p.id,'campaignId',p.campaign_id,
    'roleId',p.role_id,'companyId',p.company_id,'sendingInboxId',p.sending_inbox_id,
    'providerConnectionId',p.provider_connection_id,'controlOrdinal',ordinal_value,
    'desiredGeneration',t.desired_generation,'subject',pg_catalog.jsonb_build_object(
      'kind','provider_campaign_transition','id',t.id,'transitionKind',t.kind),
    'operation','create','requestHash',t.request_hash),
    'source',source_value,
    'externalId',mapping_external);
end
$function$;

create function private.record_sending_launch_serialization(
  p_transition_id uuid,p_payload_hash text,p_prepared_request_hash text,
  p_pinned_source jsonb,p_step_mapping jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare t app.provider_campaign_transitions%rowtype; existing app.provider_campaign_serializations%rowtype;
begin
  if p_transition_id is null or p_payload_hash !~ '^[a-f0-9]{64}$'
    or p_prepared_request_hash !~ '^[a-f0-9]{64}$'
    or pg_catalog.jsonb_typeof(p_pinned_source)<>'object'
    or pg_catalog.jsonb_typeof(p_step_mapping)<>'array'
    then raise exception using errcode='22023',message='Launch serialization input is invalid.'; end if;
  select * into t from app.provider_campaign_transitions where id=p_transition_id for update;
  if t.id is null then return pg_catalog.jsonb_build_object('outcome','blocked','reason','missing'); end if;
  select * into existing from app.provider_campaign_serializations where transition_id=t.id;
  if existing.id is not null then
    if existing.payload_hash is distinct from p_payload_hash
      or existing.prepared_request_hash is distinct from p_prepared_request_hash
      or existing.pinned_source_json is distinct from p_pinned_source
      or existing.step_mapping_json is distinct from p_step_mapping
      then return pg_catalog.jsonb_build_object('outcome','blocked','reason','fingerprint_conflict'); end if;
  else
    insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,transition_id,
      source_version_id,payload_hash,prepared_request_hash,pinned_source_json,step_mapping_json,desired_generation)
    values(t.provider_campaign_id,t.campaign_id,t.id,(t.inputs_json->>'campaignVersionId')::uuid,
      p_payload_hash,p_prepared_request_hash,p_pinned_source,p_step_mapping,t.desired_generation);
  end if;
  update app.provider_campaign_transitions set state='running' where id=t.id and state in ('pending','ambiguous');
  update app.provider_campaigns set launch_state='creating',updated_at=pg_catalog.transaction_timestamp()
    where id=t.provider_campaign_id and provider_mapping_id is null;
  return pg_catalog.jsonb_build_object('outcome','recorded','payloadSha256',p_payload_hash,
    'preparedRequestHash',p_prepared_request_hash);
end
$function$;

create function private.recheck_sending_launch_control(p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare q app.provider_campaign_control_requests%rowtype; p app.provider_campaigns%rowtype;
  t app.provider_campaign_transitions%rowtype; c app.campaigns%rowtype;
  r app.roles%rowtype; co app.companies%rowtype; d app.sending_domains%rowtype;
  i app.sending_inboxes%rowtype; pc app.provider_connections%rowtype;
  policy_row app.sending_policy%rowtype;
  now_at timestamptz:=pg_catalog.clock_timestamp(); correlation_value uuid;
begin
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  select * into t from app.provider_campaign_transitions where id=q.subject_id;
  if q.id is null then return pg_catalog.jsonb_build_object('outcome','blocked','reason','missing'); end if;
  select * into c from app.campaigns where id=t.campaign_id for key share;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id for update;
  select * into t from app.provider_campaign_transitions where id=q.subject_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  select * into r from app.roles where id=t.role_id for key share;
  select * into co from app.companies where id=t.company_id for key share;
  select * into i from app.sending_inboxes where id=p.sending_inbox_id for key share;
  select * into d from app.sending_domains where id=i.sending_domain_id for key share;
  select * into pc from app.provider_connections where id=p.provider_connection_id for update;
  select * into policy_row from app.sending_policy where id for key share;
  select correlation_id into correlation_value from app.outbox_events where id=t.outbox_event_id;
  if q.state<>'claimed' or q.claim_token is distinct from p_owner_token or q.claim_generation<>p_owner_generation
    or p.owner_claim_token is distinct from p_owner_token or p.owner_claim_generation<>p_owner_generation
    or q.lease_expires_at<=now_at or t.desired_generation<>p.desired_generation then return pg_catalog.jsonb_build_object('outcome','blocked','reason','stale'); end if;
  if t.state<>'running' or t.kind not in ('launch','join') or t.step<>'create'
    or q.provider_campaign_id<>p.id or q.subject_kind<>'provider_campaign_transition'
    or q.subject_id<>t.id or q.operation<>'create' or q.request_hash<>t.request_hash
    or q.desired_generation<>t.desired_generation
    or p.campaign_id<>t.campaign_id or p.role_id<>t.role_id or p.company_id<>t.company_id
    or p.provider_connection_id is null or i.provider_connection_id is null
    or p.provider_connection_id<>i.provider_connection_id
    or p.desired_state<>'inactive' or p.retired_at is not null
    or c.id is null or c.status<>'launched' or c.role_id<>t.role_id or c.company_id<>t.company_id
    or c.launched_version_id is distinct from (t.inputs_json->>'campaignVersionId')::uuid
    or r.id is null or r.status<>'active' or r.company_id<>t.company_id
    or co.id is null or co.status<>'active'
    or i.id is null or i.retired_at is not null or i.halted_at is not null
    or d.id is null or d.retired_at is not null or d.status not in ('warming','ready')
    or d.role_id<>t.role_id or d.company_id<>t.company_id
    or d.provider_connection_id is null or d.provider_connection_id<>p.provider_connection_id
    or pc.id is null or pc.provider<>'instantly' or pc.scope_type<>'global'
    or pc.scope_key<>'global' or pc.company_id is not null or pc.status<>'connected'
    or pc.connected_at is null or pc.last_health_check_at is null
    or pc.last_error_code is not null or pc.revoked_at is not null
    then return pg_catalog.jsonb_build_object('outcome','blocked','reason','lifecycle_unavailable'); end if;
  if policy_row.id is null or not i.warmup_enabled
    or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)
    then return pg_catalog.jsonb_build_object('outcome','blocked','reason','held'); end if;
  return pg_catalog.jsonb_build_object('outcome','ready','intent',private.load_sending_launch_event(t.id,correlation_value)->'intent',
    'fence',pg_catalog.jsonb_build_object('ownerToken',p_owner_token,'ownerGeneration',p_owner_generation,
      'effectToken',p_effect_token,'effectGeneration',p_effect_generation,
      'acquiredAt',pg_catalog.floor(extract(epoch from q.updated_at)*1000)::bigint,
      'expiresAt',pg_catalog.floor(extract(epoch from q.lease_expires_at)*1000)::bigint),
    'checkedAt',pg_catalog.floor(extract(epoch from now_at)*1000)::bigint,
    'validUntil',pg_catalog.floor(extract(epoch from q.lease_expires_at)*1000)::bigint,
    'headOrdinal',q.control_ordinal,'desiredGeneration',q.desired_generation,
    'predecessorUnresolved',false,'dayControl',null,'configurationWindow',null);
end
$function$;

create function private.settle_sending_launch_control(
  p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,
  p_effect_token uuid,p_effect_generation bigint,p_resolution text,p_reason text,p_external_id text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare q app.provider_campaign_control_requests%rowtype; p app.provider_campaigns%rowtype;
  result_row record; effect_key text; released boolean;
begin
  if p_request_id is null or p_owner_token is null or p_owner_generation is null
    or p_owner_generation < 1 or p_effect_token is null or p_effect_generation is null
    or p_effect_generation < 1 or p_resolution is null or p_reason is null
    or not coalesce((
      (p_resolution = 'confirmed' and p_reason = 'readback'
        and p_external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
      or (p_resolution = 'absent' and p_reason = 'readback' and p_external_id is null)
      or (p_resolution in ('rejected_retryable', 'rejected_permanently')
        and p_reason = 'definite_rejection' and p_external_id is null)
      or (p_resolution = 'not_dispatched' and p_reason = 'not_dispatched'
        and p_external_id is null)
      or (p_resolution = 'ambiguous' and (
        (p_reason = 'provider_unknown' and p_external_id is null)
        or (p_reason in ('readback_unknown', 'readback_mismatch') and (
          p_external_id is null
          or p_external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        ))
      ))
    ), false) then
    raise exception using errcode = '22023',
      message = 'Sending launch settlement input is invalid.';
  end if;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id for no key update;
  if q.id is null or q.state<>'claimed' or q.claim_token is distinct from p_owner_token
    or q.claim_generation<>p_owner_generation or p.owner_claim_token is distinct from p_owner_token
    or p.owner_claim_generation<>p_owner_generation then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  effect_key := 'v1|instantly_campaign_create|'||q.subject_id::text;
  if p_resolution in ('rejected_retryable','not_dispatched') then
    select private.release_provider_effect_fenced('provider_effect:instantly',effect_key,p_effect_token,p_effect_generation) into released;
    if not released then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
    insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,
      owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,
      projection,external_id,reason)
    values(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
      q.updated_at,q.lease_expires_at,p_resolution,'evidence_only',p_external_id,p_reason);
    update app.provider_campaign_control_requests set state='queued',claim_token=null,claim_generation=null,
      lease_expires_at=null,updated_at=pg_catalog.transaction_timestamp() where id=q.id;
    update app.provider_campaigns set owner_claim_token=null,owner_claim_generation=null,
      owner_lease_expires_at=null,updated_at=pg_catalog.transaction_timestamp() where id=p.id;
    return pg_catalog.jsonb_build_object('outcome','settled','projection','evidence_only');
  end if;
  if p_resolution='ambiguous' then
    if not private.settle_provider_effect_fenced('provider_effect:instantly',effect_key,p_effect_token,
      p_effect_generation,'ambiguous',p_external_id,'provider_campaign','ambiguous')
      then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
    insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,
      owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,
      projection,external_id,reason)
    values(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
      q.updated_at,q.lease_expires_at,p_resolution,'evidence_only',p_external_id,p_reason);
    update app.provider_campaign_control_requests set state='queued',claim_token=null,claim_generation=null,
      lease_expires_at=null,updated_at=pg_catalog.transaction_timestamp() where id=q.id;
    update app.provider_campaigns set owner_claim_token=null,owner_claim_generation=null,
      owner_lease_expires_at=null,last_reconciled_at=pg_catalog.transaction_timestamp(),updated_at=pg_catalog.transaction_timestamp() where id=p.id;
    return pg_catalog.jsonb_build_object('outcome','settled','projection','evidence_only');
  end if;
  select * into result_row from private.settle_provider_campaign_control(p_request_id,p_owner_token,
    p_owner_generation,p_effect_token,p_effect_generation,p_resolution,p_reason,p_external_id);
  if result_row.outcome='settled' then
    insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,
      owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,
      projection,external_id,reason)
    values(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
      q.updated_at,q.lease_expires_at,p_resolution,result_row.projection,p_external_id,p_reason);
    update app.provider_campaign_control_requests set settled_owner_token=p_owner_token,
      settled_owner_generation=p_owner_generation,settled_effect_token=p_effect_token,
      settled_effect_generation=p_effect_generation,
      settled_acquired_at=q.updated_at,settled_expires_at=q.lease_expires_at
      where id=q.id;
  end if;
  return pg_catalog.jsonb_build_object('outcome',result_row.outcome,'projection',result_row.projection);
end
$function$;

create function private.read_sending_launch_settlement(p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce((
    select pg_catalog.jsonb_build_object(
      'outcome','settled','resolution',receipt.resolution,'projection',receipt.projection,
      'externalId',receipt.external_id,'reason',receipt.reason,
      'acquiredAt',(extract(epoch from receipt.acquired_at)*1000)::bigint,
      'expiresAt',(extract(epoch from receipt.expires_at)*1000)::bigint)
    from app.provider_campaign_control_settlement_receipts receipt
    where receipt.request_id=p_request_id and receipt.owner_token=p_owner_token
      and receipt.owner_generation=p_owner_generation and receipt.effect_token=p_effect_token
      and receipt.effect_generation=p_effect_generation
  ),pg_catalog.jsonb_build_object('outcome','unavailable'))
$function$;

create function private.read_completed_sending_launch_control(p_request_id uuid)
returns table(resolution text,projection text,external_id text,reason text,
  owner_token uuid,owner_generation bigint,effect_token uuid,effect_generation bigint,
  acquired_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path = '' as $function$
  select q.resolution,q.projection,q.external_id,q.reason,q.settled_owner_token,
    q.settled_owner_generation,q.settled_effect_token,q.settled_effect_generation,
    q.settled_acquired_at,q.settled_expires_at
  from app.provider_campaign_control_requests q
  where q.id=p_request_id and q.state='settled' and q.settled_owner_token is not null
$function$;

create function private.finalize_sending_launch(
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
  -- Match the Member command lock order: campaign, provider campaign, then the
  -- transition/control evidence. Pause can therefore win before this boundary,
  -- or wait until a completed inactive projection is visible, but neither side
  -- can overwrite the other's generation.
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

create function private.fail_sending_launch(p_transition_id uuid,p_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare active_claim boolean; possible_commit boolean;
begin
  if p_transition_id is null or p_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode='22023',message='Launch failure input is invalid.';
  end if;
  select exists(
    select 1 from app.provider_campaign_control_requests q
    where q.subject_kind='provider_campaign_transition' and q.subject_id=p_transition_id
      and q.state='claimed' and q.lease_expires_at>pg_catalog.clock_timestamp()
  ) into active_claim;
  if active_claim then return pg_catalog.jsonb_build_object('outcome','in_flight'); end if;
  select exists(
    select 1 from app.provider_campaign_control_requests q
    left join app.idempotency_records effect_row
      on effect_row.scope='provider_effect:instantly'
      and effect_row.idempotency_key='v1|instantly_campaign_create|'||q.subject_id::text
    where q.subject_kind='provider_campaign_transition' and q.subject_id=p_transition_id
      and (q.state='claimed'
        or (q.state='settled' and q.resolution in ('confirmed','ambiguous'))
        or effect_row.status in ('processing','completed','ambiguous'))
  ) into possible_commit;
  if possible_commit then return pg_catalog.jsonb_build_object('outcome','recovery_required'); end if;
  update app.provider_campaign_transitions set state='failed',failure_code=p_code,
    settled_at=pg_catalog.transaction_timestamp()
  where id=p_transition_id and kind in ('launch','join') and state not in ('done','failed','superseded');
  update app.provider_campaigns p set launch_state='failed',updated_at=pg_catalog.transaction_timestamp()
  from app.provider_campaign_transitions t where t.id=p_transition_id and p.id=t.provider_campaign_id
    and t.state='failed' and p.provider_mapping_id is null;
  return pg_catalog.jsonb_build_object('outcome',case when found then 'failed' else 'replayed' end);
end
$function$;

revoke all privileges on function private.enqueue_sending_launch_event(),private.queue_ready_provider_campaign_joins(integer),
  private.load_sending_launch_event(uuid,uuid),private.record_sending_launch_serialization(uuid,text,text,jsonb,jsonb),
  private.recheck_sending_launch_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_sending_launch_control(uuid,uuid,bigint,uuid,bigint,text,text,text),
  private.read_sending_launch_settlement(uuid,uuid,bigint,uuid,bigint),
  private.read_completed_sending_launch_control(uuid),private.finalize_sending_launch(uuid,uuid,bigint)
  ,private.fail_sending_launch(uuid,text)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.queue_ready_provider_campaign_joins(integer),private.load_sending_launch_event(uuid,uuid),
  private.record_sending_launch_serialization(uuid,text,text,jsonb,jsonb),private.recheck_sending_launch_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_sending_launch_control(uuid,uuid,bigint,uuid,bigint,text,text,text),
  private.read_sending_launch_settlement(uuid,uuid,bigint,uuid,bigint),
  private.read_completed_sending_launch_control(uuid),
  private.finalize_sending_launch(uuid,uuid,bigint),private.fail_sending_launch(uuid,text) to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908023000','20260908022000',null);

reset role;
