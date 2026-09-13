begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

set role provena_migrator;
set search_path = '';

-- SND-20B records the exact release authorization observed immediately before
-- one spend-increasing Instantly effect. The control request is the idempotency
-- key and the protected source of every effect-scope identifier.
alter table app.sending_release_authorizations
  add constraint sending_release_authorizations_effect_scope_key unique (
    id, provider_connection_id, provider_workspace_key, capability_evidence_id,
    generation
  );

create table app.sending_release_effect_admissions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  authorization_id uuid not null,
  authorization_generation bigint not null,
  capability_evidence_id uuid not null,
  provider_connection_id uuid not null,
  provider_workspace_key text not null,
  provider_credential_sha256 text not null,
  provider_campaign_id uuid not null,
  control_request_id uuid not null unique,
  owner_claim_token uuid not null,
  owner_claim_generation bigint not null,
  subject_kind text not null,
  subject_id uuid not null,
  effect_kind text not null,
  effect_scope text not null,
  effect_key text not null unique,
  effect_claim_token uuid not null,
  effect_claim_generation bigint not null,
  correlation_id uuid not null,
  admitted_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_release_effect_admissions_authorization_fkey foreign key (
    authorization_id, provider_connection_id, provider_workspace_key,
    capability_evidence_id, authorization_generation
  ) references app.sending_release_authorizations(
    id, provider_connection_id, provider_workspace_key, capability_evidence_id,
    generation
  ) on delete restrict,
  constraint sending_release_effect_admissions_evidence_fkey foreign key (
    capability_evidence_id, provider_connection_id, provider_workspace_key
  ) references app.sending_release_capability_evidence(
    id, provider_connection_id, provider_workspace_key
  ) on delete restrict,
  constraint sending_release_effect_admissions_connection_fkey
    foreign key (provider_connection_id) references app.provider_connections(id)
    on delete restrict,
  constraint sending_release_effect_admissions_campaign_fkey
    foreign key (provider_campaign_id) references app.provider_campaigns(id)
    on delete restrict,
  constraint sending_release_effect_admissions_control_fkey
    foreign key (control_request_id) references app.provider_campaign_control_requests(id)
    on delete restrict,
  constraint sending_release_effect_admissions_generation_check check (
    authorization_generation between 1 and 9007199254740991
    and owner_claim_generation between 1 and 9007199254740991
    and effect_claim_generation between 1 and 9007199254740991
  ),
  constraint sending_release_effect_admissions_workspace_check check (
    provider_workspace_key = pg_catalog.btrim(provider_workspace_key)
    and pg_catalog.length(provider_workspace_key) between 1 and 200
  ),
  constraint sending_release_effect_admissions_credential_check check (
    provider_credential_sha256 ~ '^sha256:[a-f0-9]{64}$'
  ),
  constraint sending_release_effect_admissions_scope_check check (
    (effect_kind = 'campaign_activate'
      and subject_kind = 'provider_campaign_transition')
    or (effect_kind = 'leads_add' and subject_kind = 'send_release_batch')
    or (effect_kind = 'lead_resume'
      and subject_kind = 'enrollment_control_transition')
  ),
  constraint sending_release_effect_admissions_key_check check (
    effect_scope = 'provider_effect:instantly'
    and effect_key = case effect_kind
      when 'campaign_activate' then
        'v1|instantly_campaign_activate|' || subject_id::text
      when 'leads_add' then 'v1|instantly_leads_add|' || subject_id::text
      when 'lead_resume' then 'v1|instantly_lead_resume|' || subject_id::text
    end
  )
);

create index sending_release_effect_admissions_authorization_idx
  on app.sending_release_effect_admissions (authorization_id, admitted_at, id);
create index sending_release_effect_admissions_campaign_idx
  on app.sending_release_effect_admissions (provider_campaign_id, admitted_at, id);

comment on table app.sending_release_effect_admissions is
  'Append-only proof that one exact claimed activation, leads-add, or individual lead-resume control crossed current SND-20 release authority. It grants no authority to later controls.';

