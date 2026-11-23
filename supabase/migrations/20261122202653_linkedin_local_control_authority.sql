begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

alter table app.linkedin_role_activations
  add column pause_kind text,
  add column paused_at timestamptz,
  add constraint linkedin_role_activations_pause_check check(
    ((pause_kind is null)=(paused_at is null))
    and (pause_kind is null or pause_kind in ('manual_pause','role_archived'))
    and (not enabled or pause_kind is null)
  );
comment on column app.linkedin_role_activations.pause_kind is 'The existing activation authority distinguishes manual pause from terminal Role closure. Neither Activate nor provider recovery can resume a disabled generation.';

create table app.linkedin_control_intents (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid not null,
  sequence_enrollment_id uuid,
  participation_id uuid,
  kind text not null,
  cause text not null,
  source_key text not null,
  target_key text not null,
  target_json jsonb not null,
  correlation_id uuid not null,
  requested_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_control_intents_pkey primary key(id),
  constraint linkedin_control_intents_causation_key unique(cause,source_key,target_key),
  constraint linkedin_control_intents_enrollment_fkey foreign key(sequence_enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_control_intents_participation_fkey foreign key(participation_id) references app.linkedin_stage_participations(id) on delete restrict,
  constraint linkedin_control_intents_kind_check check(kind in ('pause','stop','local_stop')),
  constraint linkedin_control_intents_cause_check check(cause in ('manual_pause','manual_stop','role_archived','suppression','reply')),
  constraint linkedin_control_intents_keys_check check(pg_catalog.length(source_key) between 1 and 300 and pg_catalog.length(target_key) between 1 and 100),
  constraint linkedin_control_intents_target_check check(pg_catalog.jsonb_typeof(target_json)='object' and pg_catalog.octet_length(target_json::text)<=65536),
  constraint linkedin_control_intents_scope_check check((
    (kind='pause' and target_json->>'type'='stage' and sequence_enrollment_id is null and participation_id is null)
    or (kind='stop' and sequence_enrollment_id is not null and ((target_json->>'type'='participation' and participation_id is not null)
      or (target_json->>'type'='unresolved_enrollment' and participation_id is null)))
    or (kind='local_stop' and sequence_enrollment_id is not null and participation_id is null and target_json->>'type'='local_enrollment' and target_json->>'proof'='proven_no_dispatch')
  ) is true)
);
comment on table app.linkedin_control_intents is 'Append-only requested negative controls, never remote cancellation proof. Producers retain independent causes and exact original snapshots. No processor, HTTP permission or Resume is provided.';
comment on column app.linkedin_control_intents.target_json is 'Protected original target snapshot. Stage/Role/Company/provider identifiers intentionally have no ancestor FKs: reply and suppression already hold enrollment descendants, and implicit ancestor key locks would invert stage→enrollment ordering.';
create index linkedin_control_intents_role_idx on app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,id);
alter table app.linkedin_control_intents enable row level security;
revoke all on app.linkedin_control_intents from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.linkedin_control_intents to provena_backup;
create policy backup_select on app.linkedin_control_intents for select to provena_backup using(true);

create function private.guard_linkedin_control_intent() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  raise exception using errcode='55000',message='LinkedIn negative-control intent is append-only';
end
$function$;
comment on function private.guard_linkedin_control_intent() is 'Control requests and independent causes cannot be erased, retargeted or mistaken for completed remote work.';
create trigger linkedin_control_intents_immutable before update or delete on app.linkedin_control_intents for each row execute function private.guard_linkedin_control_intent();

create function private.linkedin_enrollment_has_no_remote_liability(p_enrollment_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.roles role on role.id=membership.role_id
    where enrollment.id=p_enrollment_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null
      and (select pg_catalog.count(*) from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id)=3
      and not exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id and (action.provider_attempted_at is not null or action.actual_sent_at is not null or action.state='unknown'))
      and not exists(select 1 from app.linkedin_stage_participations participant join app.linkedin_delivery_effect_members member on member.participation_id=participant.id where participant.enrollment_id=enrollment.id)
      and not exists(select 1 from app.linkedin_control_intents intent where intent.sequence_enrollment_id=enrollment.id and intent.kind='stop')
      and not exists(select 1 from app.outreach_contact_history history where history.company_id=role.company_id and history.role_id=role.id
        and (private.outreach_people_share_identity(history.person_id,enrollment.person_id) or exists(select 1 from app.outreach_contact_identity_keys frozen where frozen.contact_history_id=history.id and frozen.kind='linkedin_url' and frozen.normalized_value=private.normalize_linkedin_url(enrollment.linkedin_profile_url))))
  );
$function$;
comment on function private.linkedin_enrollment_has_no_remote_liability(uuid) is 'Strict local-only stop classification: three never-attempted actions, no unresolved delivery/control subject and no actual same-Role alias contact. Missing provider rows and deleted generic claims are not evidence.';

