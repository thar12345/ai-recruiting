begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

alter table app.sending_inboxes
 add column identity_revision bigint not null default 1 check(identity_revision>0),
 add column identity_verified_revision bigint,
 add column identity_observed_mapping_id uuid references app.provider_object_mappings(id),
 add column identity_observed_connection_id uuid references app.provider_connections(id),
 add column identity_observed_at timestamptz,
 add column identity_observation_status text not null default 'pending' check(identity_observation_status in ('pending','verified','mismatch'));

create function private.invalidate_sending_mailbox_identity()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
 if row(new.first_name,new.last_name,new.title,new.email,new.provider_mapping_id,new.provider_connection_id)
   is distinct from row(old.first_name,old.last_name,old.title,old.email,old.provider_mapping_id,old.provider_connection_id) then
  new.identity_revision:=old.identity_revision+1;
  new.identity_verified_revision:=null;
  new.identity_observed_mapping_id:=null;
  new.identity_observed_connection_id:=null;
  new.identity_observed_at:=null;
  new.identity_observation_status:='pending';
 end if;
 return new;
end $fn$;
create trigger sending_mailbox_identity_invalidation before update on app.sending_inboxes
 for each row execute function private.invalidate_sending_mailbox_identity();

create function private.sending_mailbox_identity_status(p_inbox_id uuid)
returns text language sql stable security definer set search_path='' as $fn$
 select case when i.identity_verified_revision is distinct from i.identity_revision
   or i.identity_observed_mapping_id is distinct from i.provider_mapping_id
   or i.identity_observed_connection_id is distinct from i.provider_connection_id
   or i.provider_mapping_id is null or i.provider_connection_id is null
   or i.identity_observed_at is null
   or i.identity_observed_at < pg_catalog.statement_timestamp()-interval '30 minutes'
   or not exists(select 1 from app.provider_object_mappings m where m.id=i.provider_mapping_id
      and m.provider_connection_id=i.provider_connection_id and m.external_id=i.email::text
      and m.deleted_at is null and m.object_type='email_account' and m.internal_type='sending_inbox' and m.internal_id=i.id)
   then 'pending' else i.identity_observation_status end
 from app.sending_inboxes i where i.id=p_inbox_id
