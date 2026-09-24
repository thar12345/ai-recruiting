begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- One pre-dispatch timezone amendment; never replace the grant or its liabilities.
create table app.scoped_sending_calendar_checks (
 id uuid primary key default gen_random_uuid(),
 grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
 campaign_id uuid not null references app.campaigns(id) on delete restrict,
 provider_campaign_id uuid not null references app.provider_campaigns(id) on delete restrict,
 actor_member_id uuid not null references app.members(id) on delete restrict,
 actor_auth_user_id uuid not null,
 idempotency_key uuid not null unique,
 correlation_id uuid not null,
 scope_sha256 text not null check(scope_sha256 ~ '^[a-f0-9]{64}$'),
 snapshot_json jsonb not null check(jsonb_typeof(snapshot_json)='object'),
 issued_at timestamptz not null,
 expires_at timestamptz not null check(expires_at>issued_at and expires_at<=issued_at+interval '60 seconds')
);
create table app.scoped_sending_calendar_amendments (
 calendar_id uuid primary key references app.scoped_sending_calendar_checks(id) on delete restrict,
 grant_id uuid not null unique references app.scoped_sending_grants(id) on delete restrict,
 original_policy_json jsonb not null check(jsonb_typeof(original_policy_json)='object'),
 effective_policy_json jsonb not null check(jsonb_typeof(effective_policy_json)='object'),
 days_json jsonb not null check(jsonb_typeof(days_json)='array' and jsonb_array_length(days_json)=3),
 valid_from timestamptz not null,
 valid_until timestamptz not null check(valid_until>valid_from),
 observation_json jsonb not null check(jsonb_typeof(observation_json)='object'),
 recorded_at timestamptz not null default clock_timestamp()
);
create table app.scoped_sending_calendar_restorations (
 calendar_id uuid primary key references app.scoped_sending_calendar_amendments(calendar_id) on delete restrict,
 restored_policy_json jsonb not null check(jsonb_typeof(restored_policy_json)='object'),
 recorded_at timestamptz not null default clock_timestamp()
);
do $tables$
declare name text;
begin
 foreach name in array array['scoped_sending_calendar_checks','scoped_sending_calendar_amendments','scoped_sending_calendar_restorations'] loop
  execute format('alter table app.%I enable row level security',name);
  execute format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',name);
  execute format('grant select on app.%I to provena_backup',name);
  execute format('create policy backup_select on app.%I for select to provena_backup using(true)',name);
  execute format('create trigger immutable_scoped_history before update or delete on app.%I for each row execute function private.reject_scoped_sending_authority_mutation()',name);
 end loop;
end
$tables$;
alter table app.scoped_sending_stop_obligations drop constraint scoped_sending_stop_obligations_reason_check,
 add constraint scoped_sending_stop_obligations_reason_check check(reason in ('day_close','calendar_close','revoked','failure'));

