-- A5-19: company-level employer facts behind the shared Crust call fence, plus
-- an attributed company-event feed. Nothing here calls a provider; the worker
-- dispatches only after admission commits a `calling` attempt.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260911140000','20260908022000',null);

-- One shared attempt ledger and permit per endpoint. Employer facts use their
-- own work kind so a Run's person Search attempt numbering is never consumed.
alter table app.sourcing_provider_attempts
  drop constraint sourcing_provider_attempts_owner_check,
  add constraint sourcing_provider_attempts_owner_check check((
    (work_kind = 'sourcing_run' and sourcing_run_id = work_id
      and import_row_id is null and strategy_pool_probe_id is null) or
    (work_kind = 'import_row' and import_row_id = work_id
      and sourcing_run_id is null and strategy_pool_probe_id is null) or
    (work_kind = 'strategy_probe' and strategy_pool_probe_id = work_id
      and sourcing_run_id is null and import_row_id is null
      and request_cardinality = 1 and max_credits_milli = 30) or
    (work_kind = 'employer_facts' and sourcing_run_id = work_id
      and import_row_id is null and strategy_pool_probe_id is null)) is true),
  drop constraint sourcing_provider_attempts_endpoint_check,
  add constraint sourcing_provider_attempts_endpoint_check check((
    endpoint in ('search','profile','company')
    and (endpoint='company')=(work_kind='employer_facts')) is true),
  drop constraint sourcing_provider_attempts_number_check,
  add constraint sourcing_provider_attempts_number_check check((
    (work_kind<>'employer_facts' and attempt_number between 1 and 2) or
    (work_kind='employer_facts' and attempt_number between 1 and 64)) is true);

alter table app.sourcing_endpoint_call_gates
  drop constraint sourcing_endpoint_call_gates_endpoint_check,
  add constraint sourcing_endpoint_call_gates_endpoint_check
    check(endpoint in('search','profile','autocomplete','company'));
alter table app.crust_token_rate_gate
  drop constraint crust_token_rate_gate_last_admission_check,
  add constraint crust_token_rate_gate_last_admission_check check((
    (last_admission_id is null and last_endpoint is null and last_admitted_at is null) or
    (last_admission_id is not null
      and last_endpoint in('discovery','search','profile','contact','autocomplete','company')
      and last_admitted_at is not null)) is true);

do $patch$
declare definition text; marker text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.lock_sourcing_endpoint_permit(text)'::regprocedure);
  marker:='''search'',''profile'',''autocomplete''';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
    <>pg_catalog.length(marker) then
    raise exception 'Employer facts endpoint permit marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,marker||',''company''');
  definition:=pg_catalog.pg_get_functiondef('private.admit_crust_token_rate(uuid,text,numeric,boolean)'::regprocedure);
  marker:='''discovery'',''search'',''profile'',''contact'',''autocomplete''';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
    <>pg_catalog.length(marker) then
    raise exception 'Employer facts token rate marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,marker||',''company''');
end
$patch$;

-- Company Search is 0.03 credits per returned company (200 employers) and at
-- most fifteen Company Enrich calls at 2 credits each. The ceiling is pinned per
-- Run; existing Runs receive the same reviewed bound.
alter table app.sourcing_run_jobs
  add column employer_facts_maximum_milli_credits bigint not null default 36000,
  add constraint sourcing_run_jobs_employer_facts_ceiling_check
    check(employer_facts_maximum_milli_credits between 0 and 36000);

do $patch$
declare definition text; marker text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.protect_sourcing_run_job()'::regprocedure);
  foreach marker in array array['new.member_replacement_requests_maximum,new.work_generation,',
    'old.member_replacement_requests_maximum,old.work_generation,'] loop
    if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'Sourcing Run job pin marker mismatch';
    end if;
    definition:=pg_catalog.replace(definition,marker,
      marker||pg_catalog.left(marker,4)||'employer_facts_maximum_milli_credits,');
  end loop;
  execute definition;
end
$patch$;

-- Each helper answers false, never null, so a missing key cannot pass an OR chain.
create function private.employer_fact_integer(p_value jsonb,p_minimum numeric,p_maximum numeric)
returns boolean language plpgsql immutable set search_path='' as $function$
begin
  if p_value is null then return false; end if;
  if p_value='null'::jsonb then return true; end if;
  if pg_catalog.jsonb_typeof(p_value)<>'number' then return false; end if;
  return coalesce(p_value::numeric=pg_catalog.trunc(p_value::numeric)
    and p_value::numeric between p_minimum and p_maximum,false);
exception when data_exception then return false;
end
$function$;

