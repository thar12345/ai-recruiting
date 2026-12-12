begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

alter table app.sending_inboxes
  add column client_connection_status text,
  add column client_connection_lock_version bigint not null default 0,
  add constraint sending_inboxes_client_connection_status_check check (
    client_connection_status is null or (origin='client_connected' and client_connection_status in ('connected','disconnecting','disconnected'))),
  add constraint sending_inboxes_client_connection_version_check check(client_connection_lock_version>=0);
comment on column app.sending_inboxes.client_connection_status is 'Connection lifecycle fence independent of health and historical role assignments. Only connected permits new provider sends.';
comment on column app.sending_inboxes.client_connection_lock_version is 'Member compare-and-set version for assignment and disconnection.';

create table app.client_mailbox_invitations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid,
  email text not null,
  first_name text not null,
  last_name text not null,
  title text not null,
  token_hash text not null,
  admin_token_hash text not null,
  status text not null default 'pending',
  lock_version bigint not null default 0,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz not null default pg_catalog.transaction_timestamp()+interval '7 days',
  revoked_at timestamptz,
  sending_inbox_id uuid,
  correlation_id uuid not null,
  constraint client_mailbox_invitations_pkey primary key(id),
  constraint client_mailbox_invitations_company_fkey foreign key(company_id) references app.companies(id) on delete restrict,
  constraint client_mailbox_invitations_role_company_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint client_mailbox_invitations_member_fkey foreign key(created_by_member_id) references app.members(id) on delete restrict,
  constraint client_mailbox_invitations_inbox_fkey foreign key(sending_inbox_id,company_id) references app.sending_inboxes(id,company_id) on delete restrict,
  constraint client_mailbox_invitations_token_key unique(token_hash),
  constraint client_mailbox_invitations_admin_token_key unique(admin_token_hash),
  constraint client_mailbox_invitations_token_check check(token_hash~'^[a-f0-9]{64}$' and admin_token_hash~'^[a-f0-9]{64}$' and token_hash<>admin_token_hash),
  constraint client_mailbox_invitations_email_check check(email=pg_catalog.lower(pg_catalog.btrim(email)) and email~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' and pg_catalog.length(email)<=254),
  constraint client_mailbox_invitations_name_check check(pg_catalog.length(first_name) between 1 and 60 and pg_catalog.length(last_name) between 1 and 60 and pg_catalog.length(title) between 1 and 60),
  constraint client_mailbox_invitations_status_check check(status in ('pending','connecting','connected','revoked','expired','failed','uncertain')),
  constraint client_mailbox_invitations_version_check check(lock_version>=0),
  constraint client_mailbox_invitations_expiry_check check(expires_at=created_at+interval '7 days')
);
create index client_mailbox_invitations_role_idx on app.client_mailbox_invitations(role_id,created_at);
comment on column app.client_mailbox_invitations.role_id is 'Optional destination role. Company invitations create an unassigned inbox; a later Member attachment selects its role.';
comment on table app.client_mailbox_invitations is 'Seven-day company/address-bound client consent invitation with an optional destination role. Separate hashed administrator capability is read-only and never exposes an OAuth URL.';

