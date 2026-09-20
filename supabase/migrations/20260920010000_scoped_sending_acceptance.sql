begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Distinct bounded permission. No row here is capability evidence and none can
-- satisfy the existing general-authority foreign keys or seven-name equality.
-- Campaign uniqueness is permanent, including expired/revoked/ambiguous grants:
-- reissuing permission must never reset the lifetime authorized liability.
create table app.scoped_sending_grants (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  policy_kind text not null default 'scoped_acceptance_v1'
    check (policy_kind = 'scoped_acceptance_v1'),
  campaign_id uuid not null unique references app.campaigns(id) on delete restrict,
  sending_inbox_id uuid not null references app.sending_inboxes(id) on delete restrict,
  provider_campaign_id uuid not null unique references app.provider_campaigns(id) on delete restrict,
  provider_connection_id uuid not null references app.provider_connections(id) on delete restrict,
  source_version_id uuid not null references app.campaign_versions(id) on delete restrict,
  source_generation bigint not null check (source_generation > 0),
  provider_workspace_key text not null check (
    provider_workspace_key = pg_catalog.btrim(provider_workspace_key)
    and pg_catalog.length(provider_workspace_key) between 1 and 200),
  provider_credential_sha256 text not null check (provider_credential_sha256 ~ '^sha256:[a-f0-9]{64}$'),
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  policy_snapshot jsonb not null check (pg_catalog.jsonb_typeof(policy_snapshot) = 'object'),
  member_count smallint not null check (member_count between 1 and 3),
  lifetime_liability_limit smallint not null check (lifetime_liability_limit = member_count * 3),
  valid_from timestamptz not null,
  valid_until timestamptz not null check (valid_until > valid_from),
  approved_by_member_id uuid not null references app.members(id) on delete restrict,
  approved_at timestamptz not null default pg_catalog.clock_timestamp(),
  idempotency_key uuid not null unique,
  request_sha256 text not null check (request_sha256 ~ '^[a-f0-9]{64}$'),
  correlation_id uuid not null,
  constraint scoped_sending_grants_scope_key unique(id, campaign_id, sending_inbox_id, provider_campaign_id, provider_connection_id)
);

-- Whole-sequence liability is reserved at approval, once per frozen member.
-- No mutable counter/refund and no expiry-driven deletion replenishes it.
create table app.scoped_sending_grant_members (
  grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
  campaign_membership_id uuid not null unique references app.campaign_memberships(id) on delete restrict,
  contact_method_id uuid not null references app.contact_methods(id) on delete restrict,
  contact_value text not null check (contact_value = pg_catalog.lower(pg_catalog.btrim(contact_value))
    and pg_catalog.length(contact_value) between 3 and 320),
  reserved_liability smallint not null default 3 check (reserved_liability = 3),
  primary key(grant_id,campaign_membership_id)
);
create table app.scoped_sending_grant_days (
  grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
  policy_day date not null,
  opens_at timestamptz not null,
  closes_at timestamptz not null check (closes_at > opens_at and closes_at <= opens_at + interval '1 day'),
  daily_allowance_ceiling smallint not null check (daily_allowance_ceiling between 1 and 30),
  primary key(grant_id,policy_day)
);
create table app.scoped_sending_grant_revocations (
  grant_id uuid primary key references app.scoped_sending_grants(id) on delete restrict,
  revoked_by_member_id uuid not null references app.members(id) on delete restrict,
  revoked_at timestamptz not null default pg_catalog.clock_timestamp(),
  reason text not null check (pg_catalog.length(pg_catalog.btrim(reason)) between 1 and 500),
  idempotency_key uuid not null unique,
  correlation_id uuid not null
);

-- A unique external identity can be bound once, never replaced on retry. The
-- internal provider row exists before approval; its remote ID need not exist.
create table app.scoped_sending_campaign_bindings (
  grant_id uuid primary key references app.scoped_sending_grants(id) on delete restrict,
  external_campaign_id text not null unique check (pg_catalog.length(pg_catalog.btrim(external_campaign_id)) between 1 and 200),
  create_control_request_id uuid not null unique references app.provider_campaign_control_requests(id) on delete restrict,
  bound_at timestamptz not null default pg_catalog.clock_timestamp()
);
create table app.scoped_sending_enrollment_bindings (
  grant_id uuid not null,
  campaign_membership_id uuid not null,
  enrollment_id uuid not null unique references app.sequence_enrollments(id) on delete restrict,
  bound_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key(grant_id,campaign_membership_id),
  constraint scoped_sending_enrollment_member_fkey foreign key(grant_id,campaign_membership_id)
    references app.scoped_sending_grant_members(grant_id,campaign_membership_id) on delete restrict
);
create table app.scoped_sending_lead_bindings (
  enrollment_id uuid primary key references app.scoped_sending_enrollment_bindings(enrollment_id) on delete restrict,
  external_lead_id text not null unique check (pg_catalog.length(pg_catalog.btrim(external_lead_id)) between 1 and 200),
  bound_at timestamptz not null default pg_catalog.clock_timestamp()
);

-- Each due obligation exists before an activation can be admitted. Attempts and
-- receipts are separate from this immutable schedule; completion is provider
-- evidence, never inferred from elapsed time or a local desired state.
create table app.scoped_sending_stop_obligations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
  policy_day date not null,
  reason text not null check (reason in ('day_close','revoked','failure')),
  due_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique(grant_id,policy_day,reason)
);

create table app.scoped_sending_effect_admissions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
  control_request_id uuid not null references app.provider_campaign_control_requests(id) on delete restrict,
  owner_token uuid not null,owner_generation bigint not null check(owner_generation>0),
  effect_token uuid not null,effect_generation bigint not null check(effect_generation>0),
  effect_key text not null,valid_until timestamptz not null,correlation_id uuid not null,
  admitted_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint scoped_sending_admission_attempt_key unique(control_request_id,owner_token,owner_generation,effect_token,effect_generation)
);
create table app.scoped_sending_stop_receipts (
  obligation_id uuid primary key references app.scoped_sending_stop_obligations(id) on delete restrict,
  control_request_id uuid not null unique references app.provider_campaign_control_requests(id) on delete restrict,
  resolution text not null check(resolution='confirmed'),
  confirmed_at timestamptz not null default pg_catalog.clock_timestamp()
);

create function private.reject_scoped_sending_authority_mutation()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  raise exception using errcode='23514',message='Scoped sending authority history is immutable.';
end
$function$;

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'scoped_sending_grants','scoped_sending_grant_members','scoped_sending_grant_days',
    'scoped_sending_grant_revocations','scoped_sending_campaign_bindings',
    'scoped_sending_enrollment_bindings','scoped_sending_lead_bindings',
    'scoped_sending_stop_obligations','scoped_sending_effect_admissions','scoped_sending_stop_receipts'
  ] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)',table_name);
    execute pg_catalog.format('create trigger immutable_scoped_history before update or delete on app.%I for each row execute function private.reject_scoped_sending_authority_mutation()',table_name);
  end loop;
end
$tables$;

revoke all on function private.reject_scoped_sending_authority_mutation()
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

-- Pending-review mint freezes the saved version while paused. It cannot dispatch;
-- exact-version Resume must first establish the anticipated provider generation.
create function private.scoped_json_has_keys(p_value jsonb,p_keys text[])
returns boolean language sql immutable set search_path='' as $function$
  select case when pg_catalog.jsonb_typeof(p_value)='object' then
    p_value ?& p_keys and (select count(*) from pg_catalog.jsonb_object_keys(p_value))=pg_catalog.cardinality(p_keys)
    else false end
$function$;