create function private.append_linkedin_enrollment_control(p_enrollment_id uuid,p_cause text,p_source_key text,p_correlation_id uuid)
returns integer language plpgsql volatile security definer set search_path='' as $function$
declare
  enrollment_row app.sequence_enrollments%rowtype;
  role_id_value uuid;
  company_id_value uuid;
  inventory jsonb;
  target jsonb;
  created_count integer:=0;
  affected integer;
  no_remote_liability boolean;
begin
  if p_enrollment_id is null or p_cause is null or p_cause not in ('manual_stop','role_archived','suppression','reply')
    or p_source_key is null or pg_catalog.length(p_source_key) not between 1 and 300 or p_correlation_id is null then
    raise exception using errcode='22023',message='LinkedIn control input invalid';
  end if;
  select enrollment.* into enrollment_row from app.sequence_enrollments enrollment where enrollment.id=p_enrollment_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null for update;
  if not found then return 0; end if;
  perform 1 from app.linkedin_enrollment_actions where sequence_enrollment_id=p_enrollment_id order by id for update;
  select membership.role_id,role.company_id into role_id_value,company_id_value
  from app.campaign_memberships membership join app.roles role on role.id=membership.role_id where membership.id=enrollment_row.campaign_membership_id;
  inventory:=private.load_linkedin_delivery_control_targets(role_id_value,p_enrollment_id);
  if inventory->>'outcome'='incomplete' then raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end if;
  if inventory->>'outcome' is distinct from 'loaded' then raise exception using errcode='23514',message='LinkedIn control scope unavailable'; end if;
  no_remote_liability:=private.linkedin_enrollment_has_no_remote_liability(p_enrollment_id);
  -- Caller already holds canonical enrollment descendants. No Role, campaign,
  -- stage, workspace or provider lock is acquired by this cascade helper.
  update app.sequence_enrollments set status=case when no_remote_liability then 'stopped'::app.sequence_status else 'stopping'::app.sequence_status end,
    completed_at=case when no_remote_liability then coalesce(completed_at,pg_catalog.transaction_timestamp()) else completed_at end,
    stop_reason=case when p_cause='manual_stop' then 'manual' when p_cause='role_archived' then 'role_archived' when p_cause='suppression' then 'suppressed' else stop_reason end,
    updated_at=pg_catalog.transaction_timestamp()
  where id=p_enrollment_id and status in ('pending','active','paused','stopping');
  update app.linkedin_enrollment_actions set state='held'
  where sequence_enrollment_id=p_enrollment_id and kind in ('request','message') and state in ('waiting','ready') and actual_sent_at is null;
  if no_remote_liability then
    insert into app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,kind,cause,source_key,target_key,target_json,correlation_id)
    values(company_id_value,role_id_value,p_enrollment_id,'local_stop',p_cause,p_source_key,'enrollment:'||p_enrollment_id::text,
      pg_catalog.jsonb_build_object('type','local_enrollment','enrollmentId',p_enrollment_id,'proof','proven_no_dispatch'),p_correlation_id)
    on conflict(cause,source_key,target_key) do nothing;
    get diagnostics affected=row_count;
    return affected;
  end if;
  for target in select value from pg_catalog.jsonb_array_elements(inventory->'targets') loop
    target:=target||pg_catalog.jsonb_build_object('providerListId',coalesce(target->>'providerListId',(select provider_list_id from app.linkedin_campaign_stages where id=(target->>'stageId')::uuid)),'providerCampaignId',coalesce(target->>'providerCampaignId',(select provider_campaign_id from app.linkedin_campaign_stages where id=(target->>'stageId')::uuid)));
    insert into app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,participation_id,kind,cause,source_key,target_key,target_json,correlation_id)
    values(company_id_value,role_id_value,p_enrollment_id,(target->>'participationId')::uuid,'stop',p_cause,p_source_key,'participation:'||(target->>'participationId'),
      pg_catalog.jsonb_build_object('type','participation','participation',target-array['state','subjects']),p_correlation_id)
    on conflict(cause,source_key,target_key) do nothing;
    get diagnostics affected=row_count;
    created_count:=created_count+affected;
  end loop;
  if pg_catalog.jsonb_array_length(inventory->'targets')=0 then
    insert into app.linkedin_control_intents(company_id,role_id,sequence_enrollment_id,kind,cause,source_key,target_key,target_json,correlation_id)
    values(company_id_value,role_id_value,p_enrollment_id,'stop',p_cause,p_source_key,'enrollment:'||p_enrollment_id::text,
      pg_catalog.jsonb_build_object('type','unresolved_enrollment','enrollmentId',p_enrollment_id),p_correlation_id)
    on conflict(cause,source_key,target_key) do nothing;
    get diagnostics affected=row_count;
    created_count:=created_count+affected;
  end if;
  return created_count;
end
$function$;
comment on function private.append_linkedin_enrollment_control(uuid,text,text,uuid) is 'Descendant-only local cessation and immutable per-original-target stop requests. Retains terminal/unknown targets and an explicit unresolved target when mapping is absent. Never withdraws an invitation or confirms remote cancellation.';