create function private.reject_sending_release_effect_admission_mutation()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  raise exception using errcode = '23514',
    message = 'Sending release effect admissions are append-only.';
end
$function$;

create trigger sending_release_effect_admissions_immutable
  before update or delete on app.sending_release_effect_admissions
  for each row execute function private.reject_sending_release_effect_admission_mutation();

alter table app.sending_release_effect_admissions enable row level security;
revoke all privileges on table app.sending_release_effect_admissions
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_migrator, provena_web, provena_worker,
  provena_backup, provena_release_operator;
grant all privileges on table app.sending_release_effect_admissions
to provena_migrator;
grant select on table app.sending_release_effect_admissions to provena_backup;
create policy sending_release_effect_admissions_backup_select
  on app.sending_release_effect_admissions for select to provena_backup
  using (true);

-- Replace SND-20A's revocation door so revocation and effect admission contend
-- on the same authorization tuple. Whichever transaction owns this row first
-- determines whether the effect was admitted before revocation or refused.
grant execute on function private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)
to provena_migrator;
create or replace function private.revoke_sending_release_authorization(
  p_authorization_id uuid,
  p_actor_member_id uuid,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  authorization_row app.sending_release_authorizations%rowtype;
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
  select candidate.* into authorization_row
  from app.sending_release_authorizations candidate
  where candidate.id = p_authorization_id
  for update;
  if authorization_row.id is null then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  -- The authorization lock may have waited behind an admission. Record the
  -- revocation after that serialization point so immutable audit chronology
  -- reflects the order the database enforced.
  now_value := pg_catalog.clock_timestamp();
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
      where member.id = p_actor_member_id and member.status = 'active') then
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