create table app.client_mailbox_oauth_sessions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  invitation_id uuid,
  sending_inbox_id uuid,
  provider_connection_id uuid not null,
  operation text not null default 'initialize',
  status text not null default 'pending',
  provider_session_id text,
  authorization_url text,
  provider_expires_at timestamptz,
  claim_token uuid,
  claimed_at timestamptz,
  next_attempt_at timestamptz not null default pg_catalog.transaction_timestamp(),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  result_code text,
  observed_email text,
  remediation_reason text,
  remediation_resolved_at timestamptz,
  remediation_resolved_by_member_id uuid,
  remediation_resolution text,
  constraint client_mailbox_oauth_sessions_remediation_member_fkey foreign key(remediation_resolved_by_member_id) references app.members(id) on delete restrict,
  constraint client_mailbox_oauth_sessions_observed_email_check check(observed_email is null or (pg_catalog.length(observed_email)<=254 and observed_email~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
  constraint client_mailbox_oauth_sessions_remediation_check check(remediation_reason is null or (invitation_id is not null and remediation_reason in ('wrong_address','revoked','expired','ownership_conflict','connection_unconfirmed'))),
  constraint client_mailbox_oauth_sessions_resolution_check check(
    (remediation_resolved_at is null and remediation_resolved_by_member_id is null and remediation_resolution is null)
    or (remediation_reason is not null and remediation_resolved_at is not null and remediation_resolved_by_member_id is not null and remediation_resolution is not null and remediation_resolution in ('account_removed','preexisting_account_retained'))),
  correlation_id uuid not null,
  constraint client_mailbox_oauth_sessions_pkey primary key(id),
  constraint client_mailbox_oauth_sessions_invitation_fkey foreign key(invitation_id) references app.client_mailbox_invitations(id) on delete restrict,
  constraint client_mailbox_oauth_sessions_inbox_fkey foreign key(sending_inbox_id) references app.sending_inboxes(id) on delete restrict,
  constraint client_mailbox_oauth_sessions_connection_fkey foreign key(provider_connection_id) references app.provider_connections(id) on delete restrict,
  constraint client_mailbox_oauth_sessions_operation_check check(operation in ('initialize','poll','disconnect')),
  constraint client_mailbox_oauth_sessions_target_check check((operation='disconnect' and sending_inbox_id is not null and invitation_id is null) or (operation<>'disconnect' and invitation_id is not null and sending_inbox_id is null)),
  constraint client_mailbox_oauth_sessions_status_check check(status in ('pending','claimed','settled','uncertain')),
  constraint client_mailbox_oauth_sessions_claim_check check((status='claimed')=(claim_token is not null and claimed_at is not null)),
  constraint client_mailbox_oauth_sessions_session_bound check(provider_session_id is null or pg_catalog.length(provider_session_id) between 1 and 512),
  constraint client_mailbox_oauth_sessions_url_bound check(authorization_url is null or (pg_catalog.length(authorization_url)<=8192 and authorization_url like 'https://accounts.google.com/%'))
);
create unique index client_mailbox_oauth_sessions_one_pending_invite on app.client_mailbox_oauth_sessions(invitation_id) where completed_at is null;
create unique index client_mailbox_oauth_sessions_one_pending_disconnect on app.client_mailbox_oauth_sessions(sending_inbox_id) where completed_at is null;
create index client_mailbox_oauth_sessions_pending_idx on app.client_mailbox_oauth_sessions(next_attempt_at) where status='pending';
comment on table app.client_mailbox_oauth_sessions is 'Durable one-owner OAuth admission. Consumed status claims are never reclaimed; expiry becomes uncertain. Provider session secrets are cleared on terminal settlement.';

do $tables$
declare t text;
begin
  foreach t in array array['client_mailbox_invitations','client_mailbox_oauth_sessions'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',t);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',t);
    execute pg_catalog.format('grant select on app.%I to provena_backup',t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',t);
  end loop;
end
$tables$;

create function private.client_mailbox_has_pending_sends(p_inbox_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.sequence_enrollments where sending_inbox_id=p_inbox_id and status in ('pending','active','paused','stopping'))
    or exists(select 1 from app.triage_reply_sends where sending_inbox_id=p_inbox_id and
      (status in ('queued','claimed','ambiguous') or (status='failed' and error_code='provider_outcome_unknown')))
$function$;
comment on function private.client_mailbox_has_pending_sends(uuid) is 'Fail-closed handoff barrier includes followups, paused work, and uncertain direct replies. Provider deletion remains fenced while these obligations remain; reassignment preserves or explicitly stops old followups.';

create function private.flag_client_mailbox_remediation(p_session_id uuid,p_reason text,p_observed_email text default null)
returns void language plpgsql security definer set search_path='' as $function$
declare task_id uuid;
begin
  update app.client_mailbox_oauth_sessions set remediation_reason=coalesce(remediation_reason,p_reason),
    observed_email=coalesce(observed_email,p_observed_email)
    where id=p_session_id and invitation_id is not null;
  task_id:=private.raise_operator_task('sending_attention','client_mailbox_connection_review:'||p_session_id::text,
    'provider_connection',(select provider_connection_id from app.client_mailbox_oauth_sessions where id=p_session_id),'client_mailbox_provider_access_review');
  update app.operator_tasks t set company_id=v.company_id,role_id=v.role_id
    from app.client_mailbox_invitations v join app.client_mailbox_oauth_sessions s on s.invitation_id=v.id
    where t.id=task_id and s.id=p_session_id;
end
$function$;
comment on function private.flag_client_mailbox_remediation(uuid,text,text) is 'Retains scoped provider-access evidence independently of OAuth secrets. Review never deletes a possibly preexisting shared-workspace account.';

create function private.command_client_mailbox(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare company_id_value uuid; role_id_value uuid; resource_id_value uuid; request_id uuid; correlation_id_value uuid;
  work app.client_mailbox_oauth_sessions%rowtype; action_value text; expected_version bigint; connection_id uuid; invite app.client_mailbox_invitations%rowtype;
  inbox app.sending_inboxes%rowtype; idem app.idempotency_records%rowtype;
  command_hash text; receipt jsonb; enrollment_row record; stop_result jsonb; normalized_email text; now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if pg_catalog.jsonb_typeof(p_command) is distinct from 'object' or not (p_command ? 'roleId') or
    p_command-array['action','companyId','roleId','resourceId','expectedLockVersion','idempotencyKey','correlationId','email','firstName','lastName','title','tokenHash','adminTokenHash','followupPolicy','remediationResolution']<>'{}'::jsonb then
    return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
  begin
    company_id_value:=(p_command->>'companyId')::uuid; role_id_value:=(p_command->>'roleId')::uuid;
    resource_id_value:=(p_command->>'resourceId')::uuid; request_id:=(p_command->>'idempotencyKey')::uuid;
    correlation_id_value:=(p_command->>'correlationId')::uuid; expected_version:=(p_command->>'expectedLockVersion')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end;
  action_value:=p_command->>'action';
  if company_id_value is null or request_id is null or correlation_id_value is null
    or (role_id_value is null and action_value in ('assign','attach'))
    or expected_version is null or expected_version<0 or action_value is null or action_value not in ('invite','revoke','attach','assign','disconnect','resolve_remediation') then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  perform 1 from app.provider_connections where provider='instantly' and scope_type='global' order by id for update;
  select id into connection_id from app.provider_connections where provider='instantly' and scope_type='global'
    and status='connected' and revoked_at is null order by id limit 1 for update;
  perform 1 from app.companies where id=company_id_value for update;
  if not found or (role_id_value is not null and not exists(select 1 from app.roles where id=role_id_value and company_id=company_id_value)) then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  perform 1 from app.roles where company_id=company_id_value order by id for update;
  if action_value in ('invite','assign','attach') and (
    not exists(select 1 from app.companies where id=company_id_value and status='active')
    or (role_id_value is not null and not exists(select 1 from app.roles where id=role_id_value and status<>'archived'))) then
    return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  command_hash:=pg_catalog.encode(extensions.digest(pg_catalog.convert_to((p_command-'correlationId')::text||p_actor_member_id::text,'UTF8'),'sha256'),'hex');
  select * into idem from app.idempotency_records where scope='client-mailbox:'||company_id_value::text and idempotency_key=request_id::text for update;
  if idem.id is not null then
    if idem.request_hash<>command_hash then return pg_catalog.jsonb_build_object('outcome','idempotency_conflict'); end if;
    return idem.response_json;
  end if;
  if action_value='invite' then
    normalized_email:=pg_catalog.lower(pg_catalog.btrim(p_command->>'email'));
    if resource_id_value is not null or expected_version<>0 or normalized_email is null
      or normalized_email!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' or pg_catalog.length(normalized_email)>254
      or coalesce(p_command->>'tokenHash','')!~'^[a-f0-9]{64}$' or coalesce(p_command->>'adminTokenHash','')!~'^[a-f0-9]{64}$'
      or (p_command->>'tokenHash')=(p_command->>'adminTokenHash')
      or coalesce(pg_catalog.length(pg_catalog.btrim(p_command->>'firstName')),0) not between 1 and 60
      or coalesce(pg_catalog.length(pg_catalog.btrim(p_command->>'lastName')),0) not between 1 and 60
      or coalesce(pg_catalog.length(pg_catalog.btrim(p_command->>'title')),0) not between 1 and 60 then
      return pg_catalog.jsonb_build_object('outcome','invalid_request');
    end if;
    if connection_id is null then return pg_catalog.jsonb_build_object('outcome','provider_unavailable'); end if;
    if exists(select 1 from app.sending_inboxes where email=normalized_email::extensions.citext
      and (company_id<>company_id_value or origin<>'client_connected')) then
      return pg_catalog.jsonb_build_object('outcome','address_in_use');
    end if;
    if exists(select 1 from app.sending_inboxes where email=normalized_email::extensions.citext and client_connection_status='disconnecting') then
      return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    if exists(select 1 from app.client_mailbox_oauth_sessions s join app.client_mailbox_invitations v on v.id=s.invitation_id
      where v.company_id=company_id_value and v.email=normalized_email and
      ((s.remediation_reason is not null and s.remediation_resolved_at is null) or (s.operation='poll' and s.completed_at is null))) then
      return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    update app.client_mailbox_invitations set status='revoked',revoked_at=now_value,lock_version=lock_version+1
      where company_id=company_id_value and email=normalized_email and status in ('pending','connecting','uncertain','failed','expired');
    insert into app.client_mailbox_invitations(company_id,role_id,email,first_name,last_name,title,token_hash,admin_token_hash,created_by_member_id,correlation_id)
      values(company_id_value,role_id_value,normalized_email,pg_catalog.btrim(p_command->>'firstName'),pg_catalog.btrim(p_command->>'lastName'),pg_catalog.btrim(p_command->>'title'),p_command->>'tokenHash',p_command->>'adminTokenHash',p_actor_member_id,correlation_id_value)
      returning * into invite;
    resource_id_value:=invite.id;
    receipt:=pg_catalog.jsonb_build_object('outcome','accepted','resourceId',invite.id,'lockVersion',invite.lock_version,'expiresAt',invite.expires_at);
  elsif action_value='revoke' then
    select * into invite from app.client_mailbox_invitations where id=resource_id_value and company_id=company_id_value and (role_id_value is null or role_id=role_id_value) for update;
    if invite.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
    if invite.lock_version<>expected_version or invite.status='connected' then return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    update app.client_mailbox_invitations set status='revoked',revoked_at=coalesce(revoked_at,now_value),lock_version=lock_version+1 where id=invite.id;
    for work in select * from app.client_mailbox_oauth_sessions where invitation_id=invite.id and operation='poll' and completed_at is null loop
      perform private.flag_client_mailbox_remediation(work.id,'revoked');
    end loop;
    update app.client_mailbox_oauth_sessions set authorization_url=null where invitation_id=invite.id;
    receipt:=pg_catalog.jsonb_build_object('outcome','accepted','resourceId',invite.id,'lockVersion',invite.lock_version+1,'expiresAt',invite.expires_at);
  elsif action_value='resolve_remediation' then
    select v.* into invite from app.client_mailbox_invitations v join app.client_mailbox_oauth_sessions s on s.invitation_id=v.id
      where s.id=resource_id_value and v.company_id=company_id_value and (role_id_value is null or v.role_id=role_id_value) for update of v;
    if invite.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
    select * into work from app.client_mailbox_oauth_sessions where id=resource_id_value for update;
    if invite.lock_version<>expected_version or work.remediation_reason is null or work.remediation_resolved_at is not null
      or work.completed_at is null or work.provider_expires_at>now_value then
      return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    if coalesce(p_command->>'remediationResolution','') not in ('account_removed','preexisting_account_retained') then
      return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
    update app.client_mailbox_oauth_sessions set remediation_resolved_at=now_value,remediation_resolved_by_member_id=p_actor_member_id,
      remediation_resolution=p_command->>'remediationResolution' where id=work.id;
    update app.operator_tasks set status='completed',completed_at=now_value where status='open'
      and dedupe_key='client_mailbox_connection_review:'||work.id::text;
    update app.client_mailbox_invitations set lock_version=lock_version+1 where id=invite.id;
    receipt:=pg_catalog.jsonb_build_object('outcome','accepted','resourceId',work.id,'lockVersion',invite.lock_version+1,'expiresAt',invite.expires_at);
  else
    perform 1 from app.campaigns where company_id=company_id_value order by id for update;
    perform 1 from app.provider_campaigns where company_id=company_id_value order by id for update;
    select * into inbox from app.sending_inboxes where id=resource_id_value and company_id=company_id_value and origin='client_connected' for update;
    if inbox.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
    if inbox.client_connection_lock_version<>expected_version or inbox.client_connection_status is distinct from 'connected' then
      return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    if action_value='attach' and exists(select 1 from app.client_mailbox_assignments where sending_inbox_id=inbox.id and ended_at is null) then
      return pg_catalog.jsonb_build_object('outcome','mailbox_in_use'); end if;
    if action_value='disconnect' and private.client_mailbox_has_pending_sends(inbox.id) then return pg_catalog.jsonb_build_object('outcome','mailbox_in_use'); end if;
    if action_value='assign' and coalesce(p_command->>'followupPolicy','') not in ('finish','stop') then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
    if action_value='disconnect' and inbox.provider_connection_id is distinct from connection_id then return pg_catalog.jsonb_build_object('outcome','provider_unavailable'); end if;
    if action_value='assign' and p_command->>'followupPolicy'='stop' then
      begin
      for enrollment_row in select e.id,m.role_id from app.sequence_enrollments e join app.campaign_memberships m on m.id=e.campaign_membership_id
        where e.sending_inbox_id=inbox.id and e.status in ('pending','active','paused','stopping') and m.role_id<>role_id_value order by e.id loop
        stop_result:=private.stop_enrollment(p_actor_member_id,p_actor_auth_user_id,enrollment_row.role_id,enrollment_row.id,correlation_id_value);
        if stop_result->>'outcome'<>'stop_requested' then
          raise exception using errcode='P7500',message='Mailbox handoff stop is unavailable';
        end if;
      end loop;
      exception when sqlstate 'P7500' then
        return pg_catalog.jsonb_build_object('outcome','mailbox_in_use');
      end;
    end if;
    update app.client_mailbox_assignments set ended_at=now_value where sending_inbox_id=inbox.id and ended_at is null;
    if action_value in ('assign','attach') then
      insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
        values(inbox.id,company_id_value,role_id_value,p_actor_member_id);
    else
      if inbox.provider_connection_id is distinct from connection_id then return pg_catalog.jsonb_build_object('outcome','provider_unavailable'); end if;
      update app.sending_inboxes set client_connection_status='disconnecting',health_status='unknown',identity_observation_status='pending',identity_verified_revision=null where id=inbox.id;
      insert into app.client_mailbox_oauth_sessions(sending_inbox_id,provider_connection_id,operation,correlation_id)
        values(inbox.id,connection_id,'disconnect',correlation_id_value);
    end if;
    update app.sending_inboxes set client_connection_lock_version=client_connection_lock_version+1 where id=inbox.id;
    receipt:=pg_catalog.jsonb_build_object('outcome','accepted','resourceId',inbox.id,'lockVersion',inbox.client_connection_lock_version+1,'expiresAt',null);
  end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
    values('client_mailbox.'||action_value,'client_mailbox',resource_id_value,'member',p_actor_member_id,correlation_id_value,
      pg_catalog.jsonb_build_object('companyId',company_id_value,'roleId',role_id_value),now_value);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
    values('client-mailbox:'||company_id_value::text,request_id::text,command_hash,'completed','client_mailbox',resource_id_value,receipt,now_value,now_value,now_value+interval '7 days');
  return receipt;
end
$function$;
comment on function private.command_client_mailbox(uuid,uuid,jsonb) is 'Active-Member command with company lock, idempotency receipt and optimistic version. Invitation, revocation, explicit followup-policy handoff and pre-provider disconnect fencing never launch outreach.';

create function private.load_client_mailboxes(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid,p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden'); end if;
  if p_company_id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if not exists(select 1 from app.companies where id=p_company_id) or (p_role_id is not null and not exists(select 1 from app.roles where id=p_role_id and company_id=p_company_id)) then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  return pg_catalog.jsonb_build_object('outcome','loaded','companyId',p_company_id,'roleId',p_role_id,
    'mailboxes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',i.id,'email',i.email,
      'roleId',a.role_id,'roleTitle',r.title,'lockVersion',i.client_connection_lock_version,'status',i.client_connection_status) order by i.created_at,i.id)
      from app.sending_inboxes i left join app.client_mailbox_assignments a on a.sending_inbox_id=i.id and a.ended_at is null
      left join app.roles r on r.id=a.role_id where i.company_id=p_company_id and i.origin='client_connected' and i.client_connection_status is not null),'[]'::jsonb),
    'invitations',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',v.id,'email',v.email,'expiresAt',v.expires_at,
      'status',case when v.status in ('pending','connecting') and v.expires_at<=pg_catalog.statement_timestamp() then 'expired' else v.status end,
      'lockVersion',v.lock_version,'remediationRequired',exists(select 1 from app.client_mailbox_oauth_sessions s where s.invitation_id=v.id and s.remediation_reason is not null and s.remediation_resolved_at is null)) order by v.created_at desc,v.id)
      from app.client_mailbox_invitations v where v.company_id=p_company_id and (p_role_id is null or v.role_id=p_role_id)),'[]'::jsonb));