create function private.append_linkedin_role_control(p_role_id uuid,p_cause text,p_source_key text,p_correlation_id uuid)
returns integer language plpgsql volatile security definer set search_path='' as $function$
declare
  inventory jsonb;
  target jsonb;
  seen_stages uuid[]:='{}'::uuid[];
  enrollment_id_value uuid;
  generation_value bigint;
  created_count integer:=0;
  affected integer;
begin
  if p_role_id is null or p_cause is null or p_cause not in ('manual_pause','role_archived') or p_source_key is null or p_correlation_id is null then
    raise exception using errcode='22023',message='LinkedIn role control input invalid';
  end if;
  if (select pg_catalog.count(*) from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where membership.role_id=p_role_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null)>1000 then raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end if;
  inventory:=private.load_linkedin_delivery_control_targets(p_role_id,null);
  if inventory->>'outcome'='incomplete' then raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end if;
  if inventory->>'outcome' is distinct from 'loaded' then raise exception using errcode='23514',message='LinkedIn role control scope unavailable'; end if;
  -- Role and campaign locks belong to the command/archive caller. An archive
  -- hook must never take the campaign-role advisory lock after owning Role.
  update app.linkedin_role_activations set enabled=false,generation=generation+1,pause_kind=p_cause,paused_at=pg_catalog.transaction_timestamp()
  where role_id=p_role_id and not(p_cause='role_archived' and not enabled and pause_kind is not distinct from 'role_archived') returning generation into generation_value;
  if p_cause='manual_pause' then
    p_source_key:='role:'||p_role_id::text||':generation:'||generation_value::text;
  end if;
  for target in select value from pg_catalog.jsonb_array_elements(inventory->'targets') loop
    target:=target||pg_catalog.jsonb_build_object('providerListId',coalesce(target->>'providerListId',(select provider_list_id from app.linkedin_campaign_stages where id=(target->>'stageId')::uuid)),'providerCampaignId',coalesce(target->>'providerCampaignId',(select provider_campaign_id from app.linkedin_campaign_stages where id=(target->>'stageId')::uuid)));
    if not ((target->>'stageId')::uuid=any(seen_stages)) then
      seen_stages:=pg_catalog.array_append(seen_stages,(target->>'stageId')::uuid);
      insert into app.linkedin_control_intents(company_id,role_id,kind,cause,source_key,target_key,target_json,correlation_id)
      values((target->>'companyId')::uuid,p_role_id,'pause',p_cause,p_source_key,'stage:'||(target->>'stageId'),
        pg_catalog.jsonb_build_object('type','stage','stageId',target->'stageId','versionId',target->'versionId','reviewId',target->'reviewId','senderContextId',target->'senderContextId',
          'senderAccountId',target->'senderAccountId','physicalSenderId',target->'physicalSenderId','providerConnectionId',target->'providerConnectionId','workspaceId',target->'workspaceId',
          'providerAccountId',target->'providerAccountId','providerCampaignId',target->'providerCampaignId','providerListId',target->'providerListId'),p_correlation_id)
      on conflict(cause,source_key,target_key) do nothing;
      get diagnostics affected=row_count;
      created_count:=created_count+affected;
    end if;
  end loop;
  for enrollment_id_value in select enrollment.id from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    where membership.role_id=p_role_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null order by enrollment.id loop
    if p_cause='role_archived' then
      created_count:=created_count+private.append_linkedin_enrollment_control(enrollment_id_value,p_cause,p_source_key,p_correlation_id);
    end if;
  end loop;
  if created_count>1000 then raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end if;
  return created_count;
end
$function$;
comment on function private.append_linkedin_role_control(uuid,text,text,uuid) is 'Existing activation generation is the Role pause/closure authority. Shared original stage pause requests are distinct from terminal per-enrollment archive stops; all are requested facts, never remote proof.';

