begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Adoption preserves the historical unscoped create. These rows are narrow
-- operator permission/evidence, never general provider capability evidence.
create table app.scoped_sending_adoption_checks (
 id uuid primary key default pg_catalog.gen_random_uuid(),
 campaign_id uuid not null references app.campaigns(id) on delete restrict,
 provider_campaign_id uuid not null references app.provider_campaigns(id) on delete restrict,
 actor_member_id uuid not null references app.members(id) on delete restrict,
 actor_auth_user_id uuid not null,
 idempotency_key uuid not null unique,
 correlation_id uuid not null,
 scope_sha256 text not null check(scope_sha256 ~ '^[a-f0-9]{64}$'),
 snapshot_json jsonb not null check(pg_catalog.jsonb_typeof(snapshot_json)='object'),
 issued_at timestamptz not null,
 expires_at timestamptz not null check(expires_at>issued_at and expires_at<=issued_at+interval '60 seconds')
);
create table app.scoped_sending_adoption_receipts (
 adoption_id uuid primary key references app.scoped_sending_adoption_checks(id) on delete restrict,
 grant_id uuid not null unique references app.scoped_sending_grants(id) on delete restrict,
 observation_json jsonb not null check(pg_catalog.jsonb_typeof(observation_json)='object'),
 recorded_at timestamptz not null default pg_catalog.clock_timestamp()
);
do $tables$
declare table_name text;
begin
 foreach table_name in array array['scoped_sending_adoption_checks','scoped_sending_adoption_receipts'] loop
  execute pg_catalog.format('alter table app.%I enable row level security',table_name);
  execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
  execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
  execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)',table_name);
  execute pg_catalog.format('create trigger immutable_scoped_history before update or delete on app.%I for each row execute function private.reject_scoped_sending_authority_mutation()',table_name);
 end loop;
end
$tables$;

