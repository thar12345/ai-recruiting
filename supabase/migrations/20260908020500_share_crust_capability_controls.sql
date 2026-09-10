begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- A owns search/profile attempts. Contact-enrichment attempts and their
-- physical gate remain separate so neither capability can release the other's
-- permit or weaken Person/Membership admission.
create table app.sourcing_provider_attempts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider text not null default 'crust',
  endpoint text not null,
  work_kind text not null,
  work_id uuid not null,
  sourcing_run_id uuid references app.sourcing_runs(id) on delete restrict,
  import_row_id uuid references app.import_rows(id) on delete restrict,
  generation bigint not null,
  attempt_number integer not null,
  idempotency_key text not null,
  request_hash text not null,
  request_cardinality integer not null,
  max_credits_milli bigint not null,
  state text not null default 'reserved',
  claim_token uuid not null,
  permit_id uuid not null,
  lease_expires_at timestamptz not null,
  possible_dispatch_at timestamptz,
  completed_at timestamptz,
  provider_request_id text,
  credits_used_milli bigint,
  usage_outcome text,
  error_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_provider_attempts_connection_fkey
    foreign key(provider_connection_id,provider)
    references app.provider_connections(id,provider) on delete restrict,
  constraint sourcing_provider_attempts_owner_check check((
    (work_kind='sourcing_run' and sourcing_run_id=work_id and import_row_id is null) or
    (work_kind='import_row' and import_row_id=work_id and sourcing_run_id is null)) is true),
  constraint sourcing_provider_attempts_provider_check check((provider='crust') is true),
  constraint sourcing_provider_attempts_endpoint_check check((endpoint in ('search','profile')) is true),
  constraint sourcing_provider_attempts_generation_check check((generation between 0 and 9007199254740991) is true),
  constraint sourcing_provider_attempts_number_check check((attempt_number between 1 and 2) is true),
  constraint sourcing_provider_attempts_idempotency_check check((idempotency_key ~ '^[A-Za-z0-9._:-]{1,200}$') is true),
  constraint sourcing_provider_attempts_request_hash_check check((request_hash ~ '^[0-9a-f]{64}$') is true),
  constraint sourcing_provider_attempts_request_cardinality_check check((request_cardinality between 1 and 500) is true),
  constraint sourcing_provider_attempts_credit_check check((
    max_credits_milli between 0 and 9007199254740991 and
    (credits_used_milli is null or credits_used_milli between 0 and 9007199254740991)) is true),
  constraint sourcing_provider_attempts_request_id_check check((
    provider_request_id is null or provider_request_id ~ '^[A-Za-z0-9._:-]{1,200}$') is true),
  constraint sourcing_provider_attempts_usage_check check((
    (usage_outcome is null and credits_used_milli is null) or
    (usage_outcome='not_dispatched' and credits_used_milli is null) or
    (usage_outcome='known' and credits_used_milli is not null) or
    (usage_outcome='unknown' and credits_used_milli is null)) is true),
  constraint sourcing_provider_attempts_error_check check((
    error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,79}$') is true),
  constraint sourcing_provider_attempts_state_check check((
    (state='reserved' and possible_dispatch_at is null and completed_at is null and usage_outcome is null and error_code is null) or
    (state='calling' and possible_dispatch_at is not null and completed_at is null and usage_outcome is null and error_code is null) or
    (state='succeeded' and possible_dispatch_at is not null and completed_at is not null and usage_outcome in ('known','unknown') and error_code is null) or
    (state='failed_before_dispatch' and possible_dispatch_at is null and completed_at is not null and usage_outcome='not_dispatched' and credits_used_milli is null and error_code is not null) or
    (state='refused' and possible_dispatch_at is not null and completed_at is not null and usage_outcome in ('known','unknown') and error_code is not null) or
    (state='unknown' and possible_dispatch_at is not null and completed_at is not null and usage_outcome='unknown' and error_code is not null)) is true),
  constraint sourcing_provider_attempts_time_check check((
    lease_expires_at>created_at and
    (possible_dispatch_at is null or possible_dispatch_at>=created_at) and
    (completed_at is null or completed_at>=created_at)) is true),
  constraint sourcing_provider_attempts_connection_idempotency_key unique(provider_connection_id,idempotency_key),
  constraint sourcing_provider_attempts_owner_number_key unique(work_kind,work_id,generation,endpoint,attempt_number),
  constraint sourcing_provider_attempts_permit_scope_key unique(id,endpoint,work_id,generation,claim_token,permit_id)
);
create index sourcing_provider_attempts_run_idx
  on app.sourcing_provider_attempts(sourcing_run_id,generation,endpoint,attempt_number)
  where sourcing_run_id is not null;
create index sourcing_provider_attempts_import_idx
  on app.sourcing_provider_attempts(import_row_id,generation,endpoint,attempt_number)
  where import_row_id is not null;
create index sourcing_provider_attempts_state_lease_idx
  on app.sourcing_provider_attempts(state,lease_expires_at,id);
create index sourcing_provider_attempts_connection_idx
  on app.sourcing_provider_attempts(provider_connection_id,id);

-- One independently paced physical permit exists per A endpoint. Rows are
-- created lazily so backup restore never collides with migration seed data.
create table app.sourcing_endpoint_call_gates (
  endpoint text primary key,
  permit_id uuid,
  attempt_id uuid,
  work_id uuid,
  generation bigint,
  claim_token uuid,
  acquired_at timestamptz,
  expires_at timestamptz,
  last_released_at timestamptz,
  next_allowed_at timestamptz not null default '-infinity',
  cooldown_until timestamptz,
  constraint sourcing_endpoint_call_gates_endpoint_check check((endpoint in ('search','profile')) is true),
  constraint sourcing_endpoint_call_gates_permit_check check((
    (permit_id is null and attempt_id is null and work_id is null and generation is null and claim_token is null and acquired_at is null and expires_at is null) or
    (permit_id is not null and attempt_id is not null and work_id is not null and generation between 0 and 9007199254740991 and claim_token is not null and acquired_at is not null and expires_at>acquired_at)) is true),
  constraint sourcing_endpoint_call_gates_attempt_fkey
    foreign key(attempt_id,endpoint,work_id,generation,claim_token,permit_id)
    references app.sourcing_provider_attempts(id,endpoint,work_id,generation,claim_token,permit_id)
    on delete restrict deferrable initially deferred,
  constraint sourcing_endpoint_call_gates_attempt_scope_key
    unique(attempt_id,endpoint,work_id,generation,claim_token,permit_id)
);

-- This is account-wide pacing only. Endpoint permits remain authoritative and
-- a null observed token cap skips aggregate spacing, never this lock rank.
create table app.crust_token_rate_gate (
  singleton boolean primary key default true check((singleton) is true),
  last_admission_id uuid,
  last_endpoint text,
  last_admitted_at timestamptz,
  next_allowed_at timestamptz not null default '-infinity',
  cooldown_until timestamptz,
  discovery_probe_token uuid,
  discovery_permit_expires_at timestamptz,
  discovery_token_limit_rpm numeric,
  constraint crust_token_rate_gate_last_admission_check check((
    (last_admission_id is null and last_endpoint is null and last_admitted_at is null) or
    (last_admission_id is not null and last_endpoint in ('discovery','search','profile','contact') and last_admitted_at is not null)) is true),
  constraint crust_token_rate_gate_discovery_permit_check check((
    (discovery_probe_token is null and discovery_permit_expires_at is null and discovery_token_limit_rpm is null) or
    (discovery_probe_token is not null and discovery_permit_expires_at is not null
      and last_admission_id=discovery_probe_token and last_endpoint='discovery'
      and last_admitted_at is not null and discovery_permit_expires_at>last_admitted_at
      and (discovery_token_limit_rpm is null or discovery_token_limit_rpm between 0 and 9007199254740991))) is true)
);

create function private.guard_sourcing_provider_attempt()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op='DELETE' or old.state in ('succeeded','failed_before_dispatch','refused','unknown') or
    (new.id,new.provider_connection_id,new.provider,new.endpoint,new.work_kind,new.work_id,
     new.sourcing_run_id,new.import_row_id,new.generation,new.attempt_number,new.idempotency_key,
     new.request_hash,new.request_cardinality,new.max_credits_milli,new.claim_token,new.permit_id,
     new.lease_expires_at,new.created_at)
    is distinct from
    (old.id,old.provider_connection_id,old.provider,old.endpoint,old.work_kind,old.work_id,
     old.sourcing_run_id,old.import_row_id,old.generation,old.attempt_number,old.idempotency_key,
     old.request_hash,old.request_cardinality,old.max_credits_milli,old.claim_token,old.permit_id,
     old.lease_expires_at,old.created_at)
  then
    raise exception using errcode='55000',message='Sourcing provider attempt history is immutable.';
  end if;
  return new;
end
$function$;
create trigger sourcing_provider_attempts_immutable
before update or delete on app.sourcing_provider_attempts
for each row execute function private.guard_sourcing_provider_attempt();

create function private.lock_sourcing_endpoint_permit(p_endpoint text)
returns app.sourcing_endpoint_call_gates language plpgsql volatile security definer set search_path = '' as $function$
declare gate app.sourcing_endpoint_call_gates%rowtype; now_value timestamptz;
begin
  if p_endpoint is null or p_endpoint not in ('search','profile') then
    raise exception using errcode='22023',message='Invalid sourcing endpoint.';
  end if;
  insert into app.sourcing_endpoint_call_gates(endpoint) values(p_endpoint)
    on conflict(endpoint) do nothing;
  select * into gate from app.sourcing_endpoint_call_gates where endpoint=p_endpoint for update;
  now_value:=pg_catalog.clock_timestamp();
  if gate.permit_id is not null and gate.expires_at<=now_value then
    update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
      claim_token=null,acquired_at=null,expires_at=null,last_released_at=gate.expires_at
      where endpoint=p_endpoint returning * into gate;
  end if;
  return gate;
end
$function$;