create function private.linkedin_control_command_valid(p_command jsonb,p_stop boolean) returns boolean
language sql immutable security definer set search_path='' as $function$
  select private.linkedin_delivery_json_keys(p_command,case when p_stop then array['companyId','roleId','enrollmentId','expectedStatus','idempotencyKey','correlationId'] else array['companyId','roleId','expectedGeneration','idempotencyKey','correlationId'] end)
    and not exists(select 1 from pg_catalog.unnest(case when p_stop then array['companyId','roleId','enrollmentId','idempotencyKey','correlationId'] else array['companyId','roleId','idempotencyKey','correlationId'] end) key_name
      where coalesce(p_command->>key_name,'') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
    and case when p_stop then coalesce(p_command->>'expectedStatus','') in ('pending','active','stopping','paused','completed_no_response','replied','bounced','suppressed','stopped','failed')
      else coalesce(p_command->>'expectedGeneration','') ~ '^[1-9][0-9]{0,15}$' end;
$function$;
comment on function private.linkedin_control_command_valid(jsonb,boolean) is 'Closed Member control commands accept identifiers and optimistic authority/status facts only, never provider targets or credentials.';

create function private.pause_linkedin_role(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  role_row app.roles%rowtype;
  activation_row app.linkedin_role_activations%rowtype;
  receipt app.idempotency_records%rowtype;
  request_hash_value text;
  scope_value text;
  response_value jsonb;
  created_count integer;
begin
  perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
  if not found then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if not private.linkedin_control_command_valid(p_command,false) then return '{"outcome":"invalid_request"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||(p_command->>'roleId'),0));
  select * into role_row from app.roles where id=(p_command->>'roleId')::uuid and company_id=(p_command->>'companyId')::uuid and status<>'archived' for update;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  perform 1 from app.campaigns where role_id=role_row.id for update;
  scope_value:='linkedin.pause:'||p_actor_member_id::text||':'||role_row.id::text;
  request_hash_value:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((p_command-'correlationId')::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_command->>'idempotencyKey' for update;
  if found then
    if receipt.request_hash<>request_hash_value then return '{"outcome":"conflict"}'::jsonb; end if;
    return receipt.response_json;
  end if;
  select * into activation_row from app.linkedin_role_activations where role_id=role_row.id for update;
  if not found then return '{"outcome":"not_activated"}'::jsonb; end if;
  if activation_row.generation<>(p_command->>'expectedGeneration')::bigint then return '{"outcome":"conflict"}'::jsonb; end if;
  created_count:=private.append_linkedin_role_control(role_row.id,'manual_pause','pause:'||(p_command->>'idempotencyKey'),(p_command->>'correlationId')::uuid);
  select * into activation_row from app.linkedin_role_activations where role_id=role_row.id;
  response_value:=pg_catalog.jsonb_build_object('outcome','paused','generation',activation_row.generation,'intentsCreated',created_count);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at)
  values(scope_value,p_command->>'idempotencyKey',request_hash_value,'completed',response_value,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values('linkedin.role_paused','role',role_row.id,'member',p_actor_member_id,(p_command->>'correlationId')::uuid,pg_catalog.jsonb_build_object('generation',activation_row.generation,'intentsCreated',created_count),pg_catalog.transaction_timestamp());
  return response_value;
exception when sqlstate 'P0617' then
  return '{"outcome":"incomplete"}'::jsonb;
end
$function$;
comment on function private.pause_linkedin_role(uuid,uuid,jsonb) is 'Member/Company/Role scoped CAS pause disables the existing activation epoch and appends all shared negative targets atomically. Missing activation is refused; Activate is not Resume. Incomplete scope rolls back all mutations/receipts.';

create function private.stop_linkedin_enrollment(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  enrollment_row app.sequence_enrollments%rowtype;
  receipt app.idempotency_records%rowtype;
  scope_value text;
  request_hash_value text;
  response_value jsonb;
  release_value jsonb;
  source_key_value text;
  generation_value bigint;
  created_count integer;
  local_only boolean;
begin
  perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
  if not found then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if not private.linkedin_control_command_valid(p_command,true) then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select enrollment.* into enrollment_row from app.sequence_enrollments enrollment
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  join app.roles role on role.id=membership.role_id
  where enrollment.id=(p_command->>'enrollmentId')::uuid and role.id=(p_command->>'roleId')::uuid and role.company_id=(p_command->>'companyId')::uuid
    and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||(p_command->>'roleId'),0));
  perform 1 from app.companies where id=(p_command->>'companyId')::uuid for no key update;
  perform 1 from app.roles where id=(p_command->>'roleId')::uuid for no key update;
  perform 1 from app.campaigns where role_id=(p_command->>'roleId')::uuid for no key update;
  perform 1 from app.people where id=enrollment_row.person_id for no key update;
  perform 1 from app.campaign_memberships where id=enrollment_row.campaign_membership_id for update;
  select * into enrollment_row from app.sequence_enrollments where id=enrollment_row.id for update;
  perform 1 from app.linkedin_enrollment_actions where sequence_enrollment_id=enrollment_row.id order by id for update;
  scope_value:='linkedin.stop:'||p_actor_member_id::text||':'||enrollment_row.id::text;
  request_hash_value:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((p_command-'correlationId')::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_command->>'idempotencyKey' for update;
  if found then
    if receipt.request_hash<>request_hash_value then return '{"outcome":"conflict"}'::jsonb; end if;
    return receipt.response_json;
  end if;
  if enrollment_row.status::text<>p_command->>'expectedStatus' then return '{"outcome":"conflict"}'::jsonb; end if;
  source_key_value:='manual:'||enrollment_row.id::text||':'||(p_command->>'idempotencyKey');
  created_count:=private.append_linkedin_enrollment_control(enrollment_row.id,'manual_stop',source_key_value,(p_command->>'correlationId')::uuid);
  select exists(select 1 from app.linkedin_control_intents where sequence_enrollment_id=enrollment_row.id and cause='manual_stop' and source_key=source_key_value and kind='local_stop') into local_only;
  if local_only and exists(select 1 from app.sequence_enrollments where id=enrollment_row.id and status in ('stopped','failed')) then
    release_value:=private.release_linkedin_pre_contact_reservation(enrollment_row.id);
    if release_value->>'outcome'<>'released' then raise exception using errcode='P0618',message='LinkedIn local stop proof changed'; end if;
  end if;
  select generation into generation_value from app.linkedin_role_activations where role_id=(p_command->>'roleId')::uuid;
  response_value:=pg_catalog.jsonb_build_object('outcome',case when local_only then 'stopped' else 'stopping' end,'generation',generation_value,'intentsCreated',created_count);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at)
  values(scope_value,p_command->>'idempotencyKey',request_hash_value,'completed',response_value,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values('linkedin.enrollment_stop_requested','sequence_enrollment',enrollment_row.id,'member',p_actor_member_id,(p_command->>'correlationId')::uuid,pg_catalog.jsonb_build_object('localOnly',local_only,'intentsCreated',created_count),pg_catalog.transaction_timestamp());
  return response_value;
exception when sqlstate 'P0617' then return '{"outcome":"incomplete"}'::jsonb;
when sqlstate 'P0618' then return '{"outcome":"conflict"}'::jsonb;
end
$function$;
comment on function private.stop_linkedin_enrollment(uuid,uuid,jsonb) is 'Scoped Member status-CAS/idempotent terminal stop. Never-attempted proven work finishes locally through existing no-dispatch proof; uncertainty remains requested/stopping. No Resume or provider permission is created.';

create function private.load_linkedin_control_state(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid,p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare activation_row app.linkedin_role_activations%rowtype; enrollments_value jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_company_id is null or p_role_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  if not exists(select 1 from app.roles where id=p_role_id and company_id=p_company_id) then return '{"outcome":"not_found"}'::jsonb; end if;
  if (select pg_catalog.count(*) from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where membership.role_id=p_role_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null)>1000 then return '{"outcome":"incomplete"}'::jsonb; end if;
  select * into activation_row from app.linkedin_role_activations where role_id=p_role_id;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('enrollmentId',enrollment.id,'status',enrollment.status) order by enrollment.id),'[]'::jsonb) into enrollments_value
  from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  where membership.role_id=p_role_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null;
  return pg_catalog.jsonb_build_object('outcome','loaded','generation',activation_row.generation,'enabled',coalesce(activation_row.enabled,false),'pauseKind',activation_row.pause_kind,'pausedAt',activation_row.paused_at,'enrollments',enrollments_value);
end
$function$;
comment on function private.load_linkedin_control_state(uuid,uuid,uuid,uuid) is 'Bounded Member-scoped canonical activation generation and managed enrollment status CAS inputs. Missing activation is explicit and no successful read authorizes Resume or sending.';

create function private.load_linkedin_control_intents(p_company_id uuid,p_role_id uuid,p_enrollment_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare intents_value jsonb;
begin
  if p_company_id is null or p_role_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  if not exists(select 1 from app.roles where id=p_role_id and company_id=p_company_id)
    or (p_enrollment_id is not null and not exists(select 1 from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where enrollment.id=p_enrollment_id and membership.role_id=p_role_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null)) then return '{"outcome":"not_found"}'::jsonb; end if;
  if (select pg_catalog.count(*) from app.linkedin_control_intents intent where intent.company_id=p_company_id and intent.role_id=p_role_id and (p_enrollment_id is null or intent.sequence_enrollment_id=p_enrollment_id or (intent.kind='pause' and exists(select 1 from app.linkedin_stage_participations participant where participant.enrollment_id=p_enrollment_id and participant.stage_id=(intent.target_json->>'stageId')::uuid))))>1000 then return '{"outcome":"incomplete"}'::jsonb; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('intentId',intent.id,'companyId',intent.company_id,'roleId',intent.role_id,'kind',intent.kind,'cause',intent.cause,'sourceKey',intent.source_key,'target',intent.target_json,'requestedAt',intent.requested_at,'correlationId',intent.correlation_id) order by intent.id),'[]'::jsonb) into intents_value
  from app.linkedin_control_intents intent where intent.company_id=p_company_id and intent.role_id=p_role_id
    and (p_enrollment_id is null or intent.sequence_enrollment_id=p_enrollment_id or (intent.kind='pause' and exists(select 1 from app.linkedin_stage_participations participant where participant.enrollment_id=p_enrollment_id and participant.stage_id=(intent.target_json->>'stageId')::uuid)));
  return pg_catalog.jsonb_build_object('outcome','loaded','intents',intents_value);
end
$function$;
comment on function private.load_linkedin_control_intents(uuid,uuid,uuid) is 'Bounded worker-only inventory of requested original negative/local-stop facts, including independent causes and retained shared-stage pauses. No claim, provider permission or remote success is returned.';

create function private.linkedin_role_is_quiescent_for_sender_change(p_role_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.linkedin_role_activations where role_id=p_role_id and not enabled and pause_kind='manual_pause')
    and not exists(select 1 from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
      where membership.role_id=p_role_id and enrollment.channel='linkedin' and (enrollment.linkedin_version_id is null or not private.linkedin_enrollment_has_no_remote_liability(enrollment.id)));
$function$;
comment on function private.linkedin_role_is_quiescent_for_sender_change(uuid) is 'Prospective sender replacement after enrollment requires canonical manual LinkedIn pause and strict absence of original remote liabilities. Email pause, intents and provider acknowledgments never certify quiescence.';

create or replace function private.stop_campaign_on_role_archive() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  update app.campaigns set status='archived',archived_at=pg_catalog.transaction_timestamp(),lock_version=lock_version+1
  where role_id=new.id and status<>'archived';
  perform private.append_linkedin_role_control(new.id,'role_archived','archive:'||new.id::text||':'||pg_catalog.date_part('epoch',new.archived_at)::text,pg_catalog.gen_random_uuid());
  return new;
end
$function$;
comment on function private.stop_campaign_on_role_archive() is 'Archive retains existing Email campaign behavior and atomically disables LinkedIn authority/local work with requested original controls. No Company ancestor lock or invitation withdrawal is acquired.';

alter function private.archive_role(uuid,uuid,uuid,uuid) rename to archive_role_without_linkedin_controls;
revoke all on function private.archive_role_without_linkedin_controls(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create function private.archive_role(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_correlation_id uuid)
returns table(outcome text,released_inbox_count integer) language plpgsql volatile security definer set search_path='' as $function$
declare result_row record; archived_at_value timestamptz;
begin
  select * into result_row from private.archive_role_without_linkedin_controls(p_actor_member_id,p_actor_auth_user_id,p_role_id,p_correlation_id);
  if result_row.outcome='already_archived' then
    perform 1 from app.campaigns where role_id=p_role_id for update;
    select archived_at into archived_at_value from app.roles where id=p_role_id;
    perform private.append_linkedin_role_control(p_role_id,'role_archived','archive:'||p_role_id::text||':'||pg_catalog.date_part('epoch',archived_at_value)::text,p_correlation_id);
  end if;
  return query select result_row.outcome::text,result_row.released_inbox_count::integer;
end
$function$;
comment on function private.archive_role(uuid,uuid,uuid,uuid) is 'Preserve Email blockers, Role→campaign lock order and already_archived replay. LinkedIn local cessation/control intent is atomic; incomplete target inventory aborts the parent with closed P0617 rather than reporting archive success.';

alter function private.cascade_company_suppression(uuid,uuid[],uuid,uuid,app.actor_kind,uuid,uuid,timestamptz) rename to cascade_company_suppression_without_linkedin_controls;
revoke all on function private.cascade_company_suppression_without_linkedin_controls(uuid,uuid[],uuid,uuid,app.actor_kind,uuid,uuid,timestamptz) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create function private.cascade_company_suppression(p_company_id uuid,p_person_ids uuid[],p_suppression_id uuid,p_correlation_id uuid,p_actor_kind app.actor_kind,p_actor_member_id uuid,p_actor_provider_connection_id uuid,p_occurred_at timestamptz)
returns table(blocked_member_count integer,stopping_enrollment_count integer,queued_provider_stop_count integer)
language plpgsql volatile security definer set search_path='' as $function$
declare result_row record; enrollment_id_value uuid; scope_count bigint;
begin
  select * into result_row from private.cascade_company_suppression_without_linkedin_controls(p_company_id,p_person_ids,p_suppression_id,p_correlation_id,p_actor_kind,p_actor_member_id,p_actor_provider_connection_id,p_occurred_at);
  select coalesce(pg_catalog.sum(greatest(1,(select pg_catalog.count(*) from app.linkedin_stage_participations participant where participant.enrollment_id=enrollment.id))),0) into scope_count
  from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id join app.roles role on role.id=membership.role_id
  where role.company_id=p_company_id and enrollment.person_id=any(p_person_ids) and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null;
  if scope_count>1000 then raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end if;
  for enrollment_id_value in select enrollment.id from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id join app.roles role on role.id=membership.role_id
    where role.company_id=p_company_id and enrollment.person_id=any(p_person_ids) and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null order by enrollment.id loop
    perform private.append_linkedin_enrollment_control(enrollment_id_value,'suppression','suppression:'||p_suppression_id::text,p_correlation_id);
  end loop;
  return query select result_row.blocked_member_count::integer,result_row.stopping_enrollment_count::integer,result_row.queued_provider_stop_count::integer;
end
$function$;
comment on function private.cascade_company_suppression(uuid,uuid[],uuid,uuid,app.actor_kind,uuid,uuid,timestamptz) is 'Preserve Company-scoped Email counts/transitions while appending original LinkedIn controls under the caller existing Person/membership/enrollment fence. Incomplete scope aborts all suppression state; no ancestor locks are introduced.';

alter function private.apply_reply_stop_cascade(uuid,timestamptz,uuid) rename to apply_reply_stop_cascade_without_linkedin_controls;
revoke all on function private.apply_reply_stop_cascade_without_linkedin_controls(uuid,timestamptz,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create function private.apply_reply_stop_cascade(p_sequence_enrollment_id uuid,p_occurred_at timestamptz,p_correlation_id uuid)
returns table(queued_control_count integer,held_without_control_count integer)
language plpgsql security definer set search_path='' as $function$
declare result_row record; source_person_id uuid; source_company_id uuid; enrollment_id_value uuid; scope_count bigint;
begin
  select * into result_row from private.apply_reply_stop_cascade_without_linkedin_controls(p_sequence_enrollment_id,p_occurred_at,p_correlation_id);
  select enrollment.person_id,role.company_id into source_person_id,source_company_id
  from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id join app.roles role on role.id=membership.role_id where enrollment.id=p_sequence_enrollment_id;
  select coalesce(pg_catalog.sum(greatest(1,(select pg_catalog.count(*) from app.linkedin_stage_participations participant where participant.enrollment_id=enrollment.id))),0) into scope_count
  from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id join app.roles role on role.id=membership.role_id
  where role.company_id=source_company_id and enrollment.person_id=source_person_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null;
  if scope_count>1000 then raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end if;
  for enrollment_id_value in select enrollment.id from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id join app.roles role on role.id=membership.role_id
    where role.company_id=source_company_id and enrollment.person_id=source_person_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null order by enrollment.id loop
    perform private.append_linkedin_enrollment_control(enrollment_id_value,'reply','reply:'||p_sequence_enrollment_id::text,p_correlation_id);
  end loop;
  return query select result_row.queued_control_count::integer,result_row.held_without_control_count::integer;
end
$function$;
comment on function private.apply_reply_stop_cascade(uuid,timestamptz,uuid) is 'Shared matched/manual-link reply safety hook retains Email behavior and adds original LinkedIn obligations for the same Person/Company, including terminal/unknown work. No Role/campaign/stage ancestor is locked and no incoming LinkedIn enum is inferred.';

do $linkedin_authority$
declare change record; definition_value text; occurrences integer;
begin
  for change in select * from (values
    ('private.activate_linkedin_role(uuid,uuid,uuid,uuid,uuid,bigint,text,uuid)',
      $old$campaign_row.status in ('paused','archived')$old$,$new$campaign_row.status='archived'$new$),
    ('private.activate_linkedin_role(uuid,uuid,uuid,uuid,uuid,bigint,text,uuid)',
      $old$  command_scope:='linkedin.activate:'$old$,
      $new$  if exists(select 1 from app.linkedin_role_activations where role_id=p_role_id and not enabled) then return pg_catalog.jsonb_build_object('outcome','role_unavailable'); end if;
  command_scope:='linkedin.activate:'$new$),
    ('private.admit_linkedin_candidate(uuid,uuid)',
      $old$campaign_row.status in ('paused','archived')$old$,$new$campaign_row.status='archived'$new$),
    ('private.linkedin_campaign_stage_is_usable(uuid)',
      $old$campaign_row.status not in ('paused','archived')$old$,$new$campaign_row.status<>'archived'$new$),
    ('private.linkedin_campaign_stage_is_usable(uuid)',
      $old$and workspace_row.status='ready' and connection_row.provider='heyreach'$old$,
      $new$and not exists(select 1 from app.linkedin_role_activations activation where activation.role_id=stage_row.role_id and not activation.enabled)
 and workspace_row.status='ready' and connection_row.provider='heyreach'$new$),
    ('private.list_pending_linkedin_stage_requests(integer)',
      $old$campaign_row.status not in ('paused','archived')$old$,$new$campaign_row.status<>'archived'$new$),
    ('private.list_pending_linkedin_stage_requests(integer)',
      $old$and private.linkedin_stage_fixed_input_fingerprint((source.linkedin_rendering_json->'inputs')-'{first_name}') is not null$old$,
      $new$and not exists(select 1 from app.linkedin_role_activations activation where activation.role_id=membership.role_id and not activation.enabled)
 and private.linkedin_stage_fixed_input_fingerprint((source.linkedin_rendering_json->'inputs')-'{first_name}') is not null$new$),
    ('private.install_linkedin_campaign_stage(uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid)',
      $old$  result_value:=private.install_linkedin_campaign_stage_without_participations$old$,
      $new$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||p_role_id::text,0));
  perform 1 from app.roles where id=p_role_id for update;
  if exists(select 1 from app.linkedin_role_activations activation where activation.role_id=p_role_id and not activation.enabled) then return '{"outcome":"not_ready"}'::jsonb; end if;
  result_value:=private.install_linkedin_campaign_stage_without_participations$new$),
    ('private.attach_client_linkedin_sender_without_context(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid)',
      $old$and not exists(select 1 from app.campaigns where role_id = p_role_id and status = 'paused')$old$,
      $new$and not private.linkedin_role_is_quiescent_for_sender_change(p_role_id)$new$),
    ('private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])',
      $old$'campaignPaused',campaign.status='paused'$old$,
      $new$'campaignPaused',coalesce(not activation.enabled and activation.pause_kind='manual_pause',false)$new$)
  ) changes(signature,old_text,new_text) loop
    if pg_catalog.to_regprocedure(change.signature) is null then raise exception 'LinkedIn authority dependency missing'; end if;
    definition_value:=pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(change.signature));
    occurrences:=(pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,change.old_text,'')))/pg_catalog.length(change.old_text);
    if occurrences<>1 then raise exception 'LinkedIn authority anchor changed'; end if;
    execute pg_catalog.replace(definition_value,change.old_text,change.new_text);
  end loop;