$fn$;
create function private.sending_mailbox_identity_verified(p_inbox_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $fn$
begin
 return coalesce(private.sending_mailbox_identity_status(p_inbox_id)='verified',false);
end $fn$;
create function private.record_sending_mailbox_identity_observation(p_inbox_id uuid,p_revision bigint,p_mapping_id uuid,
 p_email text,p_first_name text,p_last_name text,p_observed_at timestamptz)
returns text language plpgsql volatile security definer set search_path='' as $fn$
declare i app.sending_inboxes%rowtype; status_value text;now_value timestamptz:=pg_catalog.clock_timestamp();
begin
 select * into i from app.sending_inboxes where id=p_inbox_id for update;
 if i.id is null or i.retired_at is not null or p_revision is distinct from i.identity_revision
  or p_mapping_id is null or p_mapping_id is distinct from i.provider_mapping_id
  or p_email is distinct from i.email::text or p_first_name is null or p_last_name is null
  or p_observed_at is null or p_observed_at<now_value-interval '5 minutes' or p_observed_at>now_value+interval '5 seconds'
  or p_observed_at<coalesce(i.identity_observed_at,'-infinity'::timestamptz)
  or not exists(select 1 from app.provider_object_mappings m join app.provider_connections c on c.id=m.provider_connection_id
    where m.id=p_mapping_id and m.provider_connection_id=i.provider_connection_id and m.external_id=i.email::text
      and m.deleted_at is null and m.object_type='email_account' and m.internal_type='sending_inbox' and m.internal_id=i.id
      and c.provider='instantly' and c.scope_type='global' and c.scope_key='global' and c.revoked_at is null)
 then return 'stale';end if;
 status_value:=case when btrim(p_first_name)=btrim(i.first_name) and btrim(p_last_name)=btrim(i.last_name) then 'verified' else 'mismatch' end;
 update app.sending_inboxes set identity_verified_revision=i.identity_revision,
  identity_observed_mapping_id=i.provider_mapping_id,identity_observed_connection_id=i.provider_connection_id,
  identity_observed_at=p_observed_at,identity_observation_status=status_value where id=i.id;
 return status_value;
end $fn$;

-- Read projection adds a separate identity operand. Warm-up facts remain factual.
alter function private.load_sending_inboxes(uuid,uuid,uuid) rename to load_sending_inboxes_pre_identity;
create function private.load_sending_inboxes(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_sending_domain_id uuid)
returns table (
  inbox_id uuid,
  inbox_local_part text,
  inbox_email text,
  inbox_first_name text,
  inbox_last_name text,
  inbox_title text,
  inbox_warmup_status app.inbox_warmup_status,
  inbox_warmup_enabled boolean,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_warmup_sent_count integer,
  inbox_warmup_inbox_count integer,
  inbox_slow_ramp_enabled boolean,
  inbox_provider_reported_daily_cap smallint,
  inbox_safe_to_send_at timestamptz,
  inbox_health_status text,
  inbox_last_health_sync_at timestamptz,
  inbox_has_sent boolean,
  inbox_retired_at timestamptz,
  inbox_identity_status text
)
language sql stable security definer set search_path='' as $fn$
 select old.*,private.sending_mailbox_identity_status(old.inbox_id) from private.load_sending_inboxes_pre_identity(p_actor_member_id,p_actor_auth_user_id,p_sending_domain_id) old
$fn$;
alter function private.list_sending_inboxes_for_provider_sync(integer) rename to list_sending_inboxes_for_provider_sync_pre_identity;
create function private.list_sending_inboxes_for_provider_sync(p_limit integer)
returns table(sending_inbox_id uuid,sending_domain_id uuid,email text,first_name text,last_name text,title text,
 warmup_status text,has_sent boolean,provider_mapping_id uuid,last_health_sync_at timestamptz,identity_revision bigint)
language sql volatile security definer set search_path='' as $fn$
 select old.*,i.identity_revision from private.list_sending_inboxes_for_provider_sync_pre_identity(p_limit) old
 join app.sending_inboxes i on i.id=old.sending_inbox_id
$fn$;
alter function private.list_scoped_sending_sync_mailboxes(uuid,text) rename to list_scoped_sending_sync_mailboxes_pre_identity;
create function private.list_scoped_sending_sync_mailboxes(p_grant_id uuid,p_credential_sha256 text)
returns table(sending_inbox_id uuid,sending_domain_id uuid,email text,first_name text,last_name text,title text,
 warmup_status text,has_sent boolean,provider_mapping_id uuid,last_health_sync_at timestamptz,identity_revision bigint)
language sql volatile security definer set search_path='' as $fn$
 select old.*,i.identity_revision from private.list_scoped_sending_sync_mailboxes_pre_identity(p_grant_id,p_credential_sha256) old
 join app.sending_inboxes i on i.id=old.sending_inbox_id
$fn$;

grant execute on function private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid) to provena_migrator;
-- Scope/authority gates are positive-only. Provider discovery and reconciliation
-- continue to return evidence; negative Pause/Stop functions do not use this gate.
do $gates$
declare definition text;needle text;
begin
 select pg_get_functiondef('private.scoped_sending_positive_scope_allows(uuid)'::regprocedure) into definition;
 needle:='  select * into g from app.scoped_sending_grants where campaign_id=p.campaign_id;';
 if position(needle in definition)=0 then raise exception 'Identity positive gate patch drift';end if;
 execute replace(definition,needle,'  if not private.sending_mailbox_identity_verified(p.sending_inbox_id) then return false;end if;'||chr(10)||needle);
 select pg_get_functiondef('private.current_scoped_sending_authority(uuid,text)'::regprocedure) into definition;
 needle:='  select * into i from app.sending_inboxes where id=g.sending_inbox_id;';
 if position(needle in definition)=0 then raise exception 'Identity scoped authority patch drift';end if;
 execute replace(definition,needle,needle||chr(10)||'  if not private.sending_mailbox_identity_verified(i.id) then return null;end if;');
 select pg_get_functiondef('private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)'::regprocedure) into definition;
 needle:='begin';
 execute replace(definition,needle,needle||chr(10)||$patch$
  if not exists(select 1 from app.provider_campaign_control_requests q join app.provider_campaigns p on p.id=q.provider_campaign_id
    where q.id=p_control_request_id and private.sending_mailbox_identity_verified(p.sending_inbox_id)) then
    return '{"schemaVersion":1,"outcome":"denied","reason":"authorization_missing"}'::jsonb;
  end if;
$patch$);
 -- Reservation also requires proof; it must not consume capacity while identity is pending.
 select pg_get_functiondef('private.release_members(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure) into definition;
 needle:='  select * into p from app.provider_campaigns where id=p_provider_campaign_id;';
 if position(needle in definition)=0 then raise exception 'Identity release gate patch drift';end if;
 execute replace(definition,needle,needle||chr(10)||$patch$
  if not private.sending_mailbox_identity_verified(p.sending_inbox_id) then
    return query select 'send_check_unavailable'::text,null::uuid,null::integer,null::jsonb,null::date;return;
  end if;
$patch$);
 select pg_get_functiondef('private.launch_campaign(uuid,uuid,uuid,bigint,uuid)'::regprocedure) into definition;
 needle:='    and inbox_row.warmup_enabled';
 if position(needle in definition)=0 then raise exception 'Identity launch selection patch drift';end if;
 definition:=replace(definition,needle,needle||chr(10)||'    and private.sending_mailbox_identity_verified(inbox_row.id)');
 needle:='  if pg_catalog.array_length(gates, 1) is not null then';
 if position(needle in definition)=0 then raise exception 'Identity launch gate patch drift';end if;
 definition:=replace(definition,needle,$patch$
  if not exists(select 1 from app.sending_inboxes i join app.sending_domains d on d.id=i.sending_domain_id
    where d.role_id=campaign_record.role_id and i.retired_at is null and private.sending_mailbox_identity_verified(i.id)) then
    gates:=array_append(gates,'sender_identity');
  end if;
$patch$||needle);
 execute definition;
 select pg_get_functiondef('private.triage_reply_mailbox_refusal(uuid,uuid)'::regprocedure) into definition;
 needle:='when inbox_row.id is null';
 if position(needle in definition)=0 then raise exception 'Identity reply readiness patch drift';end if;
 execute replace(definition,needle,needle||$patch$ or private.sending_mailbox_identity_status(inbox_row.id) is distinct from 'verified'$patch$);
 select pg_get_functiondef('private.queue_ready_provider_campaign_joins(integer)'::regprocedure) into definition;
 needle:='and i.warmup_enabled';
 if position(needle in definition)=0 then raise exception 'Identity join gate patch drift';end if;
 execute replace(definition,needle,needle||' and private.sending_mailbox_identity_verified(i.id)');
end
$gates$;
revoke execute on function private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid) from provena_migrator;