create function private.scoped_sending_calendar_snapshot(p_request jsonb,p_member uuid,p_auth uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare c app.campaigns%rowtype;i app.sending_inboxes%rowtype;p app.provider_campaigns%rowtype;
 connection app.provider_connections%rowtype;m app.provider_object_mappings%rowtype;
 q app.provider_campaign_control_requests%rowtype;s app.provider_campaign_serializations%rowtype;
 actor app.members%rowtype; now_value timestamptz; g app.scoped_sending_grants%rowtype; p_scope jsonb; policy app.sending_policy%rowtype; days_value jsonb; from_value timestamptz; until_value timestamptz;
begin
 if not private.scoped_json_has_keys(p_request,array['grantId','timeZone','providerCredentialSha256'])
  or p_request->>'timeZone' is distinct from 'Asia/Tokyo' then return null;end if;
 select * into g from app.scoped_sending_grants where id=(p_request->>'grantId')::uuid;
 if g.id is null or g.provider_credential_sha256 is distinct from p_request->>'providerCredentialSha256' then return null;end if;
 p_scope:=jsonb_build_object('campaignId',g.campaign_id,'sendingInboxId',g.sending_inbox_id,'providerConnectionId',g.provider_connection_id,
  'sourceVersionId',g.source_version_id,'providerWorkspaceKey',g.provider_workspace_key,'providerCredentialSha256',g.provider_credential_sha256,
  'payloadSha256',g.payload_sha256,'memberIds','[]'::jsonb,'members','[]'::jsonb,'days','[]'::jsonb,'validFrom',g.valid_from,'validUntil',g.valid_until);
 if not private.scoped_json_has_keys(p_scope,array['campaignId','sendingInboxId','providerConnectionId','sourceVersionId',
  'providerWorkspaceKey','providerCredentialSha256','payloadSha256','memberIds','members','days','validFrom','validUntil'])
  or p_scope->>'providerCredentialSha256' !~ '^sha256:[a-f0-9]{64}$'
  or p_scope->>'payloadSha256' !~ '^[a-f0-9]{64}$' then return null;end if;
 select * into actor from app.members where id=p_member and auth_user_id=p_auth and status='active' for share;
 if actor.id is null then return null;end if;
 select * into c from app.campaigns where id=(p_scope->>'campaignId')::uuid for update;
 if c.id is null or c.status<>'launched' or c.current_version_id is distinct from (p_scope->>'sourceVersionId')::uuid
  or c.launched_version_id is distinct from g.source_version_id or c.client_reviewed_version_id is distinct from g.source_version_id then return null;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scoped_sending_campaign:'||c.id::text,0));
 select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d on d.id=inbox.sending_domain_id
  where inbox.id=(p_scope->>'sendingInboxId')::uuid and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;
 select * into connection from app.provider_connections where id=(p_scope->>'providerConnectionId')::uuid for share;
 select * into p from app.provider_campaigns where campaign_id=c.id and sending_inbox_id=i.id and retired_at is null for update;
 now_value:=pg_catalog.clock_timestamp();
 if i.id is null or i.retired_at is not null or i.halted_at is not null
  or i.provider_connection_id is distinct from connection.id or i.company_id<>c.company_id
  or connection.id is null or connection.provider<>'instantly' or connection.scope_type<>'global'
  or connection.scope_key<>'global' or connection.company_id is not null or connection.status<>'connected'
  or connection.revoked_at is not null or connection.last_error_code is not null
  or connection.last_health_check_at is null
  or connection.last_health_check_at not between now_value-interval '30 minutes' and now_value+interval '1 minute'
  or connection.config_json->>'workspace_id' is distinct from p_scope->>'providerWorkspaceKey'
  or p.id is null or p.provider_connection_id<>connection.id or p.provider_mapping_id is null
  or p.launch_state not in ('created','paused') or p.desired_state not in ('active','inactive','paused')
  or coalesce(p.observed_state,'') not in ('inactive','paused') or p.desired_generation<>g.source_generation or p.observed_generation>p.desired_generation then return null;end if;
 select * into m from app.provider_object_mappings where id=p.provider_mapping_id for share;
 if m.id is null or m.deleted_at is not null or m.provider_connection_id<>connection.id or m.internal_id<>p.id
  or m.object_type<>'campaign' or m.internal_type<>'provider_campaign' then return null;end if;
 -- A pending old-generation transition without dispatch is harmless history.
 -- Any unsettled control or effect, even from an older generation, is not.
 if exists(select 1 from app.provider_campaign_control_requests x where x.provider_campaign_id=p.id
   and (x.state not in ('settled','abandoned') or (x.state='settled' and x.resolution not in ('confirmed','absent','not_dispatched','rejected_permanently'))))
  or exists(select 1 from app.provider_campaign_control_requests x where x.provider_campaign_id=p.id
   and x.operation not in ('create','pause') and x.resolution is distinct from 'not_dispatched'
   and x.resolution is distinct from 'absent' and x.state<>'abandoned')
  or exists(select 1 from app.idempotency_records e join app.provider_campaign_transitions t
   on e.idempotency_key like '%|'||t.id::text where t.provider_campaign_id=p.id
    and e.scope='provider_effect:instantly' and e.status='processing')
  or exists(select 1 from app.campaign_memberships x where x.campaign_id=c.id and x.first_sent_at is not null)
  or exists(select 1 from app.sequence_enrollments e join app.campaign_memberships x on x.id=e.campaign_membership_id where x.campaign_id=c.id)
  or exists(select 1 from app.send_release_batches b where b.provider_campaign_id=p.id) then return null;end if;
 select control.* into q from app.provider_campaign_control_requests control
  where control.provider_campaign_id=p.id and control.operation='create' and control.state='settled'
   and control.resolution='confirmed' and control.external_id=m.external_id
   and exists(select 1 from app.provider_campaign_control_settlement_receipts r where r.request_id=control.id
    and r.resolution='confirmed' and r.external_id=m.external_id and r.projection='current')
  order by control.control_ordinal desc limit 1;
 select * into s from app.provider_campaign_serializations where provider_campaign_id=p.id
  and acknowledged_at is not null order by requested_at desc,id desc limit 1;
 if q.id is null or s.id is null or s.transition_id is distinct from q.subject_id or s.pinned_source_json is null or s.source_version_id is distinct from p.serialized_version_id
  or exists(select 1 from app.provider_campaign_serializations x where x.provider_campaign_id=p.id and x.acknowledged_at is null) then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||g.id::text,0));
 select * into policy from app.sending_policy where id for update;
 if to_jsonb(policy) is distinct from g.policy_snapshot or policy.send_time_zone='Asia/Tokyo'
  or g.valid_until<=clock_timestamp()
  or exists(select 1 from app.scoped_sending_calendar_amendments where grant_id=g.id)
  or exists(select 1 from app.scoped_sending_calendar_amendments a where not exists(select 1 from app.scoped_sending_calendar_restorations r where r.calendar_id=a.calendar_id))
  or exists(select 1 from app.scoped_sending_grant_revocations where grant_id=g.id)
  or exists(select 1 from app.scoped_sending_stop_obligations where grant_id=g.id and reason in ('revoked','failure'))
  or exists(select 1 from app.scoped_sending_effect_admissions where grant_id=g.id)
  or not exists(select 1 from app.scoped_sending_campaign_bindings b where b.grant_id=g.id and b.external_campaign_id=m.external_id and b.create_control_request_id=q.id)
  or (select count(*) from app.scoped_sending_grant_members gm join app.campaign_memberships member
    on member.id=gm.campaign_membership_id and member.campaign_id=g.campaign_id
    join app.contact_methods contact on contact.id=gm.contact_method_id and contact.person_id=member.person_id
    where gm.grant_id=g.id and member.selected_contact_method_id=contact.id and member.status='email_eligible'
     and member.first_sent_at is null and contact.verification_status='verified' and contact.invalidated_at is null
     and lower(contact.normalized_value::text)=gm.contact_value)<>g.member_count
  or exists(select 1 from app.scoped_sending_grants x where x.id<>g.id and x.valid_until>clock_timestamp())
  or exists(select 1 from app.sending_release_authorizations)
  or exists(select 1 from app.mailbox_send_ledger l join app.scoped_sending_grant_days d on d.grant_id=g.id and d.policy_day=l.policy_day where l.sending_inbox_id=g.sending_inbox_id)
  or private.scoped_sending_workspace_has_unresolved_work(p.id) then return null;end if;
 select jsonb_agg(jsonb_build_object('policyDay',d.policy_day,'opensAt',w.window_start_at,'closesAt',w.window_end_at,'dailyAllowanceCeiling',d.daily_allowance_ceiling) order by d.policy_day),
  min(w.window_start_at),max(w.window_end_at) into days_value,from_value,until_value
 from app.scoped_sending_grant_days d cross join lateral private.sending_day_window(d.policy_day,'Asia/Tokyo',policy.window_start_minute,policy.window_end_minute,policy.send_weekdays) w where d.grant_id=g.id;
 if jsonb_array_length(days_value) is distinct from 3 or until_value>=g.valid_until
  or clock_timestamp()<from_value or clock_timestamp()>=(days_value->0->>'closesAt')::timestamptz then return null;end if;
 return jsonb_build_object('grantId',g.id,'campaignId',g.campaign_id,'sendingInboxId',g.sending_inbox_id,
  'providerConnectionId',g.provider_connection_id,'providerWorkspaceKey',g.provider_workspace_key,'providerCredentialSha256',g.provider_credential_sha256,
  'originalPolicy',to_jsonb(policy),'days',days_value,'validFrom',from_value,'validUntil',until_value)||jsonb_build_object('providerCampaignId',p.id,'externalCampaignId',m.external_id,'mailboxEmail',lower(i.email::text),
  'expectedName','provena:'||c.id::text||':'||i.id::text,'sourceVersionId',c.current_version_id,
  'acknowledgedSourceVersionId',s.source_version_id,'acknowledgedPayloadSha256',s.payload_hash,
  'acknowledgedSource',s.pinned_source_json,'acknowledgedDay',s.pinned_source_json->'day','acknowledgedDailyMaxLeads',30,
  'createControlRequestId',q.id,'serializationId',s.id,'mappingId',m.id,
  'campaignLockVersion',c.lock_version,'providerLockVersion',p.lock_version,'desiredGeneration',p.desired_generation,
  'nextControlOrdinal',p.next_control_ordinal,'connectionVersion',connection.updated_at,
  'mailboxVersion',i.updated_at,'actorVersion',actor.updated_at);