create function private.approve_scoped_sending_grant(
  p_scope jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,
  p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  c app.campaigns%rowtype; i app.sending_inboxes%rowtype;
  p app.provider_campaigns%rowtype; connection app.provider_connections%rowtype;
  policy app.sending_policy%rowtype; existing app.scoped_sending_grants%rowtype;
  created_id uuid:=pg_catalog.gen_random_uuid(); fingerprint text;
  member_ids uuid[]; member_count integer; day_value jsonb; member_row record;
  window_row record; first_open timestamptz; last_close timestamptz;
  valid_from_value timestamptz; valid_until_value timestamptz;
  anticipated_generation bigint; now_value timestamptz;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_idempotency_key is null or p_correlation_id is null
    or not private.scoped_json_has_keys(p_scope,array['campaignId','sendingInboxId',
      'providerConnectionId','sourceVersionId','providerWorkspaceKey',
      'providerCredentialSha256','payloadSha256','memberIds','members','days','validFrom','validUntil'])
    or pg_catalog.jsonb_typeof(p_scope->'memberIds') is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_scope->'days') is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_scope->'members') is distinct from 'array'
    or not exists(select 1 from app.members m where m.id=p_actor_member_id
      and m.auth_user_id=p_actor_auth_user_id and m.status='active') then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  -- Cast only inside the protected exception subtransaction. Invalid typed input
  -- cannot leave a local provider row or any reservation behind.
  select campaign.* into c from app.campaigns campaign
    where campaign.id=(p_scope->>'campaignId')::uuid for update;
  if c.id is null or c.status not in ('paused','launched')
    or c.current_version_id is distinct from (p_scope->>'sourceVersionId')::uuid
    or not private.campaign_sequence_is_sendable(c.current_version_id)
    or (c.status='launched' and (c.launched_version_id is distinct from c.current_version_id
      or c.client_reviewed_version_id is distinct from c.current_version_id))
    or not exists(select 1 from app.roles r join app.companies co on co.id=r.company_id
      join app.role_brains b on b.role_id=r.id where r.id=c.role_id and r.status='active'
      and co.status='active' and b.current_version_id is not null
      and b.current_version_id=b.latest_approved_version_id)
    or (select count(*) from app.campaign_steps s where s.campaign_version_id=c.current_version_id)<>3
    or (select array_agg(s.day_offset order by s.position) from app.campaign_steps s
      where s.campaign_version_id=c.current_version_id) is distinct from array[0,1,2]::smallint[] then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scoped_sending_campaign:'||c.id::text,0));
  fingerprint:=pg_catalog.encode(extensions.digest(p_scope::text,'sha256'),'hex');
  select g.* into existing from app.scoped_sending_grants g where g.campaign_id=c.id;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',case when
      existing.idempotency_key=p_idempotency_key and existing.request_sha256=fingerprint
      and existing.approved_by_member_id=p_actor_member_id then 'replayed' else 'conflict' end,
      'grantId',existing.id,'providerCampaignId',existing.provider_campaign_id);
  end if;
  select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d
    on d.id=inbox.sending_domain_id where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;
  select * into policy from app.sending_policy where id for share;
  select x.* into connection from app.provider_connections x
    where x.id=(p_scope->>'providerConnectionId')::uuid for share;
  now_value:=pg_catalog.clock_timestamp();
  if i.id is null or i.provider_connection_id is distinct from connection.id
    or i.company_id is distinct from c.company_id or i.retired_at is not null
    or i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)
    or connection.id is null or connection.provider<>'instantly'
    or connection.scope_type<>'global' or connection.scope_key<>'global'
    or connection.company_id is not null or connection.status<>'connected'
    or connection.revoked_at is not null or connection.last_error_code is not null
    or connection.last_health_check_at is null
    or connection.last_health_check_at not between now_value-interval '30 minutes' and now_value+interval '1 minute'
    or nullif(pg_catalog.btrim(connection.config_json->>'workspace_id'),'') is distinct from p_scope->>'providerWorkspaceKey'
    or p_scope->>'providerCredentialSha256' !~ '^sha256:[a-f0-9]{64}$'
    or p_scope->>'payloadSha256' !~ '^[a-f0-9]{64}$' then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  select array_agg(value::uuid order by value::uuid) into member_ids
    from pg_catalog.jsonb_array_elements_text(p_scope->'memberIds');
  member_count:=pg_catalog.cardinality(member_ids);
  if member_count is null or member_count not between 1 and 3
    or (select count(distinct x) from unnest(member_ids) x)<>member_count
    or pg_catalog.jsonb_array_length(p_scope->'days') not between 3 and 15
    or p_scope->>'validFrom' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$'
    or p_scope->>'validUntil' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$' then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  valid_from_value:=(p_scope->>'validFrom')::timestamptz;
  valid_until_value:=(p_scope->>'validUntil')::timestamptz;
  if valid_until_value<=now_value or valid_until_value<=valid_from_value
    or valid_until_value>valid_from_value+interval '15 days' then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  -- Lock every selected identity before freezing its address.
  perform 1 from app.campaign_memberships m where m.id=any(member_ids) order by m.id for share;
  perform 1 from app.contact_methods cm join app.campaign_memberships m
    on m.selected_contact_method_id=cm.id where m.id=any(member_ids) order by cm.id for share of cm;
  if (select count(*) from app.campaign_memberships m join app.contact_methods cm
    on cm.id=m.selected_contact_method_id and cm.person_id=m.person_id
    where m.id=any(member_ids) and m.campaign_id=c.id and m.status='email_eligible'
      and m.first_sent_at is null and cm.kind='email' and cm.verification_status='verified'
      and cm.invalidated_at is null and not exists(select 1 from app.sequence_enrollments e
        where e.campaign_membership_id=m.id and e.channel='email'))<>member_count then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  if jsonb_array_length(p_scope->'members')<>member_count or exists(
    select 1 from jsonb_array_elements(p_scope->'members') expected
    where not private.scoped_json_has_keys(expected,array['campaignMembershipId','contactMethodId','contactValue'])
      or not exists(select 1 from app.campaign_memberships m join app.contact_methods cm
        on cm.id=m.selected_contact_method_id and cm.person_id=m.person_id
        where m.id=(expected->>'campaignMembershipId')::uuid and m.id=any(member_ids)
          and cm.id=(expected->>'contactMethodId')::uuid
          and lower(cm.normalized_value::text)=expected->>'contactValue'))
    or (select count(distinct expected->>'campaignMembershipId')
      from jsonb_array_elements(p_scope->'members') expected)<>member_count then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  now_value:=pg_catalog.clock_timestamp();
  if valid_until_value<=now_value then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
  for day_value in select value from pg_catalog.jsonb_array_elements(p_scope->'days') loop
    if not private.scoped_json_has_keys(day_value,array['policyDay','opensAt','closesAt','dailyAllowanceCeiling'])
      or day_value->>'policyDay' !~ '^\d{4}-\d{2}-\d{2}$'
      or day_value->>'opensAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$'
      or day_value->>'closesAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$'
      or pg_catalog.jsonb_typeof(day_value->'dailyAllowanceCeiling') is distinct from 'number'
      or (day_value->>'dailyAllowanceCeiling')::integer not between 1 and policy.inbox_daily_send_cap then
      return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
    end if;
    select * into window_row from private.sending_day_window((day_value->>'policyDay')::date,
      policy.send_time_zone,policy.window_start_minute,policy.window_end_minute,policy.send_weekdays);
    if window_row.window_start_at is null
      or window_row.window_start_at is distinct from (day_value->>'opensAt')::timestamptz
      or window_row.window_end_at is distinct from (day_value->>'closesAt')::timestamptz
      or window_row.window_start_at<valid_from_value or window_row.window_end_at>valid_until_value
      or window_row.window_end_at<=now_value then
      return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
    end if;
    first_open:=least(first_open,window_row.window_start_at);
    last_close:=greatest(last_close,window_row.window_end_at);
  end loop;
  if first_open is null or last_close<=first_open or last_close-first_open<interval '2 days' then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  select provider.* into p from app.provider_campaigns provider
    where provider.campaign_id=c.id and provider.sending_inbox_id=i.id
      and provider.retired_at is null for update;
  if p.id is not null and (p.provider_connection_id<>connection.id
    or p.provider_mapping_id is not null or p.launch_state not in ('queued','creating')
    or exists(select 1 from app.provider_campaign_control_requests q
      where q.provider_campaign_id=p.id and q.state<>'abandoned')) then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  if p.id is null then
    insert into app.provider_campaigns(campaign_id,role_id,company_id,sending_inbox_id,
      provider_connection_id,launch_state,desired_state,desired_generation)
    values(c.id,c.role_id,c.company_id,i.id,connection.id,'queued','inactive',1) returning * into p;
  end if;
  -- The provider-row lock may have waited beyond the reviewed time/health
  -- boundary. Mint only from the fresh post-lock clock and active actor.
  now_value:=pg_catalog.clock_timestamp();
  select * into connection from app.provider_connections where id=connection.id;
  if now_value>=valid_until_value or connection.last_health_check_at is null
    or connection.last_health_check_at not between now_value-interval '30 minutes' and now_value+interval '1 minute'
    or connection.status::text is distinct from 'connected' or connection.revoked_at is not null
    or connection.last_error_code is not null
    or not exists(select 1 from app.members m where m.id=p_actor_member_id and m.auth_user_id=p_actor_auth_user_id and m.status='active') then
    -- A provider row may have been inserted above. Roll the subtransaction back
    -- on a post-lock refusal instead of leaving partial approval intent behind.
    raise exception using errcode='23514',message='Scoped approval expired while acquiring its scope.';
  end if;
  anticipated_generation:=p.desired_generation+case when c.status='paused' then 1 else 0 end;
  insert into app.scoped_sending_grants(id,campaign_id,sending_inbox_id,provider_campaign_id,
    provider_connection_id,source_version_id,source_generation,provider_workspace_key,
    provider_credential_sha256,payload_sha256,policy_snapshot,member_count,lifetime_liability_limit,
    valid_from,valid_until,approved_by_member_id,idempotency_key,request_sha256,correlation_id)
  values(created_id,c.id,i.id,p.id,connection.id,c.current_version_id,anticipated_generation,
    p_scope->>'providerWorkspaceKey',p_scope->>'providerCredentialSha256',p_scope->>'payloadSha256',
    to_jsonb(policy),member_count,member_count*3,valid_from_value,valid_until_value,
    p_actor_member_id,p_idempotency_key,fingerprint,p_correlation_id);
  insert into app.scoped_sending_grant_members(grant_id,campaign_membership_id,contact_method_id,contact_value)
    select created_id,m.id,cm.id,pg_catalog.lower(cm.normalized_value::text)
    from app.campaign_memberships m join app.contact_methods cm on cm.id=m.selected_contact_method_id
    where m.id=any(member_ids);
  for day_value in select value from pg_catalog.jsonb_array_elements(p_scope->'days') loop
    insert into app.scoped_sending_grant_days(grant_id,policy_day,opens_at,closes_at,daily_allowance_ceiling)
    values(created_id,(day_value->>'policyDay')::date,(day_value->>'opensAt')::timestamptz,
      (day_value->>'closesAt')::timestamptz,(day_value->>'dailyAllowanceCeiling')::smallint);
    insert into app.scoped_sending_stop_obligations(grant_id,policy_day,reason,due_at)
    values(created_id,(day_value->>'policyDay')::date,'day_close',(day_value->>'closesAt')::timestamptz);
  end loop;
  -- A launched campaign may mint its selected local join now. A paused campaign
  -- gets a fresh correctly fenced join from the scoped-aware Resume command.
  if c.status='launched' then
    insert into app.provider_campaign_transitions(provider_campaign_id,campaign_id,role_id,company_id,
      kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
    values(p.id,c.id,c.role_id,c.company_id,'join','create','pending',p.desired_generation,
      pg_catalog.encode(extensions.digest('scoped_join|'||created_id::text,'sha256'),'hex'),
      pg_catalog.jsonb_build_object('schemaVersion',1,'targetState','active','campaignVersionId',c.current_version_id,
        'sendingInboxId',i.id,'mailboxAddress',i.email::text,'desiredGeneration',p.desired_generation),p_actor_member_id);
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','approved','grantId',created_id,'providerCampaignId',p.id);
exception when check_violation or unique_violation or foreign_key_violation or invalid_text_representation
  or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range or not_null_violation then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

create function private.revoke_scoped_sending_grant(
  p_grant_id uuid,p_actor_member_id uuid,p_actor_auth_user_id uuid,p_reason text,
  p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype; r app.scoped_sending_grant_revocations%rowtype;
  now_value timestamptz;
begin
  if p_grant_id is null or p_idempotency_key is null or p_correlation_id is null
    or p_reason is null or length(btrim(p_reason)) not between 1 and 500
    or not exists(select 1 from app.members m where m.id=p_actor_member_id
      and m.auth_user_id=p_actor_auth_user_id and m.status='active') then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scoped_sending_grant:'||p_grant_id::text,0));
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;end if;
  select * into r from app.scoped_sending_grant_revocations where grant_id=g.id;
  if r.grant_id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',case when
      r.idempotency_key=p_idempotency_key and r.revoked_by_member_id=p_actor_member_id
      and r.reason=btrim(p_reason) then 'replayed' else 'conflict' end,'grantId',g.id);
  end if;
  now_value:=pg_catalog.clock_timestamp();
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active') then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  insert into app.scoped_sending_grant_revocations(grant_id,revoked_by_member_id,revoked_at,
    reason,idempotency_key,correlation_id)
    values(g.id,p_actor_member_id,now_value,btrim(p_reason),p_idempotency_key,p_correlation_id);
  insert into app.scoped_sending_stop_obligations(grant_id,policy_day,reason,due_at)
    select g.id,(now_value at time zone (g.policy_snapshot->>'send_time_zone'))::date,'revoked',now_value;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','revoked','grantId',g.id);
end
$function$;

-- Owner-only projection. Read locks are deliberately not taken beneath the grant
-- advisory lock: effect admission first owns the existing ordered control lane,
-- then this same lock serializes its final check with revocation.
create function private.current_scoped_sending_authority(p_grant_id uuid,p_credential_sha256 text)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;d app.scoped_sending_grant_days%rowtype;
  p app.provider_campaigns%rowtype;c app.campaigns%rowtype;i app.sending_inboxes%rowtype;
  connection app.provider_connections%rowtype;policy app.sending_policy%rowtype;
  ledger app.mailbox_send_ledger%rowtype;now_value timestamptz;members_value jsonb;