end
$function$;
comment on function private.load_client_mailboxes(uuid,uuid,uuid,uuid) is 'Member-only company connection inventory and scoped invitation history. Bearer hashes and provider sessions are never returned.';

create function private.load_client_mailboxes(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid)
returns jsonb language sql stable security definer set search_path='' as $function$
  select private.load_client_mailboxes(p_actor_member_id,p_actor_auth_user_id,
    (select company_id from app.roles where id=p_role_id),p_role_id);
$function$;
comment on function private.load_client_mailboxes(uuid,uuid,uuid) is 'Role-scoped compatibility wrapper for company connection inventory.';

create function private.load_client_mailbox_remediation(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_invitation_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare invite app.client_mailbox_invitations%rowtype;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden'); end if;
  select * into invite from app.client_mailbox_invitations where id=p_invitation_id;
  if invite.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  return pg_catalog.jsonb_build_object('outcome','loaded','invitationId',invite.id,'lockVersion',invite.lock_version,
    'entries',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('sessionId',s.id,'observedEmail',s.observed_email,
      'canResolve',s.remediation_resolved_at is null and s.completed_at is not null and (s.provider_expires_at is null or s.provider_expires_at<=pg_catalog.statement_timestamp()),
      'reason',s.remediation_reason,'createdAt',s.created_at,'resolvedAt',s.remediation_resolved_at) order by s.created_at,s.id)
      from app.client_mailbox_oauth_sessions s where s.invitation_id=invite.id and s.remediation_reason is not null),'[]'::jsonb));