end
$linkedin_authority$;

do $control_registration_fence$
declare definition_value text; anchor_value text:='  if exists(select 1 from app.outreach_person_reservations reservation join app.linkedin_stage_participations participant on participant.enrollment_id=reservation.enrollment_id';
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'LinkedIn delivery control fence anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,
    $guard$  if exists(select 1 from app.linkedin_role_activations activation where activation.role_id=stage_row.role_id and not activation.enabled)
    or exists(select 1 from app.linkedin_control_intents intent join app.linkedin_stage_participations participant on participant.enrollment_id=intent.sequence_enrollment_id where participant.id=any(sorted_ids) and intent.kind in ('stop','local_stop')) then return '{"outcome":"not_ready"}'::jsonb; end if;
$guard$||anchor_value);
end
$control_registration_fence$;

create or replace function private.enrollment_has_no_dispatch_proof(p_enrollment_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.sequence_enrollments enrollment where enrollment.id=p_enrollment_id and (
    (enrollment.channel='email' and exists(select 1 from app.send_release_batch_members member where member.sequence_enrollment_id=enrollment.id and member.outcome='not_dispatched'))
    or (enrollment.channel='linkedin' and enrollment.status in ('stopped','failed')
      and (select pg_catalog.count(*) from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id)=3
      and not exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id and (action.provider_attempted_at is not null or action.actual_sent_at is not null or action.state='unknown'))
      and not exists(select 1 from app.linkedin_stage_participations participant join app.linkedin_delivery_effect_members member on member.participation_id=participant.id where participant.enrollment_id=enrollment.id)
      and not exists(select 1 from app.linkedin_control_intents intent where intent.sequence_enrollment_id=enrollment.id and intent.kind='stop'))
  ));