begin
  if p_grant_id is null or p_credential_sha256 is null then return null;end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scoped_sending_grant:'||p_grant_id::text,0));
  now_value:=pg_catalog.clock_timestamp();
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256
    or now_value<g.valid_from or now_value>=g.valid_until
    or exists(select 1 from app.scoped_sending_grant_revocations where grant_id=g.id)
    or exists(select 1 from app.scoped_sending_stop_obligations where grant_id=g.id and reason='failure') then return null;end if;
  select * into policy from app.sending_policy where id;
  select * into p from app.provider_campaigns where id=g.provider_campaign_id;
  select * into c from app.campaigns where id=g.campaign_id;
  select * into i from app.sending_inboxes where id=g.sending_inbox_id;
  select * into connection from app.provider_connections where id=g.provider_connection_id;
  select * into d from app.scoped_sending_grant_days where grant_id=g.id
    and policy_day=(now_value at time zone policy.send_time_zone)::date;
  if d.grant_id is null or now_value<d.opens_at or now_value>=d.closes_at
    or to_jsonb(policy) is distinct from g.policy_snapshot
    or p.id is null or p.campaign_id<>g.campaign_id or p.sending_inbox_id<>g.sending_inbox_id
    or p.provider_connection_id<>g.provider_connection_id or p.retired_at is not null
    or p.desired_generation<>g.source_generation
    or c.status is distinct from 'launched'::app.campaign_status
    or c.current_version_id is distinct from g.source_version_id
    or c.launched_version_id is distinct from g.source_version_id
    or c.client_reviewed_version_id is distinct from g.source_version_id
    or c.client_reviewed_by_member_id is null or c.client_reviewed_at is null
    or i.retired_at is not null or i.halted_at is not null
    or i.provider_connection_id is distinct from g.provider_connection_id
    or connection.status::text is distinct from 'connected'
    or connection.provider<>'instantly' or connection.scope_type<>'global'
    or connection.scope_key<>'global' or connection.company_id is not null
    or connection.revoked_at is not null or connection.last_error_code is not null
    or connection.last_health_check_at is null
    or connection.last_health_check_at not between now_value-interval '30 minutes' and now_value+interval '1 minute'
    or nullif(btrim(connection.config_json->>'workspace_id'),'') is distinct from g.provider_workspace_key then return null;end if;
  select jsonb_agg(gm.campaign_membership_id order by gm.campaign_membership_id) into members_value
    from app.scoped_sending_grant_members gm join app.campaign_memberships m
      on m.id=gm.campaign_membership_id and m.campaign_id=g.campaign_id
    join app.contact_methods cm on cm.id=gm.contact_method_id and cm.person_id=m.person_id
    where gm.grant_id=g.id and m.selected_contact_method_id=gm.contact_method_id
      and lower(cm.normalized_value::text)=gm.contact_value;
  if jsonb_array_length(coalesce(members_value,'[]'))<>g.member_count then return null;end if;
  select * into ledger from app.mailbox_send_ledger
    where sending_inbox_id=g.sending_inbox_id and policy_day=d.policy_day;
  if ledger.sending_inbox_id is not null and (ledger.window_start_at is distinct from d.opens_at
      or ledger.window_end_at is distinct from d.closes_at
      or ledger.total_allowance not between 1 and d.daily_allowance_ceiling) then return null;end if;
  return jsonb_build_object('kind','scoped_acceptance_v1','grantId',g.id,
    'generation',g.source_generation,'campaignId',g.campaign_id,'providerCampaignId',g.provider_campaign_id,
    'sendingInboxId',g.sending_inbox_id,'providerConnectionId',g.provider_connection_id,
    'sourceVersionId',g.source_version_id,'payloadSha256',g.payload_sha256,'memberIds',members_value,
    'policyDay',d.policy_day,'opensAt',floor(extract(epoch from d.opens_at)*1000)::bigint,
    'closesAt',floor(extract(epoch from d.closes_at)*1000)::bigint,
    'validUntil',floor(extract(epoch from g.valid_until)*1000)::bigint,
    'totalAllowance',coalesce(ledger.total_allowance,d.daily_allowance_ceiling),
    'lifetimeLiabilityLimit',g.lifetime_liability_limit);
end
$function$;

create function private.load_scoped_sending_day_control_candidate(
  p_provider_campaign_id uuid,p_trigger_id uuid,p_caller text,p_correlation_id uuid,
  p_candidate_request_id uuid,p_grant_id uuid,p_credential_sha256 text
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;candidate jsonb;authority jsonb;
begin
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null or g.provider_campaign_id is distinct from p_provider_campaign_id
    or g.provider_credential_sha256 is distinct from p_credential_sha256 then
    return '{"outcome":"blocked"}'::jsonb;
  end if;
  -- The canonical loader retains all non-capability readiness and ordered
  -- control checks. Only its evidence field is replaced by distinct permission.
  candidate:=private.load_sending_day_control_candidate(p_provider_campaign_id,
    p_trigger_id,p_caller,p_correlation_id,p_candidate_request_id,null);
  if candidate->>'outcome' is distinct from 'candidate' or candidate->>'operation'='pause' then return candidate;end if;
  authority:=private.current_scoped_sending_authority(g.id,p_credential_sha256);
  if authority is null or candidate->>'campaignId' is distinct from g.campaign_id::text
    or candidate->>'sendingInboxId' is distinct from g.sending_inbox_id::text
    or candidate->>'providerConnectionId' is distinct from g.provider_connection_id::text then
    return '{"outcome":"blocked"}'::jsonb;
  end if;
  return jsonb_set(candidate,'{safety}',((candidate->'safety')-'verifiedCapabilities')
    ||jsonb_build_object('scopedAuthority',authority));
end
$function$;

-- A confirmed day configuration includes exact copy/version readback. Its
-- serialization becomes the latest candidate for ordinary release, so retain
-- that confirmation on the serialization as well as on the day authorization.
do $scoped_configure_copy$
declare definition text; needle text;
begin
  definition:=pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure);
  needle:=$old$    if q.operation in ('configure_day','activate') then
      update app.provider_campaigns set authorization_state='confirmed',$old$;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Confirmed configuration copy acknowledgement expected one exact projection boundary.';
  end if;
  execute replace(definition,needle,$new$    if q.operation in ('configure_day','activate') then
      if q.operation='configure_day' then
        update app.provider_campaign_serializations
          set acknowledged_at=coalesce(acknowledged_at,pg_catalog.transaction_timestamp())
          where id=s.id;
      end if;
      update app.provider_campaigns set authorization_state='confirmed',$new$);
end
$scoped_configure_copy$;

-- Preserve the public Resume signature and all existing actor/review fences.
-- A stored scoped grant narrows fan-out before any new transition is appended.
do $scoped_resume$
declare definition text; patch record;
begin
  definition:=pg_get_functiondef('private.resume_campaign_pre_m13(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)'::regprocedure);
  for patch in select * from (values
    ($old$  update app.campaigns as campaign_row
  set
    status = 'launched'::app.campaign_status,$old$,
     $new$  if exists(select 1 from app.scoped_sending_grants g where g.campaign_id=campaign_record.id)
    and not exists(select 1 from app.scoped_sending_grants g
      join app.provider_campaigns p on p.id=g.provider_campaign_id
      where g.campaign_id=campaign_record.id
        and g.source_version_id=campaign_record.current_version_id
        and g.source_generation=p.desired_generation+1
        and g.valid_until>pg_catalog.clock_timestamp()
        and p.retired_at is null
        and not exists(select 1 from app.scoped_sending_grant_revocations x where x.grant_id=g.id)
        and not exists(select 1 from app.scoped_sending_stop_obligations x where x.grant_id=g.id and x.reason='failure')) then
    return query select 'conflict'::text,campaign_record.id,campaign_record.status,
      campaign_record.lock_version,campaign_record.launched_version_id,campaign_record.client_reviewed_version_id;
    return;
  end if;
  update app.campaigns as campaign_row
  set
    status = 'launched'::app.campaign_status,$new$),
    ($old$    select provider_row.id, provider_row.desired_generation + 1 as next_generation$old$,
     $new$    select provider_row.id, provider_row.desired_generation + 1 as next_generation,
      provider_row.provider_mapping_id, provider_row.sending_inbox_id,
      exists(select 1 from app.scoped_sending_grants g where g.provider_campaign_id=provider_row.id) as scoped$new$),
    ($old$      and provider_row.launch_state not in ('stopped', 'failed')$old$,
     $new$      and provider_row.launch_state not in ('stopped', 'failed')
      and (not exists(select 1 from app.scoped_sending_grants g where g.campaign_id=campaign_record.id)
        or exists(select 1 from app.scoped_sending_grants g where g.campaign_id=campaign_record.id
          and g.provider_campaign_id=provider_row.id))$new$),
    ($old$      desired_state = 'active',$old$,
     $new$      desired_state = case when target_campaign.scoped and target_campaign.provider_mapping_id is null
        then 'inactive' else 'active' end,$new$),
    ($old$      campaign_record.company_id, 'resume', 'update', 'pending',$old$,
     $new$      campaign_record.company_id,
      case when target_campaign.scoped and target_campaign.provider_mapping_id is null then 'join' else 'resume' end,
      case when target_campaign.scoped and target_campaign.provider_mapping_id is null then 'create' else 'update' end,'pending',$new$),
    ($old$        'desiredGeneration', target_campaign.next_generation
      ),$old$,
     $new$        'desiredGeneration', target_campaign.next_generation
      ) || case when target_campaign.scoped and target_campaign.provider_mapping_id is null
        then pg_catalog.jsonb_build_object('campaignVersionId',campaign_record.current_version_id,
          'sendingInboxId',target_campaign.sending_inbox_id,
          'mailboxAddress',(select email::text from app.sending_inboxes where id=target_campaign.sending_inbox_id))
        else '{}'::jsonb end,$new$)
  ) p(old_fragment,new_fragment) loop
    if (length(definition)-length(replace(definition,patch.old_fragment,'')))/length(patch.old_fragment)<>1 then
      raise exception 'Scoped Resume expected one exact legacy boundary.';
    end if;
    definition:=replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
  execute definition;
  definition:=pg_get_functiondef('private.resume_campaign(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)'::regprocedure);
  if position('  if resumed.outcome=''resumed'' then' in definition)=0 then
    raise exception 'Scoped Resume expected M13 outer boundary.';
  end if;
  execute replace(definition,'  if resumed.outcome=''resumed'' then',
    '  if resumed.outcome=''resumed'' and not exists(select 1 from app.scoped_sending_grants g where g.campaign_id=p_campaign_id) then');
end
$scoped_resume$;