create function private.admit_sending_release_effect(
  p_control_request_id uuid,
  p_expected_claim_token uuid,
  p_expected_claim_generation bigint,
  p_expected_effect_claim_token uuid,
  p_expected_effect_claim_generation bigint,
  p_provider_credential_sha256 text,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  control_row app.provider_campaign_control_requests%rowtype;
  provider_row app.provider_campaigns%rowtype;
  authorization_row app.sending_release_authorizations%rowtype;
  evidence_row app.sending_release_capability_evidence%rowtype;
  connection_row app.provider_connections%rowtype;
  effect_row app.idempotency_records%rowtype;
  existing app.sending_release_effect_admissions%rowtype;
  effect_kind_value text;
  effect_key_value text;
  created_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_control_request_id is null or p_expected_claim_token is null
    or p_expected_claim_generation is null or p_expected_claim_generation < 1
    or p_expected_effect_claim_token is null
    or p_expected_effect_claim_generation is null
    or p_expected_effect_claim_generation < 1
    or p_provider_credential_sha256 is null
    or p_provider_credential_sha256 !~ '^sha256:[a-f0-9]{64}$'
    or p_correlation_id is null then
    return '{"schemaVersion":1,"outcome":"invalid_input"}'::jsonb;
  end if;

  select request.* into control_row
  from app.provider_campaign_control_requests request
  where request.id = p_control_request_id
  for update;
  if control_row.id is null or control_row.state <> 'claimed'
    or control_row.claim_token is distinct from p_expected_claim_token
    or control_row.claim_generation is distinct from p_expected_claim_generation
    or control_row.lease_expires_at <= now_value then
    return '{"schemaVersion":1,"outcome":"stale_control"}'::jsonb;
  end if;

  effect_kind_value := case
    when control_row.operation = 'activate'
      and control_row.subject_kind = 'provider_campaign_transition'
      then 'campaign_activate'
    when control_row.operation = 'leads_add'
      and control_row.subject_kind = 'send_release_batch'
      then 'leads_add'
    when control_row.operation = 'lead_resume'
      and control_row.subject_kind = 'enrollment_control_transition'
      then 'lead_resume'
  end;
  if effect_kind_value is null then
    return '{"schemaVersion":1,"outcome":"operation_not_admitted"}'::jsonb;
  end if;

  if (effect_kind_value = 'campaign_activate' and not exists (
      select 1 from app.provider_campaign_transitions transition
      where transition.id = control_row.subject_id
        and transition.provider_campaign_id = control_row.provider_campaign_id
        and transition.step = 'activate' and transition.state = 'running'))
    or (effect_kind_value = 'leads_add' and not exists (
      select 1 from app.send_release_batches batch
      where batch.id = control_row.subject_id
        and batch.provider_campaign_id = control_row.provider_campaign_id
        -- Admission is the final pre-dispatch boundary. A release batch remains
        -- prepared until provider evidence settles it; no caller may invent a
        -- running projection merely to cross this gate.
        and batch.state = 'prepared'))
    or (effect_kind_value = 'lead_resume' and not exists (
      select 1 from app.enrollment_control_transitions transition
      where transition.id = control_row.subject_id
        and transition.provider_campaign_id = control_row.provider_campaign_id
        and transition.kind = 'resume' and transition.state = 'running'
        and transition.claim_token = p_expected_claim_token)) then
    return '{"schemaVersion":1,"outcome":"scope_mismatch"}'::jsonb;
  end if;

  effect_key_value := case effect_kind_value
    when 'campaign_activate' then
      'v1|instantly_campaign_activate|' || control_row.subject_id::text
    when 'leads_add' then 'v1|instantly_leads_add|' || control_row.subject_id::text
    when 'lead_resume' then
      'v1|instantly_lead_resume|' || control_row.subject_id::text
  end;
  select campaign.* into provider_row
  from app.provider_campaigns campaign
  where campaign.id = control_row.provider_campaign_id
  for share;
  if provider_row.id is null or provider_row.retired_at is not null
    or provider_row.owner_claim_token is distinct from p_expected_claim_token
    or provider_row.owner_claim_generation is distinct from p_expected_claim_generation
    or provider_row.owner_lease_expires_at <= now_value then
    return '{"schemaVersion":1,"outcome":"stale_control"}'::jsonb;
  end if;

  select effect.* into effect_row
  from app.idempotency_records effect
  where effect.scope = 'provider_effect:instantly'
    and effect.idempotency_key = effect_key_value
  for share;
  if effect_row.id is null or effect_row.request_hash <> effect_key_value
    or effect_row.status <> 'processing' or effect_row.claim_token is null
    or effect_row.claim_generation is null or effect_row.claim_generation < 1
    or effect_row.claim_token is distinct from p_expected_effect_claim_token
    or effect_row.claim_generation is distinct from p_expected_effect_claim_generation then
    return '{"schemaVersion":1,"outcome":"stale_control"}'::jsonb;
  end if;

  select admission.* into existing
  from app.sending_release_effect_admissions admission
  where admission.control_request_id = control_row.id;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
      case when existing.provider_campaign_id = provider_row.id
        and existing.provider_connection_id = provider_row.provider_connection_id
        and existing.subject_kind = control_row.subject_kind
        and existing.subject_id = control_row.subject_id
        and existing.effect_kind = effect_kind_value
        and existing.effect_scope = 'provider_effect:instantly'
        and existing.effect_key = effect_key_value
        and existing.provider_credential_sha256 = p_provider_credential_sha256
      then 'replayed' else 'conflict' end,'admissionId',existing.id);
  end if;

  -- This is the serialization point shared with revocation.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending_release_account:' || provider_row.provider_connection_id::text, 0));
  select candidate.* into authorization_row
  from app.sending_release_authorizations candidate
  where candidate.provider_connection_id = provider_row.provider_connection_id
  order by candidate.generation desc
  limit 1
  for update;
  if authorization_row.id is null then
    return '{"schemaVersion":1,"outcome":"authorization_missing"}'::jsonb;
  end if;

  -- The statement may have waited behind revocation. Refresh database-owned
  -- time and recheck the claim after crossing the shared serialization point.
  now_value := pg_catalog.clock_timestamp();
  if control_row.lease_expires_at <= now_value
    or provider_row.owner_lease_expires_at <= now_value then
    return '{"schemaVersion":1,"outcome":"stale_control"}'::jsonb;
  end if;

  select evidence.* into evidence_row
  from app.sending_release_capability_evidence evidence
  where evidence.id = authorization_row.capability_evidence_id;
  select connection.* into connection_row
  from app.provider_connections connection
  where connection.id = provider_row.provider_connection_id
  for share;
  -- The connection lock may itself have waited behind a health update. All
  -- lease and validity decisions below use time observed after the last lock.
  now_value := pg_catalog.clock_timestamp();
  if control_row.lease_expires_at <= now_value
    or provider_row.owner_lease_expires_at <= now_value then
    return '{"schemaVersion":1,"outcome":"stale_control"}'::jsonb;
  end if;
  if authorization_row.valid_from > now_value
    or authorization_row.valid_until <= now_value then
    return '{"schemaVersion":1,"outcome":"authorization_expired"}'::jsonb;
  end if;
  if exists (select 1 from app.sending_release_authorization_revocations revocation
      where revocation.authorization_id = authorization_row.id
        and revocation.revoked_at <= now_value) then
    return '{"schemaVersion":1,"outcome":"authorization_revoked"}'::jsonb;
  end if;
  if evidence_row.id is null or evidence_row.observed_at > now_value
    or evidence_row.valid_until <= now_value then
    return '{"schemaVersion":1,"outcome":"capability_evidence_expired"}'::jsonb;
  end if;
  if evidence_row.provider_connection_id <> provider_row.provider_connection_id
    or evidence_row.provider_workspace_key <> authorization_row.provider_workspace_key
    or evidence_row.provider_credential_sha256 <> p_provider_credential_sha256 then
    return '{"schemaVersion":1,"outcome":"provider_binding_mismatch"}'::jsonb;
  end if;
  if connection_row.id is null or connection_row.provider <> 'instantly'
    or connection_row.scope_type <> 'global' or connection_row.scope_key <> 'global'
    or connection_row.company_id is not null or connection_row.status <> 'connected'
    or connection_row.last_error_code is not null
    or connection_row.last_health_check_at not between now_value - interval '30 minutes'
      and now_value + interval '1 minute'
    or connection_row.revoked_at is not null
    or nullif(pg_catalog.btrim(connection_row.config_json ->> 'workspace_id'),'')
      <> authorization_row.provider_workspace_key then
    return '{"schemaVersion":1,"outcome":"provider_connection_unavailable"}'::jsonb;
  end if;

  insert into app.sending_release_effect_admissions(
    id,authorization_id,authorization_generation,capability_evidence_id,
    provider_connection_id,provider_workspace_key,provider_credential_sha256,
    provider_campaign_id,control_request_id,owner_claim_token,
    owner_claim_generation,subject_kind,subject_id,effect_kind,effect_scope,
    effect_key,effect_claim_token,effect_claim_generation,correlation_id,admitted_at)
  values(created_id,authorization_row.id,authorization_row.generation,evidence_row.id,
    provider_row.provider_connection_id,authorization_row.provider_workspace_key,
    p_provider_credential_sha256,provider_row.id,control_row.id,
    p_expected_claim_token,p_expected_claim_generation,control_row.subject_kind,
    control_row.subject_id,effect_kind_value,'provider_effect:instantly',
    effect_key_value,p_expected_effect_claim_token,p_expected_effect_claim_generation,
    p_correlation_id,now_value);
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','admitted','admissionId',created_id);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end
$function$;

revoke all privileges on function
  private.reject_sending_release_effect_admission_mutation(),
  private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid),
  private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_migrator, provena_web, provena_worker,
  provena_backup, provena_release_operator;
grant execute on function
  private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)
to provena_worker;
grant execute on function
  private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)
to provena_release_operator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260913161000','20260908022000',null);

reset search_path;
reset role;
commit;
