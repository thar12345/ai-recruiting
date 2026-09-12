-- A5-19 live verification (2026-09-11). The selected account's Company Enrich
-- reports openings growth only for quarter and year windows, and it grants
-- company endpoints independently of person Search. Employer-facts admission
-- therefore reads its own company-endpoint proof. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260911141000','20260908022000',null);

-- The provider has no six-month openings window, so no stored value can be one.
alter table app.employer_facts drop constraint employer_facts_values_check;
update app.employer_facts set job_openings_growth_6m_bp=null where job_openings_growth_6m_bp is not null;
alter table app.employer_facts rename column job_openings_growth_6m_bp to job_openings_growth_3m_bp;
alter table app.employer_facts add column job_openings_growth_12m_bp integer;
alter table app.employer_facts add constraint employer_facts_values_check check((
  provider_company_id between 1 and 9007199254740991
  and (company_name is null or (pg_catalog.char_length(company_name) between 1 and 500
    and company_name=pg_catalog.btrim(company_name) and company_name !~ '[[:cntrl:]]'))
  and (headcount_total is null or headcount_total between 0 and 9007199254740991)
  and (headcount_growth_1m_bp is null or headcount_growth_1m_bp between -10000 and 1000000)
  and (headcount_growth_3m_bp is null or headcount_growth_3m_bp between -10000 and 1000000)
  and (headcount_growth_6m_bp is null or headcount_growth_6m_bp between -10000 and 1000000)
  and (headcount_growth_12m_bp is null or headcount_growth_12m_bp between -10000 and 1000000)
  and (last_funding_round_type is null or last_funding_round_type ~ '^[a-z0-9][a-z0-9_]{0,79}$')
  and (acquisition_status is null or acquisition_status ~ '^[a-z0-9][a-z0-9_]{0,79}$')
  and private.employer_fact_funding_rounds_are_valid(funding_rounds_json)
  and (job_openings_count is null or job_openings_count between 0 and 9007199254740991)
  and (job_openings_growth_3m_bp is null or job_openings_growth_3m_bp between -10000 and 1000000)
  and (job_openings_growth_12m_bp is null or job_openings_growth_12m_bp between -10000 and 1000000)
  and private.employer_fact_news_titles_are_valid(news_titles_json)) is true);
comment on column app.employer_facts.job_openings_growth_3m_bp is
  'Company Enrich hiring.openings_growth_percent.qoq in basis points; the provider reports a fraction.';
comment on column app.employer_facts.job_openings_growth_12m_bp is
  'Company Enrich hiring.openings_growth_percent.yoy in basis points; the provider reports a fraction.';