create function private.admit_scoped_sending_control(
  p_grant_id uuid,p_control_request_id uuid,p_owner_token uuid,p_owner_generation bigint,
  p_effect_token uuid,p_effect_generation bigint,p_credential_sha256 text,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;q app.provider_campaign_control_requests%rowtype;
  p app.provider_campaigns%rowtype;e app.idempotency_records%rowtype;
  admission app.scoped_sending_effect_admissions%rowtype;
  authority jsonb;ready jsonb;effect_key_value text;effect_name text;now_value timestamptz;
  valid_until_value timestamptz;created_id uuid:=pg_catalog.gen_random_uuid();
begin
  if p_grant_id is null or p_control_request_id is null or p_owner_token is null
    or p_effect_token is null or coalesce(p_owner_generation,0)<1
    or coalesce(p_effect_generation,0)<1 or p_correlation_id is null
    or p_credential_sha256 is null then return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;end if;
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  select * into q from app.provider_campaign_control_requests where id=p_control_request_id;
  if g.id is null or q.id is null or q.provider_campaign_id<>g.provider_campaign_id
    or q.operation not in ('create','update','configure_day','activate','leads_add') then
    return '{"schemaVersion":1,"outcome":"denied","reason":"provider_binding_mismatch"}'::jsonb;
  end if;
  -- Keep the existing owner/lifecycle/suppression/window check. It acquires the
  -- canonical root/control locks before the shared revoke/admit serialization.
  if q.operation='create' then
    ready:=private.recheck_sending_launch_control(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation);
  elsif q.operation in ('update','configure_day','activate') then
    ready:=private.recheck_sending_day_control(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation);
  else
    if q.subject_kind<>'send_release_batch' or private.recheck_release_before_send(q.subject_id)<>'clear'
      or not exists(select 1 from app.send_release_batches b where b.id=q.subject_id
        and b.provider_campaign_id=g.provider_campaign_id and b.campaign_version_id=g.source_version_id and b.state='prepared')
      or exists(select 1 from app.send_release_batch_members bm
        left join app.scoped_sending_enrollment_bindings eb on eb.enrollment_id=bm.sequence_enrollment_id
        left join app.scoped_sending_grant_members gm on gm.grant_id=eb.grant_id
          and gm.campaign_membership_id=eb.campaign_membership_id
        where bm.release_batch_id=q.subject_id and (eb.grant_id is distinct from g.id
          or bm.campaign_membership_id is distinct from gm.campaign_membership_id
          or bm.contact_method_id is distinct from gm.contact_method_id
          or bm.normalized_email is distinct from gm.contact_value)) then
      return '{"schemaVersion":1,"outcome":"denied","reason":"provider_binding_mismatch"}'::jsonb;
    end if;
    ready:='{"outcome":"ready"}'::jsonb;
  end if;
  if ready->>'outcome' is distinct from 'ready' then
    return '{"schemaVersion":1,"outcome":"denied","reason":"stale_control"}'::jsonb;
  end if;
  select * into p from app.provider_campaigns where id=g.provider_campaign_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_control_request_id for update;
  effect_name:=case q.operation when 'create' then 'instantly_campaign_create'
    when 'update' then 'instantly_campaign_update' when 'configure_day' then 'instantly_campaign_update'
    when 'activate' then 'instantly_campaign_activate' when 'leads_add' then 'instantly_leads_add' end;
  effect_key_value:='v1|'||effect_name||'|'||q.subject_id::text;
  select * into e from app.idempotency_records where scope='provider_effect:instantly'
    and idempotency_key=effect_key_value for update;
  authority:=private.current_scoped_sending_authority(g.id,p_credential_sha256);
  now_value:=pg_catalog.clock_timestamp();
  if authority is null then return '{"schemaVersion":1,"outcome":"denied","reason":"authorization_missing"}'::jsonb;end if;
  if q.state<>'claimed' or q.claim_token is distinct from p_owner_token
    or q.claim_generation is distinct from p_owner_generation or q.lease_expires_at<=now_value
    or p.owner_claim_token is distinct from p_owner_token
    or p.owner_claim_generation is distinct from p_owner_generation or p.owner_lease_expires_at<=now_value
    or q.desired_generation<>p.desired_generation or p.desired_generation<>g.source_generation
    or e.id is null or e.status<>'processing' or e.request_hash<>effect_key_value
    or e.claim_token is distinct from p_effect_token or e.claim_generation is distinct from p_effect_generation then
    return '{"schemaVersion":1,"outcome":"denied","reason":"stale_control"}'::jsonb;
  end if;
  if q.operation<>'leads_add' and (q.subject_kind<>'provider_campaign_transition'
    or not exists(select 1 from app.provider_campaign_transitions t where t.id=q.subject_id
      and t.provider_campaign_id=p.id and t.desired_generation=g.source_generation
      and case q.operation
        when 'create' then t.kind in ('launch','join') and t.step='create' and t.state='running'
        when 'update' then private.sending_day_subject_allows_perform(t.id)
          and t.kind='resume' and t.step='update' and t.state in ('pending','running')
        when 'configure_day' then private.sending_day_subject_allows_perform(t.id)
          and t.kind='authorize_day' and t.step='configure_day' and t.state in ('pending','running')
        when 'activate' then private.sending_day_subject_allows_perform(t.id) and (
          (t.state='running' and ((t.kind in ('launch','join','resume','resume_sends','authorize_day') and t.step='activate')
            or (t.kind='resume' and t.step='update') or (t.kind='authorize_day' and t.step='configure_day')))
          or (t.kind in ('launch','join') and t.step='create' and t.state='done' and p.launch_state='created'))
        else false end)) then
    return '{"schemaVersion":1,"outcome":"denied","reason":"provider_binding_mismatch"}'::jsonb;
  end if;
  if not exists(select 1 from app.provider_campaign_serializations s
    where s.provider_campaign_id=p.id and s.desired_generation=g.source_generation
      and s.source_version_id=g.source_version_id and s.payload_hash=g.payload_sha256)
    or (q.operation<>'create' and not exists(select 1 from app.scoped_sending_campaign_bindings b
      join app.provider_object_mappings m on m.id=p.provider_mapping_id
      where b.grant_id=g.id and b.external_campaign_id=m.external_id)) then
    return '{"schemaVersion":1,"outcome":"denied","reason":"provider_binding_mismatch"}'::jsonb;
  end if;
  -- Old due stops must be confirmed before a later day can reopen. A missing
  -- receipt is not replaced by elapsed time or a current GET snapshot.
  if exists(select 1 from app.scoped_sending_stop_obligations o
    where o.grant_id=g.id and o.due_at<=now_value
      and not exists(select 1 from app.scoped_sending_stop_receipts r
        where r.obligation_id=o.id and r.resolution='confirmed')) then
    return '{"schemaVersion":1,"outcome":"denied","reason":"provider_binding_mismatch"}'::jsonb;
  end if;
  valid_until_value:=least(g.valid_until,to_timestamp((authority->>'closesAt')::numeric/1000),
    q.lease_expires_at,p.owner_lease_expires_at);
  if valid_until_value<=pg_catalog.clock_timestamp() then
    return '{"schemaVersion":1,"outcome":"denied","reason":"authorization_expired"}'::jsonb;
  end if;
  -- A retry after proven non-dispatch owns a new claim attempt and a new
  -- immutable receipt. Replaying an exact live attempt never appends evidence.
  select * into admission from app.scoped_sending_effect_admissions
    where control_request_id=q.id and owner_token=p_owner_token and owner_generation=p_owner_generation
      and effect_token=p_effect_token and effect_generation=p_effect_generation;
  if admission.id is not null then
    if admission.grant_id<>g.id or admission.owner_token<>p_owner_token
      or admission.owner_generation<>p_owner_generation or admission.effect_token<>p_effect_token
      or admission.effect_generation<>p_effect_generation or admission.effect_key<>effect_key_value then
      return '{"schemaVersion":1,"outcome":"denied","reason":"stale_control"}'::jsonb;
    end if;
    return jsonb_build_object('schemaVersion',1,'outcome','replayed','admissionId',admission.id,
      'validUntil',floor(extract(epoch from valid_until_value)*1000)::bigint);
  end if;
  insert into app.scoped_sending_effect_admissions(id,grant_id,control_request_id,owner_token,
    owner_generation,effect_token,effect_generation,effect_key,valid_until,correlation_id)
  values(created_id,g.id,q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
    effect_key_value,valid_until_value,p_correlation_id);
  return jsonb_build_object('schemaVersion',1,'outcome','admitted','admissionId',created_id,
    'validUntil',floor(extract(epoch from valid_until_value)*1000)::bigint);
end
$function$;

-- Local release/identity boundaries are enforced even if a caller bypasses the
-- configured scoped discovery adapter. These triggers never authorize transport.
create function private.guard_scoped_sending_enrollment()
returns trigger language plpgsql security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;m app.scoped_sending_grant_members%rowtype;
  campaign_value uuid;mapping app.provider_object_mappings%rowtype;
begin
  select campaign_id into campaign_value from app.campaign_memberships where id=new.campaign_membership_id;
  select * into g from app.scoped_sending_grants where campaign_id=campaign_value;
  if g.id is null or new.channel<>'email' then return new;end if;
  select * into m from app.scoped_sending_grant_members
    where grant_id=g.id and campaign_membership_id=new.campaign_membership_id;
  if m.grant_id is null or new.sending_inbox_id is distinct from g.sending_inbox_id
    or new.provider_connection_id is distinct from g.provider_connection_id
    or new.campaign_version_id is distinct from g.source_version_id
    or new.contact_method_id is distinct from m.contact_method_id then
    raise exception using errcode='23514',message='Enrollment is outside immutable scoped sending authority.';
  end if;
  if tg_op='INSERT' then
    if private.current_scoped_sending_authority(g.id,g.provider_credential_sha256) is null then
      raise exception using errcode='23514',message='Scoped enrollment authority is unavailable.';
    end if;
    insert into app.scoped_sending_enrollment_bindings(grant_id,campaign_membership_id,enrollment_id)
      values(g.id,new.campaign_membership_id,new.id);
  elsif not exists(select 1 from app.scoped_sending_enrollment_bindings b
      where b.grant_id=g.id and b.campaign_membership_id=new.campaign_membership_id and b.enrollment_id=new.id) then
    raise exception using errcode='23514',message='Scoped enrollment binding is missing.';
  end if;
  if new.provider_mapping_id is not null then
    select * into mapping from app.provider_object_mappings where id=new.provider_mapping_id;
    if mapping.id is null or mapping.provider_connection_id<>g.provider_connection_id
      or mapping.internal_id<>new.id then
      raise exception using errcode='23514',message='Scoped lead mapping is inconsistent.';
    end if;
    if exists(select 1 from app.scoped_sending_lead_bindings b
      where b.enrollment_id=new.id and b.external_lead_id<>mapping.external_id) then
      raise exception using errcode='23514',message='Scoped external lead identity is permanent.';
    end if;
    insert into app.scoped_sending_lead_bindings(enrollment_id,external_lead_id)
      values(new.id,mapping.external_id) on conflict(enrollment_id) do nothing;
  end if;
  return new;
end
$function$;
create trigger scoped_sending_enrollment_binding
  after insert or update of provider_mapping_id on app.sequence_enrollments
  for each row execute function private.guard_scoped_sending_enrollment();

create function private.bind_scoped_sending_campaign()
returns trigger language plpgsql security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;m app.provider_object_mappings%rowtype;q uuid;
begin
  select * into g from app.scoped_sending_grants where provider_campaign_id=new.id;
  if g.id is null or new.provider_mapping_id is null then return new;end if;
  select * into m from app.provider_object_mappings where id=new.provider_mapping_id;
  if m.id is null or m.provider_connection_id<>g.provider_connection_id or m.internal_id<>new.id
    or m.object_type<>'campaign' or m.internal_type<>'provider_campaign' then
    raise exception using errcode='23514',message='Scoped campaign mapping is inconsistent.';
  end if;
  if exists(select 1 from app.scoped_sending_campaign_bindings b
      where b.grant_id=g.id and b.external_campaign_id<>m.external_id) then
    raise exception using errcode='23514',message='Scoped external campaign identity is permanent.';
  end if;
  if not exists(select 1 from app.scoped_sending_campaign_bindings where grant_id=g.id) then
    select control.id into q from app.provider_campaign_control_requests control
      join app.scoped_sending_effect_admissions a on a.control_request_id=control.id and a.grant_id=g.id
      where control.provider_campaign_id=new.id and control.operation='create'
        and control.state='settled' and control.resolution='confirmed'
        and control.external_id=m.external_id order by control.control_ordinal desc limit 1;
    if q is null then raise exception using errcode='23514',message='Scoped campaign lacks its admitted create receipt.';end if;
    insert into app.scoped_sending_campaign_bindings(grant_id,external_campaign_id,create_control_request_id)
      values(g.id,m.external_id,q);
  end if;
  return new;
end
$function$;
create trigger scoped_sending_campaign_binding after update of provider_mapping_id on app.provider_campaigns
  for each row execute function private.bind_scoped_sending_campaign();

create function private.guard_scoped_sending_control_scope()
returns trigger language plpgsql security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;p app.provider_campaigns%rowtype;
begin
  if new.operation in ('pause','lead_stop') then return new;end if;
  select * into p from app.provider_campaigns where id=new.provider_campaign_id;
  select * into g from app.scoped_sending_grants where campaign_id=p.campaign_id;
  if g.id is null then return new;end if;
  if p.id<>g.provider_campaign_id or new.operation='lead_resume'
    or new.desired_generation<>g.source_generation
    or private.current_scoped_sending_authority(g.id,g.provider_credential_sha256) is null then
    raise exception using errcode='23514',message='Positive control is outside immutable scoped sending authority.';
  end if;
  return new;
end
$function$;
create trigger scoped_sending_control_scope before insert on app.provider_campaign_control_requests
  for each row execute function private.guard_scoped_sending_control_scope();

-- Filter member selection before its LIMIT, rather than selecting/consuming an
-- unrelated member and relying on a late provider-admission refusal.
do $scope_selection$
declare definition text; old_fragment text; new_fragment text;
begin
  definition:=pg_get_functiondef('private.list_releasable_members(uuid,integer)'::regprocedure);
  old_fragment:='    and membership.status = ''email_eligible''::app.campaign_member_status';
  new_fragment:=old_fragment||$scope$
    and (not exists(select 1 from app.scoped_sending_grants g where g.campaign_id=provider_campaign.campaign_id)
      or exists(select 1 from app.scoped_sending_grants g
        join app.scoped_sending_grant_members gm on gm.grant_id=g.id
        where g.campaign_id=provider_campaign.campaign_id and g.provider_campaign_id=provider_campaign.id
          and gm.campaign_membership_id=membership.id
          and not exists(select 1 from app.scoped_sending_enrollment_bindings eb
            where eb.grant_id=g.id and eb.campaign_membership_id=membership.id)))$scope$;
  if (length(definition)-length(replace(definition,old_fragment,'')))/length(old_fragment)<>1 then
    raise exception 'Scoped release discovery expected one eligibility boundary.';
  end if;
  execute replace(definition,old_fragment,new_fragment);
end
$scope_selection$;

create function private.load_scoped_sending_provider_scope(p_grant_id uuid,p_credential_sha256 text)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;p app.provider_campaigns%rowtype;i app.sending_inboxes%rowtype;
  members_value jsonb;external_id_value text;
begin
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256 then
    return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;
  end if;
  if private.current_scoped_sending_authority(g.id,p_credential_sha256) is null then
    return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;
  end if;
  select * into p from app.provider_campaigns where id=g.provider_campaign_id;
  select * into i from app.sending_inboxes where id=g.sending_inbox_id;
  if p.id is null or p.retired_at is not null or p.provider_connection_id<>g.provider_connection_id
    or i.provider_connection_id is distinct from g.provider_connection_id then
    return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;
  end if;
  select external_campaign_id into external_id_value from app.scoped_sending_campaign_bindings where grant_id=g.id;
  if p.provider_mapping_id is not null and not exists(select 1 from app.provider_object_mappings m
    where m.id=p.provider_mapping_id and m.external_id=external_id_value) then
    return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;
  end if;
  select jsonb_agg(jsonb_build_object('campaignMembershipId',m.campaign_membership_id,
    'contactMethodId',m.contact_method_id,'contactValue',m.contact_value,
    'enrollmentId',eb.enrollment_id,'externalLeadId',lb.external_lead_id) order by m.campaign_membership_id)
    into members_value from app.scoped_sending_grant_members m
    left join app.scoped_sending_enrollment_bindings eb on eb.grant_id=m.grant_id
      and eb.campaign_membership_id=m.campaign_membership_id
    left join app.scoped_sending_lead_bindings lb on lb.enrollment_id=eb.enrollment_id
    where m.grant_id=g.id;
  if jsonb_array_length(coalesce(members_value,'[]'))<>g.member_count then
    return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;
  end if;
  return jsonb_build_object('schemaVersion',1,'outcome','ready','grantId',g.id,
    'campaignId',g.campaign_id,'providerCampaignId',g.provider_campaign_id,'sendingInboxId',g.sending_inbox_id,
    'providerConnectionId',g.provider_connection_id,'sourceVersionId',g.source_version_id,
    'payloadSha256',g.payload_sha256,'externalCampaignId',external_id_value,'mailboxEmail',i.email::text,'members',members_value);
end
$function$;

create function private.list_scoped_sending_work(p_grant_id uuid,p_credential_sha256 text,p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;authority jsonb;transitions_value jsonb;member_ids jsonb;
begin
  if p_limit is null or p_limit not between 1 and 100 then
    return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;
  end if;
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256 then
    return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;
  end if;
  authority:=private.current_scoped_sending_authority(g.id,p_credential_sha256);
  -- Positive work is absent while pending review, outside approved dates or
  -- revoked. Cleanup remains separately discoverable under the same exact ID.
  select coalesce(jsonb_agg(jsonb_build_object('transitionId',t.id,'outboxEventId',o.id,
    'correlationId',o.correlation_id,'kind',t.kind) order by t.created_at,t.id),'[]') into transitions_value
    from (select * from app.provider_campaign_transitions where provider_campaign_id=g.provider_campaign_id
      and (kind='pause' or (authority is not null and desired_generation=g.source_generation))
      and kind in ('launch','join','pause','resume') and state not in ('failed','superseded') order by created_at,id limit p_limit) t
    join app.outbox_events o on o.aggregate_id=t.id and o.aggregate_type='provider_campaign_transition'
      and o.id=t.outbox_event_id;
  select jsonb_agg(campaign_membership_id order by campaign_membership_id) into member_ids
    from app.scoped_sending_grant_members where grant_id=g.id;
  return jsonb_build_object('schemaVersion',1,'outcome','ready','grantId',g.id,'campaignId',g.campaign_id,
    'providerCampaignId',g.provider_campaign_id,'sendingInboxId',g.sending_inbox_id,'memberIds',member_ids,
    'currentDay',authority->>'policyDay','pendingTransitions',transitions_value);
end
$function$;

create function private.list_scoped_sending_day_renewals(p_grant_id uuid,p_credential_sha256 text,p_limit integer)
returns table(provider_campaign_id uuid,transition_id uuid)
language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;p app.provider_campaigns%rowtype;
  authority jsonb;opened jsonb;requested record;
begin
  if p_limit is null or p_limit not between 1 and 100 then return;end if;
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256 then return;end if;
  -- Same root ordering as ordinary day generation, but no global cursor or
  -- another campaign/mailbox is visited or mutated.
  perform 1 from app.campaigns where id=g.campaign_id for update;
  select * into p from app.provider_campaigns where id=g.provider_campaign_id for update;
  authority:=private.current_scoped_sending_authority(g.id,p_credential_sha256);
  if authority is null or p.desired_state<>'active' or p.provider_mapping_id is null then return;end if;
  opened:=private.ensure_mailbox_send_ledger(p.id,null);
  if opened->>'outcome' is distinct from 'ready' then return;end if;
  authority:=private.current_scoped_sending_authority(g.id,p_credential_sha256);
  if authority is null then return;end if;
  select * into requested from private.request_provider_campaign_day_authorization(
    p.id,(authority->>'policyDay')::date,p.desired_generation);
  if requested.outcome in ('requested','replayed') then
    provider_campaign_id:=p.id;transition_id:=requested.transition_id;return next;
  end if;
end
$function$;

create function private.list_scoped_sending_release_campaigns(p_grant_id uuid,p_credential_sha256 text,p_limit integer)
returns table(provider_campaign_id uuid,sending_inbox_id uuid,desired_generation bigint,last_reconciled_at timestamptz)
language plpgsql volatile security definer set search_path='' as $function$
begin
  if p_limit is null or p_limit not between 1 and 100
    or private.current_scoped_sending_authority(p_grant_id,p_credential_sha256) is null then return;end if;
  return query select p.id,p.sending_inbox_id,p.desired_generation,p.last_reconciled_at
    from app.scoped_sending_grants g join app.provider_campaigns p on p.id=g.provider_campaign_id
    where g.id=p_grant_id and p.retired_at is null and p.launch_state not in ('stopped','failed');
end
$function$;
create function private.list_scoped_sending_open_batches(p_grant_id uuid,p_credential_sha256 text,p_limit integer)
returns table(release_batch_id uuid,sending_inbox_id uuid,provider_campaign_id uuid,state text,unsettled_count integer,created_at timestamptz)
language sql stable security definer set search_path='' as $function$
  select b.id,b.sending_inbox_id,b.provider_campaign_id,b.state,
    (select count(*)::integer from app.send_release_batch_members bm
      where bm.release_batch_id=b.id and bm.outcome='not_observed'),b.created_at
  from app.scoped_sending_grants g join app.send_release_batches b on b.provider_campaign_id=g.provider_campaign_id
  where g.id=p_grant_id and g.provider_credential_sha256=p_credential_sha256
    and p_limit between 1 and 100 and b.state in ('prepared','running','ambiguous','partially_settled')
    and not exists(select 1 from app.send_release_batch_members bm where bm.release_batch_id=b.id
      and not exists(select 1 from app.scoped_sending_enrollment_bindings eb
        where eb.grant_id=g.id and eb.enrollment_id=bm.sequence_enrollment_id))
  order by b.created_at,b.id limit least(greatest(coalesce(p_limit,1),1),100)
$function$;

alter table app.provider_campaign_control_requests
  drop constraint provider_campaign_control_requests_subject_kind_check,
  add constraint provider_campaign_control_requests_subject_kind_check check(subject_kind in (
    'provider_campaign_transition','send_release_batch','enrollment_control_transition','scoped_sending_stop')),
  drop constraint provider_campaign_control_requests_subject_operation_check,
  add constraint provider_campaign_control_requests_subject_operation_check check((
    (subject_kind='send_release_batch' and operation='leads_add')
    or (subject_kind='enrollment_control_transition' and operation in ('lead_stop','lead_resume'))
    or (subject_kind='provider_campaign_transition' and operation in ('create','update','configure_day','activate','pause'))
    or (subject_kind='scoped_sending_stop' and operation='pause')) is true);

create function private.list_scoped_sending_stops(p_grant_id uuid,p_limit integer)
returns table(obligation_id uuid) language sql stable security definer set search_path='' as $function$
  select o.id from app.scoped_sending_stop_obligations o
  where o.grant_id=p_grant_id and p_limit between 1 and 100 and o.due_at<=statement_timestamp()
    and not exists(select 1 from app.scoped_sending_stop_receipts r where r.obligation_id=o.id)
  order by o.due_at,o.id limit least(greatest(coalesce(p_limit,1),1),100)
$function$;

create function private.scoped_sending_stop_intent(p_request_id uuid)
returns jsonb language sql stable security definer set search_path='' as $function$
  select jsonb_build_object('requestId',q.id,'providerCampaignId',p.id,'campaignId',p.campaign_id,
    'roleId',p.role_id,'companyId',p.company_id,'sendingInboxId',p.sending_inbox_id,
    'providerConnectionId',p.provider_connection_id,'controlOrdinal',q.control_ordinal,
    'desiredGeneration',q.desired_generation,'subject',jsonb_build_object('kind','scoped_sending_stop','id',o.id),
    'operation','pause','requestHash',q.request_hash)
  from app.provider_campaign_control_requests q join app.provider_campaigns p on p.id=q.provider_campaign_id
  join app.scoped_sending_stop_obligations o on o.id=q.subject_id
  join app.scoped_sending_grants g on g.id=o.grant_id and g.provider_campaign_id=p.id
  where q.id=p_request_id and q.subject_kind='scoped_sending_stop' and q.operation='pause'
$function$;

create function private.load_scoped_sending_stop_control(p_obligation_id uuid,p_candidate_request_id uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare o app.scoped_sending_stop_obligations%rowtype;g app.scoped_sending_grants%rowtype;
  p app.provider_campaigns%rowtype;q app.provider_campaign_control_requests%rowtype;
  external_id text;mailbox text;source_value jsonb;now_value timestamptz;
begin
  if p_obligation_id is null or p_candidate_request_id is null or p_correlation_id is null then
    return '{"outcome":"blocked"}'::jsonb;
  end if;
  select * into o from app.scoped_sending_stop_obligations where id=p_obligation_id;
  select * into g from app.scoped_sending_grants where id=o.grant_id;
  if g.id is null then return '{"outcome":"blocked"}'::jsonb;end if;
  perform 1 from app.campaigns where id=g.campaign_id for update;
  select * into p from app.provider_campaigns where id=g.provider_campaign_id for update;
  now_value:=clock_timestamp();
  if exists(select 1 from app.scoped_sending_stop_receipts where obligation_id=o.id) then
    return '{"outcome":"complete"}'::jsonb;
  end if;
  if o.due_at>now_value or p.retired_at is not null then return '{"outcome":"blocked"}'::jsonb;end if;
  select b.external_campaign_id into external_id from app.scoped_sending_campaign_bindings b
    join app.provider_object_mappings m on m.id=p.provider_mapping_id and m.external_id=b.external_campaign_id
    where b.grant_id=g.id and m.provider_connection_id=g.provider_connection_id;
  select email::text into mailbox from app.sending_inboxes where id=g.sending_inbox_id;
  if external_id is null or mailbox is null then return '{"outcome":"blocked"}'::jsonb;end if;
  -- A never-claimed positive command must not indefinitely obstruct overdue
  -- cleanup. Any retained provider effect (including ambiguity) forbids this
  -- abandonment and keeps recovery/remote-ordering uncertainty explicit.
  update app.provider_campaign_control_requests prior set state='abandoned',updated_at=now_value
    where prior.provider_campaign_id=p.id and prior.state='queued'
      and prior.operation in ('create','update','configure_day','activate','leads_add','lead_resume')
      and not exists(select 1 from app.idempotency_records e where e.scope='provider_effect:instantly'
        and e.idempotency_key='v1|'||case prior.operation
          when 'create' then 'instantly_campaign_create' when 'update' then 'instantly_campaign_update'
          when 'configure_day' then 'instantly_campaign_update' when 'activate' then 'instantly_campaign_activate'
          when 'leads_add' then 'instantly_leads_add' when 'lead_resume' then 'instantly_lead_resume' end
          ||'|'||prior.subject_id::text);
  select * into q from app.provider_campaign_control_requests
    where subject_kind='scoped_sending_stop' and subject_id=o.id and state<>'abandoned'
    order by control_ordinal desc limit 1 for update;
  source_value:=jsonb_build_object('externalId',external_id,'mailboxEmail',mailbox);
  if q.id is null then
    insert into app.provider_campaign_control_requests(id,provider_campaign_id,control_ordinal,
      subject_kind,subject_id,operation,request_hash,desired_generation,pinned_source_json)
    values(p_candidate_request_id,p.id,p.next_control_ordinal,'scoped_sending_stop',o.id,'pause',
      encode(extensions.digest(jsonb_build_object('grantId',g.id,'obligationId',o.id,
        'providerCampaignId',p.id,'generation',p.desired_generation,'source',source_value)::text,'sha256'),'hex'),
      p.desired_generation,source_value) returning * into q;
    update app.provider_campaigns set next_control_ordinal=next_control_ordinal+1 where id=p.id;
  end if;
  -- Retain the original intent across generation changes. The ordinary claim
  -- retires untouched historical work or grants reconcile-only ownership for
  -- retained effects; neither path performs the old physical Pause again.
  if q.pinned_source_json is distinct from source_value then
    return '{"outcome":"blocked"}'::jsonb;
  end if;
  return jsonb_build_object('outcome','control','intent',private.scoped_sending_stop_intent(q.id),'source',source_value);
end
$function$;

create function private.check_scoped_sending_stop_claim(p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint,p_allow_historical boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare q app.provider_campaign_control_requests%rowtype;p app.provider_campaigns%rowtype;
  g app.scoped_sending_grants%rowtype;o app.scoped_sending_stop_obligations%rowtype;
  e app.idempotency_records%rowtype;now_value timestamptz;
begin
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  select * into o from app.scoped_sending_stop_obligations where id=q.subject_id;
  select * into g from app.scoped_sending_grants where id=o.grant_id;
  if q.id is null or g.id is null or q.subject_kind<>'scoped_sending_stop'
    or q.operation<>'pause' or q.provider_campaign_id<>g.provider_campaign_id then
    return '{"outcome":"blocked","reason":"missing"}'::jsonb;
  end if;
  perform 1 from app.campaigns where id=g.campaign_id for update;
  select * into p from app.provider_campaigns where id=g.provider_campaign_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  select * into e from app.idempotency_records where scope='provider_effect:instantly'
    and idempotency_key='v1|instantly_campaign_pause|'||o.id::text for update;
  now_value:=clock_timestamp();
  if q.state<>'claimed' or q.claim_token is distinct from p_owner_token
    or q.claim_generation is distinct from p_owner_generation or q.lease_expires_at<=now_value
    or p.owner_claim_token is distinct from p_owner_token or p.owner_claim_generation is distinct from p_owner_generation
    or p.owner_lease_expires_at<=now_value or q.desired_generation>p.desired_generation
    or (p_allow_historical is not true and q.desired_generation<>p.desired_generation)
    or e.id is null or e.claim_token is distinct from p_effect_token or e.claim_generation is distinct from p_effect_generation
    or e.status<>'processing' or o.due_at>now_value
    or exists(select 1 from app.scoped_sending_stop_receipts where obligation_id=o.id)
    or exists(select 1 from app.provider_campaign_control_requests prior
      where prior.provider_campaign_id=p.id and prior.control_ordinal<q.control_ordinal and prior.state in ('queued','claimed')) then
    return '{"outcome":"blocked","reason":"stale"}'::jsonb;
  end if;
  if not exists(select 1 from app.scoped_sending_campaign_bindings b
    join app.provider_object_mappings m on m.id=p.provider_mapping_id
    where b.grant_id=g.id and m.external_id=b.external_campaign_id
      and b.external_campaign_id=q.pinned_source_json->>'externalId'
      and m.provider_connection_id=g.provider_connection_id) then
    return '{"outcome":"blocked","reason":"fingerprint_conflict"}'::jsonb;
  end if;
  return jsonb_build_object('outcome','ready','checkedAt',floor(extract(epoch from now_value)*1000)::bigint,
    'validUntil',floor(extract(epoch from least(q.lease_expires_at,p.owner_lease_expires_at))*1000)::bigint,
    'headOrdinal',q.control_ordinal,'desiredGeneration',q.desired_generation,
    'predecessorUnresolved',false,'dayControl',null,'configurationWindow',null);
end
$function$;

-- Only settlement can inspect a superseded claim. Provider perform rechecks
-- continue to require the current generation.
create function private.recheck_scoped_sending_stop_control(p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint)
returns jsonb language sql volatile security definer set search_path='' as $function$
  select private.check_scoped_sending_stop_claim(p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,false)
$function$;
revoke all on function private.check_scoped_sending_stop_claim(uuid,uuid,bigint,uuid,bigint,boolean)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;

create function private.settle_scoped_sending_stop_control(p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,
  p_effect_token uuid,p_effect_generation bigint,p_resolution text,p_reason text,p_external_id text)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare q app.provider_campaign_control_requests%rowtype;p app.provider_campaigns%rowtype;
  o app.scoped_sending_stop_obligations%rowtype;g app.scoped_sending_grants%rowtype;
  ready jsonb;saved jsonb;settled record;effect_key_value text;projection_value text;
begin
  saved:=private.read_sending_day_control_settlement(p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation);
  if saved->>'outcome'='settled' then
    if saved->>'resolution' is not distinct from p_resolution and saved->>'reason' is not distinct from p_reason
      and saved->>'externalId' is not distinct from p_external_id then return saved;end if;
    return '{"outcome":"stale"}'::jsonb;
  end if;
  ready:=private.check_scoped_sending_stop_claim(p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,true);
  if ready->>'outcome' is distinct from 'ready' then return '{"outcome":"stale"}'::jsonb;end if;
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id;
  select * into o from app.scoped_sending_stop_obligations where id=q.subject_id;
  select * into g from app.scoped_sending_grants where id=o.grant_id;
  if p_resolution is null or p_reason is null or p_resolution not in ('confirmed','absent','rejected_retryable','rejected_permanently','ambiguous','not_dispatched')
    or p_reason not in ('readback','definite_rejection','provider_unknown','readback_unknown','readback_mismatch','not_dispatched')
    or (p_resolution='confirmed' and (p_reason<>'readback' or p_external_id is distinct from q.pinned_source_json->>'externalId')) then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  effect_key_value:='v1|instantly_campaign_pause|'||o.id::text;
  if p_resolution in ('rejected_retryable','not_dispatched') then
    if not private.release_provider_effect_fenced('provider_effect:instantly',effect_key_value,p_effect_token,p_effect_generation) then return '{"outcome":"stale"}'::jsonb;end if;
    projection_value:='evidence_only';
  elsif p_resolution='ambiguous' then
    if not private.settle_provider_effect_fenced('provider_effect:instantly',effect_key_value,p_effect_token,p_effect_generation,'ambiguous',p_external_id,'provider_campaign','ambiguous') then return '{"outcome":"stale"}'::jsonb;end if;
    projection_value:='evidence_only';
  else
    select * into settled from private.settle_provider_campaign_control(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,p_resolution,p_reason,p_external_id);
    if settled.outcome is distinct from 'settled' then return '{"outcome":"stale"}'::jsonb;end if;
    projection_value:=settled.projection;
  end if;
  if p_resolution='confirmed' then
    -- Historical exact-owned paused readback closes the negative obligation,
    -- but cannot overwrite the current generation's provider projection.
    if projection_value='current' then
      update app.provider_campaigns set observed_state='paused',observed_generation=desired_generation,
        launch_state='paused',lock_version=lock_version+1,updated_at=clock_timestamp() where id=p.id;
    end if;
    insert into app.scoped_sending_stop_receipts(obligation_id,control_request_id,resolution)
      values(o.id,q.id,'confirmed');
  end if;
  insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,owner_generation,
    effect_token,effect_generation,acquired_at,expires_at,resolution,projection,external_id,reason)
  values(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,q.updated_at,q.lease_expires_at,
    p_resolution,projection_value,p_external_id,p_reason);
  if p_resolution in ('rejected_retryable','not_dispatched','ambiguous') then
    update app.provider_campaign_control_requests set state='queued',claim_token=null,claim_generation=null,
      lease_expires_at=null,updated_at=clock_timestamp() where id=q.id;
    update app.provider_campaigns set owner_claim_token=null,owner_claim_generation=null,owner_lease_expires_at=null,
      updated_at=clock_timestamp() where id=p.id;
    return jsonb_build_object('outcome','settled','projection',projection_value);
  end if;
  update app.provider_campaign_control_requests set settled_owner_token=p_owner_token,
    settled_owner_generation=p_owner_generation,settled_effect_token=p_effect_token,
    settled_effect_generation=p_effect_generation,settled_acquired_at=q.updated_at,settled_expires_at=q.lease_expires_at
    where id=q.id;
  return jsonb_build_object('outcome','settled','projection',projection_value);
end
$function$;


create function private.list_scoped_sending_day_commands(p_grant_id uuid,p_credential_sha256 text,p_limit integer)
returns table(transition_kind text,envelope jsonb)
language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype; authority jsonb;
begin
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256
    or p_limit is null or p_limit not between 1 and 100 then return;end if;
  authority:=private.current_scoped_sending_authority(g.id,p_credential_sha256);
  return query select t.kind,event.payload_json
    from app.provider_campaign_transitions t join app.outbox_events event on event.aggregate_id=t.id
      and event.aggregate_type='provider_campaign_transition'
      and event.event_type='provena/provider-command.execute.requested.v1'
    where t.provider_campaign_id=g.provider_campaign_id
      and (t.kind in ('pause','halt') or (authority is not null and t.desired_generation=g.source_generation))
      and private.sending_interactive_command_pending(t.id)
      and event.payload_json->>'outboxEventId'=event.id::text
      and event.payload_json->>'recordId'=t.id::text
      and event.payload_json->>'companyId'=t.company_id::text
      and event.payload_json->>'roleId'=t.role_id::text
      and event.payload_json->>'correlationId'=event.correlation_id::text
    order by t.created_at,t.id limit p_limit;
end
$function$;

create function private.list_scoped_sending_sync_mailboxes(p_grant_id uuid,p_credential_sha256 text)
returns table(sending_inbox_id uuid,sending_domain_id uuid,email text,first_name text,last_name text,title text,
  warmup_status text,has_sent boolean,provider_mapping_id uuid,last_health_sync_at timestamptz)
language sql stable security definer set search_path='' as $function$
  select i.id,i.sending_domain_id,i.email::text,i.first_name,i.last_name,i.title,
    i.warmup_status::text,exists(select 1 from app.messages message where message.sender_sending_inbox_id=i.id),i.provider_mapping_id,i.last_health_sync_at
  from app.scoped_sending_grants g join app.sending_inboxes i on i.id=g.sending_inbox_id
  where g.id=p_grant_id and g.provider_credential_sha256=p_credential_sha256
    and i.provider_connection_id=g.provider_connection_id and i.retired_at is null
$function$;

-- A failed private inventory/copy/identity check permanently closes positive
-- authority and records immediate cleanup, even when expiry is hours away.
create function private.record_scoped_sending_failure(p_grant_id uuid,p_credential_sha256 text,p_correlation_id uuid)
returns text language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;now_value timestamptz;
begin
  if p_correlation_id is null then return 'unavailable';end if;
  perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||p_grant_id::text,0));
  select * into g from app.scoped_sending_grants where id=p_grant_id;
  if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256 then return 'unavailable';end if;
  if exists(select 1 from app.scoped_sending_stop_obligations where grant_id=g.id and reason='failure') then return 'replayed';end if;
  now_value:=clock_timestamp();
  insert into app.scoped_sending_stop_obligations(grant_id,policy_day,reason,due_at)
    values(g.id,(now_value at time zone (g.policy_snapshot->>'send_time_zone'))::date,'failure',now_value);
  return 'recorded';
end
$function$;

-- Scope is checked at existing entry points too, so a previously queued event
-- cannot create/control an unselected mailbox merely by choosing a legacy API.
create function private.scoped_sending_positive_scope_allows(p_provider_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $function$
declare p app.provider_campaigns%rowtype;g app.scoped_sending_grants%rowtype;
begin
  select * into p from app.provider_campaigns where id=p_provider_id;
  select * into g from app.scoped_sending_grants where campaign_id=p.campaign_id;
  if g.id is null then return true;end if;
  return p.id=g.provider_campaign_id and private.current_scoped_sending_authority(g.id,g.provider_credential_sha256) is not null;
end
$function$;

alter function private.recheck_sending_launch_control(uuid,uuid,bigint,uuid,bigint) rename to recheck_sending_launch_control_pre_scoped;
create function private.recheck_sending_launch_control(p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare checked jsonb; provider_id uuid;
begin
  checked:=private.recheck_sending_launch_control_pre_scoped(p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation);
  select provider_campaign_id into provider_id from app.provider_campaign_control_requests where id=p_request_id;
  if checked->>'outcome'='ready' and not private.scoped_sending_positive_scope_allows(provider_id) then
    return '{"outcome":"blocked","reason":"release_authority_authorization_missing"}'::jsonb;
  end if;
  return checked;
end
$function$;
alter function private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint) rename to recheck_sending_day_control_pre_scoped;
create function private.recheck_sending_day_control(p_request_id uuid,p_owner_token uuid,p_owner_generation bigint,p_effect_token uuid,p_effect_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare checked jsonb;q app.provider_campaign_control_requests%rowtype;
begin
  checked:=private.recheck_sending_day_control_pre_scoped(p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation);
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  if checked->>'outcome'='ready' and q.operation<>'pause' and not private.scoped_sending_positive_scope_allows(q.provider_campaign_id) then
    return '{"outcome":"blocked","reason":"release_authority_authorization_missing"}'::jsonb;
  end if;
  return checked;
end
$function$;

alter function private.load_sending_launch_event(uuid,uuid) rename to load_sending_launch_event_pre_scoped;
create function private.load_sending_launch_event(p_transition_id uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare provider_id uuid;
begin
  select provider_campaign_id into provider_id from app.provider_campaign_transitions where id=p_transition_id;
  if not private.scoped_sending_positive_scope_allows(provider_id) then
    return '{"outcome":"blocked","reason":"lifecycle_unavailable"}'::jsonb;
  end if;
  return private.load_sending_launch_event_pre_scoped(p_transition_id,p_correlation_id);
end
$function$;

alter function private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid) rename to admit_sending_release_effect_pre_scoped;
create function private.admit_sending_release_effect(p_control_request_id uuid,p_expected_claim_token uuid,p_expected_claim_generation bigint,
 p_expected_effect_claim_token uuid,p_expected_effect_claim_generation bigint,p_provider_credential_sha256 text,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
begin
  if exists(select 1 from app.provider_campaign_control_requests q join app.provider_campaigns p on p.id=q.provider_campaign_id
    join app.scoped_sending_grants g on g.campaign_id=p.campaign_id where q.id=p_control_request_id) then
    return '{"schemaVersion":1,"outcome":"denied","reason":"authorization_missing"}'::jsonb;
  end if;
  return private.admit_sending_release_effect_pre_scoped(p_control_request_id,p_expected_claim_token,p_expected_claim_generation,
    p_expected_effect_claim_token,p_expected_effect_claim_generation,p_provider_credential_sha256,p_correlation_id);
end
$function$;

alter function private.release_members(uuid,uuid,uuid[],uuid,text,uuid) rename to release_members_pre_scoped;
create function private.release_members(p_sending_inbox_id uuid,p_provider_campaign_id uuid,p_candidate_member_ids uuid[],p_run_id uuid,p_slot_key text,p_correlation_id uuid)
returns table(outcome text,batch_id uuid,released_count integer,excluded_json jsonb,ledger_day date)
language plpgsql volatile security definer set search_path='' as $function$
declare p app.provider_campaigns%rowtype;g app.scoped_sending_grants%rowtype;
begin
  select * into p from app.provider_campaigns where id=p_provider_campaign_id;
  select * into g from app.scoped_sending_grants where campaign_id=p.campaign_id;
  if g.id is not null then
    perform 1 from app.campaigns where id=g.campaign_id for update;
    perform 1 from app.provider_campaigns where id=p.id for update;
    if p.id<>g.provider_campaign_id or p_sending_inbox_id<>g.sending_inbox_id
      or exists(select 1 from unnest(p_candidate_member_ids) member_id where not exists(
        select 1 from app.scoped_sending_grant_members m where m.grant_id=g.id and m.campaign_membership_id=member_id))
      or private.current_scoped_sending_authority(g.id,g.provider_credential_sha256) is null then
      return query select 'send_check_unavailable'::text,null::uuid,null::integer,null::jsonb,null::date;return;
    end if;
  end if;
  return query select * from private.release_members_pre_scoped(p_sending_inbox_id,p_provider_campaign_id,p_candidate_member_ids,p_run_id,p_slot_key,p_correlation_id);
end
$function$;

grant execute on function private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid) to provena_migrator;

-- A general sweep must never manufacture another mailbox's join for a scoped
-- campaign; its selected row/intent was already established by approval/Resume.
do $joins$
declare definition text;needle text;
begin
  definition:=pg_get_functiondef('private.queue_ready_provider_campaign_joins(integer)'::regprocedure);
  needle:='where c.status=''launched'' and r.status<>''archived'' and co.status=''active''';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>2 then raise exception 'Scoped join filter expected two boundaries.';end if;
  execute replace(definition,needle,needle||' and not exists(select 1 from app.scoped_sending_grants g where g.campaign_id=c.id)');
end
$joins$;

-- ALTER RENAME preserves ACLs: close every alias explicitly, including worker.
revoke all on function private.recheck_sending_launch_control_pre_scoped(uuid,uuid,bigint,uuid,bigint),
 private.recheck_sending_day_control_pre_scoped(uuid,uuid,bigint,uuid,bigint),
 private.load_sending_launch_event_pre_scoped(uuid,uuid),
 private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid),
 private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.recheck_sending_launch_control(uuid,uuid,bigint,uuid,bigint),
 private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint),private.load_sending_launch_event(uuid,uuid),
 private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid),private.release_members(uuid,uuid,uuid[],uuid,text,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.recheck_sending_launch_control(uuid,uuid,bigint,uuid,bigint),
 private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint),private.load_sending_launch_event(uuid,uuid),
 private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid),private.release_members(uuid,uuid,uuid[],uuid,text,uuid)
