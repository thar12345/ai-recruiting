begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $migration$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'provena_release_operator') then
    create role provena_release_operator
      nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
  end if;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'provena_release_operator'
    and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit
      or rolreplication or rolbypassrls or rolconnlimit <> -1 or rolconfig is not null)) then
    raise exception 'The sending release operator role has unsafe attributes.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.member = 'provena_release_operator'::pg_catalog.regrole
  ) or exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
      and (
        membership.member <> 'postgres'::pg_catalog.regrole
        or membership.inherit_option
        or not (
          (not membership.admin_option and membership.set_option)
          or (membership.admin_option and not membership.set_option)
        )
      )
  ) or (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
        where membership.roleid = 'provena_release_operator'::pg_catalog.regrole) > 2
  then
    raise exception 'The sending release operator role has unsafe memberships.';
  end if;
  alter role provena_release_operator connection limit -1 password null;
end
$migration$;
do $migration$
begin
  if not exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
      and membership.member = 'postgres'::pg_catalog.regrole
      and membership.grantor = 'postgres'::pg_catalog.regrole
      and not membership.admin_option
      and not membership.inherit_option
      and membership.set_option
  ) then
    execute 'grant provena_release_operator to postgres with inherit false, set true';
  end if;
end
$migration$;
do $migration$
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
      where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
        and membership.member = 'postgres'::pg_catalog.regrole
        and not membership.admin_option and not membership.inherit_option
        and membership.set_option) <> 1
    or (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
        where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
          and membership.admin_option and not membership.inherit_option
          and not membership.set_option) > 1
    or exists (
      select 1 from pg_catalog.pg_auth_members membership
      where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
        and (membership.member <> 'postgres'::pg_catalog.regrole
          or membership.inherit_option
          or not ((not membership.admin_option and membership.set_option)
            or (membership.admin_option and not membership.set_option)))
    )
    or (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
        where membership.roleid = 'provena_release_operator'::pg_catalog.regrole)
      not between 1 and 2 then
    raise exception 'The sending release operator role membership could not be established safely.';
  end if;
end
$migration$;
set role provena_migrator;
set search_path = '';

-- SND-20A records reviewed provider behavior separately from permission to
-- release candidates. Neither evidence nor an environment gate grants that
-- permission by itself. All three ledgers are immutable and default empty.
create table app.sending_release_capability_evidence (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider_workspace_key text not null,
  provider_credential_sha256 text not null,
  capabilities text[] not null,
  observed_at timestamptz not null,
  valid_until timestamptz not null,
  evidence_sha256 text not null,
  recorded_by_member_id uuid not null,
  correlation_id uuid not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_release_capability_evidence_connection_fkey
    foreign key (provider_connection_id) references app.provider_connections(id)
    on delete restrict,
  constraint sending_release_capability_evidence_member_fkey
    foreign key (recorded_by_member_id) references app.members(id)
    on delete restrict,
  constraint sending_release_capability_evidence_identity_check check (
    provider_workspace_key = pg_catalog.btrim(provider_workspace_key)
    and pg_catalog.length(provider_workspace_key) between 1 and 200
  ),
  constraint sending_release_capability_evidence_capabilities_check check (
    capabilities = array[
      'all_step_and_carry_over_counting',
      'counter_reset_time_zone',
      'reopen_unfinished_positions',
      'same_day_counter_preservation',
      'seven_zero_day_restart',
      'stale_control_fencing',
      'unattended_window_expiry'
    ]::text[]
  ),
  constraint sending_release_capability_evidence_credential_check check (
    provider_credential_sha256 ~ '^sha256:[a-f0-9]{64}$'
  ),
  constraint sending_release_capability_evidence_window_check check (
    observed_at <= recorded_at + interval '1 minute'
    and valid_until > recorded_at
    and valid_until <= observed_at + interval '90 days'
  ),
  constraint sending_release_capability_evidence_digest_check check (
    evidence_sha256 ~ '^sha256:[a-f0-9]{64}$'
  ),
  constraint sending_release_capability_evidence_replay_key unique (
    provider_connection_id, provider_workspace_key, provider_credential_sha256,
    evidence_sha256
  ),
  constraint sending_release_capability_evidence_scope_key unique (
    id, provider_connection_id, provider_workspace_key
  )
);

create index sending_release_capability_evidence_current_idx
  on app.sending_release_capability_evidence (
    provider_connection_id, valid_until desc, recorded_at desc, id
  );