-- p_consume=false acquires only the token-row lock. A caller then locks and
-- rechecks the canonical connection before consuming under the same transaction.
create function private.admit_crust_token_rate(
  p_admission_id uuid,p_endpoint text,p_token_limit_rpm numeric,p_consume boolean
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare gate app.crust_token_rate_gate%rowtype; now_value timestamptz; spacing_ms bigint;
begin
  if p_admission_id is null or p_endpoint is null or p_endpoint not in ('discovery','search','profile','contact')
    or p_consume is null or (p_token_limit_rpm is not null and
      (p_token_limit_rpm<0 or p_token_limit_rpm>9007199254740991 or p_token_limit_rpm<>pg_catalog.trunc(p_token_limit_rpm)))
  then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  insert into app.crust_token_rate_gate(singleton) values(true) on conflict(singleton) do nothing;
  select * into gate from app.crust_token_rate_gate where singleton for update;
  now_value:=pg_catalog.clock_timestamp();
  if gate.discovery_probe_token is not null and gate.discovery_permit_expires_at<=now_value then
    update app.crust_token_rate_gate set discovery_probe_token=null,discovery_permit_expires_at=null,
      discovery_token_limit_rpm=null where singleton returning * into gate;
  end if;
  if not p_consume then return pg_catalog.jsonb_build_object('outcome','locked'); end if;
  if gate.discovery_probe_token is not null then
    return pg_catalog.jsonb_build_object('outcome','waiting',
      'nextEligibleAt',private.enrichment_timestamp(gate.discovery_permit_expires_at));
  end if;
  if gate.cooldown_until>now_value then
    return pg_catalog.jsonb_build_object('outcome','waiting','nextEligibleAt',private.enrichment_timestamp(gate.cooldown_until));
  end if;
  if p_token_limit_rpm=0 then
    return pg_catalog.jsonb_build_object('outcome','waiting','nextEligibleAt',private.enrichment_timestamp(now_value+interval '15 minutes'));
  end if;
  if p_token_limit_rpm is not null and gate.next_allowed_at>now_value then
    return pg_catalog.jsonb_build_object('outcome','waiting','nextEligibleAt',private.enrichment_timestamp(gate.next_allowed_at));
  end if;
  spacing_ms:=case when p_token_limit_rpm is null then 0 else pg_catalog.ceil(60000/p_token_limit_rpm)::bigint end;
  update app.crust_token_rate_gate set last_admission_id=p_admission_id,last_endpoint=p_endpoint,
    last_admitted_at=now_value,next_allowed_at=case when p_token_limit_rpm is null then now_value
      else now_value+spacing_ms*interval '1 millisecond' end where singleton;
  return pg_catalog.jsonb_build_object('outcome','admitted','admittedAt',private.enrichment_timestamp(now_value),
    'nextEligibleAt',private.enrichment_timestamp(case when p_token_limit_rpm is null then now_value else now_value+spacing_ms*interval '1 millisecond' end));
end
$function$;

create function private.crust_field_evidence_valid(p_value jsonb,p_full_inventory boolean)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare item jsonb; ordinal bigint; seen text[]:=array[]::text[]; known_fields constant text[]:=array[
  'crustdata_person_id','basic_profile.name','basic_profile.headline','basic_profile.current_title',
  'basic_profile.location','professional_network.profile_picture_permalink',
  'social_handles.professional_network_identifier.profile_url','experience.employment_details.current',
  'experience.employment_details.past','education.schools','experience.employment_details.current.description',
  'experience.employment_details.past.description','basic_profile.first_name','basic_profile.last_name',
  'basic_profile.summary','skills','honors','certifications','contact.personal_emails.email',
  'contact.personal_emails.status'];
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_value)>pg_catalog.array_length(known_fields,1)
    or (p_full_inventory and pg_catalog.jsonb_array_length(p_value)<>pg_catalog.array_length(known_fields,1))
  then return false; end if;
  for item,ordinal in select value,ord from pg_catalog.jsonb_array_elements(p_value) with ordinality as entries(value,ord) loop
    if not private.enrichment_json_keys(item,array['field','availability'])
      or pg_catalog.jsonb_typeof(item->'field') is distinct from 'string'
      or pg_catalog.jsonb_typeof(item->'availability') is distinct from 'string'
      or item->>'field'<>all(known_fields)
      or item->>'availability' not in ('enabled','disabled','unknown')
      or item->>'field'=any(seen)
      or (p_full_inventory and item->>'field' is distinct from known_fields[ordinal])
    then return false; end if;
    seen:=pg_catalog.array_append(seen,item->>'field');
  end loop;
  return true;
exception when data_exception then return false;
end
$function$;

create function private.crust_endpoint_capability_valid(p_value jsonb,p_capability text,p_path text)
returns boolean language plpgsql immutable set search_path = '' as $function$
begin
  return (private.enrichment_json_keys(p_value,array['capability','path','access','effectiveRateLimitRpm','fields'])
    and p_value->>'capability' is not distinct from p_capability
    and p_value->>'path' is not distinct from p_path
    and pg_catalog.jsonb_typeof(p_value->'access')='string'
    and p_value->>'access' in ('granted','denied','unknown')
    and (p_value->'effectiveRateLimitRpm'='null'::jsonb or
      private.enrichment_json_number(p_value->'effectiveRateLimitRpm',9007199254740991,true))
    and private.crust_field_evidence_valid(p_value->'fields',true)) is true;
exception when data_exception then return false;
end
$function$;

create function private.crust_account_observation_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare observed timestamptz; expires timestamptz; billing jsonb; endpoints jsonb;
begin
  if not private.enrichment_json_keys(p_value,array['schemaVersion','apiVersion','observedAt','expiresAt','globalStatus',
      'globalErrorCode','creditsRemaining','tokenLimitRpm','endpoints','retryAfterMs','billingEvidence'])
    or p_value->'schemaVersion' is distinct from '1'::jsonb
    or p_value->>'apiVersion' is distinct from '2025-11-01'
    or p_value->>'globalStatus' not in ('connected','degraded','disconnected')
    or p_value->'globalErrorCode'<>'null'::jsonb and (pg_catalog.jsonb_typeof(p_value->'globalErrorCode')<>'string'
      or p_value->>'globalErrorCode' not in ('provider_not_configured','provider_invalid_request','provider_authentication_failed',
        'provider_credits_exhausted','provider_not_entitled','provider_rate_limited','provider_unavailable','provider_timeout',
        'provider_response_malformed','provider_discovery_billed'))
    or p_value->'creditsRemaining'<>'null'::jsonb and not private.enrichment_json_number(p_value->'creditsRemaining',9007199254740991,false)
    or p_value->'tokenLimitRpm'<>'null'::jsonb and not private.enrichment_json_number(p_value->'tokenLimitRpm',9007199254740991,true)
    or p_value->'retryAfterMs'<>'null'::jsonb and not private.enrichment_json_number(p_value->'retryAfterMs',86400250,true)
    or (p_value->>'globalStatus'='connected') is distinct from (p_value->'globalErrorCode'='null'::jsonb)
    or (p_value->>'globalStatus'='connected' and p_value->'creditsRemaining'='0'::jsonb)
    or (p_value->>'globalStatus'='disconnected' and p_value->>'globalErrorCode' not in
      ('provider_not_configured','provider_authentication_failed'))
  then return false; end if;
  observed:=private.crust_discovery_timestamp(p_value->'observedAt');
  expires:=private.crust_discovery_timestamp(p_value->'expiresAt');
  if observed is null or expires is null or expires<=observed or expires>observed+interval '15 minutes' then return false; end if;
  endpoints:=p_value->'endpoints';
  if not private.enrichment_json_keys(endpoints,array['search','profileEnrich','contactEnrichment'])
    or not private.crust_endpoint_capability_valid(endpoints->'search','search','/person/search')
    or not private.crust_endpoint_capability_valid(endpoints->'profileEnrich','profile_enrich','/person/enrich')
    or not private.crust_endpoint_capability_valid(endpoints->'contactEnrichment','contact_enrichment','/person/contact/enrich')
  then return false; end if;
  billing:=p_value->'billingEvidence';
  if billing<>'null'::jsonb and (not private.enrichment_json_keys(billing,array['discoveryStage','creditsUsed'])
      or p_value->>'globalErrorCode'<>'provider_discovery_billed'
      or billing->>'discoveryStage' not in ('permissions','credits')
      or not private.enrichment_json_number(billing->'creditsUsed',9007199254740991,false)
      or (billing->>'creditsUsed')::numeric<=0)
  then return false; end if;
  return ((p_value->>'globalErrorCode' is not distinct from 'provider_discovery_billed')=
    (billing<>'null'::jsonb));
exception when data_exception then return false;
end
$function$;

create function private.sourcing_search_admission_proof(p_value jsonb,p_now timestamptz)
returns jsonb language plpgsql immutable set search_path = '' as $function$
declare observed timestamptz; expires timestamptz; expected_fields constant jsonb:='[
  "crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title",
  "basic_profile.location","professional_network.profile_picture_permalink",
  "social_handles.professional_network_identifier.profile_url","experience.employment_details.current",
  "experience.employment_details.past","education.schools"]'::jsonb;
begin
  if p_now is null or not private.enrichment_json_keys(p_value,array['schemaVersion','apiVersion','mappingContractId','observedAt',
      'expiresAt','endpointGranted','selectedResponseFields','creditsRemaining','effectiveRateLimitRpm','tokenLimitRpm'])
    or p_value->'schemaVersion'<>'1'::jsonb or p_value->>'apiVersion'<>'2025-11-01'
    or p_value->>'mappingContractId'<>'crust-person-search-2025-11-01.strategy-filters-v1'
    or p_value->'endpointGranted'<>'true'::jsonb or p_value->'selectedResponseFields'<>expected_fields
    or not private.enrichment_json_number(p_value->'effectiveRateLimitRpm',9007199254740991,true)
    or (p_value->>'effectiveRateLimitRpm')::numeric<=0
    or p_value->'creditsRemaining'<>'null'::jsonb and not private.enrichment_json_number(p_value->'creditsRemaining',9007199254740991,false)
    or p_value->'tokenLimitRpm'<>'null'::jsonb and not private.enrichment_json_number(p_value->'tokenLimitRpm',9007199254740991,true)
  then return null; end if;
  observed:=private.crust_discovery_timestamp(p_value->'observedAt');expires:=private.crust_discovery_timestamp(p_value->'expiresAt');
  if observed is null or expires is null or expires<=observed or expires>observed+interval '15 minutes'
    or observed>p_now or expires<=p_now then return null; end if;
  return pg_catalog.jsonb_build_object('creditsRemaining',p_value->'creditsRemaining',
    'rateLimitRpm',p_value->'effectiveRateLimitRpm','tokenLimitRpm',p_value->'tokenLimitRpm',
    'responseFields',p_value->'selectedResponseFields');
exception when data_exception then return null;
end
$function$;

create function private.sourcing_profile_admission_proof(p_value jsonb,p_now timestamptz)
returns jsonb language plpgsql immutable set search_path = '' as $function$
declare observed timestamptz; expires timestamptz;
begin
  if p_now is null or not private.enrichment_json_keys(p_value,array['schemaVersion','apiVersion','observedAt','expiresAt',
      'endpointGranted','fields','creditsRemaining','effectiveRateLimitRpm','tokenLimitRpm'])
    or p_value->'schemaVersion'<>'1'::jsonb or p_value->>'apiVersion'<>'2025-11-01'
    or p_value->'endpointGranted'<>'true'::jsonb or not private.crust_field_evidence_valid(p_value->'fields',false)
    or not private.enrichment_json_number(p_value->'effectiveRateLimitRpm',9007199254740991,true)
    or (p_value->>'effectiveRateLimitRpm')::numeric<=0
    or p_value->'creditsRemaining'<>'null'::jsonb and not private.enrichment_json_number(p_value->'creditsRemaining',9007199254740991,false)
    or p_value->'tokenLimitRpm'<>'null'::jsonb and not private.enrichment_json_number(p_value->'tokenLimitRpm',9007199254740991,true)
  then return null; end if;
  observed:=private.crust_discovery_timestamp(p_value->'observedAt');expires:=private.crust_discovery_timestamp(p_value->'expiresAt');
  if observed is null or expires is null or expires<=observed or expires>observed+interval '15 minutes'
    or observed>p_now or expires<=p_now then return null; end if;
  return pg_catalog.jsonb_build_object('creditsRemaining',p_value->'creditsRemaining',
    'rateLimitRpm',p_value->'effectiveRateLimitRpm','tokenLimitRpm',p_value->'tokenLimitRpm','fields',p_value->'fields');
exception when data_exception then return null;
end
$function$;

create function private.crust_capability_discovery_observation_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare account_value jsonb; contact_value jsonb; search_value jsonb; profile_value jsonb;
  endpoint_value jsonb; observed timestamptz; search_expected boolean; profile_expected boolean;
  contact_access_expected boolean; contact_status_expected text; contact_error_expected text;