create table app.sending_mailbox_identity_alignments(
 id uuid primary key default pg_catalog.gen_random_uuid(),
 grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
 sending_inbox_id uuid not null references app.sending_inboxes(id) on delete restrict,
 actor_member_id uuid not null references app.members(id) on delete restrict,
 actor_auth_user_id uuid not null,
 idempotency_key uuid not null unique,
 correlation_id uuid not null,
 identity_revision bigint not null check(identity_revision>0),
 provider_mapping_id uuid not null references app.provider_object_mappings(id) on delete restrict,
 provider_connection_id uuid not null references app.provider_connections(id) on delete restrict,
 request_json jsonb not null check(jsonb_typeof(request_json)='object'),
 snapshot_json jsonb not null check(jsonb_typeof(snapshot_json)='object'),
 issued_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 claim_generation bigint not null check(claim_generation>0),
 dispatched_at timestamptz,
 confirmed_at timestamptz
);
create table app.sending_mailbox_identity_alignment_receipts(
 alignment_id uuid primary key references app.sending_mailbox_identity_alignments(id) on delete restrict,
 identity_revision bigint not null check(identity_revision>0),
 provider_mapping_id uuid not null references app.provider_object_mappings(id) on delete restrict,
 recorded_at timestamptz not null default clock_timestamp()
);
alter table app.sending_mailbox_identity_alignments enable row level security;
alter table app.sending_mailbox_identity_alignment_receipts enable row level security;
revoke all on app.sending_mailbox_identity_alignments,app.sending_mailbox_identity_alignment_receipts from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.sending_mailbox_identity_alignments,app.sending_mailbox_identity_alignment_receipts to provena_backup;
create policy backup_select on app.sending_mailbox_identity_alignments for select to provena_backup using(true);
create policy backup_select on app.sending_mailbox_identity_alignment_receipts for select to provena_backup using(true);
create trigger immutable_identity_alignment_receipt before update or delete on app.sending_mailbox_identity_alignment_receipts
 for each row execute function private.reject_scoped_sending_authority_mutation();