end
$function$;
comment on function private.load_client_mailbox_remediation(uuid,uuid,uuid) is 'Deliberate active-Member detail read of scoped provider-access evidence. Public bearer readers expose only the need for operator review.';

create function private.load_client_mailbox_invitation(p_token_hash text,p_kind text)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare invite app.client_mailbox_invitations%rowtype; url_value text; status_value text;
begin
  if p_token_hash is null or p_token_hash!~'^[a-f0-9]{64}$' or p_kind is null or p_kind not in ('connect','admin') then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into invite from app.client_mailbox_invitations where
    (p_kind='connect' and token_hash=p_token_hash) or (p_kind='admin' and admin_token_hash=p_token_hash);
  if invite.id is null or invite.revoked_at is not null or invite.expires_at<=pg_catalog.statement_timestamp() then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if invite.status='connected' and not exists(select 1 from app.sending_inboxes
    where id=invite.sending_inbox_id and company_id=invite.company_id and client_connection_status='connected') then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  status_value:=invite.status;
  if exists(select 1 from app.client_mailbox_oauth_sessions where invitation_id=invite.id and status='claimed' and claimed_at<pg_catalog.statement_timestamp()-interval '2 minutes') then status_value:='uncertain'; end if;
  if p_kind='connect' and status_value='connecting' then
    select authorization_url into url_value from app.client_mailbox_oauth_sessions where invitation_id=invite.id and status='pending'
      and provider_expires_at>pg_catalog.statement_timestamp() order by created_at desc limit 1;
  end if;
  return pg_catalog.jsonb_build_object('outcome','loaded','companyName',(select name from app.companies where id=invite.company_id),
    'roleTitle',(select title from app.roles where id=invite.role_id),'email',invite.email,'expiresAt',invite.expires_at,'status',status_value,'authorizationUrl',url_value,
    'remediationRequired',exists(select 1 from app.client_mailbox_oauth_sessions s where s.invitation_id=invite.id and s.remediation_reason is not null and s.remediation_resolved_at is null));