create table app.sending_release_authorizations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider_workspace_key text not null,
  capability_evidence_id uuid not null,
  authorized_by_member_id uuid not null,
  generation bigint not null,
  normalized_reason text not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  valid_from timestamptz not null,
  valid_until timestamptz not null,
  authorized_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_release_authorizations_connection_fkey
    foreign key (provider_connection_id) references app.provider_connections(id)
    on delete restrict,
  constraint sending_release_authorizations_evidence_fkey foreign key (
    capability_evidence_id, provider_connection_id, provider_workspace_key
  ) references app.sending_release_capability_evidence(
    id, provider_connection_id, provider_workspace_key
  ) on delete restrict,
  constraint sending_release_authorizations_member_fkey
    foreign key (authorized_by_member_id) references app.members(id)
    on delete restrict,
  constraint sending_release_authorizations_scope_check check (
    provider_workspace_key = pg_catalog.btrim(provider_workspace_key)
    and pg_catalog.length(provider_workspace_key) between 1 and 200
    and normalized_reason = pg_catalog.btrim(normalized_reason)
    and pg_catalog.length(normalized_reason) between 1 and 500
  ),
  constraint sending_release_authorizations_generation_check check (
    generation between 1 and 9007199254740991
  ),
  constraint sending_release_authorizations_window_check check (
    valid_from <= authorized_at + interval '1 minute'
    and valid_until > authorized_at
    and valid_until <= valid_from + interval '30 days'
  ),
  constraint sending_release_authorizations_idempotency_key unique (
    authorized_by_member_id, idempotency_key
  ),
  constraint sending_release_authorizations_generation_key unique (
    provider_connection_id, generation
  )
);

create index sending_release_authorizations_current_idx
  on app.sending_release_authorizations (
    provider_connection_id, valid_until desc, authorized_at desc, id
  );

create table app.sending_release_authorization_revocations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  authorization_id uuid not null unique,
  revoked_by_member_id uuid not null,
  normalized_reason text not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  revoked_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_release_authorization_revocations_authorization_fkey
    foreign key (authorization_id) references app.sending_release_authorizations(id)
    on delete restrict,
  constraint sending_release_authorization_revocations_member_fkey
    foreign key (revoked_by_member_id) references app.members(id)
    on delete restrict,
  constraint sending_release_authorization_revocations_reason_check check (
    normalized_reason = pg_catalog.btrim(normalized_reason)
    and pg_catalog.length(normalized_reason) between 1 and 500
  ),
  constraint sending_release_authorization_revocations_idempotency_key unique (
    revoked_by_member_id, idempotency_key
  )
);

comment on table app.sending_release_capability_evidence is
  'Append-only SND-20 evidence that one exact Instantly connection/workspace demonstrated every required sending behavior. Evidence alone never permits release.';
comment on table app.sending_release_authorizations is
  'Append-only, expiring Member approval for ordinary sending release, pinned to one exact capability-evidence row and provider workspace.';
comment on table app.sending_release_authorization_revocations is
  'Append-only revocation of one ordinary sending release authorization. Runtime checks treat its presence as immediately terminal.';

create function private.reject_sending_release_authority_mutation()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  raise exception using errcode = '23514',
    message = 'Sending release authority ledgers are append-only.';
end
$function$;

create trigger sending_release_capability_evidence_immutable
  before update or delete on app.sending_release_capability_evidence
  for each row execute function private.reject_sending_release_authority_mutation();
create trigger sending_release_authorizations_immutable
  before update or delete on app.sending_release_authorizations
  for each row execute function private.reject_sending_release_authority_mutation();
create trigger sending_release_authorization_revocations_immutable
  before update or delete on app.sending_release_authorization_revocations
  for each row execute function private.reject_sending_release_authority_mutation();

alter table app.sending_release_capability_evidence enable row level security;
alter table app.sending_release_authorizations enable row level security;
alter table app.sending_release_authorization_revocations enable row level security;

revoke all privileges on table
  app.sending_release_capability_evidence,
  app.sending_release_authorizations,
  app.sending_release_authorization_revocations
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup,
  provena_release_operator;
grant select on table
  app.sending_release_capability_evidence,
  app.sending_release_authorizations,
  app.sending_release_authorization_revocations
to provena_backup;
create policy sending_release_capability_evidence_backup_select
  on app.sending_release_capability_evidence for select to provena_backup
  using (true);
create policy sending_release_authorizations_backup_select
  on app.sending_release_authorizations for select to provena_backup
  using (true);