to provena_worker;
revoke execute on function private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid) from provena_migrator;

revoke all on function
  private.record_scoped_sending_failure(uuid,text,uuid),private.scoped_sending_positive_scope_allows(uuid),
  private.list_scoped_sending_day_commands(uuid,text,integer),private.list_scoped_sending_sync_mailboxes(uuid,text),
  private.scoped_json_has_keys(jsonb,text[]),
  private.list_scoped_sending_stops(uuid,integer),private.scoped_sending_stop_intent(uuid),
  private.load_scoped_sending_stop_control(uuid,uuid,uuid),
  private.recheck_scoped_sending_stop_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_scoped_sending_stop_control(uuid,uuid,bigint,uuid,bigint,text,text,text),
  private.list_scoped_sending_release_campaigns(uuid,text,integer),
  private.list_scoped_sending_open_batches(uuid,text,integer),
  private.load_scoped_sending_provider_scope(uuid,text),private.list_scoped_sending_work(uuid,text,integer),
  private.list_scoped_sending_day_renewals(uuid,text,integer),
  private.guard_scoped_sending_enrollment(),private.bind_scoped_sending_campaign(),private.guard_scoped_sending_control_scope(),
  private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid),
  private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid),
  private.revoke_scoped_sending_grant(uuid,uuid,uuid,text,uuid,uuid),
  private.current_scoped_sending_authority(uuid,text),
  private.load_scoped_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,uuid,text)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;