-- Shared prepare/finalize lock order matches approval. No caller-supplied
-- provider ID or timestamp can establish association or freshness.
create function private.scoped_sending_adoption_snapshot(p_scope jsonb,p_member uuid,p_auth uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare c app.campaigns%rowtype;i app.sending_inboxes%rowtype;p app.provider_campaigns%rowtype;
 connection app.provider_connections%rowtype;m app.provider_object_mappings%rowtype;
 q app.provider_campaign_control_requests%rowtype;s app.provider_campaign_serializations%rowtype;
 actor app.members%rowtype; now_value timestamptz;
begin
 if not private.scoped_json_has_keys(p_scope,array['campaignId','sendingInboxId','providerConnectionId','sourceVersionId',
  'providerWorkspaceKey','providerCredentialSha256','payloadSha256','memberIds','members','days','validFrom','validUntil'])
  or p_scope->>'providerCredentialSha256' !~ '^sha256:[a-f0-9]{64}$'
  or p_scope->>'payloadSha256' !~ '^[a-f0-9]{64}$' then return null;end if;
 select * into actor from app.members where id=p_member and auth_user_id=p_auth and status='active' for share;
 if actor.id is null then return null;end if;
 select * into c from app.campaigns where id=(p_scope->>'campaignId')::uuid for update;
 if c.id is null or c.status<>'paused' or c.current_version_id is distinct from (p_scope->>'sourceVersionId')::uuid
  or exists(select 1 from app.scoped_sending_grants where campaign_id=c.id) then return null;end if;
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
  or p.launch_state not in ('created','paused') or p.desired_state not in ('inactive','paused')
  or coalesce(p.observed_state,'') not in ('inactive','paused') or p.observed_generation is distinct from p.desired_generation then return null;end if;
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
 return jsonb_build_object('providerCampaignId',p.id,'externalCampaignId',m.external_id,'mailboxEmail',lower(i.email::text),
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

create function private.scoped_sending_adoption_needs_workspace(p_scope jsonb,p_member uuid,p_auth uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $function$
begin
 if not private.scoped_json_has_keys(p_scope,array['campaignId','sendingInboxId','providerConnectionId','sourceVersionId',
  'providerWorkspaceKey','providerCredentialSha256','payloadSha256','memberIds','members','days','validFrom','validUntil'])
  or p_scope->>'providerCredentialSha256' !~ '^sha256:[a-f0-9]{64}$' then return false;end if;
 return exists(select 1 from app.members actor cross join app.campaigns c
  join app.provider_campaigns p on p.campaign_id=c.id and p.retired_at is null
  join app.sending_inboxes i on i.id=p.sending_inbox_id
  join app.sending_domains d on d.id=i.sending_domain_id
  join app.provider_connections connection on connection.id=p.provider_connection_id
  where actor.id=p_member and actor.auth_user_id=p_auth and actor.status='active'
   and c.id=(p_scope->>'campaignId')::uuid and c.status='paused' and c.current_version_id=(p_scope->>'sourceVersionId')::uuid
   and i.id=(p_scope->>'sendingInboxId')::uuid and i.retired_at is null and i.halted_at is null
   and d.role_id=c.role_id and d.retired_at is null and i.provider_connection_id=connection.id
   and p.provider_mapping_id is not null and p.launch_state in ('created','paused')
   and connection.id=(p_scope->>'providerConnectionId')::uuid and connection.provider='instantly'
   and connection.scope_type='global' and connection.scope_key='global' and connection.company_id is null
   and connection.status='connected' and connection.revoked_at is null and connection.last_error_code is null
   and connection.last_health_check_at between clock_timestamp()-interval '30 minutes' and clock_timestamp()+interval '1 minute'
   and nullif(btrim(connection.config_json->>'workspace_id'),'') is null
   and not exists(select 1 from app.scoped_sending_grants g where g.provider_connection_id=connection.id)
   and not exists(select 1 from app.sending_release_authorizations a where a.provider_connection_id=connection.id)
   and not exists(select 1 from app.sending_release_capability_evidence e where e.provider_connection_id=connection.id)
   and not exists(select 1 from app.idempotency_records e where e.scope='provider_effect:instantly' and e.status='processing'));
exception when invalid_text_representation then return false;
end
$function$;

create function private.prepare_scoped_sending_adoption(p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare snapshot jsonb;ticket app.scoped_sending_adoption_checks%rowtype;receipt app.scoped_sending_adoption_receipts%rowtype;now_value timestamptz;
begin
 if p_idempotency_key is null or p_correlation_id is null then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 select * into ticket from app.scoped_sending_adoption_checks where idempotency_key=p_idempotency_key;
 if ticket.id is not null then
  select * into receipt from app.scoped_sending_adoption_receipts where adoption_id=ticket.id;
  if receipt.adoption_id is not null and ticket.actor_member_id=p_actor_member_id and ticket.actor_auth_user_id=p_actor_auth_user_id
   and ticket.correlation_id=p_correlation_id and ticket.scope_sha256=encode(extensions.digest(p_scope::text,'sha256'),'hex')
   and exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
   return jsonb_build_object('schemaVersion',1,'outcome','replayed','grantId',receipt.grant_id,'providerCampaignId',ticket.provider_campaign_id);
  end if;
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
 end if;
 if private.scoped_sending_adoption_needs_workspace(p_scope,p_actor_member_id,p_actor_auth_user_id) then
  return '{"schemaVersion":1,"outcome":"workspace_required"}'::jsonb;end if;
 snapshot:=private.scoped_sending_adoption_snapshot(p_scope,p_actor_member_id,p_actor_auth_user_id);
 if snapshot is null then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 now_value:=date_trunc('milliseconds',clock_timestamp());
 if exists(select 1 from app.scoped_sending_adoption_checks where campaign_id=(p_scope->>'campaignId')::uuid and expires_at>now_value)
  or exists(select 1 from app.scoped_sending_adoption_checks where idempotency_key=p_idempotency_key) then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 insert into app.scoped_sending_adoption_checks(campaign_id,provider_campaign_id,actor_member_id,actor_auth_user_id,
  idempotency_key,correlation_id,scope_sha256,snapshot_json,issued_at,expires_at)
 values((p_scope->>'campaignId')::uuid,(snapshot->>'providerCampaignId')::uuid,p_actor_member_id,p_actor_auth_user_id,
  p_idempotency_key,p_correlation_id,encode(extensions.digest(p_scope::text,'sha256'),'hex'),snapshot,now_value,now_value+interval '60 seconds') returning * into ticket;
 return snapshot||jsonb_build_object('schemaVersion',1,'outcome','ready','adoptionId',ticket.id,
  'expiresAt',to_char(ticket.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'historyThrough',to_char(ticket.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end
$function$;

create function private.scoped_sending_adoption_ticket_matches(p_id uuid,p_scope jsonb,p_member uuid,p_auth uuid,p_key uuid,p_correlation uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_adoption_checks%rowtype;snapshot jsonb;
begin
 select * into ticket from app.scoped_sending_adoption_checks where id=p_id;
 if ticket.id is null or ticket.actor_member_id is distinct from p_member or ticket.actor_auth_user_id is distinct from p_auth
  or ticket.idempotency_key is distinct from p_key or ticket.correlation_id is distinct from p_correlation
  or ticket.scope_sha256 is distinct from encode(extensions.digest(p_scope::text,'sha256'),'hex')
  or ticket.expires_at<=clock_timestamp() or exists(select 1 from app.scoped_sending_adoption_receipts where adoption_id=ticket.id) then return false;end if;
 snapshot:=private.scoped_sending_adoption_snapshot(p_scope,p_member,p_auth);
 return snapshot is not null and snapshot=ticket.snapshot_json and ticket.expires_at>clock_timestamp();
end
$function$;

-- Reuse all existing cohort, policy, review, health and lifetime validation.
-- This private sibling changes only the pre-create-row refusal; the public
-- ordinary approval remains unable to adopt a mapping without fresh evidence.
do $approval$
declare definition text;needle text;replacement text;
begin
 definition:=pg_get_functiondef('private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 needle:='private.approve_scoped_sending_grant(p_scope jsonb,';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Adoption approval signature changed.';end if;
 definition:=replace(definition,needle,'private.approve_scoped_sending_adoption_grant(p_adoption_id uuid, p_scope jsonb,');
 needle:=$old$  if p.id is not null and (p.provider_connection_id<>connection.id
    or p.provider_mapping_id is not null or p.launch_state not in ('queued','creating')
    or exists(select 1 from app.provider_campaign_control_requests q
      where q.provider_campaign_id=p.id and q.state<>'abandoned')) then$old$;
 replacement:=$new$  if p.id is null or p.provider_mapping_id is null or not private.scoped_sending_adoption_ticket_matches(
    p_adoption_id,p_scope,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id) then$new$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Adoption approval boundary changed.';end if;
 execute replace(definition,needle,replacement);
end
$approval$;

create function private.admit_scoped_sending_adoption_history(p_adoption_id uuid,p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_adoption_checks%rowtype;admitted record;
begin
 if not private.scoped_sending_adoption_ticket_matches(p_adoption_id,p_scope,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id) then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 select * into ticket from app.scoped_sending_adoption_checks where id=p_adoption_id;
 select * into admitted from private.admit_sending_email_endpoint_read_internal((p_scope->>'providerConnectionId')::uuid,ticket.expires_at);
 return jsonb_build_object('schemaVersion',1,'outcome',case when admitted.outcome='admitted' then 'admitted' else 'refused' end);
end
$function$;

-- Provider 429 feedback cannot grant sending permission. Retain a late bounded
-- response for one minute after the read lease, then use the same shared budget
-- lock and cooldown representation as ordinary Sending and Triage history.
create function private.record_scoped_sending_adoption_history_cooldown(p_adoption_id uuid,p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid,p_retry_after_ms integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_adoption_checks%rowtype;connection_id uuid;next_retry timestamptz;
begin
 select * into ticket from app.scoped_sending_adoption_checks where id=p_adoption_id;
 if ticket.id is null or p_retry_after_ms is null or p_retry_after_ms not between 1 and 600000
  or ticket.actor_member_id is distinct from p_actor_member_id or ticket.actor_auth_user_id is distinct from p_actor_auth_user_id
  or ticket.idempotency_key is distinct from p_idempotency_key or ticket.correlation_id is distinct from p_correlation_id
  or ticket.scope_sha256 is distinct from encode(extensions.digest(p_scope::text,'sha256'),'hex')
  or clock_timestamp()>ticket.expires_at+interval '1 minute'
  or not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 connection_id:=(p_scope->>'providerConnectionId')::uuid;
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

create function private.finish_scoped_sending_adoption(p_adoption_id uuid,p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid,p_observation jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare ticket app.scoped_sending_adoption_checks%rowtype;receipt app.scoped_sending_adoption_receipts%rowtype;
 approved jsonb;snapshot jsonb;grant_id_value uuid;
begin
 select * into ticket from app.scoped_sending_adoption_checks where id=p_adoption_id;
 if ticket.id is null or ticket.actor_member_id is distinct from p_actor_member_id or ticket.actor_auth_user_id is distinct from p_actor_auth_user_id
  or ticket.idempotency_key is distinct from p_idempotency_key or ticket.correlation_id is distinct from p_correlation_id
  or ticket.scope_sha256 is distinct from encode(extensions.digest(p_scope::text,'sha256'),'hex')
  or not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 -- Campaign lock serializes concurrent finalization and the original grant door.
 perform 1 from app.campaigns where id=ticket.campaign_id for update;
 select * into receipt from app.scoped_sending_adoption_receipts where adoption_id=ticket.id;
 if receipt.adoption_id is not null then
  if receipt.observation_json is distinct from p_observation then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
  return jsonb_build_object('schemaVersion',1,'outcome','replayed','grantId',receipt.grant_id,'providerCampaignId',ticket.provider_campaign_id);
 end if;
 if not private.scoped_sending_adoption_ticket_matches(p_adoption_id,p_scope,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id) then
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
 approved:=private.approve_scoped_sending_adoption_grant(p_adoption_id,p_scope,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id);
 if approved->>'outcome' is distinct from 'approved' then
  raise exception using errcode='23514',message='Scoped adoption approval refused.';
 end if;
 grant_id_value:=(approved->>'grantId')::uuid;
 insert into app.scoped_sending_campaign_bindings(grant_id,external_campaign_id,create_control_request_id)
  values(grant_id_value,snapshot->>'externalCampaignId',(snapshot->>'createControlRequestId')::uuid);
 insert into app.scoped_sending_adoption_receipts(adoption_id,grant_id,observation_json)
  values(ticket.id,grant_id_value,p_observation);
 return approved;
exception when check_violation or unique_violation or foreign_key_violation or invalid_text_representation then
 return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

-- First-time account identity bootstrap from the operator's fresh authenticated
-- /workspaces/current read. This does not claim a webhook or sending capability.
create function private.bind_scoped_sending_adoption_workspace(p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid,p_observed_workspace_id text)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare c app.campaigns%rowtype;i app.sending_inboxes%rowtype;connection app.provider_connections%rowtype;
 existing_workspace text;now_value timestamptz;
begin
 if p_idempotency_key is null or p_correlation_id is null
  or not private.scoped_json_has_keys(p_scope,array['campaignId','sendingInboxId','providerConnectionId','sourceVersionId',
   'providerWorkspaceKey','providerCredentialSha256','payloadSha256','memberIds','members','days','validFrom','validUntil'])
  or p_observed_workspace_id is null or p_observed_workspace_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or p_scope->>'providerWorkspaceKey' is distinct from p_observed_workspace_id
  or p_scope->>'providerCredentialSha256' !~ '^sha256:[a-f0-9]{64}$' then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
 if not found then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 select * into c from app.campaigns where id=(p_scope->>'campaignId')::uuid for update;
 if c.id is null or c.status<>'paused' or c.current_version_id is distinct from (p_scope->>'sourceVersionId')::uuid then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d on d.id=inbox.sending_domain_id
  where inbox.id=(p_scope->>'sendingInboxId')::uuid and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;
 if i.id is null or i.retired_at is not null or i.halted_at is not null or i.company_id<>c.company_id
  or i.provider_connection_id is distinct from (p_scope->>'providerConnectionId')::uuid then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 -- Serialize with general and scoped authority minting/revocation for this account.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sending_release_account:'||i.provider_connection_id::text,0));
 select * into connection from app.provider_connections where id=i.provider_connection_id for update;
 now_value:=clock_timestamp();
 if connection.id is null or connection.provider<>'instantly' or connection.scope_type<>'global' or connection.scope_key<>'global'
  or connection.company_id is not null or connection.status<>'connected' or connection.revoked_at is not null
  or connection.last_error_code is not null or connection.last_health_check_at is null
  or connection.last_health_check_at not between now_value-interval '30 minutes' and now_value+interval '1 minute' then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 existing_workspace:=nullif(btrim(connection.config_json->>'workspace_id'),'');
 if existing_workspace is not null then
  return jsonb_build_object('schemaVersion',1,'outcome',case when existing_workspace=p_observed_workspace_id then 'replayed' else 'refused' end);
 end if;
 if exists(select 1 from app.scoped_sending_grants where provider_connection_id=connection.id)
  or exists(select 1 from app.sending_release_authorizations where provider_connection_id=connection.id)
  or exists(select 1 from app.sending_release_capability_evidence where provider_connection_id=connection.id)
  or exists(select 1 from app.idempotency_records where scope='provider_effect:instantly' and status='processing') then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
 update app.provider_connections set config_json=coalesce(config_json,'{}'::jsonb)||jsonb_build_object('workspace_id',p_observed_workspace_id),
  updated_at=clock_timestamp() where id=connection.id;
 insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
 values('sending.adoption_workspace_bound','provider_connection',connection.id,'member',p_actor_member_id,p_correlation_id,
  jsonb_build_object('providerConnectionId',connection.id,'campaignId',c.id,'sendingInboxId',i.id,
   'providerWorkspaceId',p_observed_workspace_id,'idempotencyKey',p_idempotency_key),clock_timestamp());
 return '{"schemaVersion":1,"outcome":"bound"}'::jsonb;
exception when invalid_text_representation or check_violation or foreign_key_violation then
 return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

revoke all on function private.scoped_sending_adoption_needs_workspace(jsonb,uuid,uuid),
 private.record_scoped_sending_adoption_history_cooldown(uuid,jsonb,uuid,uuid,uuid,uuid,integer),
 private.bind_scoped_sending_adoption_workspace(jsonb,uuid,uuid,uuid,uuid,text),
 private.scoped_sending_adoption_snapshot(jsonb,uuid,uuid),
 private.scoped_sending_adoption_ticket_matches(uuid,jsonb,uuid,uuid,uuid,uuid),
 private.approve_scoped_sending_adoption_grant(uuid,jsonb,uuid,uuid,uuid,uuid),
 private.prepare_scoped_sending_adoption(jsonb,uuid,uuid,uuid,uuid),
 private.admit_scoped_sending_adoption_history(uuid,jsonb,uuid,uuid,uuid,uuid),
 private.finish_scoped_sending_adoption(uuid,jsonb,uuid,uuid,uuid,uuid,jsonb)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
-- SECURITY DEFINER functions are owned by the migration role; remove direct
-- operator access to the internal helpers while keeping them callable inside.
grant execute on function private.record_scoped_sending_adoption_history_cooldown(uuid,jsonb,uuid,uuid,uuid,uuid,integer),
 private.bind_scoped_sending_adoption_workspace(jsonb,uuid,uuid,uuid,uuid,text),
 private.prepare_scoped_sending_adoption(jsonb,uuid,uuid,uuid,uuid),
 private.admit_scoped_sending_adoption_history(uuid,jsonb,uuid,uuid,uuid,uuid),
 private.finish_scoped_sending_adoption(uuid,jsonb,uuid,uuid,uuid,uuid,jsonb) to provena_release_operator;
revoke execute on function private.record_scoped_sending_adoption_history_cooldown(uuid,jsonb,uuid,uuid,uuid,uuid,integer),
 private.bind_scoped_sending_adoption_workspace(jsonb,uuid,uuid,uuid,uuid,text),
 private.prepare_scoped_sending_adoption(jsonb,uuid,uuid,uuid,uuid),
 private.admit_scoped_sending_adoption_history(uuid,jsonb,uuid,uuid,uuid,uuid),
 private.finish_scoped_sending_adoption(uuid,jsonb,uuid,uuid,uuid,uuid,jsonb) from provena_migrator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
 values('20260921010000','20260920150000',null);

reset role;
commit;
