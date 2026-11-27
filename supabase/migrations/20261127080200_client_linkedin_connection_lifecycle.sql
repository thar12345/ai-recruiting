begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create table app.linkedin_company_workspaces (
  company_id uuid not null,
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  status text not null default 'disabled',
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_company_workspaces_pkey primary key (company_id),
  constraint linkedin_company_workspaces_company_fkey foreign key (company_id) references app.companies(id) on delete restrict,
  constraint linkedin_company_workspaces_connection_fkey foreign key (provider_connection_id) references app.provider_connections(id) on delete restrict,
  constraint linkedin_company_workspaces_connection_company_key unique (company_id,provider_connection_id),
  constraint linkedin_company_workspaces_workspace_key unique (provider_connection_id,provider_workspace_id),
  constraint linkedin_company_workspaces_id_check check (pg_catalog.length(provider_workspace_id) between 1 and 200),
  constraint linkedin_company_workspaces_status_check check (status in ('disabled','ready'))
);
comment on table app.linkedin_company_workspaces is 'Explicitly provisioned company to HeyReach workspace binding. No public or Member writer can choose a provider workspace or API key.';

create table app.linkedin_physical_senders (
  id uuid not null default pg_catalog.gen_random_uuid(),
  normalized_profile_url text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_physical_senders_pkey primary key (id),
  constraint linkedin_physical_senders_profile_key unique (normalized_profile_url),
  constraint linkedin_physical_senders_profile_check check (normalized_profile_url ~ '^https://www[.]linkedin[.]com/in/[a-z0-9_-]+/$')
);
comment on table app.linkedin_physical_senders is 'Canonical sender identity independent of provider accounts. Changed or unproven profile aliases require explicit identity reconciliation.';

create table app.linkedin_sender_accounts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  provider_connection_id uuid not null,
  physical_sender_id uuid not null,
  provider_account_id text not null,
  full_name text not null,
  owner_member_id uuid not null,
  status text not null default 'connected',
  verified_at timestamptz not null,
  health_checked_at timestamptz not null default pg_catalog.transaction_timestamp(),
  next_health_check_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '15 minutes',
  health_generation bigint not null default 0,
  health_claim_token uuid,
  health_workspace_id text,
  health_lease_expires_at timestamptz,
  lock_version bigint not null default 0,
  constraint linkedin_sender_accounts_pkey primary key (id),
  constraint linkedin_sender_accounts_id_company_key unique (id,company_id),
  constraint linkedin_sender_accounts_provider_account_key unique (provider_connection_id,provider_account_id),
  constraint linkedin_sender_accounts_company_sender_key unique (company_id,physical_sender_id),
  constraint linkedin_sender_accounts_workspace_fkey foreign key (company_id,provider_connection_id) references app.linkedin_company_workspaces(company_id,provider_connection_id) on delete restrict,
  constraint linkedin_sender_accounts_sender_fkey foreign key (physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_sender_accounts_owner_fkey foreign key (owner_member_id) references app.members(id) on delete restrict,
  constraint linkedin_sender_accounts_account_check check (provider_account_id ~ '^[1-9][0-9]{0,18}$'),
  constraint linkedin_sender_accounts_name_check check (pg_catalog.length(full_name) between 1 and 200),
  constraint linkedin_sender_accounts_status_check check (status in ('connected','disconnected','restricted','unknown')),
  constraint linkedin_sender_accounts_health_generation_check check (health_generation >= 0),
  constraint linkedin_sender_accounts_health_claim_check check ((health_claim_token is null) = (health_lease_expires_at is null) and (health_claim_token is null) = (health_workspace_id is null)),
  constraint linkedin_sender_accounts_lock_check check (lock_version >= 0)
);
comment on column app.linkedin_sender_accounts.health_workspace_id is 'Pins the observed workspace for one fenced health lease so a changed company mapping cannot adopt an older readback.';
comment on column app.linkedin_sender_accounts.health_checked_at is 'Last canonical health observation. Attachment and send readiness require a connected observation within thirty minutes.';
comment on table app.linkedin_sender_accounts is 'Company-scoped verified provider binding and initial CPL incident owner. Reconnect preserves physical identity and owner.';

create table app.linkedin_role_senders (
  role_id uuid not null,
  company_id uuid not null,
  sender_account_id uuid not null,
  sender_title text not null,
  lock_version bigint not null default 0,
  assigned_by_member_id uuid not null,
  assigned_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_role_senders_pkey primary key(role_id),
  constraint linkedin_role_senders_company_role_key unique(company_id,role_id),
  constraint linkedin_role_senders_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint linkedin_role_senders_account_fkey foreign key(sender_account_id,company_id) references app.linkedin_sender_accounts(id,company_id) on delete restrict,
  constraint linkedin_role_senders_member_fkey foreign key(assigned_by_member_id) references app.members(id) on delete restrict,
  constraint linkedin_role_senders_lock_check check(lock_version >= 0),
  constraint linkedin_role_senders_title_check check(pg_catalog.length(pg_catalog.btrim(sender_title)) between 0 and 200)
);
comment on table app.linkedin_role_senders is 'Prospective role sender association. Historical enrollments and review contexts retain original sender identity.';