create or replace function private.employer_fact_observation_is_valid(p_tier text,p_value jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select coalesce(
    (case p_tier
      when 'search' then private.enrichment_json_keys(p_value,array[
        'providerCompanyId','companyName','headcountTotal','headcountGrowth1mBp','headcountGrowth3mBp',
        'headcountGrowth6mBp','headcountGrowth12mBp','lastFundingRoundType','lastFundraiseOn','acquisitionStatus'])
      when 'enrich' then private.enrichment_json_keys(p_value,array[
        'providerCompanyId','companyName','headcountTotal','headcountGrowth1mBp','headcountGrowth3mBp',
        'headcountGrowth6mBp','headcountGrowth12mBp','lastFundingRoundType','lastFundraiseOn','acquisitionStatus',
        'fundingRounds','jobOpeningsCount','jobOpeningsGrowth3mBp','jobOpeningsGrowth12mBp','newsTitles'])
      else false end)
    and p_value->'providerCompanyId'<>'null'::jsonb
    and private.employer_fact_integer(p_value->'providerCompanyId',1,9007199254740991)
    and private.employer_fact_text(p_value->'companyName',500)
    and private.employer_fact_integer(p_value->'headcountTotal',0,9007199254740991)
    and private.employer_fact_integer(p_value->'headcountGrowth1mBp',-10000,1000000)
    and private.employer_fact_integer(p_value->'headcountGrowth3mBp',-10000,1000000)
    and private.employer_fact_integer(p_value->'headcountGrowth6mBp',-10000,1000000)
    and private.employer_fact_integer(p_value->'headcountGrowth12mBp',-10000,1000000)
    and private.employer_fact_token(p_value->'lastFundingRoundType')
    and private.employer_fact_date(p_value->'lastFundraiseOn')
    and private.employer_fact_token(p_value->'acquisitionStatus')
    and (p_tier='search' or (
      (p_value->'fundingRounds'='null'::jsonb
        or private.employer_fact_funding_rounds_are_valid(p_value->'fundingRounds'))
      and private.employer_fact_integer(p_value->'jobOpeningsCount',0,9007199254740991)
      and private.employer_fact_integer(p_value->'jobOpeningsGrowth3mBp',-10000,1000000)
      and private.employer_fact_integer(p_value->'jobOpeningsGrowth12mBp',-10000,1000000)
      and (p_value->'newsTitles'='null'::jsonb
        or private.employer_fact_news_titles_are_valid(p_value->'newsTitles')))),
    false)
$function$;

-- Closed company-endpoint proof. Each tier is present only when its endpoint is
-- granted at the fixed call spacing admission uses, with the exact response
-- fields the adapter reads enabled. The field lists match the contracts registry.
create function private.employer_facts_admission_proof_is_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path='' as $function$
declare observed timestamptz; expires timestamptz; tier_name text; tier_value jsonb;
  minimum_rate integer; expected_fields jsonb;
  search_fields constant jsonb:='["companies.crustdata_company_id","companies.basic_info.name",
    "companies.headcount.total","companies.headcount.growth_percent.1m","companies.headcount.growth_percent.3m",
    "companies.headcount.growth_percent.6m","companies.headcount.growth_percent.12m",
    "companies.funding.last_round_type","companies.funding.last_fundraise_date",
    "companies.revenue.acquisition_status"]'::jsonb;
  enrich_fields constant jsonb:='["crustdata_company_id","basic_info.name","headcount.total",
    "headcount.growth_percent","funding.last_round_type","funding.last_fundraise_date",
    "funding.milestones.round_type","funding.milestones.funding_date","funding.milestones.date",
    "funding.milestones.amount_usd","funding.milestones.is_fund","revenue.acquisition_status",
    "hiring.openings_count","hiring.openings_growth_percent","news.article_title",
    "news.article_publish_date"]'::jsonb;
begin
  if p_value is null or not private.enrichment_json_keys(p_value,array['schemaVersion','apiVersion','observedAt',
      'expiresAt','creditsRemaining','tokenLimitRpm','search','enrich'])
    or p_value->'schemaVersion'<>'1'::jsonb or p_value->>'apiVersion'<>'2025-11-01'
    or p_value->'creditsRemaining'<>'null'::jsonb
      and not private.enrichment_json_number(p_value->'creditsRemaining',9007199254740991,false)
    or p_value->'tokenLimitRpm'<>'null'::jsonb
      and not private.enrichment_json_number(p_value->'tokenLimitRpm',9007199254740991,true)
    or (p_value->'search'='null'::jsonb and p_value->'enrich'='null'::jsonb)
  then return false; end if;
  observed:=private.crust_discovery_timestamp(p_value->'observedAt');
  expires:=private.crust_discovery_timestamp(p_value->'expiresAt');
  if observed is null or expires is null or expires<=observed or expires>observed+interval '15 minutes' then
    return false; end if;
  foreach tier_name in array array['search','enrich'] loop
    tier_value:=p_value->tier_name;
    continue when tier_value='null'::jsonb;
    -- An IF condition ends at its first THEN, so tier choices are resolved first.
    minimum_rate:=case tier_name when 'search' then 30 else 15 end;
    expected_fields:=case tier_name when 'search' then search_fields else enrich_fields end;
    if not private.enrichment_json_keys(tier_value,array['endpointGranted','effectiveRateLimitRpm','responseFields'])
      or tier_value->'endpointGranted'<>'true'::jsonb
      or not private.enrichment_json_number(tier_value->'effectiveRateLimitRpm',9007199254740991,true)
      or (tier_value->>'effectiveRateLimitRpm')::numeric<minimum_rate
      or tier_value->'responseFields'<>expected_fields
    then return false; end if;
  end loop;
  return true;