create function private.sending_mailbox_alignment_snapshot(p_request jsonb,p_member uuid,p_auth uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare g app.scoped_sending_grants%rowtype;i app.sending_inboxes%rowtype;c app.provider_connections%rowtype;
 m app.provider_object_mappings%rowtype;now_value timestamptz:=clock_timestamp();
begin
 if not private.scoped_json_has_keys(p_request,array['grantId','providerCredentialSha256'])
 or coalesce(p_request->>'grantId','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 or not exists(select 1 from app.members where id=p_member and auth_user_id=p_auth and status='active') then return null;end if;
 perform 1 from app.members where id=p_member and auth_user_id=p_auth and status='active' for share;
 if not found then return null;end if;
 select * into g from app.scoped_sending_grants where id=(p_request->>'grantId')::uuid;
 if g.id is null or g.provider_credential_sha256 is distinct from p_request->>'providerCredentialSha256'
 or now_value>=g.valid_until or exists(select 1 from app.scoped_sending_grant_revocations where grant_id=g.id)
 or exists(select 1 from app.scoped_sending_stop_obligations where grant_id=g.id and reason='failure')
 or exists(select 1 from app.scoped_sending_calendar_amendments a where a.grant_id=g.id and now_value>=a.valid_until)
 then return null;end if;
 -- Same campaign/provider -> inbox -> connection ordering as positive preparation.
 perform 1 from app.campaigns where id=g.campaign_id for update;
 perform 1 from app.provider_campaigns where id=g.provider_campaign_id for update;
 select * into i from app.sending_inboxes where id=g.sending_inbox_id for update;
 select * into c from app.provider_connections where id=g.provider_connection_id for update;
 select * into m from app.provider_object_mappings where id=i.provider_mapping_id;
 perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||g.id::text,0));
 now_value:=clock_timestamp();
 if now_value>=g.valid_until or exists(select 1 from app.scoped_sending_grant_revocations where grant_id=g.id)
 or exists(select 1 from app.scoped_sending_stop_obligations where grant_id=g.id and reason='failure')
 or exists(select 1 from app.scoped_sending_calendar_amendments a where a.grant_id=g.id and now_value>=a.valid_until)
 then return null;end if;
 if i.id is null or i.retired_at is not null or i.provider_connection_id is distinct from g.provider_connection_id
 or m.id is null or m.provider_connection_id<>c.id or m.external_id is distinct from i.email::text
 or m.deleted_at is not null or m.object_type<>'email_account' or m.internal_type<>'sending_inbox' or m.internal_id<>i.id
 or c.status<>'connected' or c.revoked_at is not null or c.last_error_code is not null
 or c.provider<>'instantly' or c.scope_type<>'global' or c.scope_key<>'global' or c.company_id is not null
 or c.last_health_check_at is null or c.last_health_check_at<now_value-interval '30 minutes'
 or nullif(btrim(c.config_json->>'workspace_id'),'') is distinct from g.provider_workspace_key then return null;end if;
 return jsonb_build_object('grantId',g.id,'sendingInboxId',i.id,'providerConnectionId',c.id,
  'providerMappingId',m.id,'providerWorkspaceKey',g.provider_workspace_key,'mailboxEmail',i.email::text,
  'firstName',i.first_name,'lastName',i.last_name,'identityRevision',i.identity_revision::text);
end $fn$;