create table app.client_linkedin_invitations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid not null,
  expected_profile_url text not null,
  sender_title text not null,
  proxy_country_code text not null,
  token_hash text not null,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '7 days',
  revoked_at timestamptz,
  status text not null default 'pending',
  lock_version bigint not null default 0,
  generation bigint not null default 0,
  sender_account_id uuid,
  correlation_id uuid not null,
  constraint client_linkedin_invitations_pkey primary key (id),
  constraint client_linkedin_invitations_role_company_fkey foreign key (company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint client_linkedin_invitations_member_fkey foreign key (created_by_member_id) references app.members(id) on delete restrict,
  constraint client_linkedin_invitations_account_fkey foreign key (sender_account_id,company_id) references app.linkedin_sender_accounts(id,company_id) on delete restrict,
  constraint client_linkedin_invitations_token_key unique (token_hash),
  constraint client_linkedin_invitations_hash_check check (token_hash ~ '^[a-f0-9]{64}$'),
  constraint client_linkedin_invitations_profile_check check (expected_profile_url ~ '^https://www[.]linkedin[.]com/in/[a-z0-9_-]+/$'),
  constraint client_linkedin_invitations_country_check check (proxy_country_code ~ '^[A-Z]{2}$'),
  constraint client_linkedin_invitations_title_check check (pg_catalog.length(pg_catalog.btrim(sender_title)) between 0 and 200),
  constraint client_linkedin_invitations_status_check check (status in ('pending','connecting','awaiting_pin','verifying','connected','rejected','unknown','disconnected','restricted','revoked','expired')),
  constraint client_linkedin_invitations_versions_check check (lock_version >= 0 and generation >= 0),
  constraint client_linkedin_invitations_expiry_check check (expires_at = created_at + interval '7 days')
);
create index client_linkedin_invitations_role_idx on app.client_linkedin_invitations(role_id,created_at);
create index client_linkedin_invitations_profile_idx on app.client_linkedin_invitations(company_id,expected_profile_url);
comment on table app.client_linkedin_invitations is 'Expiring capability for one expected manager profile and role. Secret values are hashed. Opening or connecting never authorizes outreach.';

create table app.client_linkedin_attempts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  invitation_id uuid not null,
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  generation bigint not null,
  operation text not null,
  claim_token uuid,
  lease_expires_at timestamptz,
  state text not null default 'claimed',
  provider_account_id text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  failure_code text,
  constraint client_linkedin_attempts_pkey primary key (id),
  constraint client_linkedin_attempts_connection_fkey foreign key (provider_connection_id) references app.provider_connections(id) on delete restrict,
  constraint client_linkedin_attempts_workspace_check check (pg_catalog.length(provider_workspace_id) between 1 and 200),
  constraint client_linkedin_attempts_invitation_fkey foreign key (invitation_id) references app.client_linkedin_invitations(id) on delete restrict,
  constraint client_linkedin_attempts_generation_key unique (invitation_id,generation),
  constraint client_linkedin_attempts_operation_check check (operation in ('connect','pin','poll','reconnect')),
  constraint client_linkedin_attempts_state_check check (state in ('claimed','settled','unknown')),
  constraint client_linkedin_attempts_generation_check check (generation > 0),
  constraint client_linkedin_attempts_claim_check check ((state='claimed')=(claim_token is not null and lease_expires_at is not null)),
  constraint client_linkedin_attempts_account_check check (provider_account_id is null or provider_account_id ~ '^[1-9][0-9]{0,18}$'),
  constraint client_linkedin_attempts_failure_check check (failure_code is null or failure_code in ('invalid_credentials','challenge_expired','restricted','provider_unavailable','identity_conflict','outcome_unknown'))
);
create index client_linkedin_attempts_unsettled_idx on app.client_linkedin_attempts(invitation_id,created_at) where state='claimed';
comment on table app.client_linkedin_attempts is 'Durable admission before synchronous credential exchange. No passwords, PINs, cookies or raw provider payloads. Expired mutation leases become unknown and are never replayed blindly.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_company_workspaces','linkedin_physical_senders','linkedin_sender_accounts','linkedin_role_senders','client_linkedin_invitations','client_linkedin_attempts'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)',table_name);
  end loop;
end
$tables$;

create function private.command_client_linkedin_invitation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_command jsonb
) returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  role_row app.roles%rowtype;
  invitation_row app.client_linkedin_invitations%rowtype;
  prior_receipt app.idempotency_records%rowtype;
  command_scope text;
  command_hash text;
  result jsonb;
  expected_revision bigint;
  existing_account app.linkedin_sender_accounts%rowtype;
