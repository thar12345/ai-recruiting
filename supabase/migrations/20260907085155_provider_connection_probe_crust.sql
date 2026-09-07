begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- M5 owns only these four config keys on the canonical global Crust row:
-- contactEnrichmentAdmissionV1, contactEnrichmentDiscoveryV1,
-- contactEnrichmentObservationV1 and contactEnrichmentBillingV1.
-- The existing three-text Instantly probe remains byte-for-byte unchanged.
-- No provider call runs here. A single exported connection row carries bounded
-- lease/watermark/cooldown state; no token history or extra operational table.
create function private.crust_discovery_timestamp(p_value jsonb)
returns timestamptz language plpgsql immutable set search_path = '' as $function$
declare result timestamptz;
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'string'
    or (p_value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    then return null; end if;
  result := (p_value #>> '{}')::timestamptz;
  if private.enrichment_timestamp(result) is distinct from (p_value #>> '{}') then return null; end if;
  return result;
exception when data_exception then return null;
end
$function$;

create function private.crust_discovery_observation_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare observed timestamptz; access_value jsonb; proof jsonb; billing jsonb; key text;
begin
  if not private.enrichment_json_keys(p_value,array['schemaVersion','observedAt','status','errorCode',
    'admissionProof','observedAccess','creditsRemaining','retryAfterMs','billingEvidence'])
    or p_value->'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_value->'status') is distinct from 'string'
    or p_value->>'status' not in ('connected','degraded','disconnected') then return false; end if;
  observed := private.crust_discovery_timestamp(p_value->'observedAt');
  if observed is null then return false; end if;
  if p_value->'errorCode' <> 'null'::jsonb and
    (pg_catalog.jsonb_typeof(p_value->'errorCode') is distinct from 'string' or p_value->>'errorCode' not in
      ('provider_not_configured','provider_invalid_request','provider_authentication_failed','provider_credits_exhausted',
       'provider_not_entitled','provider_rate_limited','provider_unavailable','provider_timeout',
       'provider_response_malformed','provider_discovery_billed')) then return false; end if;
  if p_value->'creditsRemaining' <> 'null'::jsonb and
    not private.enrichment_json_number(p_value->'creditsRemaining',9007199254740991,false) then return false; end if;
  if p_value->'retryAfterMs' <> 'null'::jsonb and
    not private.enrichment_json_number(p_value->'retryAfterMs',86400250,true) then return false; end if;
  access_value := p_value->'observedAccess';
  if access_value <> 'null'::jsonb then
    if not private.enrichment_json_keys(access_value,array['personalEmailGranted','personalEmailStatusGranted','effectiveRateLimitRpm','tokenLimitRpm'])
      or access_value->'personalEmailGranted' is distinct from 'true'::jsonb
      or access_value->'personalEmailStatusGranted' is distinct from 'true'::jsonb then return false; end if;
    foreach key in array array['effectiveRateLimitRpm','tokenLimitRpm'] loop
      if access_value->key <> 'null'::jsonb and not private.enrichment_json_number(access_value->key,9007199254740991,true)
        then return false; end if;
    end loop;
  end if;
  billing := p_value->'billingEvidence';
  if billing <> 'null'::jsonb then
    if not private.enrichment_json_keys(billing,array['discoveryStage','creditsUsed'])
      or pg_catalog.jsonb_typeof(billing->'discoveryStage') is distinct from 'string'
      or billing->>'discoveryStage' not in ('permissions','credits')
      or not private.enrichment_json_number(billing->'creditsUsed',9007199254740991,false)
      or (billing->>'creditsUsed')::numeric <= 0 then return false; end if;
  end if;
  if (p_value->>'errorCode' is not distinct from 'provider_discovery_billed') is distinct from (billing <> 'null'::jsonb)
    then return false; end if;
  proof := p_value->'admissionProof';
  if p_value->>'status' = 'connected' then
    if p_value->'errorCode' <> 'null'::jsonb or access_value = 'null'::jsonb
      or private.enrichment_admission_proof(proof,observed) is null
      or p_value->'creditsRemaining' = '0'::jsonb
      or proof->'observedAt' is distinct from p_value->'observedAt'
      or proof->'creditsRemaining' is distinct from p_value->'creditsRemaining'
      or proof->'effectiveRateLimitRpm' is distinct from access_value->'effectiveRateLimitRpm'
      or proof->'tokenLimitRpm' is distinct from access_value->'tokenLimitRpm' then return false; end if;
  elsif p_value->'errorCode' = 'null'::jsonb or proof <> 'null'::jsonb
    or (p_value->>'errorCode' in ('provider_not_configured','provider_authentication_failed') and p_value->>'status' <> 'disconnected')
    then return false;
  end if;
  return true;
exception when data_exception then return false;
end
$function$;

create function private.crust_discovery_state_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare requested timestamptz; started timestamptz; expires timestamptz; eligible timestamptz;
begin
  if not private.enrichment_json_keys(p_value,array['schemaVersion','probeToken','requestedAt','startedAt','expiresAt','nextEligibleAt','phase'])
    or p_value->'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_value->'probeToken') is distinct from 'string'
    or p_value->>'probeToken' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    or pg_catalog.jsonb_typeof(p_value->'phase') is distinct from 'string'
    or p_value->>'phase' not in ('leased','settled','expired') then return false; end if;
  requested := private.crust_discovery_timestamp(p_value->'requestedAt');
  started := private.crust_discovery_timestamp(p_value->'startedAt');
  expires := private.crust_discovery_timestamp(p_value->'expiresAt');
  eligible := private.crust_discovery_timestamp(p_value->'nextEligibleAt');
  return (requested is not null and started is not null and expires is not null and eligible is not null
    and requested between started - interval '30 seconds' and started + interval '5 seconds'
    and expires = started + interval '30 seconds' and eligible >= started + interval '15 minutes') is true;
end
$function$;

-- Exact shared request-time arithmetic, independent of wall-clock sampling.
-- Reserve supplies a fresh post-lock DB instant; pgTAP covers inclusive edges.
create function private.crust_discovery_request_timing(p_token uuid,p_requested text,p_latest_token uuid,p_latest_requested text,p_now timestamptz)
returns text language plpgsql immutable set search_path = '' as $function$
declare requested timestamptz; latest timestamptz;
begin
  requested := private.crust_discovery_timestamp(pg_catalog.to_jsonb(p_requested));
  latest := private.crust_discovery_timestamp(pg_catalog.to_jsonb(p_latest_requested));
  if p_token is null or requested is null or p_now is null
    or (p_latest_token is null) is distinct from (p_latest_requested is null)
    or (p_latest_requested is not null and latest is null) then return 'unavailable'; end if;
  if p_latest_token=p_token then return 'replayed'; end if;
  if requested<p_now-interval '30 seconds' or requested>p_now+interval '5 seconds'
    or (latest is not null and requested<=latest) then return 'stale'; end if;
  return 'fresh';
end
$function$;

create function private.reserve_enrichment_discovery_probe(p_probe_token uuid,p_correlation_id uuid,p_requested_at text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; state jsonb; proof jsonb; requested timestamptz; now_value timestamptz; timing text;
begin
  requested := private.crust_discovery_timestamp(pg_catalog.to_jsonb(p_requested_at));
  if p_probe_token is null or p_correlation_id is null or requested is null then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  insert into app.provider_connections(provider,scope_type,scope_key,display_name,status,config_json,capabilities_json)
    values('crust','global','global','Crust Data','pending','{}','{}')
    on conflict (provider,scope_type,scope_key) do nothing;
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value := pg_catalog.date_trunc('milliseconds',pg_catalog.clock_timestamp());
  if connection.status = 'revoked' then return pg_catalog.jsonb_build_object('outcome','revoked'); end if;
  -- A malformed or older known-positive latch still fails closed; it can never
  -- become a reason to make another supposedly-free network call.
  if connection.config_json ? 'contactEnrichmentBillingV1' or connection.last_error_code='provider_discovery_billed' then
    return pg_catalog.jsonb_build_object('outcome','refused','errorCode','provider_discovery_billed'); end if;
  state := connection.config_json->'contactEnrichmentDiscoveryV1';
  if state is not null then
    if not private.crust_discovery_state_valid(state) then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
    if state->>'phase'='leased' and private.crust_discovery_timestamp(state->'expiresAt')<=now_value then
      state := pg_catalog.jsonb_set(state,'{phase}','"expired"');
      update app.provider_connections set config_json=(config_json-'contactEnrichmentAdmissionV1') ||
        pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state),
        status=case when status='disconnected' then status else 'degraded'::app.connection_status end,
        last_error_code=case when status='disconnected' then last_error_code else 'provider_unavailable' end,
        updated_at=now_value where id=connection.id returning * into connection;
    end if;
  end if;
  timing := private.crust_discovery_request_timing(p_probe_token,p_requested_at,(state->>'probeToken')::uuid,state->>'requestedAt',now_value);
  if timing<>'fresh' then return pg_catalog.jsonb_build_object('outcome',case when timing='unavailable' then 'unavailable' else 'stale' end); end if;
  proof := connection.config_json->'contactEnrichmentAdmissionV1';
  if connection.status in ('connected','degraded') and connection.last_error_code is null
    and private.enrichment_admission_proof(proof,now_value) is not null and proof->'creditsRemaining'<>'0'::jsonb then
    return pg_catalog.jsonb_build_object('outcome','current','proof',proof); end if;
  if state is not null and private.crust_discovery_timestamp(state->'nextEligibleAt')>now_value then
    return pg_catalog.jsonb_build_object('outcome','waiting','nextEligibleAt',state->'nextEligibleAt'); end if;
  state := pg_catalog.jsonb_build_object('schemaVersion',1,'probeToken',p_probe_token,'requestedAt',p_requested_at,
    'startedAt',private.enrichment_timestamp(now_value),'expiresAt',private.enrichment_timestamp(now_value+interval '30 seconds'),
    'nextEligibleAt',private.enrichment_timestamp(now_value+interval '15 minutes'),'phase','leased');
  update app.provider_connections set config_json=(config_json-'contactEnrichmentAdmissionV1') ||
    pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state),updated_at=now_value where id=connection.id;
  return pg_catalog.jsonb_build_object('outcome','admitted','lease',pg_catalog.jsonb_build_object(
    'connectionId',connection.id,'probeToken',p_probe_token,'startedAt',state->'startedAt','expiresAt',state->'expiresAt'));
end
$function$;

create function private.latch_enrichment_discovery_billing(p_connection_id uuid,p_correlation_id uuid,p_discovery_stage text,p_credits_used numeric)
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
  now_value := pg_catalog.date_trunc('milliseconds',pg_catalog.clock_timestamp());
  receipt := pg_catalog.jsonb_build_object('schemaVersion',1,'discoveryStage',p_discovery_stage,'creditsUsed',p_credits_used,
    'observedAt',private.enrichment_timestamp(now_value),'correlationId',p_correlation_id);
  if connection.status='revoked' then
    -- K1: not even config/updated_at changes. Audit is redacted operator evidence,
    -- never an automatic admission source or a token-history mechanism.
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
      values('enrichment.discovery_billed_after_revocation','provider_connection',connection.id,'system',p_correlation_id,receipt,now_value);
    return pg_catalog.jsonb_build_object('outcome','revoked');
  end if;
  if connection.config_json ? 'contactEnrichmentBillingV1' then return pg_catalog.jsonb_build_object('outcome','already_latched'); end if;
  update app.provider_connections set config_json=(config_json-'contactEnrichmentAdmissionV1') ||
      pg_catalog.jsonb_build_object('contactEnrichmentBillingV1',receipt),
    status=case when status='disconnected' then status else 'degraded'::app.connection_status end,
    last_error_code='provider_discovery_billed',last_health_check_at=now_value,updated_at=now_value where id=connection.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('enrichment.discovery_billed','provider_connection',connection.id,'system',p_correlation_id,receipt,now_value);
  return pg_catalog.jsonb_build_object('outcome','latched');
end
$function$;

-- Scoped overload: no three-text Crust path can manufacture a grant. The safe
-- observation has already crossed the CE02 parser and is checked again here.
create function private.record_provider_connection_probe(p_provider text,p_connection_id uuid,p_probe_token uuid,p_correlation_id uuid,p_observation jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; state jsonb; now_value timestamptz; observed timestamptz;
  next_eligible timestamptz; billing_result jsonb;
begin
  if p_provider is distinct from 'crust' or p_connection_id is null or p_probe_token is null or p_correlation_id is null
    or not private.crust_discovery_observation_valid(p_observation) then
    return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into connection from app.provider_connections where id=p_connection_id and provider='crust'
    and scope_type='global' and scope_key='global' for update;
  if connection.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if p_observation->'billingEvidence'<>'null'::jsonb then
    billing_result := private.latch_enrichment_discovery_billing(p_connection_id,p_correlation_id,
      p_observation->'billingEvidence'->>'discoveryStage',(p_observation->'billingEvidence'->>'creditsUsed')::numeric);
    return pg_catalog.jsonb_build_object('outcome',case when billing_result->>'outcome'='revoked' then 'revoked' else 'billing_stopped' end);
  end if;
  if connection.status='revoked' then return pg_catalog.jsonb_build_object('outcome','revoked'); end if;
  if connection.config_json ? 'contactEnrichmentBillingV1' or connection.last_error_code='provider_discovery_billed' then
    return pg_catalog.jsonb_build_object('outcome','billing_stopped'); end if;
  state := connection.config_json->'contactEnrichmentDiscoveryV1';
  if not private.crust_discovery_state_valid(state) then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  if (state->>'probeToken')::uuid<>p_probe_token or state->'startedAt' is distinct from p_observation->'observedAt' then
    return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  if state->>'phase'='settled' then
    return pg_catalog.jsonb_build_object('outcome',case when connection.config_json->'contactEnrichmentObservationV1'=p_observation then 'recorded' else 'stale' end);
  end if;
  now_value := pg_catalog.date_trunc('milliseconds',pg_catalog.clock_timestamp());
  observed := private.crust_discovery_timestamp(p_observation->'observedAt');
  if state->>'phase'<>'leased' or private.crust_discovery_timestamp(state->'expiresAt')<=now_value
    or observed>now_value or (p_observation->>'status'='connected' and private.enrichment_admission_proof(p_observation->'admissionProof',now_value) is null) then
    return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  next_eligible := greatest(private.crust_discovery_timestamp(state->'nextEligibleAt'),
    now_value+pg_catalog.make_interval(secs=>coalesce((p_observation->>'retryAfterMs')::double precision,0)/1000));
  state := state || pg_catalog.jsonb_build_object('phase','settled','nextEligibleAt',private.enrichment_timestamp(next_eligible));
  update app.provider_connections set config_json=(config_json-'contactEnrichmentAdmissionV1') ||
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

create function private.load_enrichment_connection_summary(p_actor_member_id uuid,p_actor_auth_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare connection app.provider_connections%rowtype; observation jsonb; credits jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return null; end if;
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global';
  observation := connection.config_json->'contactEnrichmentObservationV1';
  credits := case when private.crust_discovery_observation_valid(observation) then
    pg_catalog.jsonb_build_object('outcome','available','remaining',observation->'creditsRemaining') else pg_catalog.jsonb_build_object('outcome','unavailable') end;
  return pg_catalog.jsonb_build_object('health',pg_catalog.jsonb_build_object('provider','crust',
    'status',case when connection.id is null then 'pending' when connection.status='revoked' then 'disconnected' else connection.status::text end,
    'lastHealthCheckAt',private.enrichment_timestamp(connection.last_health_check_at),'lastErrorCode',connection.last_error_code),
    'credits',credits,'figures',pg_catalog.jsonb_build_object('outcome','unavailable'));
end
$function$;

revoke all privileges on function private.crust_discovery_timestamp(jsonb),
  private.crust_discovery_observation_valid(jsonb), private.crust_discovery_state_valid(jsonb),
  private.crust_discovery_request_timing(uuid,text,uuid,text,timestamptz),
  private.reserve_enrichment_discovery_probe(uuid,uuid,text),
  private.latch_enrichment_discovery_billing(uuid,uuid,text,numeric),
  private.record_provider_connection_probe(text,uuid,uuid,uuid,jsonb),
  private.load_enrichment_connection_summary(uuid,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.reserve_enrichment_discovery_probe(uuid,uuid,text),
  private.latch_enrichment_discovery_billing(uuid,uuid,text,numeric),
  private.record_provider_connection_probe(text,uuid,uuid,uuid,jsonb) to provena_worker;
grant execute on function private.load_enrichment_connection_summary(uuid,uuid) to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260907085155','20260907053807',null);
reset search_path;
reset role;
commit;
