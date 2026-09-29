begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Contact admission accepts an unknown provider RPM and applies its
-- conservative ten-request-per-minute default. The Member capability
-- projection must report that same valid proof as available while leaving
-- the provider-reported rate null.
create or replace function private.load_crust_capability_summary(p_actor_member_id uuid,p_actor_auth_user_id uuid)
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
    elsif endpoint_value->>'access'<>'granted'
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

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261001030000', '20261001020000', null);

reset search_path;
reset role;

commit;