begin
  if not exists (
    select 1 from app.members
    where id = p_actor_member_id and auth_user_id = p_actor_auth_user_id and status = 'active'
  ) then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if pg_catalog.jsonb_typeof(p_command) is distinct from 'object'
    or coalesce(p_command->>'action','') not in ('invite','revoke')
    or coalesce(p_command->>'companyId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    or coalesce(p_command->>'roleId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    or coalesce(p_command->>'expectedLockVersion','') !~ '^[0-9]{1,15}$'
    or coalesce(pg_catalog.length(p_command->>'idempotencyKey'),0) not between 1 and 200
    or coalesce(p_command->>'correlationId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('client-linkedin-company:' || (p_command->>'companyId'),0));
  select role_record.* into role_row
  from app.roles role_record
  join app.companies company_record on company_record.id = role_record.company_id
  where role_record.id = (p_command->>'roleId')::uuid
    and role_record.company_id = (p_command->>'companyId')::uuid
    and role_record.status <> 'archived' and company_record.status = 'active'
  for update of company_record,role_record;
  if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  expected_revision := (p_command->>'expectedLockVersion')::bigint;
  command_scope := 'client-linkedin:' || p_actor_member_id::text || ':' || role_row.id::text;
  command_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((p_command - 'correlationId')::text,'UTF8')),'hex');
  select * into prior_receipt from app.idempotency_records
  where scope = command_scope and idempotency_key = p_command->>'idempotencyKey'
  for update;
  if found then
    if prior_receipt.request_hash is distinct from command_hash then
      return pg_catalog.jsonb_build_object('outcome','idempotency_conflict');
    end if;
    return prior_receipt.response_json;
  end if;
  if p_command->>'action' = 'invite' then
    if expected_revision <> 0
      or coalesce(p_command->>'expectedProfileUrl','') !~ '^https://www[.]linkedin[.]com/in/[a-z0-9_-]+/$'
      or pg_catalog.jsonb_typeof(p_command->'senderTitle') is distinct from 'string'
      or pg_catalog.length(pg_catalog.btrim(p_command->>'senderTitle')) not between 0 and 200
      or coalesce(p_command->>'proxyCountryCode','') !~ '^[A-Z]{2}$'
      or coalesce(p_command->>'tokenHash','') !~ '^[a-f0-9]{64}$'
    then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
    if not exists (
      select 1 from app.linkedin_company_workspaces workspace_row
      join app.provider_connections connection_row on connection_row.id = workspace_row.provider_connection_id
      where workspace_row.company_id = role_row.company_id and workspace_row.status = 'ready'
        and connection_row.provider = 'heyreach' and connection_row.status = 'connected'
    ) then return pg_catalog.jsonb_build_object('outcome','workspace_unavailable'); end if;
    if exists (
      select 1 from app.client_linkedin_invitations existing
      where existing.company_id = role_row.company_id
        and existing.expected_profile_url = p_command->>'expectedProfileUrl'
        and (existing.status in ('connecting','awaiting_pin','verifying','unknown')
          or (existing.status = 'pending' and existing.expires_at > pg_catalog.transaction_timestamp() and existing.revoked_at is null))
    ) then return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    if exists (
      select 1 from app.client_linkedin_invitations previous_invitation
      join app.client_linkedin_attempts previous_attempt on previous_attempt.invitation_id = previous_invitation.id
      where previous_invitation.company_id = role_row.company_id
        and previous_invitation.expected_profile_url = p_command->>'expectedProfileUrl'
        and (previous_attempt.state in ('claimed','unknown') or previous_attempt.provider_account_id is not null)
        and previous_invitation.sender_account_id is null
    ) then return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    if exists (
      select 1 from app.client_linkedin_invitations existing
      where existing.token_hash = p_command->>'tokenHash'
    ) then return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    insert into app.client_linkedin_invitations(
      company_id,role_id,expected_profile_url,sender_title,proxy_country_code,token_hash,created_by_member_id,correlation_id
    ) values (
      role_row.company_id,role_row.id,p_command->>'expectedProfileUrl',p_command->>'senderTitle',p_command->>'proxyCountryCode',
      p_command->>'tokenHash',p_actor_member_id,(p_command->>'correlationId')::uuid
    ) returning * into invitation_row;
    select account_record.* into existing_account
    from app.linkedin_sender_accounts account_record
    join app.linkedin_physical_senders physical_sender on physical_sender.id = account_record.physical_sender_id
    where account_record.company_id = role_row.company_id
      and physical_sender.normalized_profile_url = invitation_row.expected_profile_url;
    if found then
      update app.client_linkedin_invitations
      set sender_account_id = existing_account.id, status = existing_account.status, generation = 1
      where id = invitation_row.id returning * into invitation_row;
      insert into app.client_linkedin_attempts(invitation_id,provider_connection_id,provider_workspace_id,generation,
        operation,state,provider_account_id,settled_at)
      select invitation_row.id,workspace_record.provider_connection_id,workspace_record.provider_workspace_id,1,
        'poll','settled',existing_account.provider_account_id,pg_catalog.transaction_timestamp()
      from app.linkedin_company_workspaces workspace_record where workspace_record.company_id = role_row.company_id;
    end if;
  else
    if coalesce(p_command->>'invitationId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
    select * into invitation_row from app.client_linkedin_invitations
    where id = (p_command->>'invitationId')::uuid and role_id = role_row.id and company_id = role_row.company_id
    for update;
    if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
    if invitation_row.lock_version <> expected_revision then return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
    update app.client_linkedin_invitations
    set revoked_at = coalesce(revoked_at,pg_catalog.transaction_timestamp()), status = 'revoked',
      lock_version = lock_version + 1, generation = generation + 1
    where id = invitation_row.id returning * into invitation_row;
  end if;
  result := pg_catalog.jsonb_build_object(
    'outcome','accepted','invitationId',invitation_row.id,'lockVersion',invitation_row.lock_version,'expiresAt',invitation_row.expires_at
  );
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
  values(command_scope,p_command->>'idempotencyKey',command_hash,'completed','client_linkedin_invitation',invitation_row.id,result,
    pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp() + interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,occurred_at)
  values('linkedin.invitation_' || (p_command->>'action'),'client_linkedin_invitation',invitation_row.id,'member',p_actor_member_id,
    (p_command->>'correlationId')::uuid,pg_catalog.transaction_timestamp());
  return result;
end
$function$;
comment on function private.command_client_linkedin_invitation(uuid,uuid,jsonb) is 'Member-scoped expiring invite creation and revocation. Full request idempotency and verified company workspace are enforced before admission.';

create function private.load_client_linkedin_invitation(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  invitation_row app.client_linkedin_invitations%rowtype;
  effective_status text;
  attempt_id uuid;
  can_connect boolean := false;
  can_submit_pin boolean := false;
  can_reconnect boolean := false;
  company_name text;
  role_title text;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  select invitation.* into invitation_row
  from app.client_linkedin_invitations invitation
  join app.roles role_record on role_record.id = invitation.role_id
  join app.companies company_record on company_record.id = invitation.company_id
  where invitation.token_hash = p_token_hash
    and role_record.status <> 'archived' and company_record.status = 'active';
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  effective_status := case
    when invitation_row.revoked_at is not null then 'revoked'
    when invitation_row.expires_at <= pg_catalog.transaction_timestamp() then 'expired'
    else invitation_row.status end;
  select id, provider_account_id is not null
    and (state <> 'claimed' or lease_expires_at <= pg_catalog.transaction_timestamp())
    and effective_status in ('connecting','awaiting_pin','verifying','unknown'),
    provider_account_id is not null and invitation_row.sender_account_id is not null
    and (state <> 'claimed' or lease_expires_at <= pg_catalog.transaction_timestamp())
    and effective_status in ('disconnected','restricted')
  into attempt_id,can_submit_pin,can_reconnect from app.client_linkedin_attempts
  where invitation_id = invitation_row.id order by generation desc limit 1;
  can_connect := effective_status in ('pending','rejected')
    and invitation_row.sender_account_id is null
    and not exists (
      select 1 from app.client_linkedin_attempts attempt
      where attempt.invitation_id=invitation_row.id
        and (attempt.provider_account_id is not null or attempt.state in ('claimed','unknown')
          or attempt.failure_code in ('identity_conflict','outcome_unknown'))
    )
    and not exists (
      select 1 from app.linkedin_sender_accounts account
      join app.linkedin_physical_senders sender on sender.id=account.physical_sender_id
      where account.company_id=invitation_row.company_id
        and sender.normalized_profile_url=invitation_row.expected_profile_url
    )
    and exists (
      select 1 from app.linkedin_company_workspaces workspace
      join app.provider_connections connection on connection.id=workspace.provider_connection_id
      where workspace.company_id=invitation_row.company_id and workspace.status='ready'
        and connection.provider='heyreach' and connection.status='connected' and connection.revoked_at is null
    )
    and not exists (
      select 1 from app.client_linkedin_invitations other
      where other.company_id=invitation_row.company_id
        and other.expected_profile_url=invitation_row.expected_profile_url
        and other.id<>invitation_row.id and (
          other.status in ('connecting','awaiting_pin','verifying','unknown')
          or exists(select 1 from app.client_linkedin_attempts other_attempt
            where other_attempt.invitation_id=other.id and other.sender_account_id is null
              and (other_attempt.state in ('claimed','unknown') or other_attempt.provider_account_id is not null))
        )
    );
  select company_record.name,role_record.title into company_name,role_title
  from app.roles role_record join app.companies company_record on company_record.id = role_record.company_id
  where role_record.id = invitation_row.role_id;
  return pg_catalog.jsonb_build_object('outcome','loaded','companyName',company_name,'roleTitle',role_title,
    'expectedProfileUrl',invitation_row.expected_profile_url,'expiresAt',invitation_row.expires_at,
    'status',effective_status,'attemptId',attempt_id,'canConnect',can_connect,'canSubmitPin',coalesce(can_submit_pin,false),'canReconnect',coalesce(can_reconnect,false),'lockVersion',invitation_row.lock_version);
end
$function$;
comment on function private.load_client_linkedin_invitation(text) is 'Read-only capability status. Returns no provider account IDs, workspace IDs, API keys or session credentials.';

create function private.claim_client_linkedin_attempt(
  p_token_hash text,
  p_operation text,
  p_expected_attempt_id uuid,
  p_expected_lock_version bigint
) returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  invitation_row app.client_linkedin_invitations%rowtype;
  attempt_row app.client_linkedin_attempts%rowtype;
  workspace_row app.linkedin_company_workspaces%rowtype;
  next_attempt_id uuid := pg_catalog.gen_random_uuid();
  next_claim_token uuid := pg_catalog.gen_random_uuid();
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or p_operation is null or p_operation not in ('connect','pin','poll','reconnect')
    or p_expected_lock_version is null or p_expected_lock_version < 0
  then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
  select * into invitation_row from app.client_linkedin_invitations where token_hash = p_token_hash;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('client-linkedin-company:' || invitation_row.company_id::text,0));
  select * into invitation_row from app.client_linkedin_invitations where id = invitation_row.id for update;
  if invitation_row.revoked_at is not null or invitation_row.expires_at <= pg_catalog.transaction_timestamp()
    or not exists (
      select 1 from app.roles role_row join app.companies company_row on company_row.id = role_row.company_id
      where role_row.id = invitation_row.role_id and role_row.status <> 'archived' and company_row.status = 'active'
    )
  then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if invitation_row.lock_version <> p_expected_lock_version then return pg_catalog.jsonb_build_object('outcome','busy'); end if;
  select workspace_record.* into workspace_row from app.linkedin_company_workspaces workspace_record
  join app.provider_connections connection_record on connection_record.id = workspace_record.provider_connection_id
  where workspace_record.company_id = invitation_row.company_id and workspace_record.status = 'ready'
    and connection_record.provider = 'heyreach' and connection_record.status = 'connected';
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into attempt_row from app.client_linkedin_attempts
  where invitation_id = invitation_row.id order by generation desc limit 1 for update;
  if attempt_row.id is distinct from p_expected_attempt_id then return pg_catalog.jsonb_build_object('outcome','busy'); end if;
  if attempt_row.state = 'claimed' and attempt_row.lease_expires_at > pg_catalog.transaction_timestamp() then
    return pg_catalog.jsonb_build_object('outcome','busy');
  end if;
  if attempt_row.state = 'claimed' then
    update app.client_linkedin_attempts set state = 'unknown', claim_token = null, lease_expires_at = null, failure_code = 'outcome_unknown'
    where id = attempt_row.id;
    update app.client_linkedin_invitations set status = 'unknown' where id = invitation_row.id returning * into invitation_row;
  end if;
  if invitation_row.sender_account_id is not null and exists (
    select 1 from app.client_linkedin_invitations other_invitation
    join app.client_linkedin_attempts other_attempt on other_attempt.invitation_id = other_invitation.id
    where other_invitation.sender_account_id = invitation_row.sender_account_id
      and other_invitation.id <> invitation_row.id and other_attempt.state = 'claimed'
      and other_attempt.lease_expires_at > pg_catalog.transaction_timestamp()
  ) then return pg_catalog.jsonb_build_object('outcome','busy'); end if;
  if p_operation = 'connect' then
    if (private.load_client_linkedin_invitation(p_token_hash)->>'canConnect') is distinct from 'true' then
      return pg_catalog.jsonb_build_object('outcome','uncertain');
    end if;
    if invitation_row.status not in ('pending','rejected') or attempt_row.provider_account_id is not null then
      return pg_catalog.jsonb_build_object('outcome','uncertain');
    end if;
    if exists (
      select 1 from app.client_linkedin_invitations other
      where other.company_id = invitation_row.company_id and other.expected_profile_url = invitation_row.expected_profile_url
        and other.id <> invitation_row.id and other.status in ('connecting','awaiting_pin','verifying','unknown')
    ) then return pg_catalog.jsonb_build_object('outcome','uncertain'); end if;
  else
    if attempt_row.provider_account_id is null then return pg_catalog.jsonb_build_object('outcome','uncertain'); end if;
    if p_operation = 'pin' and invitation_row.status not in ('connecting','awaiting_pin','verifying','unknown') then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
    if p_operation = 'reconnect' and (invitation_row.sender_account_id is null or invitation_row.status not in ('disconnected','restricted')) then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  end if;
  update app.client_linkedin_invitations
  set generation = generation + 1, lock_version = lock_version + 1,
    status = case when p_operation = 'connect' then 'connecting' else 'verifying' end
  where id = invitation_row.id returning * into invitation_row;
  insert into app.client_linkedin_attempts(id,invitation_id,provider_connection_id,provider_workspace_id,generation,operation,claim_token,lease_expires_at,provider_account_id)
  values(next_attempt_id,invitation_row.id,workspace_row.provider_connection_id,workspace_row.provider_workspace_id,invitation_row.generation,p_operation,next_claim_token,
    pg_catalog.transaction_timestamp() + interval '90 seconds',attempt_row.provider_account_id);
  if invitation_row.sender_account_id is not null then
    update app.linkedin_sender_accounts set status = case when p_operation in ('pin','reconnect') then 'unknown' else status end,lock_version = lock_version + 1,
      health_generation = health_generation + 1,health_claim_token = null,health_workspace_id = null,health_lease_expires_at = null
    where id = invitation_row.sender_account_id and company_id = invitation_row.company_id;
  end if;
  return pg_catalog.jsonb_build_object(
    'outcome','claimed','attemptId',next_attempt_id,'claimToken',next_claim_token,'generation',invitation_row.generation,
    'operation',p_operation,'providerConnectionId',workspace_row.provider_connection_id,'providerWorkspaceId',workspace_row.provider_workspace_id,
    'proxyCountryCode',invitation_row.proxy_country_code,'providerAccountId',attempt_row.provider_account_id,'expectedProfileUrl',invitation_row.expected_profile_url
  );
end
$function$;
comment on function private.claim_client_linkedin_attempt(text,text,uuid,bigint) is 'Admit one scoped synchronous provider operation before credentials are submitted. Unknown login outcomes cannot authorize Connect retries.';

create function private.settle_client_linkedin_attempt(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_generation bigint,
  p_observation jsonb
) returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  attempt_row app.client_linkedin_attempts%rowtype;
  invitation_row app.client_linkedin_invitations%rowtype;
  workspace_row app.linkedin_company_workspaces%rowtype;
  account_row app.linkedin_sender_accounts%rowtype;
  verified_physical_sender_id uuid;
  observed_status text;
  observed_account_id text;
  observed_failure_code text;
begin
  select * into attempt_row from app.client_linkedin_attempts where id = p_attempt_id;
  if not found then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  select * into invitation_row from app.client_linkedin_invitations where id = attempt_row.invitation_id;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('client-linkedin-company:' || invitation_row.company_id::text,0));
  select * into invitation_row from app.client_linkedin_invitations where id = invitation_row.id for update;
  select * into attempt_row from app.client_linkedin_attempts where id = p_attempt_id for update;
  if attempt_row.state <> 'claimed' or attempt_row.claim_token is distinct from p_claim_token
    or attempt_row.generation is distinct from p_generation or invitation_row.generation <> p_generation
    or attempt_row.lease_expires_at <= pg_catalog.transaction_timestamp()
    or invitation_row.revoked_at is not null or invitation_row.expires_at <= pg_catalog.transaction_timestamp()
  then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:' || invitation_row.role_id::text,0));
  perform 1 from app.roles role_row join app.companies company_row on company_row.id = role_row.company_id
  where role_row.id = invitation_row.role_id and role_row.status <> 'archived' and company_row.status = 'active'
  for update of company_row,role_row;
  if not found then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  observed_status := p_observation->>'status';
  observed_account_id := p_observation->>'providerAccountId';
  observed_failure_code := p_observation->>'failureCode';
  if pg_catalog.jsonb_typeof(p_observation) is distinct from 'object'
    or observed_status is null or observed_status not in ('connecting','awaiting_pin','verifying','connected','disconnected','restricted','rejected','unknown')
    or (observed_status in ('connecting','awaiting_pin','verifying','connected','disconnected','restricted') and (observed_account_id is null or observed_account_id !~ '^[1-9][0-9]{0,18}$'))
    or (observed_status in ('rejected','unknown') and (observed_failure_code is null or observed_failure_code not in ('invalid_credentials','challenge_expired','restricted','provider_unavailable','identity_conflict','outcome_unknown')))
  then
    observed_status := 'unknown'; observed_failure_code := 'outcome_unknown'; observed_account_id := null;
  end if;
  if attempt_row.provider_account_id is not null and observed_account_id is not null
    and attempt_row.provider_account_id <> observed_account_id then
    observed_status := 'unknown'; observed_failure_code := 'identity_conflict'; observed_account_id := null;
  end if;
  select workspace_record.* into workspace_row from app.linkedin_company_workspaces workspace_record
  join app.provider_connections connection_record on connection_record.id = workspace_record.provider_connection_id
  where workspace_record.company_id = invitation_row.company_id and workspace_record.status = 'ready'
    and workspace_record.provider_connection_id = attempt_row.provider_connection_id
    and workspace_record.provider_workspace_id = attempt_row.provider_workspace_id
    and connection_record.provider = 'heyreach' and connection_record.status = 'connected';
  if not found then observed_status := 'unknown'; observed_failure_code := 'provider_unavailable'; end if;
  if observed_status = 'connected' then
    if p_observation->>'profileUrl' is distinct from invitation_row.expected_profile_url
      or coalesce(pg_catalog.length(pg_catalog.btrim(p_observation->>'fullName')),0) not between 1 and 200
    then
      observed_status := 'unknown'; observed_failure_code := 'identity_conflict';
    else
      insert into app.linkedin_physical_senders(normalized_profile_url) values(invitation_row.expected_profile_url)
      on conflict (normalized_profile_url) do nothing;
      select id into verified_physical_sender_id from app.linkedin_physical_senders where normalized_profile_url = invitation_row.expected_profile_url;
      select * into account_row from app.linkedin_sender_accounts
      where (provider_connection_id = workspace_row.provider_connection_id and provider_account_id = observed_account_id)
        or (company_id = invitation_row.company_id and physical_sender_id = verified_physical_sender_id)
      limit 1 for update;
      if found and (account_row.company_id <> invitation_row.company_id or account_row.physical_sender_id <> verified_physical_sender_id
        or account_row.provider_connection_id <> workspace_row.provider_connection_id or account_row.provider_account_id <> observed_account_id)
      then
        observed_status := 'unknown'; observed_failure_code := 'identity_conflict';
      elsif account_row.id is null then
        insert into app.linkedin_sender_accounts(company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
        values(invitation_row.company_id,workspace_row.provider_connection_id,verified_physical_sender_id,observed_account_id,p_observation->>'fullName',invitation_row.created_by_member_id,pg_catalog.transaction_timestamp())
        returning * into account_row;
      else
        update app.linkedin_sender_accounts set status = 'connected', verified_at = pg_catalog.transaction_timestamp(),health_checked_at = pg_catalog.transaction_timestamp(),
          next_health_check_at = pg_catalog.transaction_timestamp() + interval '15 minutes',
          health_generation = health_generation + 1,health_claim_token = null,health_workspace_id = null,health_lease_expires_at = null,lock_version = lock_version + 1
        where id = account_row.id returning * into account_row;
      end if;
    end if;
  end if;
  if observed_status = 'connected' then
    insert into app.linkedin_role_senders(role_id,company_id,sender_account_id,sender_title,assigned_by_member_id)
    values(invitation_row.role_id,invitation_row.company_id,account_row.id,invitation_row.sender_title,invitation_row.created_by_member_id)
    on conflict (role_id) do nothing;
  end if;
  if observed_status <> 'connected' and invitation_row.sender_account_id is not null then
    update app.linkedin_sender_accounts
    set status = case when observed_status in ('disconnected','restricted') then observed_status else 'unknown' end,
      lock_version = lock_version + 1,health_generation = health_generation + 1,
      health_claim_token = null,health_workspace_id = null,health_lease_expires_at = null
    where id = invitation_row.sender_account_id and company_id = invitation_row.company_id;
  end if;
  update app.client_linkedin_attempts set state = case when observed_status = 'unknown' then 'unknown' else 'settled' end,
    claim_token = null, lease_expires_at = null, settled_at = pg_catalog.transaction_timestamp(),
    provider_account_id = coalesce(observed_account_id,provider_account_id), failure_code = observed_failure_code
  where id = attempt_row.id;
  update app.client_linkedin_invitations set status = observed_status, lock_version = lock_version + 1,
    sender_account_id = case when observed_status = 'connected' then account_row.id else sender_account_id end
  where id = invitation_row.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.connection_observed','client_linkedin_invitation',invitation_row.id,'system',invitation_row.correlation_id,
    pg_catalog.jsonb_build_object('status',observed_status,'attemptId',attempt_row.id),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','settled');
end
$function$;
comment on function private.settle_client_linkedin_attempt(uuid,uuid,bigint,jsonb) is 'Fence scoped provider readback, compare exact expected profile and preserve the original physical account and CPL owner. Connection grants no outreach authority.';

create function private.load_client_linkedin_setup(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid,p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  invitation_documents jsonb;
  sender_documents jsonb;
  role_sender_document jsonb;
begin
  if not exists (select 1 from app.members where id = p_actor_member_id and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if not exists (
    select 1 from app.roles role_row join app.companies company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id and role_row.company_id = p_company_id
      and role_row.status <> 'archived' and company_row.status = 'active'
  ) then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  select coalesce(pg_catalog.jsonb_agg(document order by created_at desc),'[]'::jsonb)
  into invitation_documents from (
    select invitation.created_at,pg_catalog.jsonb_build_object(
      'id',invitation.id,'expectedProfileUrl',invitation.expected_profile_url,'status',case
        when invitation.revoked_at is not null then 'revoked'
        when invitation.expires_at <= pg_catalog.transaction_timestamp() then 'expired'
        else invitation.status end,
      'expiresAt',invitation.expires_at,'lockVersion',invitation.lock_version
    ) as document
    from app.client_linkedin_invitations invitation
    where invitation.company_id = p_company_id and invitation.role_id = p_role_id
    order by invitation.created_at desc,invitation.id desc limit 21
  ) bounded_invitations;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',account_row.id,'profileUrl',physical_sender.normalized_profile_url,'fullName',account_row.full_name,
    'status',case when account_row.status = 'connected' and account_row.health_checked_at <= pg_catalog.transaction_timestamp() - interval '30 minutes' then 'unknown' else account_row.status end,'verifiedAt',account_row.verified_at,'ownerName',owner_member.display_name
  ) order by account_row.verified_at desc,account_row.id),'[]'::jsonb)
  into sender_documents
  from app.linkedin_sender_accounts account_row
  join app.linkedin_physical_senders physical_sender on physical_sender.id = account_row.physical_sender_id
  left join app.members owner_member on owner_member.id = account_row.owner_member_id
  where account_row.company_id = p_company_id;
  select pg_catalog.jsonb_build_object('senderAccountId',sender_account_id,'senderTitle',sender_title,'lockVersion',lock_version)
  into role_sender_document from app.linkedin_role_senders where role_id = p_role_id and company_id = p_company_id;
  return pg_catalog.jsonb_build_object('outcome','loaded','roleSender',role_sender_document,'invitations',invitation_documents,
    'hasMore',pg_catalog.jsonb_array_length(invitation_documents) > 20,'senders',sender_documents);