exception when invalid_text_representation then return null;
end
$function$;

create function private.prepare_scoped_sending_calendar(p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare snapshot jsonb;ticket app.scoped_sending_calendar_checks%rowtype;receipt app.scoped_sending_calendar_amendments%rowtype;now_value timestamptz;
begin
 if p_idempotency_key is null or p_correlation_id is null then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 select * into ticket from app.scoped_sending_calendar_checks where idempotency_key=p_idempotency_key;
 if ticket.id is not null then
  select * into receipt from app.scoped_sending_calendar_amendments where calendar_id=ticket.id;
  if receipt.calendar_id is not null and ticket.actor_member_id=p_actor_member_id and ticket.actor_auth_user_id=p_actor_auth_user_id
   and ticket.correlation_id=p_correlation_id and ticket.scope_sha256=encode(extensions.digest(p_scope::text,'sha256'),'hex')
   and exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
   return jsonb_build_object('schemaVersion',1,'outcome','replayed','grantId',receipt.grant_id,'providerCampaignId',ticket.provider_campaign_id,'calendarId',ticket.id);
  end if;
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
 end if;
 snapshot:=private.scoped_sending_calendar_snapshot(p_scope,p_actor_member_id,p_actor_auth_user_id);
 if snapshot is null then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 now_value:=date_trunc('milliseconds',clock_timestamp());
 if exists(select 1 from app.scoped_sending_calendar_checks where campaign_id=(snapshot->>'campaignId')::uuid and expires_at>now_value)
  or exists(select 1 from app.scoped_sending_calendar_checks where idempotency_key=p_idempotency_key) then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 insert into app.scoped_sending_calendar_checks(grant_id,campaign_id,provider_campaign_id,actor_member_id,actor_auth_user_id,
  idempotency_key,correlation_id,scope_sha256,snapshot_json,issued_at,expires_at)
 values((p_scope->>'grantId')::uuid,(snapshot->>'campaignId')::uuid,(snapshot->>'providerCampaignId')::uuid,p_actor_member_id,p_actor_auth_user_id,
  p_idempotency_key,p_correlation_id,encode(extensions.digest(p_scope::text,'sha256'),'hex'),snapshot,now_value,now_value+interval '60 seconds') returning * into ticket;
 return snapshot||jsonb_build_object('schemaVersion',1,'outcome','ready','calendarId',ticket.id,
  'expiresAt',to_char(ticket.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'historyThrough',to_char(ticket.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end
$function$;

create function private.scoped_sending_calendar_ticket_matches(p_id uuid,p_scope jsonb,p_member uuid,p_auth uuid,p_key uuid,p_correlation uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_calendar_checks%rowtype;snapshot jsonb;
begin
 select * into ticket from app.scoped_sending_calendar_checks where id=p_id;
 if ticket.id is null or ticket.actor_member_id is distinct from p_member or ticket.actor_auth_user_id is distinct from p_auth
  or ticket.idempotency_key is distinct from p_key or ticket.correlation_id is distinct from p_correlation
  or ticket.scope_sha256 is distinct from encode(extensions.digest(p_scope::text,'sha256'),'hex')
  or ticket.expires_at<=clock_timestamp() or exists(select 1 from app.scoped_sending_calendar_amendments where calendar_id=ticket.id) then return false;end if;
 snapshot:=private.scoped_sending_calendar_snapshot(p_scope,p_member,p_auth);
 return snapshot is not null and snapshot=ticket.snapshot_json and ticket.expires_at>clock_timestamp();
end
$function$;

create function private.admit_scoped_sending_calendar_history(p_calendar_id uuid,p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_calendar_checks%rowtype;admitted record;
begin
 if not private.scoped_sending_calendar_ticket_matches(p_calendar_id,p_scope,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id) then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 select * into ticket from app.scoped_sending_calendar_checks where id=p_calendar_id;
 select * into admitted from private.admit_sending_email_endpoint_read_internal((ticket.snapshot_json->>'providerConnectionId')::uuid,ticket.expires_at);
 return jsonb_build_object('schemaVersion',1,'outcome',case when admitted.outcome='admitted' then 'admitted' else 'refused' end);
end
$function$;

create function private.record_scoped_sending_calendar_history_cooldown(p_calendar_id uuid,p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid,p_retry_after_ms integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_calendar_checks%rowtype;connection_id uuid;next_retry timestamptz;
begin
 select * into ticket from app.scoped_sending_calendar_checks where id=p_calendar_id;
 if ticket.id is null or p_retry_after_ms is null or p_retry_after_ms not between 1 and 600000
  or ticket.actor_member_id is distinct from p_actor_member_id or ticket.actor_auth_user_id is distinct from p_actor_auth_user_id
  or ticket.idempotency_key is distinct from p_idempotency_key or ticket.correlation_id is distinct from p_correlation_id
  or ticket.scope_sha256 is distinct from encode(extensions.digest(p_scope::text,'sha256'),'hex')
  or clock_timestamp()>ticket.expires_at+interval '1 minute'
  or not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 connection_id:=(ticket.snapshot_json->>'providerConnectionId')::uuid;
 perform private.lock_sending_email_endpoint_budget(connection_id);
 next_retry:=least(greatest(private.sending_email_endpoint_cooldown(connection_id),clock_timestamp()+make_interval(secs=>p_retry_after_ms::double precision/1000)),
  clock_timestamp()+private.sending_email_endpoint_cooldown_horizon());
 insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
 values(connection_id,'sending_email_endpoint_cooldown_v1',jsonb_build_object('schemaVersion',1,'retryAt',next_retry))
 on conflict(provider_connection_id,resource_type) do update set cursor_json=excluded.cursor_json,updated_at=clock_timestamp();
 return '{"schemaVersion":1,"outcome":"recorded"}'::jsonb;
exception when invalid_text_representation or invalid_parameter_value then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

create function private.finish_scoped_sending_calendar(p_calendar_id uuid,p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid,p_observation jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_calendar_checks%rowtype;receipt app.scoped_sending_calendar_amendments%rowtype;
 approved jsonb;snapshot jsonb;grant_id_value uuid;
begin
 select * into ticket from app.scoped_sending_calendar_checks where id=p_calendar_id;
 if ticket.id is null or ticket.actor_member_id is distinct from p_actor_member_id or ticket.actor_auth_user_id is distinct from p_actor_auth_user_id
  or ticket.idempotency_key is distinct from p_idempotency_key or ticket.correlation_id is distinct from p_correlation_id
  or ticket.scope_sha256 is distinct from encode(extensions.digest(p_scope::text,'sha256'),'hex')
  or not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 -- Campaign lock serializes concurrent finalization and the original grant door.
 perform 1 from app.campaigns where id=ticket.campaign_id for update;
 select * into receipt from app.scoped_sending_calendar_amendments where calendar_id=ticket.id;
 if receipt.calendar_id is not null then
  if receipt.observation_json is distinct from p_observation then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
  return jsonb_build_object('schemaVersion',1,'outcome','replayed','grantId',receipt.grant_id,'providerCampaignId',ticket.provider_campaign_id,'calendarId',ticket.id);
 end if;
 if not private.scoped_sending_calendar_ticket_matches(p_calendar_id,p_scope,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id) then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 snapshot:=ticket.snapshot_json;
 if not private.scoped_json_has_keys(p_observation,array['externalCampaignId','mailboxEmail','payloadSha256','status','evergreen','stopOnReply',
  'openTracking','linkTracking','unsubscribeHeader','leadCount','leadsComplete','sentCount','historyComplete','historyThrough',
  'subsequenceCount','subsequencesComplete','inboundCount','inboundComplete'])
  or p_observation->>'externalCampaignId' is distinct from snapshot->>'externalCampaignId'
  or p_observation->>'mailboxEmail' is distinct from snapshot->>'mailboxEmail'
  or p_observation->>'payloadSha256' is distinct from snapshot->>'acknowledgedPayloadSha256'
  or coalesce(p_observation->>'status','') not in ('draft','paused')
  or p_observation->'evergreen' is distinct from 'false'::jsonb or p_observation->'stopOnReply' is distinct from 'true'::jsonb
  or p_observation->'openTracking' is distinct from 'false'::jsonb or p_observation->'linkTracking' is distinct from 'false'::jsonb
  or p_observation->'unsubscribeHeader' is distinct from 'false'::jsonb
  or p_observation->'leadCount' is distinct from '0'::jsonb or p_observation->'sentCount' is distinct from '0'::jsonb
  or p_observation->'inboundCount' is distinct from '0'::jsonb or p_observation->'subsequenceCount' is distinct from '0'::jsonb
  or p_observation->'leadsComplete' is distinct from 'true'::jsonb or p_observation->'historyComplete' is distinct from 'true'::jsonb
  or p_observation->'inboundComplete' is distinct from 'true'::jsonb or p_observation->'subsequencesComplete' is distinct from 'true'::jsonb
  or p_observation->>'historyThrough' is distinct from to_char(ticket.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 update app.sending_policy set send_time_zone='Asia/Tokyo',updated_at=clock_timestamp(),updated_by_member_id=p_actor_member_id where id;
 insert into app.scoped_sending_calendar_amendments(calendar_id,grant_id,original_policy_json,effective_policy_json,days_json,valid_from,valid_until,observation_json)
 select ticket.id,ticket.grant_id,snapshot->'originalPolicy',to_jsonb(policy),snapshot->'days',
  (snapshot->>'validFrom')::timestamptz,(snapshot->>'validUntil')::timestamptz,p_observation from app.sending_policy policy where id;
 insert into app.scoped_sending_stop_obligations(grant_id,policy_day,reason,due_at)
 select ticket.grant_id,(d->>'policyDay')::date,'calendar_close',(d->>'closesAt')::timestamptz from jsonb_array_elements(snapshot->'days') d;
 return jsonb_build_object('schemaVersion',1,'outcome','amended','grantId',ticket.grant_id,'providerCampaignId',ticket.provider_campaign_id,'calendarId',ticket.id);
exception when check_violation or unique_violation or foreign_key_violation or invalid_text_representation then
 return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

create function private.restore_expired_scoped_sending_calendar(p_grant_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare a app.scoped_sending_calendar_amendments%rowtype;policy app.sending_policy%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||p_grant_id::text,0));
 select * into a from app.scoped_sending_calendar_amendments where grant_id=p_grant_id;
 if a.calendar_id is null or clock_timestamp()<a.valid_until then return '{"schemaVersion":1,"outcome":"not_due"}'::jsonb;end if;
 if exists(select 1 from app.scoped_sending_calendar_restorations where calendar_id=a.calendar_id) then return '{"schemaVersion":1,"outcome":"replayed"}'::jsonb;end if;
 select * into policy from app.sending_policy where id for update;
 if to_jsonb(policy) is distinct from a.effective_policy_json then return '{"schemaVersion":1,"outcome":"conflict"}'::jsonb;end if;
 update app.sending_policy set send_time_zone=a.original_policy_json->>'send_time_zone',updated_at=clock_timestamp() where id returning * into policy;
 insert into app.scoped_sending_calendar_restorations(calendar_id,restored_policy_json) values(a.calendar_id,to_jsonb(policy));
 return '{"schemaVersion":1,"outcome":"restored"}'::jsonb;
end
$function$;

-- Project an amendment without mutating the immutable original grant or days.
-- All admission callers continue through the same canonical guarded authority.
do $projection$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.current_scoped_sending_authority(uuid,text)'::regprocedure);
 needle:='  select * into g from app.scoped_sending_grants where id=p_grant_id;';
 if strpos(definition,needle)=0 then raise exception 'Scoped grant projection changed.';end if;
 definition:=replace(definition,needle,needle||$patch$
  select coalesce(a.valid_from,g.valid_from),coalesce(a.valid_until,g.valid_until),coalesce(a.effective_policy_json,g.policy_snapshot)
   into g.valid_from,g.valid_until,g.policy_snapshot
   from (select 1) anchor left join app.scoped_sending_calendar_amendments a on a.grant_id=g.id;$patch$);
 needle:=$old$  select * into d from app.scoped_sending_grant_days where grant_id=g.id
    and policy_day=(now_value at time zone policy.send_time_zone)::date;$old$;
 if strpos(definition,needle)=0 then raise exception 'Scoped day projection changed.';end if;
 definition:=replace(definition,needle,$new$  select g.id,day.policy_day,day.opens_at,day.closes_at,day.daily_allowance_ceiling into d
  from (
   select original.policy_day,original.opens_at,original.closes_at,original.daily_allowance_ceiling
    from app.scoped_sending_grant_days original where original.grant_id=g.id
     and not exists(select 1 from app.scoped_sending_calendar_amendments where grant_id=g.id)
   union all
   select (entry->>'policyDay')::date,(entry->>'opensAt')::timestamptz,(entry->>'closesAt')::timestamptz,(entry->>'dailyAllowanceCeiling')::smallint
    from app.scoped_sending_calendar_amendments a cross join lateral jsonb_array_elements(a.days_json) entry where a.grant_id=g.id
  ) day where day.policy_day=(now_value at time zone policy.send_time_zone)::date;$new$);
 execute definition;
end
$projection$;

revoke all on function private.scoped_sending_calendar_snapshot(jsonb,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.scoped_sending_calendar_ticket_matches(uuid,jsonb,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.prepare_scoped_sending_calendar(jsonb,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.finish_scoped_sending_calendar(uuid,jsonb,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.admit_scoped_sending_calendar_history(uuid,jsonb,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.record_scoped_sending_calendar_history_cooldown(uuid,jsonb,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.restore_expired_scoped_sending_calendar(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.prepare_scoped_sending_calendar(jsonb,uuid,uuid,uuid,uuid) to provena_release_operator;
revoke execute on function private.prepare_scoped_sending_calendar(jsonb,uuid,uuid,uuid,uuid) from provena_migrator;
grant execute on function private.finish_scoped_sending_calendar(uuid,jsonb,uuid,uuid,uuid,uuid,jsonb) to provena_release_operator;
revoke execute on function private.finish_scoped_sending_calendar(uuid,jsonb,uuid,uuid,uuid,uuid,jsonb) from provena_migrator;
grant execute on function private.admit_scoped_sending_calendar_history(uuid,jsonb,uuid,uuid,uuid,uuid) to provena_release_operator;
revoke execute on function private.admit_scoped_sending_calendar_history(uuid,jsonb,uuid,uuid,uuid,uuid) from provena_migrator;
grant execute on function private.record_scoped_sending_calendar_history_cooldown(uuid,jsonb,uuid,uuid,uuid,uuid,integer) to provena_release_operator;
revoke execute on function private.record_scoped_sending_calendar_history_cooldown(uuid,jsonb,uuid,uuid,uuid,uuid,integer) from provena_migrator;
grant execute on function private.restore_expired_scoped_sending_calendar(uuid) to provena_release_operator;
revoke execute on function private.restore_expired_scoped_sending_calendar(uuid) from provena_migrator;
grant execute on function private.restore_expired_scoped_sending_calendar(uuid) to provena_worker;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921030000','20260920150000',null);
reset role;
commit;