create policy sending_release_authorization_revocations_backup_select
  on app.sending_release_authorization_revocations for select to provena_backup
  using (true);

grant usage on schema private to provena_release_operator;

create function private.record_sending_release_capability_evidence(
  p_provider_connection_id uuid,
  p_provider_workspace_key text,
  p_provider_credential_sha256 text,
  p_capabilities text[],
  p_observed_at timestamptz,
  p_valid_until timestamptz,
  p_evidence_sha256 text,
  p_actor_member_id uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  existing_id uuid;
  existing app.sending_release_capability_evidence%rowtype;
  created_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_provider_connection_id is null or p_provider_workspace_key is null
    or p_provider_credential_sha256 is null
    or p_capabilities is null or p_observed_at is null or p_valid_until is null
    or p_evidence_sha256 is null or p_actor_member_id is null
    or p_correlation_id is null then
    return '{"schemaVersion":1,"outcome":"invalid_input"}'::jsonb;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending_release_evidence:' || p_provider_connection_id::text || ':' ||
      p_provider_workspace_key || ':' || p_provider_credential_sha256 || ':' ||
      p_evidence_sha256, 0));
  select evidence.* into existing
  from app.sending_release_capability_evidence evidence
  where evidence.provider_connection_id = p_provider_connection_id
    and evidence.provider_workspace_key = p_provider_workspace_key
    and evidence.provider_credential_sha256 = p_provider_credential_sha256
    and evidence.evidence_sha256 = p_evidence_sha256;
  existing_id := existing.id;
  if existing_id is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome',case when
        existing.capabilities is not distinct from p_capabilities
        and existing.provider_credential_sha256 is not distinct from p_provider_credential_sha256
        and existing.observed_at is not distinct from p_observed_at
        and existing.valid_until is not distinct from p_valid_until
        and existing.recorded_by_member_id is not distinct from p_actor_member_id
      then 'replayed' else 'conflict' end,'evidenceId',existing_id);
  end if;
  if p_provider_workspace_key is distinct from pg_catalog.btrim(p_provider_workspace_key)
    or pg_catalog.length(p_provider_workspace_key) not between 1 and 200
    or p_provider_credential_sha256 !~ '^sha256:[a-f0-9]{64}$'
    or p_capabilities is distinct from array[
      'all_step_and_carry_over_counting','counter_reset_time_zone',
      'reopen_unfinished_positions','same_day_counter_preservation',
      'seven_zero_day_restart','stale_control_fencing',
      'unattended_window_expiry']::text[]
    or p_evidence_sha256 !~ '^sha256:[a-f0-9]{64}$'
    or p_observed_at > now_value + interval '1 minute'
    or p_valid_until <= now_value
    or p_valid_until > p_observed_at + interval '90 days'
    or not exists (
      select 1 from app.members member
      where member.id = p_actor_member_id and member.status = 'active')
    or not exists (
      select 1 from app.provider_connections connection
      where connection.id = p_provider_connection_id
        and connection.provider = 'instantly'
        and connection.scope_type = 'global' and connection.scope_key = 'global'
        and connection.company_id is null
        and connection.status = 'connected'
        and connection.last_health_check_at between now_value - interval '30 minutes'
          and now_value + interval '1 minute'
        and connection.last_error_code is null
        and connection.revoked_at is null)
    or not exists (
      select 1 from app.provider_connections connection
      where connection.id = p_provider_connection_id
        and nullif(pg_catalog.btrim(connection.config_json ->> 'workspace_id'),'')
          = p_provider_workspace_key)
  then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  insert into app.sending_release_capability_evidence(
    id,provider_connection_id,provider_workspace_key,provider_credential_sha256,
    capabilities,observed_at,
    valid_until,evidence_sha256,recorded_by_member_id,correlation_id)
  values(created_id,p_provider_connection_id,p_provider_workspace_key,
    p_provider_credential_sha256,p_capabilities,
    p_observed_at,p_valid_until,p_evidence_sha256,p_actor_member_id,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,
    member_id,correlation_id,after_json,occurred_at)
  values('sending.release_capability_recorded','sending_release_capability_evidence',
    created_id,'system',null,p_correlation_id,
    pg_catalog.jsonb_build_object('providerConnectionId',p_provider_connection_id,
      'recordedByMemberId',p_actor_member_id,'validUntil',p_valid_until,
      'evidenceSha256',p_evidence_sha256),now_value);
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','recorded','evidenceId',created_id);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