end
$function$;
comment on function private.load_client_linkedin_setup(uuid,uuid,uuid,uuid) is 'Authorized CPL setup state without bearer tokens or provider credentials. Invitation details are bounded and company account ownership is retained.';

create function private.attach_client_linkedin_sender(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid,p_role_id uuid,
  p_sender_account_id uuid,p_sender_title text,p_expected_lock_version bigint,p_idempotency_key text,p_correlation_id uuid
) returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  role_row app.roles%rowtype;
  account_row app.linkedin_sender_accounts%rowtype;
  assignment_row app.linkedin_role_senders%rowtype;
  prior_receipt app.idempotency_records%rowtype;
  command_scope text;
  command_hash text;
  result jsonb;
begin
  if not exists(select 1 from app.members where id = p_actor_member_id and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if p_expected_lock_version is null or p_expected_lock_version < 0 or p_idempotency_key is null
    or pg_catalog.length(p_idempotency_key) not between 1 and 200 or p_correlation_id is null
    or p_sender_title is null
    or pg_catalog.length(pg_catalog.btrim(p_sender_title)) not between 0 and 200
  then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('client-linkedin-company:' || p_company_id::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:' || p_role_id::text,0));
  select role_record.* into role_row from app.roles role_record
  join app.companies company_record on company_record.id = role_record.company_id
  where role_record.id = p_role_id and role_record.company_id = p_company_id
    and role_record.status <> 'archived' and company_record.status = 'active'
  for update of company_record,role_record;
  if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  command_scope := 'linkedin.attach:' || p_actor_member_id::text || ':' || p_role_id::text;
  command_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_company_id,p_role_id,p_sender_account_id,p_sender_title,p_expected_lock_version)::text,'UTF8')),'hex');
  select * into prior_receipt from app.idempotency_records where scope = command_scope and idempotency_key = p_idempotency_key for update;
  if found then
    if prior_receipt.request_hash is distinct from command_hash then return pg_catalog.jsonb_build_object('outcome','idempotency_conflict'); end if;
    return prior_receipt.response_json;
  end if;
  select account_record.* into account_row from app.linkedin_sender_accounts account_record
  join app.linkedin_company_workspaces workspace_record on workspace_record.company_id = account_record.company_id
    and workspace_record.provider_connection_id = account_record.provider_connection_id
  join app.provider_connections connection_record on connection_record.id = account_record.provider_connection_id
    and connection_record.provider = 'heyreach' and connection_record.status = 'connected'
  where account_record.id = p_sender_account_id and account_record.company_id = p_company_id
    and account_record.status = 'connected' and workspace_record.status = 'ready'
    and account_record.health_checked_at > pg_catalog.transaction_timestamp() - interval '30 minutes'
  for update of account_record;
  if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  select * into assignment_row from app.linkedin_role_senders where role_id = p_role_id for update;
  if coalesce(assignment_row.lock_version,0) <> p_expected_lock_version then return pg_catalog.jsonb_build_object('outcome','state_conflict'); end if;
  if assignment_row.sender_account_id is not null and (
    assignment_row.sender_account_id <> p_sender_account_id or assignment_row.sender_title <> p_sender_title
  ) and exists (
    select 1
    from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id = enrollment.campaign_membership_id
    join app.campaigns campaign_record on campaign_record.id = membership.campaign_id
    where campaign_record.role_id = p_role_id and enrollment.channel = 'linkedin'
  ) and not exists(select 1 from app.campaigns where role_id = p_role_id and status = 'paused') then
    return pg_catalog.jsonb_build_object('outcome','state_conflict');
  end if;
  if assignment_row.role_id is null then
    insert into app.linkedin_role_senders(role_id,company_id,sender_account_id,sender_title,assigned_by_member_id)
    values(p_role_id,p_company_id,p_sender_account_id,p_sender_title,p_actor_member_id) returning * into assignment_row;
  elsif assignment_row.sender_account_id <> p_sender_account_id or assignment_row.sender_title <> p_sender_title then
    update app.linkedin_role_senders set sender_account_id = p_sender_account_id,sender_title = p_sender_title,
      assigned_by_member_id = p_actor_member_id,assigned_at = pg_catalog.transaction_timestamp(),lock_version = lock_version + 1
    where role_id = p_role_id returning * into assignment_row;
  end if;
  result := pg_catalog.jsonb_build_object('outcome','accepted','senderAccountId',assignment_row.sender_account_id,'lockVersion',assignment_row.lock_version);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
  values(command_scope,p_idempotency_key,command_hash,'completed','linkedin_sender_account',p_sender_account_id,result,
    pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values('linkedin.role_sender_assigned','role',p_role_id,'member',p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('senderAccountId',p_sender_account_id,'lockVersion',assignment_row.lock_version),pg_catalog.transaction_timestamp());
  return result;
end
$function$;
comment on function private.attach_client_linkedin_sender(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid) is 'Attach only a verified same-company account. Once LinkedIn enrollments exist, prospective replacement requires pause. Preserve account owner and grant no outreach authority.';

create function private.claim_linkedin_account_health(p_provider_workspace_id text,p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  account_row record;
  claim_token uuid;
  claims jsonb := '[]'::jsonb;
begin
  if p_provider_workspace_id is null or p_provider_workspace_id !~ '^[1-9][0-9]{0,18}$'
    or p_limit is null or p_limit < 1 or p_limit > 10 then return claims; end if;
  for account_row in
    select account_record.id,account_record.company_id,account_record.provider_connection_id,
      account_record.provider_account_id,workspace_record.provider_workspace_id,physical_sender.normalized_profile_url
    from app.linkedin_sender_accounts account_record
    join app.linkedin_company_workspaces workspace_record on workspace_record.company_id = account_record.company_id
      and workspace_record.provider_connection_id = account_record.provider_connection_id
    join app.provider_connections connection_record on connection_record.id = account_record.provider_connection_id
    join app.linkedin_physical_senders physical_sender on physical_sender.id = account_record.physical_sender_id
    join app.companies company_record on company_record.id = account_record.company_id
    where workspace_record.status = 'ready' and workspace_record.provider_workspace_id = p_provider_workspace_id
      and connection_record.provider = 'heyreach' and connection_record.status = 'connected'
      and company_record.status = 'active'
      and account_record.next_health_check_at <= pg_catalog.transaction_timestamp()
      and (account_record.health_claim_token is null or account_record.health_lease_expires_at <= pg_catalog.transaction_timestamp())
      and not exists (
        select 1 from app.client_linkedin_invitations invitation
        join app.client_linkedin_attempts attempt on attempt.invitation_id = invitation.id
        where invitation.sender_account_id = account_record.id and attempt.state = 'claimed'
          and attempt.lease_expires_at > pg_catalog.transaction_timestamp()
      )
    order by account_record.next_health_check_at,account_record.id
    limit p_limit for update of account_record skip locked
  loop
    claim_token := pg_catalog.gen_random_uuid();
    update app.linkedin_sender_accounts
    set health_generation = health_generation + 1,health_claim_token = claim_token,health_workspace_id = p_provider_workspace_id,
      health_lease_expires_at = pg_catalog.transaction_timestamp() + interval '240 seconds'
    where id = account_row.id;
    claims := claims || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'senderAccountId',account_row.id,'companyId',account_row.company_id,
      'providerConnectionId',account_row.provider_connection_id,'providerWorkspaceId',account_row.provider_workspace_id,
      'providerAccountId',account_row.provider_account_id,'expectedProfileUrl',account_row.normalized_profile_url,
      'claimToken',claim_token,'generation',(select health_generation from app.linkedin_sender_accounts where id = account_row.id)
    ));
  end loop;
  return claims;