exception when data_exception then return false;
end
$function$;

create function private.employer_facts_admission_proof(p_value jsonb,p_tier text,p_now timestamptz)
returns jsonb language plpgsql immutable set search_path='' as $function$
begin
  if p_value is null or p_now is null or p_tier is null or p_tier not in('search','enrich')
    or not private.employer_facts_admission_proof_is_valid(p_value)
    or p_value->p_tier='null'::jsonb
    or private.crust_discovery_timestamp(p_value->'observedAt')>p_now
    or private.crust_discovery_timestamp(p_value->'expiresAt')<=p_now
  then return null; end if;
  return pg_catalog.jsonb_build_object('creditsRemaining',p_value->'creditsRemaining',
    'rateLimitRpm',p_value#>array[p_tier,'effectiveRateLimitRpm'],'tokenLimitRpm',p_value->'tokenLimitRpm');
exception when data_exception then return null;
end
$function$;

-- Exact-marker patches keep every earlier replacement of these shared bodies.
do $patch$
declare target text; definition text; marker text; replacement text; patched integer:=0;
  newline constant text:=pg_catalog.chr(10);
  strip_marker constant text:='-''contactEnrichmentAdmissionV1''-''sourcingSearchAdmissionV1''-''sourcingProfileAdmissionV1''';
  function_oid oid;
begin
  foreach target in array array['private.settle_employer_fact_call(uuid,uuid,jsonb)',
    'private.admit_employer_fact_call(uuid,bigint,uuid)',
    'private.crust_capability_discovery_observation_valid(jsonb)',
    'private.record_crust_capability_probe(uuid,uuid,uuid,jsonb)'] loop
    definition:=pg_catalog.pg_get_functiondef(target::regprocedure);
    for marker,replacement in select patch.patch_marker,patch.patch_replacement from (values
      ('private.settle_employer_fact_call(uuid,uuid,jsonb)',
        'job_openings_growth_6m_bp,news_titles_json,',
        'job_openings_growth_3m_bp,job_openings_growth_12m_bp,news_titles_json,'),
      ('private.settle_employer_fact_call(uuid,uuid,jsonb)',
        '(observation->>''jobOpeningsGrowth6mBp'')::integer end,',
        '(observation->>''jobOpeningsGrowth3mBp'')::integer end,'||newline||
        '        case when tier_value=''enrich'' then (observation->>''jobOpeningsGrowth12mBp'')::integer end,'),
      ('private.settle_employer_fact_call(uuid,uuid,jsonb)',
        'job_openings_growth_6m_bp=coalesce(excluded.job_openings_growth_6m_bp,facts.job_openings_growth_6m_bp),',
        'job_openings_growth_3m_bp=coalesce(excluded.job_openings_growth_3m_bp,facts.job_openings_growth_3m_bp),'||newline||
        '        job_openings_growth_12m_bp=coalesce(excluded.job_openings_growth_12m_bp,facts.job_openings_growth_12m_bp),'),
      ('private.admit_employer_fact_call(uuid,bigint,uuid)',
        'private.sourcing_search_admission_proof(connection.config_json->''sourcingSearchAdmissionV1'',now_value)',
        'private.employer_facts_admission_proof(connection.config_json->''employerFactsAdmissionV1'',tier_value,now_value)'),
      ('private.crust_capability_discovery_observation_valid(jsonb)',
        '''profileAdmissionProof'',''contactObservation''])',
        '''profileAdmissionProof'',''contactObservation''])'||newline||
        '      and not private.enrichment_json_keys(p_value,array[''schemaVersion'',''accountObservation'','||
        '''searchAdmissionProof'','||newline||
        '      ''profileAdmissionProof'',''contactObservation'',''employerFactsAdmissionProof''])'),
      ('private.crust_capability_discovery_observation_valid(jsonb)',
        '  return true;'||newline||'exception when data_exception then return false;',
        '  if p_value ? ''employerFactsAdmissionProof'' and (account_value->>''globalStatus''<>''connected'''||newline||
        '      or not private.employer_facts_admission_proof_is_valid(p_value->''employerFactsAdmissionProof'')'||newline||
        '      or p_value#>''{employerFactsAdmissionProof,observedAt}'' is distinct from account_value->''observedAt'''||newline||
        '      or p_value#>''{employerFactsAdmissionProof,expiresAt}'' is distinct from account_value->''expiresAt'''||newline||
        '      or p_value#>''{employerFactsAdmissionProof,creditsRemaining}'' is distinct from account_value->''creditsRemaining'''||newline||
        '      or p_value#>''{employerFactsAdmissionProof,tokenLimitRpm}'' is distinct from account_value->''tokenLimitRpm'')'||newline||
        '  then return false; end if;'||newline||
        '  return true;'||newline||'exception when data_exception then return false;'),
      ('private.record_crust_capability_probe(uuid,uuid,uuid,jsonb)',
        'and coalesce(connection.config_json->''sourcingProfileAdmissionV1'',''null''::jsonb)=profile_value',
        'and coalesce(connection.config_json->''sourcingProfileAdmissionV1'',''null''::jsonb)=profile_value'||newline||
        '      and connection.config_json->''employerFactsAdmissionV1'' is not distinct from p_observation->''employerFactsAdmissionProof'''),
      ('private.record_crust_capability_probe(uuid,uuid,uuid,jsonb)',
        'pg_catalog.jsonb_build_object(''sourcingProfileAdmissionV1'',profile_value) end,',
        'pg_catalog.jsonb_build_object(''sourcingProfileAdmissionV1'',profile_value) end ||'||newline||
        '      case when p_observation ? ''employerFactsAdmissionProof'' then'||newline||
        '        pg_catalog.jsonb_build_object(''employerFactsAdmissionV1'',p_observation->''employerFactsAdmissionProof'')'||newline||
        '      else ''{}''::jsonb end,')
    ) patch(patch_target,patch_marker,patch_replacement) where patch.patch_target=target loop
      if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
        <>pg_catalog.length(marker) then
        raise exception 'A5-19 live-shape marker mismatch in %',target;
      end if;
      definition:=pg_catalog.replace(definition,marker,replacement);
    end loop;
    execute definition;
  end loop;

  -- Every writer that clears the other admission proofs clears this one too.
  for function_oid in select procedure_row.oid from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row on namespace_row.oid=procedure_row.pronamespace
    where namespace_row.nspname='private' and pg_catalog.strpos(procedure_row.prosrc,strip_marker)>0
  loop
    execute pg_catalog.replace(pg_catalog.pg_get_functiondef(function_oid),strip_marker,
      strip_marker||'-''employerFactsAdmissionV1''');
    patched:=patched+1;
  end loop;
  if patched<3 then
    raise exception 'A5-19 admission proof strip marker mismatch';
  end if;
end
$patch$;

comment on function private.employer_facts_admission_proof_is_valid(jsonb) is
  'Closed shape of config_json.employerFactsAdmissionV1: exact company endpoint grants, fixed-spacing rates and response fields.';
comment on function private.employer_facts_admission_proof(jsonb,text,timestamptz) is
  'Closed, expiring reader for config_json.employerFactsAdmissionV1 for one tier. The person Search proof never admits a company call.';

revoke all on function private.employer_facts_admission_proof_is_valid(jsonb),
  private.employer_facts_admission_proof(jsonb,text,timestamptz)
  from public,anon,authenticated,provena_web,provena_worker;

reset role;
commit;