revoke execute on function private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid),
  private.revoke_scoped_sending_grant(uuid,uuid,uuid,text,uuid,uuid) from provena_migrator;

grant execute on function private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid),
  private.revoke_scoped_sending_grant(uuid,uuid,uuid,text,uuid,uuid) to provena_release_operator;
grant execute on function
  private.record_scoped_sending_failure(uuid,text,uuid),
  private.list_scoped_sending_day_commands(uuid,text,integer),private.list_scoped_sending_sync_mailboxes(uuid,text),
  private.list_scoped_sending_stops(uuid,integer),private.load_scoped_sending_stop_control(uuid,uuid,uuid),
  private.recheck_scoped_sending_stop_control(uuid,uuid,bigint,uuid,bigint),
  private.settle_scoped_sending_stop_control(uuid,uuid,bigint,uuid,bigint,text,text,text),
  private.list_scoped_sending_release_campaigns(uuid,text,integer),private.list_scoped_sending_open_batches(uuid,text,integer),
  private.load_scoped_sending_provider_scope(uuid,text),private.list_scoped_sending_work(uuid,text,integer),
  private.list_scoped_sending_day_renewals(uuid,text,integer),
  private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid),
  private.load_scoped_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,uuid,text)
 to provena_worker;

-- A first grant still needs truthful fresh account health while scoped runtime
-- discovery intentionally has no work. This operator-only lease authorizes one
-- read-only probe; it never grants sending authority or changes capability proof.
create function private.scoped_sending_health_probe_connection(p_request jsonb)
returns uuid language plpgsql volatile security definer set search_path='' as $function$
declare c app.campaigns%rowtype; i app.sending_inboxes%rowtype; connection app.provider_connections%rowtype;
begin
  if not private.scoped_json_has_keys(p_request,array['projectRef','campaignId','sendingInboxId',
    'providerConnectionId','providerWorkspaceKey','providerCredentialSha256','actorMemberId','actorAuthUserId','correlationId'])
    or exists(select 1 from pg_catalog.jsonb_each(p_request) item where pg_catalog.jsonb_typeof(item.value)<>'string')
    or p_request->>'projectRef'<>'awlmdhtbmdygijyshhyp'
    or p_request->>'providerCredentialSha256' !~ '^sha256:[a-f0-9]{64}$'
    or nullif(pg_catalog.btrim(p_request->>'providerWorkspaceKey'),'') is null then return null; end if;
  perform (p_request->>'correlationId')::uuid;
  perform 1 from app.members m where m.id=(p_request->>'actorMemberId')::uuid
    and m.auth_user_id=(p_request->>'actorAuthUserId')::uuid and m.status='active' for share;
  if not found then return null; end if;
  select campaign.* into c from app.campaigns campaign
    join app.roles r on r.id=campaign.role_id join app.companies co on co.id=campaign.company_id
    where campaign.id=(p_request->>'campaignId')::uuid and campaign.status in ('paused','launched')
      and r.status='active' and co.status='active' for share of campaign,r,co;
  if c.id is null then return null; end if;
  select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d on d.id=inbox.sending_domain_id
    where inbox.id=(p_request->>'sendingInboxId')::uuid and inbox.company_id=c.company_id
      and d.role_id=c.role_id and d.retired_at is null and inbox.retired_at is null
      and inbox.halted_at is null for share of inbox,d;
  if i.id is null then return null; end if;
  select x.* into connection from app.provider_connections x
    where x.id=(p_request->>'providerConnectionId')::uuid and x.id=i.provider_connection_id
      and x.provider='instantly' and x.scope_type='global' and x.scope_key='global' and x.company_id is null
      and x.status<>'revoked' and x.revoked_at is null
      and nullif(pg_catalog.btrim(x.config_json->>'workspace_id'),'')=p_request->>'providerWorkspaceKey' for update;
  return connection.id;