end
$function$;
comment on function private.claim_linkedin_account_health(text,integer) is 'Bounded exact-workspace health claims. Reads only, no credential operation. Expired leases can be reclaimed under a new generation.';

create function private.settle_linkedin_account_health(p_account_id uuid,p_claim_token uuid,p_generation bigint,p_status text,p_profile_url text)
returns text language plpgsql volatile security definer set search_path = '' as $function$
declare
  account_row app.linkedin_sender_accounts%rowtype;
  expected_profile_url text;
  observed_status text;
begin
  select * into account_row from app.linkedin_sender_accounts where id = p_account_id;
  if not found then return 'stale'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('client-linkedin-company:' || account_row.company_id::text,0));
  select * into account_row from app.linkedin_sender_accounts where id = p_account_id for update;
  if account_row.health_claim_token is distinct from p_claim_token or account_row.health_generation is distinct from p_generation
    or account_row.health_lease_expires_at is null or account_row.health_lease_expires_at <= pg_catalog.transaction_timestamp()
  then return 'stale'; end if;
  select normalized_profile_url into expected_profile_url from app.linkedin_physical_senders where id = account_row.physical_sender_id;
  observed_status := case
    when p_status = 'connected' and p_profile_url = expected_profile_url then 'connected'
    when p_status = 'disconnected' then 'disconnected'
    else 'unknown' end;
  if not exists (
    select 1 from app.linkedin_company_workspaces workspace_record
    join app.provider_connections connection_record on connection_record.id = workspace_record.provider_connection_id
    where workspace_record.company_id = account_row.company_id and workspace_record.provider_connection_id = account_row.provider_connection_id
      and workspace_record.status = 'ready' and connection_record.provider = 'heyreach' and connection_record.status = 'connected'
      and workspace_record.provider_workspace_id = account_row.health_workspace_id
  ) then observed_status := 'unknown'; end if;
  update app.linkedin_sender_accounts
  set status = observed_status,health_checked_at = pg_catalog.transaction_timestamp(),
    verified_at = case when observed_status = 'connected' then pg_catalog.transaction_timestamp() else verified_at end,
    next_health_check_at = pg_catalog.transaction_timestamp() + interval '15 minutes',
    health_claim_token = null,health_workspace_id = null,health_lease_expires_at = null,lock_version = lock_version + 1
  where id = p_account_id;
  return 'settled';