$function$;
comment on function private.enrollment_has_no_dispatch_proof(uuid) is 'Keep Email proof unchanged and never release LinkedIn ownership while delivery subjects or unresolved negative-control liabilities remain. Pure local-stop facts do not fabricate remote debt or prevent already-proven release.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.guard_linkedin_control_intent()',
    'private.linkedin_enrollment_has_no_remote_liability(uuid)',
    'private.append_linkedin_enrollment_control(uuid,text,text,uuid)',
    'private.append_linkedin_role_control(uuid,text,text,uuid)',
    'private.linkedin_control_command_valid(jsonb,boolean)',
    'private.pause_linkedin_role(uuid,uuid,jsonb)',
    'private.stop_linkedin_enrollment(uuid,uuid,jsonb)',
    'private.load_linkedin_control_state(uuid,uuid,uuid,uuid)',
    'private.load_linkedin_control_intents(uuid,uuid,uuid)',
    'private.linkedin_role_is_quiescent_for_sender_change(uuid)',
    'private.stop_campaign_on_role_archive()',
    'private.archive_role(uuid,uuid,uuid,uuid)',
    'private.cascade_company_suppression(uuid,uuid[],uuid,uuid,app.actor_kind,uuid,uuid,timestamptz)',
    'private.apply_reply_stop_cascade(uuid,timestamptz,uuid)',
    'private.enrollment_has_no_dispatch_proof(uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.pause_linkedin_role(uuid,uuid,jsonb),private.stop_linkedin_enrollment(uuid,uuid,jsonb),private.load_linkedin_control_state(uuid,uuid,uuid,uuid),private.archive_role(uuid,uuid,uuid,uuid) to provena_web;
grant execute on function private.load_linkedin_control_intents(uuid,uuid,uuid) to provena_worker;

do $check$
begin
  if pg_catalog.has_function_privilege('provena_web','private.archive_role_without_linkedin_controls(uuid,uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.append_linkedin_enrollment_control(uuid,text,text,uuid)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web','private.pause_linkedin_role(uuid,uuid,jsonb)','EXECUTE')
  then raise exception 'LinkedIn local control grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261122202653','20261117030958',null);
reset search_path;
reset role;
commit;