begin
  if not private.enrichment_json_keys(p_value,array['schemaVersion','accountObservation','searchAdmissionProof',
      'profileAdmissionProof','contactObservation'])
    or p_value->'schemaVersion'<>'1'::jsonb then return false; end if;
  account_value:=p_value->'accountObservation';contact_value:=p_value->'contactObservation';
  search_value:=p_value->'searchAdmissionProof';profile_value:=p_value->'profileAdmissionProof';
  if not private.crust_account_observation_valid(account_value)
    or not private.crust_discovery_observation_valid(contact_value)
    or contact_value->'observedAt' is distinct from account_value->'observedAt'
  then return false; end if;
  observed:=private.crust_discovery_timestamp(account_value->'observedAt');
  endpoint_value:=account_value#>'{endpoints,search}';
  search_expected:=account_value->>'globalStatus'='connected' and account_value->'creditsRemaining'<>'0'::jsonb
    and endpoint_value->>'access'='granted'
    and endpoint_value->'effectiveRateLimitRpm'<>'null'::jsonb
    and (endpoint_value->>'effectiveRateLimitRpm')::numeric>0
    and not exists(
      select 1 from pg_catalog.jsonb_array_elements_text('[
        "crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title",
        "basic_profile.location","professional_network.profile_picture_permalink",
        "social_handles.professional_network_identifier.profile_url","experience.employment_details.current",
        "experience.employment_details.past","education.schools"]'::jsonb) required(field)
      where not exists(select 1 from pg_catalog.jsonb_array_elements(endpoint_value->'fields') evidence(value)
        where evidence.value->>'field'=required.field and evidence.value->>'availability'='enabled'));
  endpoint_value:=account_value#>'{endpoints,profileEnrich}';
  profile_expected:=account_value->>'globalStatus'='connected' and account_value->'creditsRemaining'<>'0'::jsonb
    and endpoint_value->>'access'='granted'
    and endpoint_value->'effectiveRateLimitRpm'<>'null'::jsonb
    and (endpoint_value->>'effectiveRateLimitRpm')::numeric>0;
  if (search_value<>'null'::jsonb) is distinct from search_expected
    or (profile_value<>'null'::jsonb) is distinct from profile_expected
  then return false; end if;
  if search_expected and (private.sourcing_search_admission_proof(search_value,observed) is null
      or search_value->'observedAt' is distinct from account_value->'observedAt'
      or search_value->'expiresAt' is distinct from account_value->'expiresAt'
      or search_value->'creditsRemaining' is distinct from account_value->'creditsRemaining'
      or search_value->'effectiveRateLimitRpm' is distinct from account_value#>'{endpoints,search,effectiveRateLimitRpm}'
      or search_value->'tokenLimitRpm' is distinct from account_value->'tokenLimitRpm')
  then return false; end if;
  if profile_expected and (private.sourcing_profile_admission_proof(profile_value,observed) is null
      or profile_value->'observedAt' is distinct from account_value->'observedAt'
      or profile_value->'expiresAt' is distinct from account_value->'expiresAt'
      or profile_value->'creditsRemaining' is distinct from account_value->'creditsRemaining'
      or profile_value->'effectiveRateLimitRpm' is distinct from account_value#>'{endpoints,profileEnrich,effectiveRateLimitRpm}'
      or profile_value->'tokenLimitRpm' is distinct from account_value->'tokenLimitRpm'
      or profile_value->'fields' is distinct from account_value#>'{endpoints,profileEnrich,fields}')
  then return false; end if;
  endpoint_value:=account_value#>'{endpoints,contactEnrichment}';
  contact_access_expected:=endpoint_value->>'access'='granted' and not exists(
    select 1 from pg_catalog.unnest(array[
      'contact.personal_emails.email','contact.personal_emails.status']) required(field)
    where not exists(select 1 from pg_catalog.jsonb_array_elements(endpoint_value->'fields') evidence(value)
      where evidence.value->>'field'=required.field and evidence.value->>'availability'='enabled'));
  if contact_access_expected and (
      contact_value->'observedAccess'='null'::jsonb
      or contact_value#>'{observedAccess,effectiveRateLimitRpm}' is distinct from endpoint_value->'effectiveRateLimitRpm'
      or contact_value#>'{observedAccess,tokenLimitRpm}' is distinct from account_value->'tokenLimitRpm')
    or not contact_access_expected and contact_value->'observedAccess'<>'null'::jsonb
  then return false; end if;
  if account_value->>'globalStatus'='connected' then
    if contact_access_expected then
      contact_status_expected:='connected';contact_error_expected:=null;
    else
      contact_status_expected:='degraded';contact_error_expected:='provider_not_entitled';
    end if;
  else
    contact_status_expected:=account_value->>'globalStatus';
    contact_error_expected:=account_value->>'globalErrorCode';
  end if;
  if contact_value->>'status' is distinct from contact_status_expected
    or contact_value->>'errorCode' is distinct from contact_error_expected
    or contact_value->'creditsRemaining' is distinct from account_value->'creditsRemaining'
    or contact_value->'retryAfterMs' is distinct from account_value->'retryAfterMs'
    or contact_value->'billingEvidence' is distinct from account_value->'billingEvidence'
  then return false; end if;
  if (contact_value->'admissionProof'<>'null'::jsonb) is distinct from (contact_status_expected='connected')
    or contact_value->'admissionProof'<>'null'::jsonb and (
      contact_value#>'{admissionProof,expiresAt}' is distinct from account_value->'expiresAt'
      or contact_value#>'{admissionProof,creditsRemaining}' is distinct from account_value->'creditsRemaining'
      or contact_value#>'{admissionProof,tokenLimitRpm}' is distinct from account_value->'tokenLimitRpm'
      or contact_value#>'{admissionProof,effectiveRateLimitRpm}' is distinct from endpoint_value->'effectiveRateLimitRpm')
  then return false; end if;
  return true;
exception when data_exception then return false;
end
$function$;

create function private.reserve_crust_capability_probe(p_probe_token uuid,p_correlation_id uuid,p_requested_at text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; state jsonb; proof jsonb; observation jsonb;
  requested timestamptz; now_value timestamptz; timing text; token_result jsonb; token_limit numeric;
begin
  requested:=private.crust_discovery_timestamp(pg_catalog.to_jsonb(p_requested_at));
  if p_probe_token is null or p_correlation_id is null or requested is null then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  -- All Crust discovery takes the aggregate token row before the connection.
  token_result:=private.admit_crust_token_rate(p_probe_token,'discovery',null,false);
  if token_result->>'outcome'<>'locked' then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  insert into app.provider_connections(provider,scope_type,scope_key,display_name,status,config_json,capabilities_json)
    values('crust','global','global','Crust Data','pending','{}','{}')
    on conflict(provider,scope_type,scope_key) do nothing;
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value:=pg_catalog.date_trunc('milliseconds',pg_catalog.clock_timestamp());
  if connection.status='revoked' then return pg_catalog.jsonb_build_object('outcome','revoked'); end if;
  if connection.config_json ? 'contactEnrichmentBillingV1' or connection.last_error_code='provider_discovery_billed' then
    return pg_catalog.jsonb_build_object('outcome','refused','errorCode','provider_discovery_billed'); end if;
  state:=connection.config_json->'contactEnrichmentDiscoveryV1';
  if state is not null then
    if not private.crust_discovery_state_valid(state) then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
    if state->>'phase'='leased' and private.crust_discovery_timestamp(state->'expiresAt')<=now_value then
      state:=pg_catalog.jsonb_set(state,'{phase}','"expired"');
      update app.provider_connections set config_json=(config_json
          -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1') ||
          pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state),
        status=case when status='disconnected' then status else 'degraded'::app.connection_status end,
        last_error_code=case when status='disconnected' then last_error_code else 'provider_unavailable' end,
        updated_at=now_value where id=connection.id returning * into connection;
    end if;
  end if;
  timing:=private.crust_discovery_request_timing(p_probe_token,p_requested_at,(state->>'probeToken')::uuid,state->>'requestedAt',now_value);
  if timing<>'fresh' then return pg_catalog.jsonb_build_object('outcome',case when timing='unavailable' then 'unavailable' else 'stale' end); end if;
  proof:=connection.config_json->'contactEnrichmentAdmissionV1';
  if connection.status in ('connected','degraded') and connection.last_error_code is null
    and private.enrichment_admission_proof(proof,now_value) is not null and proof->'creditsRemaining'<>'0'::jsonb then
    return pg_catalog.jsonb_build_object('outcome','current','proof',proof); end if;
  if state is not null and private.crust_discovery_timestamp(state->'nextEligibleAt')>now_value then
    return pg_catalog.jsonb_build_object('outcome','waiting','nextEligibleAt',state->'nextEligibleAt'); end if;
  observation:=connection.config_json->'crustAccountObservationV1';
  token_limit:=case when private.crust_account_observation_valid(observation) and observation->'tokenLimitRpm'<>'null'::jsonb
    then (observation->>'tokenLimitRpm')::numeric end;
  token_result:=private.admit_crust_token_rate(p_probe_token,'discovery',token_limit,true);
  if token_result->>'outcome'='waiting' then return token_result; end if;
  if token_result->>'outcome'<>'admitted' then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  state:=pg_catalog.jsonb_build_object('schemaVersion',1,'probeToken',p_probe_token,'requestedAt',p_requested_at,
    'startedAt',private.enrichment_timestamp(now_value),'expiresAt',private.enrichment_timestamp(now_value+interval '30 seconds'),
    'nextEligibleAt',private.enrichment_timestamp(now_value+interval '15 minutes'),'phase','leased');
  update app.crust_token_rate_gate set discovery_probe_token=p_probe_token,
    discovery_permit_expires_at=private.crust_discovery_timestamp(state->'expiresAt'),discovery_token_limit_rpm=token_limit
    where singleton;
  update app.provider_connections set config_json=(config_json
      -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1') ||
      pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state),updated_at=now_value where id=connection.id;
  return pg_catalog.jsonb_build_object('outcome','admitted','lease',pg_catalog.jsonb_build_object(
    'connectionId',connection.id,'probeToken',p_probe_token,'startedAt',state->'startedAt','expiresAt',state->'expiresAt',
    'tokenLimitRpm',token_limit));
end
$function$;

create or replace function private.reserve_enrichment_discovery_probe(p_probe_token uuid,p_correlation_id uuid,p_requested_at text)
returns jsonb language sql volatile security definer set search_path = '' as $function$
  select private.reserve_crust_capability_probe(p_probe_token,p_correlation_id,p_requested_at);
$function$;

create or replace function private.latch_enrichment_discovery_billing(
  p_connection_id uuid,p_correlation_id uuid,p_discovery_stage text,p_credits_used numeric
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; now_value timestamptz; receipt jsonb;
begin
  if p_connection_id is null or p_correlation_id is null or p_discovery_stage is null
    or p_discovery_stage not in ('permissions','credits') or p_credits_used is null
    or not (p_credits_used>0 and p_credits_used<=9007199254740991) then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into connection from app.provider_connections where id=p_connection_id and provider='crust'
    and scope_type='global' and scope_key='global' for update;
  if connection.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  now_value:=pg_catalog.date_trunc('milliseconds',pg_catalog.clock_timestamp());
  receipt:=pg_catalog.jsonb_build_object('schemaVersion',1,'discoveryStage',p_discovery_stage,'creditsUsed',p_credits_used,
    'observedAt',private.enrichment_timestamp(now_value),'correlationId',p_correlation_id);
  if connection.status='revoked' then
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
      values('enrichment.discovery_billed_after_revocation','provider_connection',connection.id,'system',p_correlation_id,receipt,now_value);
    return pg_catalog.jsonb_build_object('outcome','revoked');
  end if;
  if connection.config_json ? 'contactEnrichmentBillingV1' then
    return pg_catalog.jsonb_build_object('outcome','already_latched'); end if;
  update app.provider_connections set config_json=(config_json
      -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1') ||
      pg_catalog.jsonb_build_object('contactEnrichmentBillingV1',receipt),
    status=case when status='disconnected' then status else 'degraded'::app.connection_status end,
    last_error_code='provider_discovery_billed',last_health_check_at=now_value,updated_at=now_value where id=connection.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('enrichment.discovery_billed','provider_connection',connection.id,'system',p_correlation_id,receipt,now_value);
  return pg_catalog.jsonb_build_object('outcome','latched');
end
$function$;

create function private.record_crust_capability_probe(
  p_connection_id uuid,p_probe_token uuid,p_correlation_id uuid,p_observation jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; state jsonb; account_value jsonb; contact_value jsonb;
  search_value jsonb; profile_value jsonb; now_value timestamptz; observed timestamptz;
  next_eligible timestamptz; billing_result jsonb; token_gate app.crust_token_rate_gate%rowtype;
  token_limit numeric; retry_after_ms numeric; spacing_ms bigint; token_boundary timestamptz;
begin
  if p_connection_id is null or p_probe_token is null or p_correlation_id is null
    or not private.crust_capability_discovery_observation_valid(p_observation) then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  account_value:=p_observation->'accountObservation';contact_value:=p_observation->'contactObservation';
  search_value:=p_observation->'searchAdmissionProof';profile_value:=p_observation->'profileAdmissionProof';
  -- A shared settlement may discover the first aggregate cap, or a tighter
  -- cap than reserve used. Hold the token row before the connection so that
  -- no endpoint can pass the newly discovered boundary in between.
  perform private.admit_crust_token_rate(p_probe_token,'discovery',null,false);
  select * into token_gate from app.crust_token_rate_gate where singleton;
  select * into connection from app.provider_connections where id=p_connection_id and provider='crust'
    and scope_type='global' and scope_key='global' for update;
  if connection.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if account_value->'billingEvidence'<>'null'::jsonb then
    billing_result:=private.latch_enrichment_discovery_billing(p_connection_id,p_correlation_id,
      account_value#>>'{billingEvidence,discoveryStage}',(account_value#>>'{billingEvidence,creditsUsed}')::numeric);
    return pg_catalog.jsonb_build_object('outcome',case when billing_result->>'outcome'='revoked' then 'revoked' else 'billing_stopped' end);
  end if;
  if connection.status='revoked' then return pg_catalog.jsonb_build_object('outcome','revoked'); end if;
  if connection.config_json ? 'contactEnrichmentBillingV1' or connection.last_error_code='provider_discovery_billed' then
    return pg_catalog.jsonb_build_object('outcome','billing_stopped'); end if;
  state:=connection.config_json->'contactEnrichmentDiscoveryV1';
  if not private.crust_discovery_state_valid(state) then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if (state->>'probeToken')::uuid<>p_probe_token or state->'startedAt' is distinct from account_value->'observedAt' then
    return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  if state->>'phase'='settled' then
    return pg_catalog.jsonb_build_object('outcome',case when
      connection.config_json->'crustAccountObservationV1'=account_value
      and connection.config_json->'contactEnrichmentObservationV1'=contact_value
      and coalesce(connection.config_json->'sourcingSearchAdmissionV1','null'::jsonb)=search_value
      and coalesce(connection.config_json->'sourcingProfileAdmissionV1','null'::jsonb)=profile_value
      then 'recorded' else 'stale' end);
  end if;
  now_value:=pg_catalog.date_trunc('milliseconds',pg_catalog.clock_timestamp());
  observed:=private.crust_discovery_timestamp(account_value->'observedAt');
  if state->>'phase'<>'leased' or token_gate.discovery_probe_token is distinct from p_probe_token
    or token_gate.discovery_permit_expires_at<=now_value
    or private.crust_discovery_timestamp(state->'expiresAt')<=now_value or observed>now_value
    or (account_value->>'globalStatus'='connected' and private.crust_discovery_timestamp(account_value->'expiresAt')<=now_value)
  then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  retry_after_ms:=coalesce((account_value->>'retryAfterMs')::numeric,0);
  next_eligible:=greatest(private.crust_discovery_timestamp(state->'nextEligibleAt'),
    now_value+retry_after_ms*interval '1 millisecond');
  state:=state || pg_catalog.jsonb_build_object('phase','settled','nextEligibleAt',private.enrichment_timestamp(next_eligible));
  token_limit:=case when account_value->'tokenLimitRpm'<>'null'::jsonb
    then (account_value->>'tokenLimitRpm')::numeric end;
  if token_gate.discovery_token_limit_rpm is not null then
    token_limit:=case when token_limit is null then token_gate.discovery_token_limit_rpm
      else least(token_limit,token_gate.discovery_token_limit_rpm) end;
  end if;
  if token_limit is not null then
    if token_limit=0 then
      token_boundary:=now_value+interval '15 minutes';
    else
      spacing_ms:=pg_catalog.ceil(60000/token_limit)::bigint;
      token_boundary:=now_value+spacing_ms*interval '1 millisecond';
    end if;
  end if;
  update app.crust_token_rate_gate set discovery_probe_token=null,discovery_permit_expires_at=null,
    discovery_token_limit_rpm=null,next_allowed_at=greatest(next_allowed_at,coalesce(token_boundary,now_value)),
    cooldown_until=case when retry_after_ms>0 then greatest(cooldown_until,
      now_value+retry_after_ms*interval '1 millisecond') else cooldown_until end
    where singleton and discovery_probe_token=p_probe_token;
  update app.provider_connections set config_json=(config_json
      -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1') ||
      pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state,
        'crustAccountObservationV1',account_value,'contactEnrichmentObservationV1',contact_value) ||
      case when contact_value->'admissionProof'='null'::jsonb then '{}'::jsonb else
        pg_catalog.jsonb_build_object('contactEnrichmentAdmissionV1',contact_value->'admissionProof') end ||
      case when search_value='null'::jsonb then '{}'::jsonb else
        pg_catalog.jsonb_build_object('sourcingSearchAdmissionV1',search_value) end ||
      case when profile_value='null'::jsonb then '{}'::jsonb else
        pg_catalog.jsonb_build_object('sourcingProfileAdmissionV1',profile_value) end,
    status=(account_value->>'globalStatus')::app.connection_status,
    connected_at=case when account_value->>'globalStatus'='connected' then coalesce(connected_at,observed) else connected_at end,
    last_health_check_at=observed,last_error_code=account_value->>'globalErrorCode',updated_at=now_value where id=connection.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('crust.capabilities_observed','provider_connection',connection.id,'system',p_correlation_id,
      pg_catalog.jsonb_build_object('probeToken',p_probe_token,'status',account_value->'globalStatus',
        'errorCode',account_value->'globalErrorCode','observedAt',account_value->'observedAt'),now_value);
  return pg_catalog.jsonb_build_object('outcome','recorded');
end
$function$;

-- Compatibility settlement for the legacy Contact-only worker. It takes the
-- same token-before-connection prefix, finalizes only its exact staged permit,
-- and cannot retain or manufacture A's account/search/profile proof keys.
create or replace function private.record_provider_connection_probe(
  p_provider text,p_connection_id uuid,p_probe_token uuid,p_correlation_id uuid,p_observation jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; state jsonb; now_value timestamptz; observed timestamptz;
  next_eligible timestamptz; billing_result jsonb; token_gate app.crust_token_rate_gate%rowtype;
  token_limit numeric; retry_after_ms numeric; spacing_ms bigint; token_boundary timestamptz;
begin
  if p_provider is distinct from 'crust' or p_connection_id is null or p_probe_token is null or p_correlation_id is null
    or not private.crust_discovery_observation_valid(p_observation) then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  perform private.admit_crust_token_rate(p_probe_token,'discovery',null,false);
  select * into token_gate from app.crust_token_rate_gate where singleton;
  select * into connection from app.provider_connections where id=p_connection_id and provider='crust'
    and scope_type='global' and scope_key='global' for update;
  if connection.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if p_observation->'billingEvidence'<>'null'::jsonb then
    billing_result:=private.latch_enrichment_discovery_billing(p_connection_id,p_correlation_id,
      p_observation#>>'{billingEvidence,discoveryStage}',(p_observation#>>'{billingEvidence,creditsUsed}')::numeric);
    return pg_catalog.jsonb_build_object('outcome',case when billing_result->>'outcome'='revoked' then 'revoked' else 'billing_stopped' end);
  end if;
  if connection.status='revoked' then return pg_catalog.jsonb_build_object('outcome','revoked'); end if;
  if connection.config_json ? 'contactEnrichmentBillingV1' or connection.last_error_code='provider_discovery_billed' then
    return pg_catalog.jsonb_build_object('outcome','billing_stopped'); end if;
  state:=connection.config_json->'contactEnrichmentDiscoveryV1';
  if not private.crust_discovery_state_valid(state) then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if (state->>'probeToken')::uuid<>p_probe_token or state->'startedAt' is distinct from p_observation->'observedAt' then
    return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  if state->>'phase'='settled' then
    return pg_catalog.jsonb_build_object('outcome',case when connection.config_json->'contactEnrichmentObservationV1'=p_observation
      then 'recorded' else 'stale' end); end if;
  now_value:=pg_catalog.date_trunc('milliseconds',pg_catalog.clock_timestamp());
  observed:=private.crust_discovery_timestamp(p_observation->'observedAt');
  if state->>'phase'<>'leased' or token_gate.discovery_probe_token is distinct from p_probe_token
    or token_gate.discovery_permit_expires_at<=now_value
    or private.crust_discovery_timestamp(state->'expiresAt')<=now_value or observed>now_value
    or (p_observation->>'status'='connected' and private.enrichment_admission_proof(p_observation->'admissionProof',now_value) is null)
  then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  retry_after_ms:=coalesce((p_observation->>'retryAfterMs')::numeric,0);
  next_eligible:=greatest(private.crust_discovery_timestamp(state->'nextEligibleAt'),
    now_value+retry_after_ms*interval '1 millisecond');
  state:=state || pg_catalog.jsonb_build_object('phase','settled','nextEligibleAt',private.enrichment_timestamp(next_eligible));
  token_limit:=case when p_observation#>'{observedAccess,tokenLimitRpm}' is not null
      and p_observation#>'{observedAccess,tokenLimitRpm}'<>'null'::jsonb
    then (p_observation#>>'{observedAccess,tokenLimitRpm}')::numeric end;
  if token_gate.discovery_token_limit_rpm is not null then
    token_limit:=case when token_limit is null then token_gate.discovery_token_limit_rpm
      else least(token_limit,token_gate.discovery_token_limit_rpm) end;
  end if;
  if token_limit is not null then
    if token_limit=0 then token_boundary:=now_value+interval '15 minutes';
    else spacing_ms:=pg_catalog.ceil(60000/token_limit)::bigint;
      token_boundary:=now_value+spacing_ms*interval '1 millisecond'; end if;
  end if;
  update app.crust_token_rate_gate set discovery_probe_token=null,discovery_permit_expires_at=null,
    discovery_token_limit_rpm=null,next_allowed_at=greatest(next_allowed_at,coalesce(token_boundary,now_value)),
    cooldown_until=case when retry_after_ms>0 then greatest(cooldown_until,
      now_value+retry_after_ms*interval '1 millisecond') else cooldown_until end
    where singleton and discovery_probe_token=p_probe_token;
  update app.provider_connections set config_json=(config_json-'crustAccountObservationV1'
      -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1') ||
      pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state,'contactEnrichmentObservationV1',p_observation) ||
      case when p_observation->'admissionProof'='null'::jsonb then '{}'::jsonb else
        pg_catalog.jsonb_build_object('contactEnrichmentAdmissionV1',p_observation->'admissionProof') end,
    status=(p_observation->>'status')::app.connection_status,
    connected_at=case when p_observation->>'status'='connected' then coalesce(connected_at,observed) else connected_at end,
    last_health_check_at=observed,last_error_code=p_observation->>'errorCode',updated_at=now_value where id=connection.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('enrichment.discovery_observed','provider_connection',connection.id,'system',p_correlation_id,
      pg_catalog.jsonb_build_object('probeToken',p_probe_token,'status',p_observation->'status','errorCode',p_observation->'errorCode',
        'observedAt',p_observation->'observedAt'),now_value);
  return pg_catalog.jsonb_build_object('outcome','recorded');
end
$function$;

-- The canonical connection columns are account-global. B's legacy read must
-- project the Contact-specific observation so an entitled account with a
-- denied Contact endpoint never appears connected to Contact enrichment.
create or replace function private.load_enrichment_connection_summary(p_actor_member_id uuid,p_actor_auth_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; observation jsonb; credits jsonb;
  observation_valid boolean; health_status text; health_error text; health_checked timestamptz;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active')
    then return null; end if;
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global';
  observation:=connection.config_json->'contactEnrichmentObservationV1';
  observation_valid:=private.crust_discovery_observation_valid(observation);
  credits:=case when observation_valid then
    pg_catalog.jsonb_build_object('outcome','available','remaining',observation->'creditsRemaining')
    else pg_catalog.jsonb_build_object('outcome','unavailable') end;
  if connection.id is null then
    health_status:='pending';health_error:=null;health_checked:=null;
  elsif connection.status='revoked' then
    health_status:='disconnected';health_error:=connection.last_error_code;health_checked:=connection.last_health_check_at;
  elsif connection.config_json ? 'contactEnrichmentBillingV1' or connection.last_error_code='provider_discovery_billed' then
    health_status:=case when connection.status='disconnected' then 'disconnected' else 'degraded' end;
    health_error:='provider_discovery_billed';health_checked:=connection.last_health_check_at;
  elsif connection.last_error_code in ('provider_not_configured','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled') then
    health_status:=case when connection.last_error_code in ('provider_not_configured','provider_authentication_failed')
      then 'disconnected' else 'degraded' end;
    health_error:=connection.last_error_code;health_checked:=connection.last_health_check_at;
  elsif observation_valid
    and ((connection.status::text is not distinct from observation->>'status'
        and connection.last_error_code is not distinct from observation->>'errorCode')
      or (connection.status='connected' and connection.last_error_code is null
        and observation->>'status'='degraded' and observation->>'errorCode'='provider_not_entitled')) then
    health_status:=observation->>'status';health_error:=observation->>'errorCode';
    health_checked:=private.crust_discovery_timestamp(observation->'observedAt');
  else
    health_status:=connection.status::text;health_error:=connection.last_error_code;health_checked:=connection.last_health_check_at;
  end if;
  return pg_catalog.jsonb_build_object('health',pg_catalog.jsonb_build_object('provider','crust',
    'status',health_status,'lastHealthCheckAt',private.enrichment_timestamp(health_checked),'lastErrorCode',health_error),
    'credits',credits,'figures',private.enrichment_vendor_figures());
end
$function$;

create function private.load_crust_capability_summary(p_actor_member_id uuid,p_actor_auth_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; observation jsonb; now_value timestamptz:=pg_catalog.clock_timestamp();
  endpoint_value jsonb; search_proof jsonb; profile_proof jsonb; contact_observation jsonb; contact_proof jsonb;
  global_status text; capability_status text; search_status text; profile_status text; contact_status text;
  observation_valid boolean; search_denied boolean; contact_denied boolean;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active')
    then return null; end if;
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global';
  observation:=connection.config_json->'crustAccountObservationV1';
  observation_valid:=private.crust_account_observation_valid(observation);
  if connection.id is null then global_status:='not_configured';
  elsif connection.status='revoked' or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.last_error_code='provider_discovery_billed' then global_status:='unavailable';
  elsif not observation_valid or connection.status::text is distinct from observation->>'globalStatus'
    or connection.last_error_code is distinct from observation->>'globalErrorCode' then global_status:='unavailable';
  elsif observation->>'globalErrorCode'='provider_not_configured' then global_status:='not_configured';
  elsif private.crust_discovery_timestamp(observation->'expiresAt')<=now_value then global_status:='stale';
  elsif observation->>'globalStatus'='connected' then global_status:='available';
  else global_status:='unavailable'; end if;
  if global_status='available' then
    endpoint_value:=observation#>'{endpoints,search}';
    search_denied:=endpoint_value->>'access'='denied' or exists(
      select 1 from pg_catalog.jsonb_array_elements(endpoint_value->'fields') evidence(value)
      where evidence.value->>'field'=any(array[
        'crustdata_person_id','basic_profile.name','basic_profile.headline','basic_profile.current_title',
        'basic_profile.location','professional_network.profile_picture_permalink',
        'social_handles.professional_network_identifier.profile_url','experience.employment_details.current',
        'experience.employment_details.past','education.schools'])
        and evidence.value->>'availability'='disabled');
    search_proof:=private.sourcing_search_admission_proof(
      connection.config_json->'sourcingSearchAdmissionV1',now_value);
    if search_denied then search_status:='denied';
    elsif endpoint_value->>'access'<>'granted' or exists(
      select 1 from pg_catalog.unnest(array[
        'crustdata_person_id','basic_profile.name','basic_profile.headline','basic_profile.current_title',
        'basic_profile.location','professional_network.profile_picture_permalink',
        'social_handles.professional_network_identifier.profile_url','experience.employment_details.current',
        'experience.employment_details.past','education.schools']) required(field)
      where not exists(select 1 from pg_catalog.jsonb_array_elements(endpoint_value->'fields') evidence(value)
        where evidence.value->>'field'=required.field and evidence.value->>'availability'='enabled'))
      or search_proof is null
      or connection.config_json#>'{sourcingSearchAdmissionV1,observedAt}' is distinct from observation->'observedAt'
      or connection.config_json#>'{sourcingSearchAdmissionV1,expiresAt}' is distinct from observation->'expiresAt'
      or connection.config_json#>'{sourcingSearchAdmissionV1,creditsRemaining}' is distinct from observation->'creditsRemaining'
      or connection.config_json#>'{sourcingSearchAdmissionV1,effectiveRateLimitRpm}' is distinct from endpoint_value->'effectiveRateLimitRpm'
      or connection.config_json#>'{sourcingSearchAdmissionV1,tokenLimitRpm}' is distinct from observation->'tokenLimitRpm'
    then search_status:='unavailable';else search_status:='available';end if;

    endpoint_value:=observation#>'{endpoints,profileEnrich}';
    profile_proof:=private.sourcing_profile_admission_proof(
      connection.config_json->'sourcingProfileAdmissionV1',now_value);
    if endpoint_value->>'access'='denied' then profile_status:='denied';
    elsif endpoint_value->>'access'<>'granted' or profile_proof is null
      or connection.config_json#>'{sourcingProfileAdmissionV1,observedAt}' is distinct from observation->'observedAt'
      or connection.config_json#>'{sourcingProfileAdmissionV1,expiresAt}' is distinct from observation->'expiresAt'
      or connection.config_json#>'{sourcingProfileAdmissionV1,creditsRemaining}' is distinct from observation->'creditsRemaining'
      or connection.config_json#>'{sourcingProfileAdmissionV1,effectiveRateLimitRpm}' is distinct from endpoint_value->'effectiveRateLimitRpm'
      or connection.config_json#>'{sourcingProfileAdmissionV1,tokenLimitRpm}' is distinct from observation->'tokenLimitRpm'
      or connection.config_json#>'{sourcingProfileAdmissionV1,fields}' is distinct from endpoint_value->'fields'
    then profile_status:='unavailable';else profile_status:='available';end if;

    endpoint_value:=observation#>'{endpoints,contactEnrichment}';
    contact_denied:=endpoint_value->>'access'='denied' or exists(
      select 1 from pg_catalog.jsonb_array_elements(endpoint_value->'fields') evidence(value)
      where evidence.value->>'field'=any(array['contact.personal_emails.email','contact.personal_emails.status'])
        and evidence.value->>'availability'='disabled');
    contact_observation:=connection.config_json->'contactEnrichmentObservationV1';
    contact_proof:=private.enrichment_admission_proof(
      connection.config_json->'contactEnrichmentAdmissionV1',now_value);
    if contact_denied then contact_status:='denied';
    elsif endpoint_value->>'access'<>'granted' or endpoint_value->'effectiveRateLimitRpm'='null'::jsonb
      or (endpoint_value->>'effectiveRateLimitRpm')::numeric<=0 or exists(
      select 1 from pg_catalog.unnest(array['contact.personal_emails.email','contact.personal_emails.status']) required(field)
      where not exists(select 1 from pg_catalog.jsonb_array_elements(endpoint_value->'fields') evidence(value)
        where evidence.value->>'field'=required.field and evidence.value->>'availability'='enabled'))
      or not private.crust_discovery_observation_valid(contact_observation)
      or contact_observation->>'status'<>'connected' or contact_proof is null
      or contact_observation->'admissionProof' is distinct from connection.config_json->'contactEnrichmentAdmissionV1'
      or contact_observation->'observedAt' is distinct from observation->'observedAt'
      or connection.config_json#>'{contactEnrichmentAdmissionV1,expiresAt}' is distinct from observation->'expiresAt'
      or connection.config_json#>'{contactEnrichmentAdmissionV1,creditsRemaining}' is distinct from observation->'creditsRemaining'
      or connection.config_json#>'{contactEnrichmentAdmissionV1,effectiveRateLimitRpm}' is distinct from endpoint_value->'effectiveRateLimitRpm'
      or connection.config_json#>'{contactEnrichmentAdmissionV1,tokenLimitRpm}' is distinct from observation->'tokenLimitRpm'
    then contact_status:='unavailable';else contact_status:='available';end if;
  else
    capability_status:=global_status;
    search_status:=capability_status;profile_status:=capability_status;contact_status:=capability_status;
  end if;
  return pg_catalog.jsonb_build_object('provider','crust','global',pg_catalog.jsonb_build_object(
      'status',global_status,'observedAt',case when observation_valid then observation->'observedAt' else 'null'::jsonb end,
      'creditsRemaining',case when observation_valid then observation->'creditsRemaining' else 'null'::jsonb end,
      'tokenLimitRpm',case when observation_valid then observation->'tokenLimitRpm' else 'null'::jsonb end),
    'capabilities',pg_catalog.jsonb_build_object(
      'search',pg_catalog.jsonb_build_object('status',search_status,'effectiveRateLimitRpm',
        case when observation_valid then observation#>'{endpoints,search,effectiveRateLimitRpm}' else 'null'::jsonb end),
      'profileEnrich',pg_catalog.jsonb_build_object('status',profile_status,'effectiveRateLimitRpm',
        case when observation_valid then observation#>'{endpoints,profileEnrich,effectiveRateLimitRpm}' else 'null'::jsonb end),
      'contactEnrichment',pg_catalog.jsonb_build_object('status',contact_status,'effectiveRateLimitRpm',
        case when observation_valid then observation#>'{endpoints,contactEnrichment,effectiveRateLimitRpm}' else 'null'::jsonb end)));
end
$function$;

-- B's physical gate is always followed by the aggregate Crust token row and
create or replace function private.claim_enrichment_attempt(p_work_item_id uuid,p_expected_generation bigint,p_expected_delivery_ordinal bigint,p_expected_claim_token uuid,p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  work app.enrichment_work_items%rowtype; member app.campaign_memberships%rowtype; batch app.campaign_publication_batches%rowtype;
  policy app.enrichment_policy%rowtype; gate app.enrichment_call_gate%rowtype; connection app.provider_connections%rowtype;
  person_contact app.contact_methods%rowtype; prior_attempt app.enrichment_attempts%rowtype;
  intent jsonb; suppression_id uuid; role_id_value uuid; company_id_value uuid; profile_url text;
  now_value timestamptz:=pg_catalog.clock_timestamp(); wait_at timestamptz; wait_code text; halt_code text;
  attempt_id uuid; token uuid; permit_id_value uuid; attempt_number_value integer; effect record; admission_count integer; budget_at timestamptz;
  proof jsonb; contact_observation jsonb; contact_error text; effective_spacing integer; token_result jsonb;
begin
  if p_work_item_id is null or p_expected_generation is null or p_expected_generation not between 0 and 9007199254740991 or p_expected_delivery_ordinal is null or p_expected_delivery_ordinal not between 0 and 9007199254740991 or p_correlation_id is null then
    raise exception using errcode='22023',message='Invalid enrichment claim.'; end if;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  work:=private.lock_enrichment_work(p_work_item_id);
  if work.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  now_value:=pg_catalog.clock_timestamp();
  select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
  intent:=private.load_enrichment_intent(batch.id,work.request_outbox_id);
  if intent->>'outcome'<>'available' or batch.enrichment_generation<>p_expected_generation or work.generation<>p_expected_generation
    or work.delivery_ordinal<>p_expected_delivery_ordinal or work.claim_token is distinct from p_expected_claim_token then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  if work.state='processing' then
    return pg_catalog.jsonb_build_object('outcome','reconciliation_required','workItemId',work.id,'fence',
      pg_catalog.jsonb_build_object('attemptId',work.current_attempt_id,'expectedGeneration',work.generation,'claimToken',work.claim_token));
  end if;
  if work.state not in ('queued','waiting') then return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work)); end if;
  select * into member from app.campaign_memberships where id=work.campaign_membership_id;
  select campaign.role_id,campaign.company_id into role_id_value,company_id_value from app.campaigns as campaign where campaign.id=batch.campaign_id;
  if batch.enrichment_halt_code is not null then halt_code:=batch.enrichment_halt_code;
  elsif not exists(select 1 from app.roles as role join app.companies as company on company.id=role.company_id
    join app.campaigns as campaign on campaign.role_id=role.id where role.id=role_id_value and role.status<>'archived' and company.status='active' and campaign.status<>'archived') then halt_code:='role_inactive'; end if;
  if halt_code is not null then
    update app.campaign_publication_batches set enrichment_halt_code=halt_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
    update app.enrichment_work_items set state='held',reason_code=halt_code,next_eligible_at=null,updated_at=now_value
      where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
    select * into work from app.enrichment_work_items where id=p_work_item_id;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  update app.enrichment_work_items set last_claimed_delivery_ordinal=delivery_ordinal,last_claimed_at=pg_catalog.clock_timestamp(),
    recovery_count=0 where id=work.id;
  -- Every earlier still-pending publication is a barrier, even before its parent
  -- registered work. A held/failed earlier batch cannot be overtaken.
  if exists(select 1 from app.campaign_memberships as earlier_member
    join app.campaign_publication_batches as earlier_batch on earlier_batch.id=earlier_member.publication_batch_id
    where earlier_batch.campaign_id=batch.campaign_id and earlier_member.status='pending_enrichment'
      and (earlier_batch.confirmed_at,earlier_batch.id,earlier_member.published_at,earlier_member.id)<(batch.confirmed_at,batch.id,member.published_at,member.id)) then
    wait_code:='publication_order'; wait_at:=now_value+interval '1 minute';
  end if;
  suppression_id:=private.find_person_suppression(company_id_value,work.person_id);
  if member.status='blocked' or suppression_id is not null then
    if suppression_id is not null then
      update app.campaign_memberships set status='blocked',blocked_reason='suppressed',selected_contact_method_id=null where id=member.id;
      insert into app.contact_safety_checks(company_id,person_id,candidacy_id,role_id,phase,matched_suppression_id,outcome,checked_identifier_hashes_json,checked_at,correlation_id)
        values(company_id_value,work.person_id,member.candidacy_id,role_id_value,'publish',suppression_id,'blocked','[]',now_value,p_correlation_id);
    end if;
    update app.enrichment_work_items set state='blocked',reason_code='suppressed',next_eligible_at=null,updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  if member.status<>'pending_enrichment' then
    if member.selected_contact_method_id is not null then
      update app.enrichment_work_items set state='completed',reason_code=null,next_eligible_at=null,resolved_contact_method_id=member.selected_contact_method_id,updated_at=now_value where id=work.id returning * into work;
    else update app.enrichment_work_items set state='miss',reason_code='not_found',next_eligible_at=null,updated_at=now_value where id=work.id returning * into work; end if;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  select contact.* into person_contact from app.contact_methods as contact where contact.person_id=work.person_id and contact.kind='email'
    and contact.classification='personal' and contact.verification_status='verified' and contact.invalidated_at is null
    and contact.verified_at>=now_value-pg_catalog.make_interval(days=>policy.reuse_freshness_days)
    order by contact.verified_at desc,contact.id limit 1;
  if person_contact.id is not null then
    update app.campaign_memberships set status='email_eligible',selected_contact_method_id=person_contact.id,enrichment_completed_at=now_value where id=member.id;
    update app.enrichment_work_items set state='completed',reason_code=null,next_eligible_at=null,resolved_contact_method_id=person_contact.id,updated_at=now_value where id=work.id returning * into work;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
      values('enrichment.contact_reused','campaign_membership',member.id,'system',p_correlation_id,
        pg_catalog.jsonb_build_object('contactMethodId',person_contact.id,'workItemId',work.id),now_value);
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  select 'https://' || private.normalize_linkedin_url(identifier.raw_value) into profile_url from app.person_identifiers as identifier
    where identifier.person_id=work.person_id and identifier.kind='linkedin_url' and private.normalize_linkedin_url(identifier.raw_value) is not null
    order by identifier.is_primary desc,identifier.first_seen_at,identifier.id limit 1;
  if profile_url is null then
    update app.enrichment_work_items set state='failed',reason_code='missing_identifier',next_eligible_at=null,recovery_at=null,updated_at=now_value where id=work.id returning * into work;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
      values('enrichment.work_failed','enrichment_work_item',work.id,'system',p_correlation_id,
        pg_catalog.jsonb_build_object('membershipId',work.campaign_membership_id,'generation',work.generation,'outcome','failed','reasonCode','missing_identifier'),now_value);
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  -- The shared gate precedes the global connection row. M5 owns only that row
  -- and must never acquire the gate behind it. Hold the connection through
  -- admission so billing/revocation cannot commit between proof and attempt.
  perform private.release_enrichment_permit(null,null,null);
  select * into gate from app.enrichment_call_gate where singleton for update;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  perform private.admit_crust_token_rate(pg_catalog.gen_random_uuid(),'contact',null,false);
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value:=pg_catalog.clock_timestamp();
  contact_observation:=connection.config_json->'contactEnrichmentObservationV1';
  contact_error:=case when private.crust_discovery_observation_valid(contact_observation)
    then contact_observation->>'errorCode' end;
  proof:=private.enrichment_admission_proof(connection.config_json->'contactEnrichmentAdmissionV1',now_value);
  if connection.id is null or connection.status not in ('connected','degraded')
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.last_error_code in ('provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed')
    or contact_error in ('provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed')
    or proof->'creditsRemaining'='0'::jsonb then
    halt_code:=case when connection.config_json ? 'contactEnrichmentBillingV1' then 'provider_discovery_billed'
      when proof->'creditsRemaining'='0'::jsonb then 'provider_credits_exhausted'
      when contact_error in ('provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed') then contact_error
      when connection.last_error_code in ('provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed') then connection.last_error_code else 'provider_not_configured' end;
    update app.campaign_publication_batches set enrichment_halt_code=halt_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
    update app.enrichment_work_items set state='held',reason_code=halt_code,next_eligible_at=null,updated_at=now_value
      where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
    select * into work from app.enrichment_work_items where id=p_work_item_id;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  if not private.crust_discovery_observation_valid(contact_observation)
    or contact_observation->>'status'<>'connected' or proof is null
    or contact_observation->'admissionProof' is distinct from connection.config_json->'contactEnrichmentAdmissionV1' then
    update app.enrichment_work_items set state='waiting',reason_code='provider_unavailable',next_eligible_at=now_value+interval '1 minute',
      recovery_at=now_value+interval '1 minute',updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  if (proof->>'rateLimitRpm')::numeric=0 then
    wait_code:='provider_cooldown';wait_at:=now_value+interval '15 minutes';effective_spacing:=policy.call_spacing_seconds;
  else effective_spacing:=greatest(policy.call_spacing_seconds,(59+(proof->>'rateLimitRpm')::integer)/(proof->>'rateLimitRpm')::integer);end if;
  select pg_catalog.count(*)::integer,min(call_admitted_at)+pg_catalog.make_interval(hours=>policy.retry_budget_hours) into admission_count,budget_at
    from app.enrichment_attempts where campaign_membership_id=member.id and call_admitted_at>now_value-pg_catalog.make_interval(hours=>policy.retry_budget_hours);
  if admission_count>=policy.retry_budget_attempts then wait_code:='retry_budget';wait_at:=greatest(wait_at,budget_at);end if;
  select * into prior_attempt from app.enrichment_attempts where person_id=work.person_id order by call_admitted_at desc nulls last,id desc limit 1;
  if prior_attempt.status in ('pending','processing') then wait_code:='person_in_flight';wait_at:=greatest(wait_at,now_value+interval '1 second',prior_attempt.call_admitted_at+pg_catalog.make_interval(mins=>policy.attempt_lease_minutes));
  elsif prior_attempt.call_admitted_at+pg_catalog.make_interval(secs=>policy.person_call_spacing_seconds)>now_value then
    wait_code:=coalesce(wait_code,'person_spacing');wait_at:=greatest(wait_at,prior_attempt.call_admitted_at+pg_catalog.make_interval(secs=>policy.person_call_spacing_seconds)); end if;
  if work.next_eligible_at>now_value then wait_code:=coalesce(wait_code,work.reason_code);wait_at:=greatest(wait_at,work.next_eligible_at);end if;
  if gate.cooldown_until>now_value then wait_code:=coalesce(wait_code,'provider_cooldown');wait_at:=greatest(wait_at,gate.cooldown_until);end if;
  if gate.permit_id is not null or greatest(gate.next_allowed_at,gate.last_released_at+pg_catalog.make_interval(secs=>effective_spacing))>now_value then
    wait_code:=coalesce(wait_code,'call_gate');wait_at:=greatest(wait_at,gate.next_allowed_at,gate.last_released_at+pg_catalog.make_interval(secs=>effective_spacing),gate.expires_at+pg_catalog.make_interval(secs=>effective_spacing));end if;
  if wait_code is not null then
    update app.enrichment_work_items set state='waiting',reason_code=wait_code,next_eligible_at=wait_at,recovery_at=wait_at,updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  select coalesce(max(attempt_number),0)+1 into attempt_number_value from app.enrichment_attempts where campaign_membership_id=member.id and provider='crust';
  -- Any preceding database read can consume the proof's remaining lifetime.
  -- Sample after all preflight reads and refuse expiry before writing a permit,
  -- attempt or provider effect. The held connection prevents concurrent changes.
  now_value:=pg_catalog.clock_timestamp();
  if private.enrichment_admission_proof(connection.config_json->'contactEnrichmentAdmissionV1',now_value) is null then
    update app.enrichment_work_items set state='waiting',reason_code='provider_unavailable',next_eligible_at=now_value+interval '1 minute',
      recovery_at=now_value+interval '1 minute',updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  attempt_id:=pg_catalog.gen_random_uuid();token:=pg_catalog.gen_random_uuid();permit_id_value:=pg_catalog.gen_random_uuid();
  token_result:=private.admit_crust_token_rate(attempt_id,'contact',
    case when connection.config_json#>'{contactEnrichmentAdmissionV1,tokenLimitRpm}'<>'null'::jsonb
      then (connection.config_json#>>'{contactEnrichmentAdmissionV1,tokenLimitRpm}')::numeric end,true);
  if token_result->>'outcome'='waiting' then
    wait_at:=private.crust_discovery_timestamp(token_result->'nextEligibleAt');
    update app.enrichment_work_items set state='waiting',reason_code='provider_cooldown',
      next_eligible_at=wait_at,recovery_at=wait_at,updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  elsif token_result->>'outcome'<>'admitted' then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  update app.enrichment_call_gate set permit_id=permit_id_value,work_item_id=work.id,claim_token=token,
    acquired_at=now_value,expires_at=now_value+pg_catalog.make_interval(secs=>policy.call_permit_seconds) where singleton;
  insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,attempt_number,status,
    requested_at,idempotency_key,work_item_id,work_generation,claim_token,call_admitted_at,call_permit_id)
    values(attempt_id,member.id,member.candidacy_id,work.person_id,connection.id,'crust',attempt_number_value,'processing',now_value,
      'v1|enrich_personal_email|'||attempt_id::text,work.id,work.generation,token,now_value,permit_id_value);
  select * into effect from private.claim_provider_effect('provider_effect:crust','v1|enrich_personal_email|'||attempt_id::text,'v1|enrich_personal_email|'||attempt_id::text,120);
  if effect.outcome<>'claimed' then raise exception using errcode='55000',message='Enrichment effect admission unavailable.';end if;
  update app.enrichment_work_items set state='processing',reason_code=null,next_eligible_at=null,current_attempt_id=attempt_id,claim_token=token,
    lease_expires_at=now_value+pg_catalog.make_interval(mins=>policy.attempt_lease_minutes),
    recovery_at=now_value+pg_catalog.make_interval(mins=>policy.attempt_lease_minutes),updated_at=now_value where id=work.id;
  return pg_catalog.jsonb_build_object('outcome','admitted','workItemId',work.id,'profileUrl',profile_url,
    'fence',pg_catalog.jsonb_build_object('attemptId',attempt_id,'expectedGeneration',work.generation,'claimToken',token),
    'permit',pg_catalog.jsonb_build_object('permitId',permit_id_value,'acquiredAt',private.enrichment_timestamp(now_value),
      'expiresAt',private.enrichment_timestamp(now_value+pg_catalog.make_interval(secs=>policy.call_permit_seconds))));
end
$function$;

create or replace function private.settle_enrichment_attempt(p_attempt_id uuid,p_expected_generation bigint,p_claim_token uuid,p_result jsonb,p_correlation_id uuid,p_accepted boolean)
returns jsonb language plpgsql volatile set search_path = '' as $function$
declare
  attempt app.enrichment_attempts%rowtype; work app.enrichment_work_items%rowtype; member app.campaign_memberships%rowtype;
  batch app.campaign_publication_batches%rowtype; policy app.enrichment_policy%rowtype; effect app.idempotency_records%rowtype;
  contact app.contact_methods%rowtype; item jsonb; normalized text; observed text; mapped app.contact_verification;
  selected_id uuid; disposition text; status_value text; identity_value text; failure_code text; hold_code text;
  now_value timestamptz:=pg_catalog.clock_timestamp(); retry_at timestamptz; metadata jsonb;
  credit_value numeric; price_value bigint; currency_value text; retry_ms bigint; company_id_value uuid;
  effect_ok boolean; admitted_count integer; first_admission timestamptz; working_accepted boolean:=p_accepted;
begin
  if p_attempt_id is null or p_claim_token is null or p_correlation_id is null or p_expected_generation is null
    or p_expected_generation not between 0 and 9007199254740991 or private.enrichment_result_valid(p_result,p_accepted) is distinct from true
  then raise exception using errcode='22023',message='Invalid enrichment settlement.';end if;
  select * into attempt from app.enrichment_attempts where id=p_attempt_id;
  if attempt.id is null or attempt.work_item_id is null then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  work:=private.lock_enrichment_work(attempt.work_item_id);
  if work.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
  if attempt.work_generation<>p_expected_generation or attempt.claim_token<>p_claim_token or batch.enrichment_generation<>p_expected_generation
    or work.generation<>p_expected_generation or work.current_attempt_id<>p_attempt_id
  then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  if attempt.status not in ('pending','processing') then return pg_catalog.jsonb_build_object('outcome','replayed');end if;
  if work.state<>'processing' or work.claim_token is distinct from p_claim_token then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  select * into member from app.campaign_memberships where id=work.campaign_membership_id;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  select company_id into company_id_value from app.campaigns where id=batch.campaign_id;
  perform 1 from app.enrichment_call_gate where singleton for update;
  perform private.admit_crust_token_rate(pg_catalog.gen_random_uuid(),'contact',null,false);
  perform 1 from app.provider_connections where id=attempt.provider_connection_id and provider='crust' for update;
  select * into attempt from app.enrichment_attempts where id=p_attempt_id for update;
  select * into effect from app.idempotency_records where scope='provider_effect:crust' and idempotency_key=attempt.idempotency_key for update;
  effect_ok:=effect.id is not null and effect.status='processing' and effect.request_hash=attempt.idempotency_key;
  metadata:=p_result->'metadata';credit_value:=(metadata->>'creditsUsed')::numeric;retry_ms:=(metadata->>'retryAfterMs')::bigint;
  -- A proven price is kept separately; unknown credits or price never become zero currency.
  if credit_value is not null and policy.credit_price_minor is not null
    and credit_value*policy.credit_price_minor<=9007199254740991 then
    price_value:=pg_catalog.round(credit_value*policy.credit_price_minor)::bigint;currency_value:=policy.currency;end if;
  if not effect_ok then working_accepted:=false;failure_code:='ambiguous';
  elsif not p_accepted then failure_code:=case when p_result->>'outcome'='ambiguous' then 'ambiguous' else p_result->>'errorCode' end;end if;
  if working_accepted then
    identity_value:=p_result#>>'{value,identityMatch}';
    for item in select value from pg_catalog.jsonb_array_elements(p_result#>'{value,personalObservations}') loop
      normalized:=private.normalize_email(item->>'emailAddress');observed:=item->>'providerStatus';
      mapped:=(item->>'verification')::app.contact_verification;
      select * into contact from app.contact_methods where person_id=work.person_id and normalized_value=normalized::extensions.citext;
      if contact.id is null then
        insert into app.contact_methods(person_id,kind,classification,value,normalized_value,verification_status,verified_at,
          verification_provider_connection_id,source_provider_connection_id,first_seen_at,last_seen_at,invalidated_at,invalid_reason)
          values(work.person_id,'email','personal',item->>'emailAddress',normalized,mapped,
            case when mapped='verified' then now_value end,attempt.provider_connection_id,attempt.provider_connection_id,now_value,now_value,
            case when mapped='invalid' then now_value end,case when mapped='invalid' then 'provider_invalid' end) returning * into contact;
      elsif contact.invalidated_at is null and contact.verification_status<>'invalid' and observed<>'invalid'
        and not(contact.verification_status='verified' and observed<>'deliverable' and exists(select 1 from app.campaign_memberships where selected_contact_method_id=contact.id)) then
        update app.contact_methods set classification='personal',value=item->>'emailAddress',verification_status=mapped,
          verified_at=case when mapped='verified' then now_value end,verification_provider_connection_id=attempt.provider_connection_id,
          last_seen_at=greatest(last_seen_at,now_value) where id=contact.id returning * into contact;
      end if;
      if status_value is null then status_value:=observed;end if;
    end loop;
    for item in select value from pg_catalog.jsonb_array_elements(p_result#>'{value,personalObservations}') loop
      if item->>'providerStatus'='deliverable' then
        select id into selected_id from app.contact_methods where person_id=work.person_id
          and normalized_value=private.normalize_email(item->>'emailAddress')::extensions.citext
          and classification='personal' and verification_status='verified' and invalidated_at is null;
        if selected_id is not null then status_value:='deliverable';exit;end if;
      end if;
    end loop;
    disposition:=case when identity_value<>'matched' then 'not_found' when selected_id is not null then 'verified_personal'
      when pg_catalog.jsonb_array_length(p_result#>'{value,personalObservations}')>0 then
        case when not exists(select 1 from pg_catalog.jsonb_array_elements(p_result#>'{value,personalObservations}') as o(value) where value->>'providerStatus'<>'invalid') then 'invalid' else 'unverified' end
      when (p_result#>>'{value,discardedBusinessCount}')::integer>0 then 'work_only' else 'not_found' end;
    update app.enrichment_attempts set status='succeeded',outcome=disposition,contact_method_id=selected_id,completed_at=now_value,
      provider_credits_used=credit_value,provider_request_id=metadata->>'requestId',provider_status=status_value,identity_match=identity_value,
      provider_dispatched=true,provider_cost_minor=price_value,currency=currency_value where id=attempt.id;
    perform private.complete_provider_effect('provider_effect:crust',attempt.idempotency_key,attempt.id::text,'enrichment_attempt');
    if member.status='blocked' or private.find_person_suppression(company_id_value,work.person_id) is not null then
      if member.status<>'blocked' then
        update app.campaign_memberships set status='blocked',blocked_reason='suppressed',selected_contact_method_id=null where id=member.id;
        insert into app.contact_safety_checks(company_id,person_id,candidacy_id,role_id,phase,matched_suppression_id,outcome,checked_identifier_hashes_json,checked_at,correlation_id)
          values(company_id_value,work.person_id,member.candidacy_id,member.role_id,'publish',private.find_person_suppression(company_id_value,work.person_id),'blocked','[]',now_value,p_correlation_id);
      end if;
      update app.enrichment_work_items set state='blocked',reason_code='suppressed',claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif batch.enrichment_halt_code is not null or not exists(select 1 from app.campaigns as campaign
      join app.roles as role on role.id=campaign.role_id join app.companies as company on company.id=role.company_id
      where campaign.id=batch.campaign_id and campaign.status<>'archived' and role.status<>'archived' and company.status='active') then
      hold_code:=coalesce(batch.enrichment_halt_code,'role_inactive');
      update app.campaign_publication_batches set enrichment_halt_code=hold_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
      update app.enrichment_work_items set state='held',reason_code=hold_code,next_eligible_at=null,updated_at=now_value
        where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
      update app.enrichment_work_items set state='held',reason_code=hold_code,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif selected_id is not null then
      update app.campaign_memberships set status='email_eligible',selected_contact_method_id=selected_id,enrichment_completed_at=now_value where id=member.id and status='pending_enrichment';
      update app.enrichment_work_items set state='completed',reason_code=null,resolved_contact_method_id=selected_id,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    else
      update app.campaign_memberships set status='linkedin_only',selected_contact_method_id=null,linkedin_only_at=now_value,enrichment_completed_at=now_value where id=member.id and status='pending_enrichment';
      update app.enrichment_work_items set state='miss',reason_code=disposition,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    end if;
  else
    update app.enrichment_attempts set status='failed',outcome='error',error_code=failure_code,completed_at=now_value,
      provider_credits_used=credit_value,provider_request_id=metadata->>'requestId',provider_dispatched=(p_result->>'dispatched')::boolean,
      provider_cost_minor=price_value,currency=currency_value where id=attempt.id;
    if effect_ok then
      if failure_code='ambiguous' then perform private.mark_provider_effect_ambiguous('provider_effect:crust',attempt.idempotency_key,'ambiguous');
      else perform private.fail_provider_effect('provider_effect:crust',attempt.idempotency_key,failure_code);end if;
    end if;
    if failure_code in ('provider_not_configured','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled') then hold_code:=failure_code;
    elsif batch.enrichment_halt_code is not null then hold_code:=batch.enrichment_halt_code;
    elsif not exists(select 1 from app.campaigns as campaign join app.roles as role on role.id=campaign.role_id
      join app.companies as company on company.id=role.company_id where campaign.id=batch.campaign_id
      and campaign.status<>'archived' and role.status<>'archived' and company.status='active') then hold_code:='role_inactive';end if;
    if hold_code is not null then
      update app.campaign_publication_batches set enrichment_halt_code=hold_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
      update app.enrichment_work_items set state='held',reason_code=hold_code,next_eligible_at=null,updated_at=now_value
        where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
    end if;
    select pg_catalog.count(*)::integer,min(call_admitted_at) into admitted_count,first_admission from app.enrichment_attempts
      where campaign_membership_id=member.id and call_admitted_at>now_value-pg_catalog.make_interval(hours=>policy.retry_budget_hours);
    if hold_code is not null then
      update app.enrichment_work_items set state='held',reason_code=hold_code,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif member.status='blocked' then
      update app.enrichment_work_items set state='blocked',reason_code='suppressed',claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif failure_code='ambiguous' and work.ambiguity_replacements_used=1 then
      update app.enrichment_work_items set state='failed',reason_code='ambiguous',claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif admitted_count>=policy.retry_budget_attempts then
      update app.enrichment_work_items set state='failed',reason_code='retries_exhausted',claim_token=null,lease_expires_at=null,
        next_eligible_at=first_admission+pg_catalog.make_interval(hours=>policy.retry_budget_hours),updated_at=now_value where id=work.id;
    elsif failure_code in ('ambiguous','provider_rate_limited','provider_unavailable') then
      retry_at:=greatest(now_value+pg_catalog.make_interval(secs=>policy.person_call_spacing_seconds),now_value+coalesce(retry_ms,0)*interval '1 millisecond');
      update app.enrichment_work_items set state='waiting',reason_code=case when failure_code='ambiguous' then 'provider_unavailable' else failure_code end,
        ambiguity_replacements_used=case when failure_code='ambiguous' then 1 else ambiguity_replacements_used end,
        claim_token=null,lease_expires_at=null,next_eligible_at=retry_at,updated_at=now_value where id=work.id;
    else
      update app.enrichment_work_items set state='failed',reason_code=failure_code,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    end if;
  end if;
  -- The gate lock was acquired before attempts/effects; this helper reacquires
  -- only that same row and changes no earlier-ranked ancestor.
  perform private.release_enrichment_permit(work.id,p_claim_token,retry_ms);
  update app.enrichment_work_items set recovery_at=case when state='waiting' then next_eligible_at else null end where id=work.id;
  select * into work from app.enrichment_work_items as current_work where current_work.id=work.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values(case when working_accepted then 'enrichment.attempt_completed' else 'enrichment.attempt_failed' end,
      'enrichment_attempt',attempt.id,'system',p_correlation_id,
      pg_catalog.jsonb_build_object('workItemId',work.id,'membershipId',work.campaign_membership_id,'generation',work.generation,
        'attemptNumber',attempt.attempt_number,'outcome',case when working_accepted then disposition else 'error' end,
        'reasonCode',failure_code,'workState',work.state,
        'unrecognizedStatusCount',case when p_accepted then (p_result#>>'{value,unrecognizedStatusCount}')::integer end),now_value);
  return pg_catalog.jsonb_build_object('outcome','settled','workState',private.enrichment_work_state(work));
end
$function$;


-- B's physical gate is always followed by the aggregate Crust token row and
-- the connection, including cleanup/recovery paths that release no exact work.
create or replace function private.release_enrichment_permit(p_work_id uuid,p_claim_token uuid,p_retry_after_ms bigint)
returns void language plpgsql volatile set search_path = '' as $function$
declare gate app.enrichment_call_gate%rowtype; spacing integer; now_value timestamptz:=pg_catalog.clock_timestamp(); boundary timestamptz;
begin
  select call_spacing_seconds into spacing from app.enrichment_policy where singleton;
  insert into app.enrichment_call_gate(singleton) values(true) on conflict(singleton) do nothing;
  select * into gate from app.enrichment_call_gate where singleton for update;
  perform private.admit_crust_token_rate(pg_catalog.gen_random_uuid(),'contact',null,false);
  perform 1 from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value:=pg_catalog.clock_timestamp();
  if gate.permit_id is not null and (gate.expires_at<=now_value or (gate.work_item_id=p_work_id and gate.claim_token=p_claim_token)) then
    boundary:=case when gate.expires_at<=now_value then gate.expires_at else now_value end;
    update app.enrichment_call_gate set permit_id=null,work_item_id=null,claim_token=null,acquired_at=null,expires_at=null,
      last_released_at=boundary,next_allowed_at=greatest(next_allowed_at,boundary+pg_catalog.make_interval(secs=>spacing)),
      cooldown_until=case when p_retry_after_ms is null then cooldown_until
        else greatest(cooldown_until,now_value+p_retry_after_ms*interval '1 millisecond') end
      where singleton;
  elsif p_retry_after_ms is not null then
    update app.enrichment_call_gate set cooldown_until=greatest(cooldown_until,
      now_value+p_retry_after_ms*interval '1 millisecond') where singleton;
  end if;
  if p_retry_after_ms is not null then
    update app.crust_token_rate_gate set cooldown_until=greatest(cooldown_until,
      now_value+p_retry_after_ms*interval '1 millisecond') where singleton;
  end if;
end
$function$;

create function private.release_sourcing_endpoint_permit(
  p_endpoint text,p_attempt_id uuid,p_work_id uuid,p_generation bigint,p_claim_token uuid,p_permit_id uuid,p_retry_after_ms bigint
)
returns boolean language plpgsql volatile security definer set search_path = '' as $function$
declare gate app.sourcing_endpoint_call_gates%rowtype; attempt app.sourcing_provider_attempts%rowtype; now_value timestamptz;
begin
  if p_endpoint is null or p_endpoint not in ('search','profile') or p_attempt_id is null or p_work_id is null
    or p_generation is null or p_generation not between 0 and 9007199254740991 or p_claim_token is null or p_permit_id is null
    or (p_retry_after_ms is not null and p_retry_after_ms not between 0 and 86400250)
  then return false; end if;
  gate:=private.lock_sourcing_endpoint_permit(p_endpoint);
  perform private.admit_crust_token_rate(pg_catalog.gen_random_uuid(),p_endpoint,null,false);
  select * into attempt from app.sourcing_provider_attempts where id=p_attempt_id;
  if attempt.id is not null then
    perform 1 from app.provider_connections where id=attempt.provider_connection_id for update;
    select * into attempt from app.sourcing_provider_attempts where id=p_attempt_id for update;
  end if;
  if gate.permit_id is distinct from p_permit_id or gate.attempt_id is distinct from p_attempt_id
    or gate.work_id is distinct from p_work_id or gate.generation is distinct from p_generation
    or gate.claim_token is distinct from p_claim_token or attempt.id is null
    or attempt.endpoint<>p_endpoint or attempt.work_id<>p_work_id or attempt.generation<>p_generation
    or attempt.claim_token<>p_claim_token or attempt.permit_id<>p_permit_id
  then return false; end if;
  now_value:=pg_catalog.clock_timestamp();
  update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=now_value,
    cooldown_until=case when p_retry_after_ms is null then cooldown_until
      else greatest(cooldown_until,now_value+p_retry_after_ms*interval '1 millisecond') end
    where endpoint=p_endpoint;
  if p_retry_after_ms is not null then
    update app.crust_token_rate_gate set cooldown_until=greatest(cooldown_until,
      now_value+p_retry_after_ms*interval '1 millisecond') where singleton;
  end if;
  return true;
end
$function$;

comment on table app.sourcing_provider_attempts is
  'A-owned immutable evidence for paid Crust search/profile calls. Rows do not authorize a call; a future business wrapper must bind a budget, work claim, capability proof and permit in one transaction.';
comment on table app.sourcing_endpoint_call_gates is
  'Endpoint-specific physical permits for A-owned Crust search/profile calls. Exact release requires endpoint, attempt, work, generation, claim and permit fences.';
comment on table app.crust_token_rate_gate is
  'Singleton account-wide Crust token pacing and cooldown row. Lock rank follows an endpoint physical gate and precedes the global provider connection.';
comment on function private.crust_account_observation_valid(jsonb) is
  'Closed validator for config_json.crustAccountObservationV1 and the 2025-11-01 Crust capability inventory wire.';
comment on function private.sourcing_search_admission_proof(jsonb,timestamptz) is
  'Closed, expiring reader for config_json.sourcingSearchAdmissionV1. Status or endpoint access alone never grants admission.';
comment on function private.sourcing_profile_admission_proof(jsonb,timestamptz) is
  'Closed, expiring reader for config_json.sourcingProfileAdmissionV1. Status or endpoint access alone never grants admission.';
comment on function private.reserve_crust_capability_probe(uuid,uuid,text) is
  'Reserves the shared contactEnrichmentDiscoveryV1 lease after locking and admitting the account-wide token row; returns the legacy Contact current proof for wire compatibility.';
comment on function private.record_crust_capability_probe(uuid,uuid,uuid,jsonb) is
  'Settles one shared Crust discovery bundle, preserving the exact legacy Contact observation/proof while replacing A-owned capability proofs atomically.';
comment on function private.load_crust_capability_summary(uuid,uuid) is
  'Active-Member-pair protected capability summary. It returns no credential, raw provider payload, claim token or billing receipt.';
comment on function private.lock_sourcing_endpoint_permit(text) is
  'Internal lock helper only. It is deliberately ungranted until an A5-06 business/budget transaction owns admission.';
comment on function private.release_sourcing_endpoint_permit(text,uuid,uuid,bigint,uuid,uuid,bigint) is
  'Internal exact-fence release helper only. It is deliberately ungranted until an A5-06 settlement transaction owns use.';
comment on function private.admit_crust_token_rate(uuid,text,numeric,boolean) is
  'Internal account-wide token lock/admission helper. It is never a complete paid-call authorization.';

alter table app.sourcing_provider_attempts enable row level security;
alter table app.sourcing_endpoint_call_gates enable row level security;
alter table app.crust_token_rate_gate enable row level security;

revoke all privileges on table app.sourcing_provider_attempts,app.sourcing_endpoint_call_gates,app.crust_token_rate_gate
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant select on table app.sourcing_provider_attempts,app.sourcing_endpoint_call_gates,app.crust_token_rate_gate to provena_backup;
create policy sourcing_provider_attempts_backup_select on app.sourcing_provider_attempts
  as permissive for select to provena_backup using(true);
create policy sourcing_endpoint_call_gates_backup_select on app.sourcing_endpoint_call_gates
  as permissive for select to provena_backup using(true);
create policy crust_token_rate_gate_backup_select on app.crust_token_rate_gate
  as permissive for select to provena_backup using(true);
revoke all privileges on function private.guard_sourcing_provider_attempt(),
  private.crust_field_evidence_valid(jsonb,boolean),private.crust_endpoint_capability_valid(jsonb,text,text),
  private.crust_account_observation_valid(jsonb),private.crust_capability_discovery_observation_valid(jsonb),
  private.sourcing_search_admission_proof(jsonb,timestamptz),private.sourcing_profile_admission_proof(jsonb,timestamptz),
  private.lock_sourcing_endpoint_permit(text),private.admit_crust_token_rate(uuid,text,numeric,boolean),
  private.release_sourcing_endpoint_permit(text,uuid,uuid,bigint,uuid,uuid,bigint),
  private.reserve_crust_capability_probe(uuid,uuid,text),private.record_crust_capability_probe(uuid,uuid,uuid,jsonb),
  private.load_enrichment_connection_summary(uuid,uuid),private.load_crust_capability_summary(uuid,uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.reserve_crust_capability_probe(uuid,uuid,text),
  private.record_crust_capability_probe(uuid,uuid,uuid,jsonb) to provena_worker;
grant execute on function private.load_enrichment_connection_summary(uuid,uuid),
  private.load_crust_capability_summary(uuid,uuid) to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908020500','20260907221500',null);
reset search_path;
reset role;
commit;