end
$function$;
comment on function private.settle_linkedin_account_health(uuid,uuid,bigint,text,text) is 'Apply fenced exact-profile health without changing sender identity, CPL ownership, role review or outreach authority.';
revoke all on function private.claim_linkedin_account_health(text,integer) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all on function private.settle_linkedin_account_health(uuid,uuid,bigint,text,text) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.claim_linkedin_account_health(text,integer) to provena_worker;
grant execute on function private.settle_linkedin_account_health(uuid,uuid,bigint,text,text) to provena_worker;

do $doors$
declare signature text;
begin
  foreach signature in array array[
    'private.command_client_linkedin_invitation(uuid,uuid,jsonb)',
    'private.load_client_linkedin_invitation(text)',
    'private.claim_client_linkedin_attempt(text,text,uuid,bigint)',
    'private.settle_client_linkedin_attempt(uuid,uuid,bigint,jsonb)',
    'private.load_client_linkedin_setup(uuid,uuid,uuid,uuid)',
    'private.attach_client_linkedin_sender(uuid,uuid,uuid,uuid,uuid,text,bigint,text,uuid)'
  ] loop
    execute 'revoke all on function ' || signature || ' from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup';
    execute 'grant execute on function ' || signature || ' to provena_web';
  end loop;
end
$doors$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.settle_client_linkedin_attempt(uuid,uuid,bigint,jsonb)') is null then
    raise exception 'Client LinkedIn settlement door missing';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261127080200','20261117030958',null);
reset search_path;
reset role;
commit;