create function private.authorize_sending_release(
  p_capability_evidence_id uuid,
  p_actor_member_id uuid,
  p_reason text,
  p_valid_from timestamptz,
  p_valid_until timestamptz,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  evidence app.sending_release_capability_evidence%rowtype;
  existing app.sending_release_authorizations%rowtype;
  created_id uuid := pg_catalog.gen_random_uuid();
  generation_value bigint;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_capability_evidence_id is null or p_actor_member_id is null
    or p_reason is null or p_valid_from is null or p_valid_until is null
    or p_idempotency_key is null or p_correlation_id is null then
    return '{"schemaVersion":1,"outcome":"invalid_input"}'::jsonb;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending_release_authorization:' || p_actor_member_id::text || ':' ||
      p_idempotency_key::text, 0));
  select authorization_row.* into existing
  from app.sending_release_authorizations authorization_row
  where authorization_row.authorized_by_member_id = p_actor_member_id
    and authorization_row.idempotency_key = p_idempotency_key;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
      case when existing.capability_evidence_id = p_capability_evidence_id
        and existing.normalized_reason = p_reason
        and existing.valid_from = p_valid_from
        and existing.valid_until = p_valid_until
      then 'replayed' else 'conflict' end,'authorizationId',existing.id);
  end if;
  select row.* into evidence from app.sending_release_capability_evidence row
  where row.id = p_capability_evidence_id;
  if evidence.id is null
    or p_reason is distinct from pg_catalog.btrim(p_reason)
    or pg_catalog.length(p_reason) not between 1 and 500
    or p_valid_from > now_value + interval '1 minute'
    or p_valid_until <= now_value
    or p_valid_until > p_valid_from + interval '30 days'
    or p_valid_until > evidence.valid_until
    or evidence.valid_until <= now_value
    or not exists (select 1 from app.members member
      where member.id = p_actor_member_id and member.status = 'active')
    or not exists (select 1 from app.provider_connections connection
      where connection.id = evidence.provider_connection_id
        and connection.provider = 'instantly' and connection.scope_type = 'global'
        and connection.scope_key = 'global' and connection.company_id is null
        and connection.status = 'connected' and connection.last_error_code is null
        and connection.last_health_check_at between now_value - interval '30 minutes'
          and now_value + interval '1 minute'
        and connection.revoked_at is null
        and nullif(pg_catalog.btrim(connection.config_json ->> 'workspace_id'),'')
          = evidence.provider_workspace_key)
  then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending_release_account:' || evidence.provider_connection_id::text, 0));
  select coalesce(pg_catalog.max(authorization_row.generation),0) + 1
    into generation_value
  from app.sending_release_authorizations authorization_row
  where authorization_row.provider_connection_id = evidence.provider_connection_id;
  insert into app.sending_release_authorizations(
    id,provider_connection_id,provider_workspace_key,capability_evidence_id,
    authorized_by_member_id,generation,normalized_reason,idempotency_key,correlation_id,
    valid_from,valid_until)
  values(created_id,evidence.provider_connection_id,evidence.provider_workspace_key,
    evidence.id,p_actor_member_id,generation_value,p_reason,p_idempotency_key,p_correlation_id,
    p_valid_from,p_valid_until);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,
    member_id,request_id,correlation_id,after_json,occurred_at)
  values('sending.release_authorized','sending_release_authorization',created_id,
    'system',null,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('providerConnectionId',evidence.provider_connection_id,
      'capabilityEvidenceId',evidence.id,'approvedByMemberId',p_actor_member_id,
      'generation',generation_value,'validUntil',p_valid_until),now_value);
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','authorized','authorizationId',created_id);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