create function private.employer_fact_date(p_value jsonb)
returns boolean language plpgsql immutable set search_path='' as $function$
begin
  if p_value is null then return false; end if;
  if p_value='null'::jsonb then return true; end if;
  if pg_catalog.jsonb_typeof(p_value)<>'string'
    or (p_value#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  return coalesce(pg_catalog.to_char((p_value#>>'{}')::date,'YYYY-MM-DD')=(p_value#>>'{}')
    and (p_value#>>'{}')::date between date '1900-01-01' and date '2100-12-31',false);
exception when data_exception then return false;
end
$function$;

create function private.employer_fact_token(p_value jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select coalesce(p_value='null'::jsonb or (pg_catalog.jsonb_typeof(p_value)='string'
    and (p_value#>>'{}') ~ '^[a-z0-9][a-z0-9_]{0,79}$'),false)
$function$;

create function private.employer_fact_text(p_value jsonb,p_maximum integer)
returns boolean language sql immutable set search_path='' as $function$
  select coalesce(p_value='null'::jsonb or (pg_catalog.jsonb_typeof(p_value)='string'
    and pg_catalog.char_length(p_value#>>'{}') between 1 and p_maximum
    and (p_value#>>'{}')=pg_catalog.btrim(p_value#>>'{}')
    and (p_value#>>'{}') !~ '[[:cntrl:]]'),false)
$function$;

-- Funding rounds and news headlines are the only list facts. Employee reviews,
-- news bodies and people never enter this closed shape.
create function private.employer_fact_funding_rounds_are_valid(p_value jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select p_value is null or (pg_catalog.jsonb_typeof(p_value)='array'
    and pg_catalog.jsonb_array_length(p_value)<=20
    and not exists(
      select 1 from pg_catalog.jsonb_array_elements(p_value) round(value)
      where not private.enrichment_json_keys(round.value,array['roundType','announcedOn','amountUsd'])
        or not private.employer_fact_token(round.value->'roundType')
        or not private.employer_fact_date(round.value->'announcedOn')
        or not private.employer_fact_integer(round.value->'amountUsd',0,9007199254740991)))
$function$;

create function private.employer_fact_news_titles_are_valid(p_value jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select p_value is null or (pg_catalog.jsonb_typeof(p_value)='array'
    and pg_catalog.jsonb_array_length(p_value)<=10
    and not exists(
      select 1 from pg_catalog.jsonb_array_elements(p_value) title(value)
      where title.value='null'::jsonb or not private.employer_fact_text(title.value,300)))
$function$;

create function private.employer_fact_observation_is_valid(p_tier text,p_value jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select coalesce(
    (case p_tier
      when 'search' then private.enrichment_json_keys(p_value,array[
        'providerCompanyId','companyName','headcountTotal','headcountGrowth1mBp','headcountGrowth3mBp',
        'headcountGrowth6mBp','headcountGrowth12mBp','lastFundingRoundType','lastFundraiseOn','acquisitionStatus'])
      when 'enrich' then private.enrichment_json_keys(p_value,array[
        'providerCompanyId','companyName','headcountTotal','headcountGrowth1mBp','headcountGrowth3mBp',
        'headcountGrowth6mBp','headcountGrowth12mBp','lastFundingRoundType','lastFundraiseOn','acquisitionStatus',
        'fundingRounds','jobOpeningsCount','jobOpeningsGrowth6mBp','newsTitles'])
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
      and private.employer_fact_integer(p_value->'jobOpeningsGrowth6mBp',-10000,1000000)
      and (p_value->'newsTitles'='null'::jsonb
        or private.employer_fact_news_titles_are_valid(p_value->'newsTitles')))),
    false)
$function$;

-- The latest company-level facts per Crust company. A null column is
-- unobserved, never zero. Non-null observations replace; nulls preserve.
create table app.employer_facts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  provider text not null default 'crust',
  provider_company_id bigint not null,
  company_name text,
  headcount_total bigint,
  headcount_growth_1m_bp integer,
  headcount_growth_3m_bp integer,
  headcount_growth_6m_bp integer,
  headcount_growth_12m_bp integer,
  last_funding_round_type text,
  last_fundraise_on date,
  acquisition_status text,
  funding_rounds_json jsonb,
  job_openings_count bigint,
  job_openings_growth_6m_bp integer,
  news_titles_json jsonb,
  search_observed_at timestamptz,
  search_response_checksum text,
  enrich_observed_at timestamptz,
  enrich_response_checksum text,
  last_attempt_id uuid not null references app.sourcing_provider_attempts(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint employer_facts_provider_company_key unique(provider,provider_company_id),
  constraint employer_facts_provider_check check((provider='crust') is true),
  constraint employer_facts_values_check check((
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
    and (job_openings_growth_6m_bp is null or job_openings_growth_6m_bp between -10000 and 1000000)
    and private.employer_fact_news_titles_are_valid(news_titles_json)) is true),
  constraint employer_facts_observation_check check((
    (search_observed_at is not null or enrich_observed_at is not null)
    and (search_observed_at is null)=(search_response_checksum is null)
    and (enrich_observed_at is null)=(enrich_response_checksum is null)
    and (search_response_checksum is null or search_response_checksum ~ '^[0-9a-f]{64}$')
    and (enrich_response_checksum is null or enrich_response_checksum ~ '^[0-9a-f]{64}$')
    and updated_at>=created_at) is true)
);
create index employer_facts_last_attempt_idx on app.employer_facts(last_attempt_id);

create table app.employer_fact_requests (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null references app.sourcing_runs(id) on delete restrict,
  generation bigint not null,
  tier text not null,
  provider text not null default 'crust',
  provider_company_id bigint not null,
  employer_rank integer not null,
  result_count integer not null,
  state text not null,
  attempt_id uuid references app.sourcing_provider_attempts(id) on delete restrict,
  error_code text,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  constraint employer_fact_requests_run_company_key unique(sourcing_run_id,generation,tier,provider_company_id),
  constraint employer_fact_requests_values_check check((
    generation between 1 and 9007199254740991
    and tier in ('search','enrich')
    and provider='crust'
    and provider_company_id between 1 and 9007199254740991
    and employer_rank between 1 and 200
    and result_count between 1 and 500
    and (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,79}$')
    and updated_at>=created_at
    and (completed_at is null or completed_at>=created_at)) is true),
  constraint employer_fact_requests_state_check check((
    (state='pending' and attempt_id is null and completed_at is null and error_code is null) or
    (state in ('skipped_cached','skipped_budget') and attempt_id is null and completed_at is not null and error_code is null) or
    (state='calling' and attempt_id is not null and completed_at is null and error_code is null) or
    (state in ('loaded','not_found') and attempt_id is not null and completed_at is not null and error_code is null) or
    (state='unknown' and attempt_id is not null and completed_at is not null and error_code is not null) or
    (state='failed' and completed_at is not null and error_code is not null)) is true)
);
create index employer_fact_requests_work_idx
  on app.employer_fact_requests(sourcing_run_id,generation,tier,state,employer_rank);
create index employer_fact_requests_attempt_idx on app.employer_fact_requests(attempt_id)
  where attempt_id is not null;
create index employer_fact_requests_company_idx on app.employer_fact_requests(provider,provider_company_id);

create function private.employer_fact_company_id(p_employment jsonb)
returns bigint language plpgsql immutable set search_path='' as $function$
declare value_number numeric;
begin
  if p_employment#>>'{companyProviderId,availability}' is distinct from 'present'
    or pg_catalog.jsonb_typeof(p_employment#>'{companyProviderId,value}') is distinct from 'number'
  then return null; end if;
  value_number:=(p_employment#>>'{companyProviderId,value}')::numeric;
  if value_number<>pg_catalog.trunc(value_number) or value_number not between 1 and 9007199254740991
  then return null; end if;
  return value_number::bigint;
exception when data_exception then return null;
end
$function$;

-- Eligible Run results name their current employers; a Person with no current
-- provider employer contributes the most recently ended past employer instead.
create function private.list_sourcing_run_employers(p_sourcing_run_id uuid)
returns table(
  provider_company_id bigint,result_count integer,employer_rank integer,
  search_cached boolean,enrich_cached boolean
)
language sql stable security definer set search_path='' as $function$
  with eligible as (
    select result_row.person_id,snapshot_row.profile_json
    from app.sourcing_run_results result_row
    join app.person_profile_snapshots snapshot_row on snapshot_row.id=result_row.profile_snapshot_id
    where result_row.sourcing_run_id=p_sourcing_run_id and result_row.eligibility='eligible'
  ), current_pairs as (
    select distinct eligible.person_id,private.employer_fact_company_id(entry.value) as company_id
    from eligible cross join lateral pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(eligible.profile_json->'currentEmployment')='array'
        then eligible.profile_json->'currentEmployment' else '[]'::jsonb end) entry(value)
    where private.employer_fact_company_id(entry.value) is not null
  ), past_pairs as (
    select distinct on (eligible.person_id)
      eligible.person_id,private.employer_fact_company_id(entry.value) as company_id
    from eligible cross join lateral pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(eligible.profile_json->'pastEmployment')='array'
        then eligible.profile_json->'pastEmployment' else '[]'::jsonb end)
      with ordinality entry(value,ordinality)
    where private.employer_fact_company_id(entry.value) is not null
      and not exists(select 1 from current_pairs where current_pairs.person_id=eligible.person_id)
    order by eligible.person_id,entry.value#>>'{endDate,value}' desc nulls last,entry.ordinality
  ), counted as (
    select pairs.company_id,pg_catalog.count(*)::integer as result_count
    from (select person_id,company_id from current_pairs
      union select person_id,company_id from past_pairs) pairs
    group by pairs.company_id
  ), ranked as (
    select counted.company_id,counted.result_count,
      (pg_catalog.row_number() over(order by counted.result_count desc,counted.company_id))::integer as employer_rank
    from counted
  )
  select ranked.company_id,ranked.result_count,ranked.employer_rank,
    coalesce(facts.search_observed_at>pg_catalog.transaction_timestamp()-interval '30 days',false),
    coalesce(facts.enrich_observed_at>pg_catalog.transaction_timestamp()-interval '30 days',false)
  from ranked
  left join app.employer_facts facts on facts.provider='crust' and facts.provider_company_id=ranked.company_id
  order by ranked.employer_rank
$function$;

create function private.employer_fact_request_counts(p_sourcing_run_id uuid,p_generation bigint)
returns jsonb language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object(
    'employerCount',pg_catalog.count(*) filter(where tier='search'),
    'factsLoadedCount',pg_catalog.count(*) filter(where tier='search' and state in('loaded','skipped_cached')),
    'cachedCount',pg_catalog.count(*) filter(where tier='search' and state='skipped_cached'),
    'pendingCount',pg_catalog.count(*) filter(where state in('pending','calling')),
    'notFoundCount',pg_catalog.count(*) filter(where tier='search' and state='not_found'),
    'failedCount',pg_catalog.count(*) filter(where state in('failed','unknown')),
    'skippedBudgetCount',pg_catalog.count(*) filter(where state='skipped_budget'),
    'enrichRequestedCount',pg_catalog.count(*) filter(where tier='enrich'),
    'enrichLoadedCount',pg_catalog.count(*) filter(where tier='enrich' and state in('loaded','skipped_cached')))
  from app.employer_fact_requests
  where sourcing_run_id=p_sourcing_run_id and generation=p_generation
$function$;

create function private.register_employer_fact_requests(
  p_sourcing_run_id uuid,p_expected_generation bigint,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare job app.sourcing_run_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  role_row app.roles%rowtype; company_row app.companies%rowtype; now_value timestamptz;
begin
  if p_sourcing_run_id is null or p_expected_generation is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_row from app.companies where id=job.company_id for share;
  select * into role_row from app.roles where id=job.role_id for share;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id for update;
  if run_record.id is null or run_record.source<>'crust_search' or run_record.status='cancelled'
    or job.work_generation<>p_expected_generation then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if company_row.status<>'active' or company_row.archived_at is not null
    or role_row.status<>'active' or role_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  if exists(select 1 from app.employer_fact_requests where sourcing_run_id=p_sourcing_run_id
    and generation=p_expected_generation and tier='search') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'counts',private.employer_fact_request_counts(p_sourcing_run_id,p_expected_generation));
  end if;
  now_value:=pg_catalog.clock_timestamp();
  insert into app.employer_fact_requests(sourcing_run_id,generation,tier,provider_company_id,
    employer_rank,result_count,state,completed_at,correlation_id,created_at,updated_at)
  select p_sourcing_run_id,p_expected_generation,'search',employer.provider_company_id,
    employer.employer_rank,employer.result_count,
    case when employer.search_cached then 'skipped_cached' else 'pending' end,
    case when employer.search_cached then now_value end,p_correlation_id,now_value,now_value
  from private.list_sourcing_run_employers(p_sourcing_run_id) employer
  where employer.employer_rank<=200;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','registered',
    'counts',private.employer_fact_request_counts(p_sourcing_run_id,p_expected_generation));
end
$function$;

create function private.release_employer_fact_calling_attempt(
  p_attempt app.sourcing_provider_attempts,p_now timestamptz
)
returns void language plpgsql volatile security definer set search_path='' as $function$
begin
  update app.sourcing_provider_attempts set state='unknown',completed_at=p_now,updated_at=p_now,
    usage_outcome='unknown',credits_used_milli=null,error_code='provider_call_ambiguous'
  where id=p_attempt.id and state='calling';
  perform private.mark_provider_effect_ambiguous('provider_effect:crust',
    'v1|employer_facts|'||p_attempt.id::text,'provider_call_ambiguous');
  update app.employer_fact_requests set state='unknown',error_code='provider_call_ambiguous',
    completed_at=p_now,updated_at=p_now
  where attempt_id=p_attempt.id and state='calling';
  update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=p_now
  where endpoint='company' and attempt_id=p_attempt.id and permit_id=p_attempt.permit_id;
end
$function$;

-- Admission reserves and marks one bounded provider call committed before HTTP.
-- An expired `calling` attempt becomes terminal unknown; it is never re-sent.
create function private.admit_employer_fact_call(
  p_sourcing_run_id uuid,p_expected_generation bigint,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare job app.sourcing_run_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  role_row app.roles%rowtype; company_row app.companies%rowtype;
  connection app.provider_connections%rowtype; gate app.sourcing_endpoint_call_gates%rowtype;
  stale_attempt app.sourcing_provider_attempts%rowtype; live_attempt app.sourcing_provider_attempts%rowtype;
  proof jsonb; token_result jsonb; effect record; now_value timestamptz; wait_until timestamptz;
  tier_value text:='search'; company_ids bigint[]; request_ids uuid[]; enrich_room integer;
  reserved_total bigint; max_credits bigint; chunk_size integer; next_attempt integer;
  request_hash_value text; token_limit numeric;
  attempt_id_value uuid:=pg_catalog.gen_random_uuid(); claim_token_value uuid:=pg_catalog.gen_random_uuid();
  permit_id_value uuid:=pg_catalog.gen_random_uuid();
begin
  if p_sourcing_run_id is null or p_expected_generation is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_row from app.companies where id=job.company_id for share;
  select * into role_row from app.roles where id=job.role_id for share;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id for update;
  if run_record.id is null or run_record.status='cancelled' or job.work_generation<>p_expected_generation then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if company_row.status<>'active' or company_row.archived_at is not null
    or role_row.status<>'active' or role_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;

  perform private.lock_sourcing_endpoint_permit('company');
  perform private.admit_crust_token_rate(attempt_id_value,'company',null,false);
  select * into connection from app.provider_connections
    where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value:=pg_catalog.clock_timestamp();
  for stale_attempt in select * from app.sourcing_provider_attempts
    where work_kind='employer_facts' and work_id=p_sourcing_run_id and state='calling'
      and lease_expires_at<=now_value order by attempt_number for update
  loop
    perform private.release_employer_fact_calling_attempt(stale_attempt,now_value);
  end loop;
  select * into live_attempt from app.sourcing_provider_attempts
    where work_kind='employer_facts' and work_id=p_sourcing_run_id and state='calling'
    order by attempt_number desc limit 1;
  if live_attempt.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',
      least(125000,greatest(1000,pg_catalog.ceil(extract(epoch from live_attempt.lease_expires_at-now_value)*1000)::bigint+1000)));
  end if;

  select pg_catalog.array_agg(chosen.id order by chosen.employer_rank),
    pg_catalog.array_agg(chosen.provider_company_id order by chosen.employer_rank)
  into request_ids,company_ids
  from (select id,provider_company_id,employer_rank from app.employer_fact_requests
    where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation
      and tier='search' and state='pending'
    order by employer_rank limit 15 for update) chosen;
  if request_ids is null then
    tier_value:='enrich';
    select 15-pg_catalog.count(*) into enrich_room from app.employer_fact_requests
      where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation and tier='enrich';
    if enrich_room>0 then
      insert into app.employer_fact_requests(sourcing_run_id,generation,tier,provider_company_id,
        employer_rank,result_count,state,completed_at,correlation_id,created_at,updated_at)
      select p_sourcing_run_id,p_expected_generation,'enrich',candidate.provider_company_id,
        candidate.employer_rank,candidate.result_count,
        case when candidate.enrich_observed_at>now_value-interval '30 days' then 'skipped_cached' else 'pending' end,
        case when candidate.enrich_observed_at>now_value-interval '30 days' then now_value end,
        p_correlation_id,now_value,now_value
      from (select search_request.provider_company_id,search_request.employer_rank,
          search_request.result_count,facts.enrich_observed_at
        from app.employer_fact_requests search_request
        join app.employer_facts facts on facts.provider='crust'
          and facts.provider_company_id=search_request.provider_company_id
        where search_request.sourcing_run_id=p_sourcing_run_id
          and search_request.generation=p_expected_generation
          and search_request.tier='search' and search_request.state in('loaded','skipped_cached')
          and ((facts.funding_rounds_json is null and facts.last_funding_round_type is null
              and facts.last_fundraise_on is null) or facts.acquisition_status is null)
          and not exists(select 1 from app.employer_fact_requests enrich_request
            where enrich_request.sourcing_run_id=p_sourcing_run_id
              and enrich_request.generation=p_expected_generation and enrich_request.tier='enrich'
              and enrich_request.provider_company_id=search_request.provider_company_id)
        order by search_request.employer_rank limit enrich_room) candidate;
    end if;
    select pg_catalog.array_agg(chosen.id),pg_catalog.array_agg(chosen.provider_company_id)
    into request_ids,company_ids
    from (select id,provider_company_id from app.employer_fact_requests
      where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation
        and tier='enrich' and state='pending'
      order by employer_rank limit 1 for update) chosen;
    if request_ids is null then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','complete',
        'counts',private.employer_fact_request_counts(p_sourcing_run_id,p_expected_generation));
    end if;
  end if;

  select coalesce(pg_catalog.sum(max_credits_milli),0),coalesce(pg_catalog.max(attempt_number),0)+1
  into reserved_total,next_attempt
  from app.sourcing_provider_attempts where work_kind='employer_facts' and work_id=p_sourcing_run_id;
  if tier_value='search' then
    chunk_size:=least(pg_catalog.cardinality(company_ids),
      ((job.employer_facts_maximum_milli_credits-reserved_total)/30)::integer);
    if chunk_size<pg_catalog.cardinality(company_ids) and chunk_size>0 then
      request_ids:=request_ids[1:chunk_size]; company_ids:=company_ids[1:chunk_size];
    end if;
    max_credits:=30*greatest(chunk_size,0);
  else
    chunk_size:=case when job.employer_facts_maximum_milli_credits-reserved_total>=2000 then 1 else 0 end;
    max_credits:=2000;
  end if;
  if chunk_size<=0 then
    update app.employer_fact_requests set state='skipped_budget',completed_at=now_value,updated_at=now_value
      where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation and state='pending';
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','budget_exhausted',
      'counts',private.employer_fact_request_counts(p_sourcing_run_id,p_expected_generation));
  end if;
  if next_attempt>64 then
    update app.employer_fact_requests set state='failed',error_code='attempt_limit',
      completed_at=now_value,updated_at=now_value
      where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation and state='pending';
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','attempt_limit',
      'counts',private.employer_fact_request_counts(p_sourcing_run_id,p_expected_generation));
  end if;

  proof:=private.sourcing_search_admission_proof(connection.config_json->'sourcingSearchAdmissionV1',now_value);
  if connection.id is null or connection.status='revoked' or proof is null
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.config_json ? 'sourcingSearchBillingV1'
    or connection.last_error_code='provider_discovery_billed'
    or (proof->'creditsRemaining'<>'null'::jsonb and (proof->>'creditsRemaining')::numeric*1000<max_credits)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_unavailable'); end if;
  select * into gate from app.sourcing_endpoint_call_gates where endpoint='company';
  wait_until:=greatest(gate.next_allowed_at,gate.cooldown_until,
    case when gate.permit_id is not null then gate.expires_at end);
  if gate.permit_id is not null or wait_until>now_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',
      least(125000,greatest(1000,pg_catalog.ceil(extract(epoch from wait_until-now_value)*1000)::bigint)));
  end if;
  token_limit:=case when proof->'tokenLimitRpm'<>'null'::jsonb then (proof->>'tokenLimitRpm')::numeric end;
  token_result:=private.admit_crust_token_rate(attempt_id_value,'company',token_limit,true);
  if token_result->>'outcome'<>'admitted' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000); end if;

  request_hash_value:=private.strategy_sha256(private.strategy_canonical_json(pg_catalog.jsonb_build_object(
    'providerCompanyIds',pg_catalog.to_jsonb(company_ids),'schemaVersion',1,'tier',tier_value)));
  insert into app.sourcing_provider_attempts(
    id,provider_connection_id,provider,endpoint,work_kind,work_id,sourcing_run_id,generation,
    attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    state,claim_token,permit_id,lease_expires_at,created_at,updated_at
  ) values(attempt_id_value,connection.id,'crust','company','employer_facts',p_sourcing_run_id,p_sourcing_run_id,
    p_expected_generation,next_attempt,
    'employer-facts:'||p_sourcing_run_id::text||':'||p_expected_generation::text||':'||next_attempt::text,
    request_hash_value,pg_catalog.cardinality(company_ids),max_credits,'reserved',claim_token_value,
    permit_id_value,now_value+interval '2 minutes',now_value,now_value);
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|employer_facts|'||attempt_id_value::text,'v1|employer_facts|'||attempt_id_value::text,120);
  if effect.outcome<>'claimed' then
    raise exception using errcode='55000',message='Employer facts effect unavailable.'; end if;
  update app.sourcing_endpoint_call_gates set permit_id=permit_id_value,attempt_id=attempt_id_value,
    work_id=p_sourcing_run_id,generation=p_expected_generation,claim_token=claim_token_value,
    acquired_at=now_value,expires_at=now_value+interval '60 seconds',
    next_allowed_at=now_value+case when tier_value='search' then interval '2 seconds' else interval '4 seconds' end
  where endpoint='company';
  update app.sourcing_provider_attempts set state='calling',possible_dispatch_at=now_value,updated_at=now_value
    where id=attempt_id_value;
  update app.employer_fact_requests set state='calling',attempt_id=attempt_id_value,updated_at=now_value
    where id=any(request_ids);
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','calling','attemptId',attempt_id_value,
    'claimToken',claim_token_value,'tier',tier_value,'providerCompanyIds',pg_catalog.to_jsonb(company_ids),
    'requestHash',request_hash_value,'maxCreditsMilli',max_credits,
    'leaseExpiresAt',private.enrichment_timestamp(now_value+interval '2 minutes'));
end
$function$;

create function private.settle_employer_fact_call(p_attempt_id uuid,p_claim_token uuid,p_result jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare attempt app.sourcing_provider_attempts%rowtype; connection app.provider_connections%rowtype;
  now_value timestamptz; outcome_value text; dispatched boolean; error_value text; credits bigint;
  retry_ms bigint; tier_value text; requested bigint[]; observed bigint[]:=array[]::bigint[];
  observation jsonb; state_value text; usage_value text; observation_valid boolean:=true;
  loaded_count integer:=0; not_found_count integer:=0;
begin
  if p_attempt_id is null or p_claim_token is null
    or not private.enrichment_json_keys(p_result,array['outcome','dispatched','errorCode','creditsUsedMilli',
      'providerRequestId','retryAfterMs','responseChecksum','observations'])
    or p_result->>'outcome' not in('accepted','failed','ambiguous')
    or pg_catalog.jsonb_typeof(p_result->'dispatched')<>'boolean'
    or pg_catalog.jsonb_typeof(p_result->'observations')<>'array'
    or pg_catalog.jsonb_array_length(p_result->'observations')>15
    or not private.employer_fact_integer(p_result->'creditsUsedMilli',0,9007199254740991)
    or not private.employer_fact_integer(p_result->'retryAfterMs',0,86400250)
    or not (p_result->'providerRequestId'='null'::jsonb or (pg_catalog.jsonb_typeof(p_result->'providerRequestId')='string'
      and p_result->>'providerRequestId' ~ '^[A-Za-z0-9._:-]{1,200}$'))
    or not (p_result->'errorCode'='null'::jsonb or (pg_catalog.jsonb_typeof(p_result->'errorCode')='string'
      and p_result->>'errorCode' ~ '^[a-z][a-z0-9_]{0,79}$'))
    or not (p_result->'responseChecksum'='null'::jsonb or (pg_catalog.jsonb_typeof(p_result->'responseChecksum')='string'
      and p_result->>'responseChecksum' ~ '^[0-9a-f]{64}$'))
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_result'); end if;
  outcome_value:=p_result->>'outcome'; dispatched:=(p_result->'dispatched')::boolean;
  error_value:=p_result->>'errorCode'; credits:=(p_result->>'creditsUsedMilli')::bigint;
  retry_ms:=(p_result->>'retryAfterMs')::bigint;
  if (outcome_value='accepted' and (not dispatched or error_value is not null or p_result->>'responseChecksum' is null))
    or (outcome_value<>'accepted' and (error_value is null or pg_catalog.jsonb_array_length(p_result->'observations')<>0))
    or (outcome_value='ambiguous' and (not dispatched or error_value not in('provider_timeout','provider_unavailable')))
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_result'); end if;

  perform private.lock_sourcing_endpoint_permit('company');
  perform private.admit_crust_token_rate(p_attempt_id,'company',null,false);
  select * into connection from app.provider_connections
    where provider='crust' and scope_type='global' and scope_key='global' for update;
  select * into attempt from app.sourcing_provider_attempts
    where id=p_attempt_id and work_kind='employer_facts' and endpoint='company' for update;
  if attempt.id is null or attempt.claim_token<>p_claim_token then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if attempt.state<>'calling' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_settled'); end if;
  select pg_catalog.min(tier),pg_catalog.array_agg(provider_company_id) into tier_value,requested
    from app.employer_fact_requests where attempt_id=attempt.id and state='calling';
  now_value:=pg_catalog.clock_timestamp();

  requested:=coalesce(requested,array[]::bigint[]);
  if outcome_value='accepted' then
    for observation in select value from pg_catalog.jsonb_array_elements(p_result->'observations') loop
      if not private.employer_fact_observation_is_valid(coalesce(tier_value,''),observation) then
        observation_valid:=false; exit; end if;
      if not ((observation->>'providerCompanyId')::bigint=any(requested))
        or (observation->>'providerCompanyId')::bigint=any(observed) then
        observation_valid:=false; exit; end if;
      observed:=observed||(observation->>'providerCompanyId')::bigint;
    end loop;
    if not observation_valid then
      outcome_value:='failed'; error_value:='provider_response_malformed';
    end if;
  end if;

  state_value:=case when not dispatched then 'failed_before_dispatch'
    when outcome_value='accepted' then 'succeeded'
    when outcome_value='ambiguous' then 'unknown' else 'refused' end;
  usage_value:=case when state_value='failed_before_dispatch' then 'not_dispatched'
    when state_value='unknown' or credits is null then 'unknown' else 'known' end;
  update app.sourcing_provider_attempts set state=state_value,
    possible_dispatch_at=case when state_value='failed_before_dispatch' then null else possible_dispatch_at end,
    completed_at=now_value,updated_at=now_value,usage_outcome=usage_value,
    credits_used_milli=case when usage_value='known' then credits end,
    provider_request_id=case when dispatched then p_result->>'providerRequestId' end,
    error_code=case when state_value='succeeded' then null else error_value end
  where id=attempt.id returning * into attempt;

  if state_value='succeeded' then
    for observation in select value from pg_catalog.jsonb_array_elements(p_result->'observations') loop
      insert into app.employer_facts as facts(provider,provider_company_id,company_name,headcount_total,
        headcount_growth_1m_bp,headcount_growth_3m_bp,headcount_growth_6m_bp,headcount_growth_12m_bp,
        last_funding_round_type,last_fundraise_on,acquisition_status,funding_rounds_json,job_openings_count,
        job_openings_growth_6m_bp,news_titles_json,search_observed_at,search_response_checksum,
        enrich_observed_at,enrich_response_checksum,last_attempt_id,created_at,updated_at)
      values('crust',(observation->>'providerCompanyId')::bigint,observation->>'companyName',
        (observation->>'headcountTotal')::bigint,(observation->>'headcountGrowth1mBp')::integer,
        (observation->>'headcountGrowth3mBp')::integer,(observation->>'headcountGrowth6mBp')::integer,
        (observation->>'headcountGrowth12mBp')::integer,observation->>'lastFundingRoundType',
        (observation->>'lastFundraiseOn')::date,observation->>'acquisitionStatus',
        case when tier_value='enrich' and observation->'fundingRounds'<>'null'::jsonb then observation->'fundingRounds' end,
        case when tier_value='enrich' then (observation->>'jobOpeningsCount')::bigint end,
        case when tier_value='enrich' then (observation->>'jobOpeningsGrowth6mBp')::integer end,
        case when tier_value='enrich' and observation->'newsTitles'<>'null'::jsonb then observation->'newsTitles' end,
        case when tier_value='search' then now_value end,
        case when tier_value='search' then p_result->>'responseChecksum' end,
        case when tier_value='enrich' then now_value end,
        case when tier_value='enrich' then p_result->>'responseChecksum' end,
        attempt.id,now_value,now_value)
      on conflict(provider,provider_company_id) do update set
        company_name=coalesce(excluded.company_name,facts.company_name),
        headcount_total=coalesce(excluded.headcount_total,facts.headcount_total),
        headcount_growth_1m_bp=coalesce(excluded.headcount_growth_1m_bp,facts.headcount_growth_1m_bp),
        headcount_growth_3m_bp=coalesce(excluded.headcount_growth_3m_bp,facts.headcount_growth_3m_bp),
        headcount_growth_6m_bp=coalesce(excluded.headcount_growth_6m_bp,facts.headcount_growth_6m_bp),
        headcount_growth_12m_bp=coalesce(excluded.headcount_growth_12m_bp,facts.headcount_growth_12m_bp),
        last_funding_round_type=coalesce(excluded.last_funding_round_type,facts.last_funding_round_type),
        last_fundraise_on=coalesce(excluded.last_fundraise_on,facts.last_fundraise_on),
        acquisition_status=coalesce(excluded.acquisition_status,facts.acquisition_status),
        funding_rounds_json=coalesce(excluded.funding_rounds_json,facts.funding_rounds_json),
        job_openings_count=coalesce(excluded.job_openings_count,facts.job_openings_count),
        job_openings_growth_6m_bp=coalesce(excluded.job_openings_growth_6m_bp,facts.job_openings_growth_6m_bp),
        news_titles_json=coalesce(excluded.news_titles_json,facts.news_titles_json),
        search_observed_at=coalesce(excluded.search_observed_at,facts.search_observed_at),
        search_response_checksum=case when excluded.search_observed_at is null
          then facts.search_response_checksum else excluded.search_response_checksum end,
        enrich_observed_at=coalesce(excluded.enrich_observed_at,facts.enrich_observed_at),
        enrich_response_checksum=case when excluded.enrich_observed_at is null
          then facts.enrich_response_checksum else excluded.enrich_response_checksum end,
        last_attempt_id=excluded.last_attempt_id,updated_at=excluded.updated_at;
    end loop;
    update app.employer_fact_requests set state=case when provider_company_id=any(observed) then 'loaded' else 'not_found' end,
      completed_at=now_value,updated_at=now_value
    where attempt_id=attempt.id and state='calling';
    loaded_count:=pg_catalog.cardinality(observed);
    not_found_count:=pg_catalog.cardinality(requested)-loaded_count;
    perform private.complete_provider_effect('provider_effect:crust','v1|employer_facts|'||attempt.id::text,
      p_result->>'providerRequestId','employer_fact_call');
  elsif state_value='unknown' then
    update app.employer_fact_requests set state='unknown',error_code='provider_call_ambiguous',
      completed_at=now_value,updated_at=now_value
    where attempt_id=attempt.id and state='calling';
    perform private.mark_provider_effect_ambiguous('provider_effect:crust','v1|employer_facts|'||attempt.id::text,
      'provider_call_ambiguous');
  else
    update app.employer_fact_requests set state='failed',error_code=error_value,
      completed_at=now_value,updated_at=now_value
    where attempt_id=attempt.id and state='calling';
    perform private.fail_provider_effect('provider_effect:crust','v1|employer_facts|'||attempt.id::text,error_value);
  end if;

  update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=now_value,
    cooldown_until=case when retry_ms is null then cooldown_until
      else greatest(cooldown_until,now_value+retry_ms*interval '1 millisecond') end
  where endpoint='company' and attempt_id=attempt.id and permit_id=attempt.permit_id;
  if retry_ms is not null then
    update app.crust_token_rate_gate set cooldown_until=greatest(cooldown_until,
      now_value+retry_ms*interval '1 millisecond') where singleton;
  end if;
  if credits is not null and credits>attempt.max_credits_milli and connection.id is not null then
    update app.provider_connections set config_json=(config_json-'sourcingSearchBillingV1')
      ||pg_catalog.jsonb_build_object('sourcingSearchBillingV1',pg_catalog.jsonb_build_object(
        'schemaVersion',1,'attemptId',attempt.id,'maximumCreditsMilli',attempt.max_credits_milli,
        'creditsUsedMilli',credits,'observedAt',private.enrichment_timestamp(now_value))),updated_at=now_value
    where id=connection.id;
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled','attemptState',state_value,
    'loadedCount',loaded_count,'notFoundCount',not_found_count);
end
$function$;

create function private.load_sourcing_run_employer_facts_summary(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid
)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare role_record app.roles%rowtype; run_record app.sourcing_runs%rowtype; generation_value bigint;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id
    and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_record from app.roles where id=p_role_id;
  if role_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into run_record from app.sourcing_runs
    where role_id=p_role_id and source='crust_search' order by run_number desc limit 1;
  if run_record.id is not null then
    select pg_catalog.max(generation) into generation_value from app.employer_fact_requests
      where sourcing_run_id=run_record.id;
  end if;
  if generation_value is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','roleId',p_role_id,'latestRun',null);
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','roleId',p_role_id,
    'latestRun',pg_catalog.jsonb_build_object('id',run_record.id,'runNumber',run_record.run_number,
      'counts',private.employer_fact_request_counts(run_record.id,generation_value)));
end
$function$;

-- Company events are public, company-level records. The hash is the replay
-- identity of the normalized record, so re-importing a file adds nothing.
create table app.company_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  kind text not null,
  source text not null,
  company_name text not null,
  normalized_company_name text not null,
  company_domain text,
  provider_company_id bigint,
  event_date date not null,
  affected_count integer,
  affected_percent_bp integer,
  location text,
  source_url text,
  attribution text not null,
  attribution_url text,
  source_record_hash text not null,
  imported_by_member_id uuid references app.members(id) on delete restrict,
  import_correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_events_source_record_hash_key unique(source_record_hash),
  constraint company_events_kind_check check((kind in('layoff','shutdown','acquisition','hiring_freeze','rto')) is true),
  constraint company_events_values_check check((
    pg_catalog.char_length(company_name) between 1 and 300
    and company_name=pg_catalog.btrim(company_name) and company_name !~ '[[:cntrl:]]'
    and normalized_company_name=pg_catalog.lower(pg_catalog.regexp_replace(company_name,'\s+',' ','g'))
    and (company_domain is null or company_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$')
    and (provider_company_id is null or provider_company_id between 1 and 9007199254740991)
    and event_date between date '2000-01-01' and date '2100-12-31'
    and (affected_count is null or affected_count between 0 and 10000000)
    and (affected_percent_bp is null or affected_percent_bp between 0 and 10000)
    and (location is null or (pg_catalog.char_length(location) between 1 and 200
      and location=pg_catalog.btrim(location) and location !~ '[[:cntrl:]]'))
    and (source_url is null or (pg_catalog.char_length(source_url)<=2000
      and source_url ~ '^https://[^[:space:][:cntrl:]]+$'))
    and source_record_hash ~ '^[0-9a-f]{64}$') is true),
  constraint company_events_source_check check((
    (source='layoffs_fyi' and attribution='Layoffs.fyi' and attribution_url='https://layoffs.fyi/') or
    (source='warn' and attribution='WARN Act notice' and attribution_url is null) or
    (source='member_csv' and attribution='Member CSV import' and attribution_url is null)) is true)
);
create index company_events_company_idx on app.company_events(normalized_company_name,event_date desc);
create index company_events_domain_idx on app.company_events(company_domain,event_date desc)
  where company_domain is not null;
create index company_events_provider_company_idx on app.company_events(provider_company_id,event_date desc)
  where provider_company_id is not null;
create index company_events_member_idx on app.company_events(imported_by_member_id)
  where imported_by_member_id is not null;
create index company_events_recent_idx on app.company_events(event_date desc,created_at desc,id);

create function private.insert_company_events(
  p_source text,p_rows jsonb,p_member_id uuid,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare item record; invalid integer[]:=array[]::integer[]; inserted integer:=0; row_count_value integer;
  normalized_name text; record_hash text;
begin
  if p_source not in('layoffs_fyi','warn','member_csv') or p_correlation_id is null
    or pg_catalog.jsonb_typeof(p_rows)<>'array' or pg_catalog.jsonb_array_length(p_rows) not between 1 and 500
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  for item in select value,ordinality from pg_catalog.jsonb_array_elements(p_rows) with ordinality entry(value,ordinality) loop
    if not private.enrichment_json_keys(item.value,array['kind','companyName','companyDomain','providerCompanyId',
        'eventDate','affectedCount','affectedPercentBp','location','sourceUrl'])
      or item.value->>'kind' is null or item.value->>'kind' not in('layoff','shutdown','acquisition','hiring_freeze','rto')
      or item.value->'companyName'='null'::jsonb or not private.employer_fact_text(item.value->'companyName',300)
      or not (item.value->'companyDomain'='null'::jsonb or (pg_catalog.jsonb_typeof(item.value->'companyDomain')='string'
        and item.value->>'companyDomain' ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'))
      or not private.employer_fact_integer(item.value->'providerCompanyId',1,9007199254740991)
      or item.value->'eventDate'='null'::jsonb or not private.employer_fact_date(item.value->'eventDate')
      or (item.value->>'eventDate')<'2000-01-01'
      or not private.employer_fact_integer(item.value->'affectedCount',0,10000000)
      or not private.employer_fact_integer(item.value->'affectedPercentBp',0,10000)
      or not private.employer_fact_text(item.value->'location',200)
      or not coalesce(item.value->'sourceUrl'='null'::jsonb or (pg_catalog.jsonb_typeof(item.value->'sourceUrl')='string'
        and pg_catalog.char_length(item.value->>'sourceUrl')<=2000
        and item.value->>'sourceUrl' ~ '^https://[^[:space:][:cntrl:]]+$'),false)
    then
      if pg_catalog.cardinality(invalid)<20 then invalid:=invalid||item.ordinality::integer; end if;
    end if;
  end loop;
  if pg_catalog.cardinality(invalid)>0 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_rows','invalidRows',pg_catalog.to_jsonb(invalid));
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(p_rows) entry(value) loop
    normalized_name:=pg_catalog.lower(pg_catalog.regexp_replace(item.value->>'companyName','\s+',' ','g'));
    record_hash:=private.strategy_sha256(private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'schemaVersion',1,'source',p_source,'kind',item.value->'kind','normalizedCompanyName',normalized_name,
      'companyDomain',item.value->'companyDomain','providerCompanyId',item.value->'providerCompanyId',
      'eventDate',item.value->'eventDate','affectedCount',item.value->'affectedCount',
      'affectedPercentBp',item.value->'affectedPercentBp','location',item.value->'location',
      'sourceUrl',item.value->'sourceUrl')));
    insert into app.company_events(kind,source,company_name,normalized_company_name,company_domain,
      provider_company_id,event_date,affected_count,affected_percent_bp,location,source_url,attribution,
      attribution_url,source_record_hash,imported_by_member_id,import_correlation_id)
    values(item.value->>'kind',p_source,item.value->>'companyName',normalized_name,item.value->>'companyDomain',
      (item.value->>'providerCompanyId')::bigint,(item.value->>'eventDate')::date,
      (item.value->>'affectedCount')::integer,(item.value->>'affectedPercentBp')::integer,
      item.value->>'location',item.value->>'sourceUrl',
      case p_source when 'layoffs_fyi' then 'Layoffs.fyi' when 'warn' then 'WARN Act notice' else 'Member CSV import' end,
      case when p_source='layoffs_fyi' then 'https://layoffs.fyi/' end,
      record_hash,p_member_id,p_correlation_id)
    on conflict(source_record_hash) do nothing;
    get diagnostics row_count_value=row_count;
    inserted:=inserted+row_count_value;
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','imported',
    'receivedCount',pg_catalog.jsonb_array_length(p_rows),'insertedCount',inserted,
    'duplicateCount',pg_catalog.jsonb_array_length(p_rows)-inserted);
end
$function$;

create function private.import_company_events(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_source text,p_rows jsonb,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare result jsonb;
begin
  perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id
    and status='active' for share;
  if not found then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  result:=private.insert_company_events(p_source,p_rows,p_actor_member_id,p_correlation_id);
  if result->>'outcome'='imported' then
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
    values('company_events.imported','company_event_import',null,'member',p_actor_member_id,p_correlation_id,
      pg_catalog.jsonb_build_object('source',p_source,'receivedCount',result->'receivedCount',
        'insertedCount',result->'insertedCount','duplicateCount',result->'duplicateCount'),
      pg_catalog.clock_timestamp());
  end if;
  return result;
end
$function$;

create function private.ingest_company_events(p_source text,p_rows jsonb,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare result jsonb;
begin
  if p_source is distinct from 'layoffs_fyi' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  result:=private.insert_company_events(p_source,p_rows,null,p_correlation_id);
  if result->>'outcome'='imported' then
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('company_events.ingested','company_event_import',null,'system',p_correlation_id,
      pg_catalog.jsonb_build_object('source',p_source,'receivedCount',result->'receivedCount',
        'insertedCount',result->'insertedCount','duplicateCount',result->'duplicateCount'),
      pg_catalog.clock_timestamp());
  end if;
  return result;
end
$function$;

create function private.load_company_events(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
begin
  if not exists(select 1 from app.members where id=p_actor_member_id
    and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  if p_limit is null or p_limit not between 1 and 50 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready',
    'totalCount',(select pg_catalog.count(*) from app.company_events),
    'events',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',recent.id,'kind',recent.kind,'source',recent.source,'companyName',recent.company_name,
      'companyDomain',recent.company_domain,'eventDate',pg_catalog.to_char(recent.event_date,'YYYY-MM-DD'),
      'affectedCount',recent.affected_count,'affectedPercentBp',recent.affected_percent_bp,
      'location',recent.location,'sourceUrl',recent.source_url,'attribution',recent.attribution,
      'attributionUrl',recent.attribution_url) order by recent.event_date desc,recent.created_at desc,recent.id)
      from (select * from app.company_events order by event_date desc,created_at desc,id limit p_limit) recent),
      '[]'::jsonb));
end
$function$;

comment on table app.employer_facts is
  'Latest company-level Crust facts per provider company for receptivity signals. Null means unobserved. Holds no people, employee reviews or news bodies; news is bounded headlines only.';
comment on table app.employer_fact_requests is
  'Per Run generation and tier, which employers were cached, looked up, not found, skipped by budget or left unknown. Attempts carry the paid-call fence.';
comment on table app.company_events is
  'Attributed public company events (layoffs, shutdowns, acquisitions, hiring freezes, RTO) keyed by a normalized record hash. Company-level only.';
comment on column app.sourcing_run_jobs.employer_facts_maximum_milli_credits is
  'Pinned total Company Search/Enrich reservation ceiling for this Run.';
comment on function private.admit_employer_fact_call(uuid,bigint,uuid) is
  'Worker-only: expires stale calls as unknown, selects at most fifteen Search companies or one Enrich company, reserves budget and commits calling before HTTP.';
comment on function private.settle_employer_fact_call(uuid,uuid,jsonb) is
  'Worker-only: settles one exact calling employer-facts attempt, merges validated company facts and releases the company permit.';

alter table app.employer_facts enable row level security;
alter table app.employer_fact_requests enable row level security;
alter table app.company_events enable row level security;
revoke all privileges on table app.employer_facts,app.employer_fact_requests,app.company_events
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant select on table app.employer_facts,app.employer_fact_requests,app.company_events to provena_backup;
create policy employer_facts_backup_select on app.employer_facts
  as permissive for select to provena_backup using (true);
create policy employer_fact_requests_backup_select on app.employer_fact_requests
  as permissive for select to provena_backup using (true);
create policy company_events_backup_select on app.company_events
  as permissive for select to provena_backup using (true);

revoke all on function private.employer_fact_integer(jsonb,numeric,numeric),private.employer_fact_date(jsonb),
  private.employer_fact_token(jsonb),private.employer_fact_text(jsonb,integer),
  private.employer_fact_funding_rounds_are_valid(jsonb),private.employer_fact_news_titles_are_valid(jsonb),
  private.employer_fact_observation_is_valid(text,jsonb),private.employer_fact_company_id(jsonb),
  private.list_sourcing_run_employers(uuid),private.employer_fact_request_counts(uuid,bigint),
  private.register_employer_fact_requests(uuid,bigint,uuid),
  private.release_employer_fact_calling_attempt(app.sourcing_provider_attempts,timestamptz),
  private.admit_employer_fact_call(uuid,bigint,uuid),private.settle_employer_fact_call(uuid,uuid,jsonb),
  private.load_sourcing_run_employer_facts_summary(uuid,uuid,uuid),
  private.insert_company_events(text,jsonb,uuid,uuid),private.import_company_events(uuid,uuid,text,jsonb,uuid),
  private.ingest_company_events(text,jsonb,uuid),private.load_company_events(uuid,uuid,integer)
  from public,anon,authenticated,provena_web,provena_worker;
grant execute on function private.register_employer_fact_requests(uuid,bigint,uuid),
  private.admit_employer_fact_call(uuid,bigint,uuid),private.settle_employer_fact_call(uuid,uuid,jsonb),
  private.ingest_company_events(text,jsonb,uuid) to provena_worker;
grant execute on function private.load_sourcing_run_employer_facts_summary(uuid,uuid,uuid),
  private.import_company_events(uuid,uuid,text,jsonb,uuid),private.load_company_events(uuid,uuid,integer)
  to provena_web;

reset role;
commit;