end
$function$;
comment on function private.load_client_mailbox_invitation(text,text) is 'Read-only bearer door. Hash binds exactly one invitation; administrator tokens cannot reveal or start Google consent. Invalid, expired and revoked capabilities are indistinguishable.';

create function private.request_client_mailbox_connection(p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare invite app.client_mailbox_invitations%rowtype; connection_id uuid;
begin
  if p_token_hash is null or p_token_hash!~'^[a-f0-9]{64}$' then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  perform 1 from app.provider_connections where provider='instantly' and scope_type='global' order by id for update;
  select id into connection_id from app.provider_connections where provider='instantly' and scope_type='global'
    and status='connected' and revoked_at is null order by id limit 1 for update;
  select * into invite from app.client_mailbox_invitations where token_hash=p_token_hash for update;
  if invite.id is null or invite.revoked_at is not null or invite.expires_at<=pg_catalog.transaction_timestamp()
    or invite.status not in ('pending','connecting','failed','uncertain','expired') or connection_id is null then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if not exists(select 1 from app.companies where id=invite.company_id and status='active')
    or (invite.role_id is not null and not exists(select 1 from app.roles where id=invite.role_id and status<>'archived')) then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if exists(select 1 from app.sending_inboxes where email=invite.email::extensions.citext and client_connection_status='disconnecting') then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if exists(select 1 from app.client_mailbox_oauth_sessions where invitation_id=invite.id and remediation_reason is not null and remediation_resolved_at is null) then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if exists(select 1 from app.client_mailbox_oauth_sessions where invitation_id=invite.id and completed_at is null) then
    return pg_catalog.jsonb_build_object('outcome','pending'); end if;
  insert into app.client_mailbox_oauth_sessions(invitation_id,provider_connection_id,correlation_id) values(invite.id,connection_id,invite.correlation_id);
  update app.client_mailbox_invitations set status='connecting',lock_version=lock_version+1 where id=invite.id;
  return pg_catalog.jsonb_build_object('outcome','accepted');
end
$function$;
comment on function private.request_client_mailbox_connection(text) is 'Public explicit consent-start command. Persists one initialization intent before the worker calls Instantly; only the connect token is accepted.';

create function private.claim_client_mailbox_work()
returns jsonb language plpgsql security definer set search_path='' as $function$
declare work app.client_mailbox_oauth_sessions%rowtype; token_value uuid:=pg_catalog.gen_random_uuid();
begin
  perform 1 from app.provider_connections where provider='instantly' and scope_type='global' order by id for update;
  update app.client_mailbox_oauth_sessions set status='pending',claim_token=null,claimed_at=null,next_attempt_at=pg_catalog.transaction_timestamp()
    where operation='disconnect' and status='claimed' and claimed_at<pg_catalog.transaction_timestamp()-interval '2 minutes';
  for work in select * from app.client_mailbox_oauth_sessions where operation='poll' and status='claimed'
    and claimed_at<pg_catalog.transaction_timestamp()-interval '2 minutes' loop
    perform private.flag_client_mailbox_remediation(work.id,'connection_unconfirmed');
  end loop;
  update app.client_mailbox_oauth_sessions set status='uncertain',claim_token=null,claimed_at=null,completed_at=pg_catalog.transaction_timestamp(),authorization_url=null,provider_session_id=null,result_code='claim_interrupted'
    where status='claimed' and claimed_at<pg_catalog.transaction_timestamp()-interval '2 minutes';
  update app.client_mailbox_invitations v set status='uncertain',lock_version=lock_version+1
    where v.status='connecting' and not exists(select 1 from app.client_mailbox_oauth_sessions live where live.invitation_id=v.id and live.completed_at is null)
      and exists(select 1 from app.client_mailbox_oauth_sessions s where s.invitation_id=v.id and s.status='uncertain');
  for work in select s.* from app.client_mailbox_oauth_sessions s join app.client_mailbox_invitations v on v.id=s.invitation_id
    where s.operation='poll' and s.status='pending'
      and (v.revoked_at is not null or v.expires_at<=pg_catalog.transaction_timestamp() or s.provider_expires_at<=pg_catalog.transaction_timestamp()) loop
    perform private.flag_client_mailbox_remediation(work.id,case when exists(select 1 from app.client_mailbox_invitations where id=work.invitation_id and revoked_at is not null) then 'revoked' else 'expired' end);
  end loop;
  update app.client_mailbox_oauth_sessions s set status='settled',completed_at=pg_catalog.transaction_timestamp(),authorization_url=null,provider_session_id=null,result_code='expired_or_revoked'
    from app.client_mailbox_invitations v where s.invitation_id=v.id and s.status='pending'
      and (v.revoked_at is not null or v.expires_at<=pg_catalog.transaction_timestamp() or s.provider_expires_at<=pg_catalog.transaction_timestamp());
  update app.client_mailbox_invitations v set status='expired',lock_version=lock_version+1 where v.status='connecting'
    and not exists(select 1 from app.client_mailbox_oauth_sessions live where live.invitation_id=v.id and live.completed_at is null)
    and exists(select 1 from app.client_mailbox_oauth_sessions s where s.invitation_id=v.id and s.result_code='expired_or_revoked') and v.revoked_at is null;
  select * into work from app.client_mailbox_oauth_sessions where status='pending' and next_attempt_at<=pg_catalog.transaction_timestamp()
    order by next_attempt_at,id limit 1 for update skip locked;
  if work.id is null then return null; end if;
  update app.client_mailbox_oauth_sessions set status='claimed',claim_token=token_value,claimed_at=pg_catalog.transaction_timestamp() where id=work.id;
  return pg_catalog.jsonb_build_object('id',work.id,'claimToken',token_value,'correlationId',work.correlation_id,'operation',work.operation,
    'providerConnectionId',work.provider_connection_id,
    'providerWorkspaceId',(select pg_catalog.lower(c.config_json->>'workspace_id') from app.provider_connections c
      where c.id=work.provider_connection_id and c.provider='instantly' and c.scope_type='global' and c.scope_key='global'
      and c.company_id is null and c.status='connected' and c.revoked_at is null
      and pg_catalog.jsonb_typeof(c.config_json->'workspace_id')='string'
      and (c.config_json->>'workspace_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
    'sessionId',work.provider_session_id,
    'email',case when work.operation='disconnect' then (select email from app.sending_inboxes where id=work.sending_inbox_id) else null end);
end
$function$;
comment on function private.claim_client_mailbox_work() is 'Worker-only one-attempt claim. Interrupted calls become uncertain and never replay a potentially consumed OAuth result. Identifiers, URL and address remain inside the worker step.';

create function private.settle_client_mailbox_work(p_id uuid,p_claim_token uuid,p_result jsonb)
returns void language plpgsql security definer set search_path='' as $function$
declare work app.client_mailbox_oauth_sessions%rowtype; invite app.client_mailbox_invitations%rowtype;
  inbox app.sending_inboxes%rowtype; result_value jsonb:=p_result->'value'; final_status text;
  inbox_id_value uuid; mapping_id_value uuid; now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  select * into work from app.client_mailbox_oauth_sessions where id=p_id;
  if work.id is null then return; end if;
  perform 1 from app.provider_connections where provider='instantly' and scope_type='global' order by id for update;
  if work.invitation_id is not null then
    select * into invite from app.client_mailbox_invitations where id=work.invitation_id;
    perform 1 from app.companies where id=invite.company_id for update;
    perform 1 from app.roles where company_id=invite.company_id order by id for update;
    select * into invite from app.client_mailbox_invitations where id=work.invitation_id for update;
  end if;
  select * into work from app.client_mailbox_oauth_sessions where id=p_id for update;
  if work.status<>'claimed' or work.claim_token is distinct from p_claim_token
    or work.claimed_at<now_value-interval '2 minutes' then return; end if;
  if work.operation='disconnect' and (p_result->>'outcome'='ambiguous' or (p_result->>'outcome'='rejected' and p_result->>'retryable'='true')) then
    -- DELETE of the same fenced mailbox is idempotent. OAuth result consumption is not.
    update app.client_mailbox_oauth_sessions set status='pending',claim_token=null,claimed_at=null,next_attempt_at=now_value+interval '1 minute',result_code='disconnect_unconfirmed' where id=work.id;
    return;
  end if;
  if work.operation='disconnect' and p_result->>'outcome'='rejected' then
    perform private.raise_operator_task('sending_attention','client_mailbox_disconnect:'||work.sending_inbox_id::text,'sending_inbox',work.sending_inbox_id,'provider_disconnect_rejected');
  end if;
  if p_result->>'outcome'='ambiguous' then final_status:='uncertain';
  elsif p_result->>'outcome'='rejected' then final_status:='failed';
  elsif p_result->>'outcome' is distinct from 'accepted' then raise exception 'Invalid mailbox provider outcome';
  elsif work.operation='disconnect' then
    if result_value->>'status' is distinct from 'disconnected' then raise exception 'Invalid mailbox disconnect outcome'; end if;
    update app.sending_inboxes set client_connection_status='disconnected',client_connection_lock_version=client_connection_lock_version+1 where id=work.sending_inbox_id and client_connection_status='disconnecting';
    final_status:='connected';
  elsif invite.revoked_at is not null or invite.expires_at<=now_value or invite.status<>'connecting' then final_status:='revoked';
  elsif not exists(select 1 from app.provider_connections where id=work.provider_connection_id and status='connected' and revoked_at is null) then final_status:='failed';
  elsif not exists(select 1 from app.companies where id=invite.company_id and status='active')
    or (invite.role_id is not null and not exists(select 1 from app.roles where id=invite.role_id and status<>'archived')) then final_status:='failed';
  elsif work.operation='initialize' then
    if result_value->>'authorizationUrl' not like 'https://accounts.google.com/%' or result_value->>'sessionId' is null
      or (result_value->>'expiresAt')::timestamptz<=now_value then raise exception 'Invalid mailbox initialization outcome'; end if;
    update app.client_mailbox_oauth_sessions set operation='poll',status='pending',claim_token=null,claimed_at=null,
      provider_session_id=result_value->>'sessionId',authorization_url=result_value->>'authorizationUrl',provider_expires_at=(result_value->>'expiresAt')::timestamptz,
      next_attempt_at=now_value+interval '10 seconds' where id=work.id;
    return;
  elsif result_value->>'status'='pending' then
    update app.client_mailbox_oauth_sessions set status='pending',claim_token=null,claimed_at=null,next_attempt_at=now_value+interval '10 seconds' where id=work.id;
    return;
  elsif result_value->>'status'='expired' then final_status:='expired';
  elsif result_value->>'status'='failed' then final_status:='failed';
  elsif result_value->>'status'='connected' then
    if pg_catalog.lower(pg_catalog.btrim(result_value->>'email')) is distinct from invite.email then final_status:='failed';
    else
      select * into inbox from app.sending_inboxes where email=invite.email::extensions.citext for update;
      if inbox.id is not null and (inbox.company_id<>invite.company_id or inbox.origin<>'client_connected'
        or inbox.provider_connection_id is distinct from work.provider_connection_id or inbox.retired_at is not null or inbox.client_connection_status='disconnecting' or private.client_mailbox_has_pending_sends(inbox.id)) then final_status:='failed';
      elsif inbox.id is null and exists(select 1 from app.provider_object_mappings where provider_connection_id=work.provider_connection_id and object_type='email_account' and external_id=invite.email) then final_status:='failed';
      elsif exists(select 1 from app.client_mailbox_assignments where sending_inbox_id=inbox.id and ended_at is null and role_id is distinct from invite.role_id) then final_status:='failed';
      else
        inbox_id_value:=coalesce(inbox.id,pg_catalog.gen_random_uuid());
        if inbox.id is null then
          insert into app.provider_object_mappings(provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
            values(work.provider_connection_id,'email_account','sending_inbox',inbox_id_value,invite.email,'{}',now_value) returning id into mapping_id_value;
          insert into app.sending_inboxes(id,company_id,origin,local_part,email,first_name,last_name,title,warmup_enabled,warmup_status,provider_connection_id,provider_mapping_id,client_connection_status)
            values(inbox_id_value,invite.company_id,'client_connected',pg_catalog.split_part(invite.email,'@',1),invite.email,invite.first_name,invite.last_name,invite.title,false,'not_started',work.provider_connection_id,mapping_id_value,'connected');
        else
          update app.sending_inboxes set client_connection_status='connected',client_connection_lock_version=client_connection_lock_version+1,
            health_status='unknown',last_health_sync_at=null,identity_observation_status='pending',identity_verified_revision=null where id=inbox.id;
        end if;
        if invite.role_id is not null and not exists(select 1 from app.client_mailbox_assignments where sending_inbox_id=inbox_id_value and ended_at is null) then
          insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id) values(inbox_id_value,invite.company_id,invite.role_id,invite.created_by_member_id);
        end if;
        update app.client_mailbox_invitations set sending_inbox_id=inbox_id_value where id=invite.id;
        final_status:='connected';
      end if;
    end if;
  else raise exception 'Invalid mailbox OAuth outcome';
  end if;
  if work.operation='poll' and p_result->>'outcome'='accepted' and result_value->>'status'='connected' and final_status<>'connected' then
    perform private.flag_client_mailbox_remediation(work.id,case
      when invite.revoked_at is not null then 'revoked'
      when invite.expires_at<=now_value then 'expired'
      when pg_catalog.lower(pg_catalog.btrim(result_value->>'email')) is distinct from invite.email then 'wrong_address'
      else 'ownership_conflict' end,pg_catalog.lower(pg_catalog.btrim(result_value->>'email')));
  elsif work.operation='poll' and final_status<>'connected' then
    -- A rejected status request cannot revoke a Google URL already given to the client.
    perform private.flag_client_mailbox_remediation(work.id,case
      when invite.revoked_at is not null then 'revoked'
      when final_status='expired' or invite.expires_at<=now_value then 'expired'
      when result_value->>'reason'='account_exists' then 'ownership_conflict'
      else 'connection_unconfirmed' end);
  end if;
  update app.client_mailbox_oauth_sessions set status=case when final_status='uncertain' then 'uncertain' else 'settled' end,
    claim_token=null,claimed_at=null,completed_at=now_value,authorization_url=null,provider_session_id=null,result_code=final_status where id=work.id;
  if invite.id is not null and invite.revoked_at is null then
    update app.client_mailbox_invitations set status=final_status,lock_version=lock_version+1 where id=invite.id;
  end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,actor_provider_connection_id,correlation_id,after_json,occurred_at)
    values('client_mailbox.provider_settled','client_mailbox_session',work.id,'provider',work.provider_connection_id,work.correlation_id,
      pg_catalog.jsonb_build_object('operation',work.operation,'outcome',final_status),now_value);
end
$function$;
comment on function private.settle_client_mailbox_work(uuid,uuid,jsonb) is 'Fenced OAuth settlement. Exact mailbox evidence imports a company-owned 75/day origin with no warmup. Revoked, wrong-address and ambiguous results cannot import or activate. Connection never starts a campaign.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.client_mailbox_has_pending_sends(uuid)',
    'private.flag_client_mailbox_remediation(uuid,text,text)',
    'private.load_client_mailbox_remediation(uuid,uuid,uuid)',
    'private.command_client_mailbox(uuid,uuid,jsonb)',
    'private.load_client_mailboxes(uuid,uuid,uuid)',
    'private.load_client_mailboxes(uuid,uuid,uuid,uuid)',
    'private.load_client_mailbox_invitation(text,text)',
    'private.request_client_mailbox_connection(text)',
    'private.claim_client_mailbox_work()',
    'private.settle_client_mailbox_work(uuid,uuid,jsonb)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',f);
  end loop;
end
$grants$;
grant execute on function private.load_client_mailbox_remediation(uuid,uuid,uuid),private.command_client_mailbox(uuid,uuid,jsonb),private.load_client_mailboxes(uuid,uuid,uuid),private.load_client_mailboxes(uuid,uuid,uuid,uuid),
  private.load_client_mailbox_invitation(text,text),private.request_client_mailbox_connection(text) to provena_web;
grant execute on function private.claim_client_mailbox_work(),private.settle_client_mailbox_work(uuid,uuid,jsonb) to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.client_mailbox_assignments') is null or pg_catalog.to_regclass('app.client_mailbox_oauth_sessions') is null then
    raise exception 'Client mailbox lifecycle prerequisites are missing'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261117030944','20261117024959',null);
reset search_path;
reset role;
commit;