create function private.revoke_sending_release_authorization(
  p_authorization_id uuid,
  p_actor_member_id uuid,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  existing app.sending_release_authorization_revocations%rowtype;
  created_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_authorization_id is null or p_actor_member_id is null or p_reason is null
    or p_idempotency_key is null or p_correlation_id is null then
    return '{"schemaVersion":1,"outcome":"invalid_input"}'::jsonb;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending_release_revocation_idempotency:' || p_actor_member_id::text || ':' ||
      p_idempotency_key::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending_release_revocation:' || p_authorization_id::text, 0));
  select revocation.* into existing
  from app.sending_release_authorization_revocations revocation
  where revocation.authorization_id = p_authorization_id
    or (revocation.revoked_by_member_id = p_actor_member_id
      and revocation.idempotency_key = p_idempotency_key)
  order by (revocation.authorization_id = p_authorization_id) desc limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
      case when existing.authorization_id = p_authorization_id
        and existing.revoked_by_member_id = p_actor_member_id
        and existing.normalized_reason = p_reason
      then 'replayed' else 'conflict' end,'revocationId',existing.id);
  end if;
  if p_reason is distinct from pg_catalog.btrim(p_reason)
    or pg_catalog.length(p_reason) not between 1 and 500
    or not exists (select 1 from app.members member
      where member.id = p_actor_member_id and member.status = 'active')
    or not exists (select 1 from app.sending_release_authorizations authorization_row
      where authorization_row.id = p_authorization_id)
  then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  insert into app.sending_release_authorization_revocations(
    id,authorization_id,revoked_by_member_id,normalized_reason,idempotency_key,
    correlation_id,revoked_at)
  values(created_id,p_authorization_id,p_actor_member_id,p_reason,p_idempotency_key,
    p_correlation_id,now_value);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,
    member_id,request_id,correlation_id,after_json,occurred_at)
  values('sending.release_authorization_revoked','sending_release_authorization',
    p_authorization_id,'system',null,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('revocationId',created_id,
      'revokedByMemberId',p_actor_member_id),now_value);
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','revoked','revocationId',created_id);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

-- Content-free worker read. SND-20B consumes this at each irreversible effect
-- boundary; SND-20A only installs the independently reviewable authority.
create function private.current_sending_release_authority(
  p_provider_connection_id uuid,
  p_provider_credential_sha256 text
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_value timestamptz := pg_catalog.clock_timestamp();
  result_value jsonb;
begin
  if p_provider_credential_sha256 is null
    or p_provider_credential_sha256 !~ '^sha256:[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','unavailable',
      'providerConnectionId',p_provider_connection_id,
      'verifiedCapabilities','[]'::jsonb);
  end if;
  select (
    select pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','authorized',
      'authorizationId',authorization_row.id,
      'capabilityEvidenceId',evidence.id,
      'providerConnectionId',authorization_row.provider_connection_id,
      'providerWorkspaceKey',authorization_row.provider_workspace_key,
      'generation',authorization_row.generation,
      'verifiedCapabilities',pg_catalog.to_jsonb(evidence.capabilities),
      'validUntil',least(authorization_row.valid_until,evidence.valid_until))
    from lateral (
      select candidate.*
      from app.sending_release_authorizations candidate
      where candidate.provider_connection_id = p_provider_connection_id
      order by candidate.generation desc
      limit 1
    ) authorization_row
    join app.sending_release_capability_evidence evidence
      on evidence.id = authorization_row.capability_evidence_id
      and evidence.provider_connection_id = authorization_row.provider_connection_id
      and evidence.provider_workspace_key = authorization_row.provider_workspace_key
    join app.provider_connections connection
      on connection.id = authorization_row.provider_connection_id
    where authorization_row.valid_from <= now_value and authorization_row.valid_until > now_value
      and evidence.observed_at <= now_value and evidence.valid_until > now_value
      and evidence.provider_credential_sha256 = p_provider_credential_sha256
      and connection.provider = 'instantly' and connection.scope_type = 'global'
      and connection.scope_key = 'global' and connection.company_id is null
      and connection.status = 'connected' and connection.last_error_code is null
      and connection.last_health_check_at between now_value - interval '30 minutes'
        and now_value + interval '1 minute'
      and connection.revoked_at is null
      and nullif(pg_catalog.btrim(connection.config_json ->> 'workspace_id'),'')
        = authorization_row.provider_workspace_key
      and not exists (select 1
        from app.sending_release_authorization_revocations revocation
        where revocation.authorization_id = authorization_row.id
          and revocation.revoked_at <= now_value)
  ) into result_value;
  return coalesce(result_value, pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','unavailable',
    'providerConnectionId',p_provider_connection_id,
    'verifiedCapabilities','[]'::jsonb));
end
$function$;

revoke all privileges on function
  private.reject_sending_release_authority_mutation(),
  private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid),
  private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid),
  private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid),
  private.current_sending_release_authority(uuid,text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_migrator, provena_web, provena_worker, provena_backup,
  provena_release_operator;
grant execute on function
  private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid),
  private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid),
  private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)
to provena_release_operator;
grant execute on function
  private.current_sending_release_authority(uuid,text)
to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260913160100','20260908022000',null);

reset search_path;
reset role;
commit;