exception when invalid_text_representation then return null;
end
$function$;

create function private.prepare_scoped_sending_health_probe(p_request jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare connection_id uuid; connection app.provider_connections%rowtype; state jsonb;
  probe_id uuid:=pg_catalog.gen_random_uuid(); now_value timestamptz; expires_value timestamptz;
begin
  connection_id:=private.scoped_sending_health_probe_connection(p_request);
  if connection_id is null then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb; end if;
  select * into connection from app.provider_connections where id=connection_id;
  now_value:=pg_catalog.clock_timestamp(); expires_value:=now_value+interval '60 seconds';
  state:=connection.config_json->'scopedSendingHealthProbeV1';
  if state is not null and (state->>'expiresAt')::timestamptz>now_value then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb; end if;
  state:=pg_catalog.jsonb_build_object('probeId',probe_id,
    'requestSha256',pg_catalog.encode(extensions.digest(p_request::text,'sha256'),'hex'),
    'issuedAt',now_value,'expiresAt',expires_value,'connectionVersion',now_value);
  update app.provider_connections set config_json=config_json||pg_catalog.jsonb_build_object('scopedSendingHealthProbeV1',state),
    updated_at=now_value where id=connection_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','probeId',probe_id,
    'expiresAt',pg_catalog.to_char(expires_value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

create function private.finish_scoped_sending_health_probe(p_probe_id uuid,p_request jsonb,p_observation jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare connection_id uuid; connection app.provider_connections%rowtype; state jsonb; now_value timestamptz;
begin
  if p_probe_id is null or not private.scoped_json_has_keys(p_observation,array['status','errorCode'])
    or pg_catalog.jsonb_typeof(p_observation->'status') is distinct from 'string'
    or p_observation->>'status' not in ('connected','degraded','disconnected')
    or (p_observation->>'status'='connected' and p_observation->'errorCode'<>'null'::jsonb)
    or (p_observation->>'status'<>'connected' and (pg_catalog.jsonb_typeof(p_observation->'errorCode') is distinct from 'string'
      or p_observation->>'errorCode' !~ '^[a-z][a-z0-9_]{0,63}$')) then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb; end if;
  connection_id:=private.scoped_sending_health_probe_connection(p_request);
  if connection_id is null then return '{"schemaVersion":1,"outcome":"refused"}'::jsonb; end if;
  select * into connection from app.provider_connections where id=connection_id;
  state:=connection.config_json->'scopedSendingHealthProbeV1';now_value:=pg_catalog.clock_timestamp();
  if state is null or state->>'probeId' is distinct from p_probe_id::text
    or state->>'requestSha256' is distinct from pg_catalog.encode(extensions.digest(p_request::text,'sha256'),'hex')
    or connection.updated_at is distinct from (state->>'connectionVersion')::timestamptz
    or (state->>'issuedAt')::timestamptz>now_value
    or (state->>'expiresAt')::timestamptz<=now_value then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb; end if;
  perform private.record_provider_connection_probe('instantly',p_observation->>'status',p_observation->>'errorCode');
  update app.provider_connections set config_json=config_json-'scopedSendingHealthProbeV1' where id=connection_id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
    values('sending.scoped_health_probed','provider_connection',connection_id,'member',
      (p_request->>'actorMemberId')::uuid,(p_request->>'correlationId')::uuid,
      pg_catalog.jsonb_build_object('probeId',p_probe_id,'status',p_observation->'status','errorCode',p_observation->'errorCode',
        'campaignId',p_request->'campaignId','sendingInboxId',p_request->'sendingInboxId'),now_value);
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','recorded','status',p_observation->'status','providerConnectionId',connection_id);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

revoke all on function private.scoped_sending_health_probe_connection(jsonb),
  private.prepare_scoped_sending_health_probe(jsonb),private.finish_scoped_sending_health_probe(uuid,jsonb,jsonb)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
revoke execute on function private.prepare_scoped_sending_health_probe(jsonb),
  private.finish_scoped_sending_health_probe(uuid,jsonb,jsonb) from provena_migrator;
grant execute on function private.prepare_scoped_sending_health_probe(jsonb),
  private.finish_scoped_sending_health_probe(uuid,jsonb,jsonb) to provena_release_operator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260920010000','20260920010000',null);

reset search_path;
reset role;
commit;