create function private.prepare_sending_mailbox_identity_alignment(p_request jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare snapshot jsonb;t app.sending_mailbox_identity_alignments%rowtype;claimed record;new_id uuid:=gen_random_uuid();
begin
 if p_idempotency_key is null or p_correlation_id is null then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 snapshot:=private.sending_mailbox_alignment_snapshot(p_request,p_actor_member_id,p_actor_auth_user_id);
 if snapshot is null then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 select * into t from app.sending_mailbox_identity_alignments where idempotency_key=p_idempotency_key for update;
 if t.id is not null then
  if t.request_json is distinct from p_request or t.actor_member_id<>p_actor_member_id or t.actor_auth_user_id<>p_actor_auth_user_id
   or t.correlation_id<>p_correlation_id or t.snapshot_json is distinct from snapshot then return '{"schemaVersion":1,"outcome":"refused"}';end if;
  if t.confirmed_at is not null then return jsonb_build_object('schemaVersion',1,'outcome','replayed','alignmentId',t.id,'grantId',t.grant_id,'sendingInboxId',t.sending_inbox_id);end if;
  new_id:=t.id;
 elsif exists(select 1 from app.sending_mailbox_identity_alignments a where a.sending_inbox_id=(snapshot->>'sendingInboxId')::uuid and a.confirmed_at is null) then
  return '{"schemaVersion":1,"outcome":"refused"}';
 end if;
 select * into claimed from private.claim_provider_effect_fenced('provider_effect:instantly','v1|instantly_mailbox_alignment|'||new_id::text,
  encode(extensions.digest(convert_to(snapshot::text,'UTF8'),'sha256'),'hex'),60,new_id);
 if claimed.outcome not in ('claimed','expired_claim') then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 if t.id is null then
  insert into app.sending_mailbox_identity_alignments(id,grant_id,sending_inbox_id,actor_member_id,actor_auth_user_id,idempotency_key,correlation_id,
   identity_revision,provider_mapping_id,provider_connection_id,request_json,snapshot_json,expires_at,claim_generation)
  values(new_id,(snapshot->>'grantId')::uuid,(snapshot->>'sendingInboxId')::uuid,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id,
   (snapshot->>'identityRevision')::bigint,(snapshot->>'providerMappingId')::uuid,(snapshot->>'providerConnectionId')::uuid,p_request,snapshot,claimed.lease_expires_at,claimed.claim_generation)
  returning * into t;
 else
  update app.sending_mailbox_identity_alignments set expires_at=claimed.lease_expires_at,claim_generation=claimed.claim_generation where id=t.id returning * into t;
 end if;
 return (snapshot-'providerMappingId')||jsonb_build_object('schemaVersion',1,'outcome','ready','alignmentId',t.id,'expiresAt',t.expires_at,
  'claimGeneration',t.claim_generation::text,'mode',case when t.dispatched_at is null then 'perform' else 'reconcile_only' end);
end $fn$;

create function private.sending_mailbox_alignment_ticket(p_id uuid,p_member uuid,p_auth uuid,p_key uuid,p_correlation uuid,p_generation bigint)
returns app.sending_mailbox_identity_alignments language plpgsql volatile security definer set search_path='' as $fn$
declare t app.sending_mailbox_identity_alignments%rowtype;snapshot jsonb;e app.idempotency_records%rowtype;
begin
 select * into t from app.sending_mailbox_identity_alignments where id=p_id;
 if t.id is null or t.actor_member_id is distinct from p_member or t.actor_auth_user_id is distinct from p_auth
 or t.idempotency_key is distinct from p_key or t.correlation_id is distinct from p_correlation
 or t.claim_generation is distinct from p_generation then return null;end if;
 snapshot:=private.sending_mailbox_alignment_snapshot(t.request_json,p_member,p_auth);
 select * into t from app.sending_mailbox_identity_alignments where id=p_id for update;
 if snapshot is null or snapshot is distinct from t.snapshot_json
 or t.actor_member_id is distinct from p_member or t.actor_auth_user_id is distinct from p_auth
 or t.idempotency_key is distinct from p_key or t.correlation_id is distinct from p_correlation
 or t.claim_generation is distinct from p_generation then return null;end if;
 if t.confirmed_at is not null then return t;end if;
 select * into e from app.idempotency_records where scope='provider_effect:instantly' and idempotency_key='v1|instantly_mailbox_alignment|'||t.id::text for update;
 if t.expires_at<=clock_timestamp() or e.status is distinct from 'processing' or e.claim_token is distinct from t.id
 or e.claim_generation is distinct from t.claim_generation then return null;end if;
 return t;
end $fn$;

create function private.admit_sending_mailbox_identity_alignment(p_alignment_id uuid,p_actor_member_id uuid,p_actor_auth_user_id uuid,p_idempotency_key uuid,p_correlation_id uuid,p_claim_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare t app.sending_mailbox_identity_alignments%rowtype;
begin
 t:=private.sending_mailbox_alignment_ticket(p_alignment_id,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id,p_claim_generation);
 if t.id is null or t.confirmed_at is not null or t.dispatched_at is not null then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 update app.sending_mailbox_identity_alignments set dispatched_at=clock_timestamp() where id=t.id;
 return jsonb_build_object('schemaVersion',1,'outcome','admitted','expiresAt',t.expires_at);
end $fn$;

create function private.finish_sending_mailbox_identity_alignment(p_alignment_id uuid,p_actor_member_id uuid,p_actor_auth_user_id uuid,p_idempotency_key uuid,p_correlation_id uuid,p_claim_generation bigint,p_observation jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare t app.sending_mailbox_identity_alignments%rowtype;status_value text;
begin
 t:=private.sending_mailbox_alignment_ticket(p_alignment_id,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id,p_claim_generation);
 if t.id is null then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 if p_observation is distinct from jsonb_build_object('email',t.snapshot_json->>'mailboxEmail','firstName',t.snapshot_json->>'firstName','lastName',t.snapshot_json->>'lastName') then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 if t.confirmed_at is not null then return jsonb_build_object('schemaVersion',1,'outcome','replayed','alignmentId',t.id,'grantId',t.grant_id,'sendingInboxId',t.sending_inbox_id);end if;
 status_value:=private.record_sending_mailbox_identity_observation(t.sending_inbox_id,t.identity_revision,t.provider_mapping_id,
  p_observation->>'email',p_observation->>'firstName',p_observation->>'lastName',clock_timestamp());
 if status_value<>'verified' then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 if not private.settle_provider_effect_fenced('provider_effect:instantly','v1|instantly_mailbox_alignment|'||t.id::text,t.id,t.claim_generation,'completed',t.snapshot_json->>'mailboxEmail','sending_inbox',null) then
  raise exception 'Identity effect fence changed';end if;
 insert into app.sending_mailbox_identity_alignment_receipts(alignment_id,identity_revision,provider_mapping_id) values(t.id,t.identity_revision,t.provider_mapping_id);
 update app.sending_mailbox_identity_alignments set confirmed_at=clock_timestamp() where id=t.id;
 insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,before_json,after_json,occurred_at)
 values('sending.mailbox_identity_aligned','sending_inbox',t.sending_inbox_id,'member',t.actor_member_id,t.correlation_id,null,
  jsonb_build_object('alignmentId',t.id,'identityRevision',t.identity_revision),clock_timestamp());
 return jsonb_build_object('schemaVersion',1,'outcome','confirmed','alignmentId',t.id,'grantId',t.grant_id,'sendingInboxId',t.sending_inbox_id);
end $fn$;

-- Every helper/old alias is private; release operators get only the bounded
-- actor-, scope-, revision- and effect-fenced alignment doors.
do $acl$
declare fn regprocedure;
begin
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private'
 and (p.proname in ('invalidate_sending_mailbox_identity','sending_mailbox_identity_status','sending_mailbox_identity_verified','record_sending_mailbox_identity_observation',
 'sending_mailbox_alignment_snapshot','sending_mailbox_alignment_ticket','prepare_sending_mailbox_identity_alignment','admit_sending_mailbox_identity_alignment','finish_sending_mailbox_identity_alignment',
 'load_sending_inboxes','load_sending_inboxes_pre_identity','list_sending_inboxes_for_provider_sync','list_sending_inboxes_for_provider_sync_pre_identity',
 'list_scoped_sending_sync_mailboxes','list_scoped_sending_sync_mailboxes_pre_identity')) loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',fn);
 end loop;
end $acl$;
grant execute on function private.load_sending_inboxes(uuid,uuid,uuid) to provena_web;
grant execute on function private.list_sending_inboxes_for_provider_sync(integer),private.list_scoped_sending_sync_mailboxes(uuid,text),
 private.record_sending_mailbox_identity_observation(uuid,bigint,uuid,text,text,text,timestamptz) to provena_worker;
grant execute on function private.prepare_sending_mailbox_identity_alignment(jsonb,uuid,uuid,uuid,uuid),
 private.admit_sending_mailbox_identity_alignment(uuid,uuid,uuid,uuid,uuid,bigint),private.finish_sending_mailbox_identity_alignment(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) to provena_release_operator;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921100000','20260921100000',null);
reset role;
commit;
